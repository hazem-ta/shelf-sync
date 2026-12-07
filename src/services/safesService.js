const db = require('../db');
const { formatMoney } = require('../lib/money');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { domainError } = require('./errors');

const SAFE_LABELS = {
  cash: 'خزنة الكاش',
  wallet: 'المحفظة الإلكترونية'
};

function isValidSafe(safe) {
  return safe === 'cash' || safe === 'wallet';
}

function safeLabel(safe) {
  return SAFE_LABELS[safe] || 'الخزنة';
}

function insufficientSafeMessage(safe, available) {
  const other = safe === 'cash' ? 'المحفظة الإلكترونية' : 'خزنة الكاش';
  return `${safeLabel(safe)} فيها ${formatMoney(available)} بس. لو الفلوس موجودة في ${other} اعمل «تحويل بين الخزن»، أو سجّل «فلوس من صاحب المحل» الأول.`;
}

function insufficientSafeCancelMessage(safe, available, amount) {
  return `مينفعش الإلغاء لأن ${safeLabel(safe)} فيها ${formatMoney(available)} بس، ومبلغ العملية ${formatMoney(amount)}.`;
}

function getSafeBalance(safe) {
  if (!isValidSafe(safe)) throw new Error(`Invalid safe: ${safe}`);

  const openingCol = safe === 'cash' ? 'opening_cash_balance' : 'opening_wallet_balance';
  const paidCol = safe === 'cash' ? 'paid_cash' : 'paid_wallet';

  const row = db.prepare(`
    SELECT
      COALESCE((SELECT ${openingCol} FROM settings WHERE id = 1), 0)
      + COALESCE((SELECT SUM(${paidCol}) FROM sales), 0)
      + COALESCE((SELECT SUM(amount) FROM customer_payments WHERE safe = ? AND cancelled_at IS NULL), 0)
      + COALESCE((SELECT SUM(amount) FROM owner_cash WHERE kind = 'in' AND safe = ? AND cancelled_at IS NULL), 0)
      + COALESCE((SELECT SUM(refund) FROM purchase_returns WHERE refund_safe = ?), 0)
      + COALESCE((SELECT SUM(amount) FROM safe_transfers WHERE to_safe = ? AND cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(${paidCol}) FROM purchases), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE safe = ? AND cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(amount) FROM expenses WHERE safe = ? AND cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(amount) FROM owner_cash WHERE kind = 'out' AND safe = ? AND cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(refund) FROM sale_returns WHERE refund_safe = ?), 0)
      - COALESCE((SELECT SUM(amount) FROM safe_transfers WHERE from_safe = ? AND cancelled_at IS NULL), 0) AS balance
  `).get(safe, safe, safe, safe, safe, safe, safe, safe, safe);

  return row ? row.balance : 0;
}

function getSafeBalances() {
  const cash = getSafeBalance('cash');
  const wallet = getSafeBalance('wallet');
  return { cash, wallet, total: cash + wallet };
}

function assertSafeHasFunds(safe, amount) {
  if (!isValidSafe(safe)) {
    throw domainError('اختار الخزنة الصحيحة.');
  }
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw domainError('المبلغ غير صحيح.');
  }
  if (amount === 0) return;

  const available = getSafeBalance(safe);
  if (amount > available) {
    throw domainError(insufficientSafeMessage(safe, available), 'insufficient_safe');
  }
}

function updateOpeningSafeBalances({ cashBalance, walletBalance }) {
  if (!Number.isSafeInteger(cashBalance) || cashBalance < 0) {
    throw domainError('اكتب رصيد افتتاحي صحيح لخزنة الكاش.');
  }
  if (!Number.isSafeInteger(walletBalance) || walletBalance < 0) {
    throw domainError('اكتب رصيد افتتاحي صحيح للمحفظة الإلكترونية.');
  }

  return db.transaction(() => {
    const settings = db.prepare('SELECT opening_cash_balance, opening_wallet_balance FROM settings WHERE id = 1').get();
    const currentCash = getSafeBalance('cash');
    const currentWallet = getSafeBalance('wallet');

    const newCashLive = currentCash - settings.opening_cash_balance + cashBalance;
    const newWalletLive = currentWallet - settings.opening_wallet_balance + walletBalance;

    if (newCashLive < 0) {
      throw domainError('مينفعش الرصيد الافتتاحي للكاش يكون بالرقم ده لأنه هيخلي رصيد الخزنة الحالي بالسالب.');
    }
    if (newWalletLive < 0) {
      throw domainError('مينفعش الرصيد الافتتاحي للمحفظة يكون بالرقم ده لأنه هيخلي رصيد المحفظة الحالي بالسالب.');
    }

    db.prepare(`
      UPDATE settings
      SET opening_cash_balance = ?, opening_wallet_balance = ?
      WHERE id = 1
    `).run(cashBalance, walletBalance);

    return getSafeBalances();
  })();
}

function validateMovementDate(dateStr, label) {
  if (!isValidDateInput(dateStr)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(dateStr)) throw domainError(`تاريخ ${label} مش ممكن يكون في المستقبل.`);
}

function createExpense({ expenseDate, description, amount, safe, note = '' }) {
  const cleanDesc = String(description || '').trim();
  const cleanNote = String(note || '').trim();

  if (!cleanDesc) throw domainError('اكتب اسم المصروف.');
  if (cleanDesc.length > 200) throw domainError('اسم المصروف طويل جدًا.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Number.isSafeInteger(amount) || amount <= 0) throw domainError('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidSafe(safe)) throw domainError('اختار الخزنة.');
  validateMovementDate(expenseDate, 'المصروف');

  return db.transaction(() => {
    assertSafeHasFunds(safe, amount);
    const result = db.prepare(`
      INSERT INTO expenses (expense_date, description, amount, safe, note)
      VALUES (?, ?, ?, ?, ?)
    `).run(expenseDate, cleanDesc, amount, safe, cleanNote);

    return Number(result.lastInsertRowid);
  })();
}

function cancelExpense(id) {
  const expenseId = Number(id);
  if (!Number.isInteger(expenseId)) throw domainError('المصروف مش موجود.');

  return db.transaction(() => {
    const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId);
    if (!expense) throw domainError('المصروف مش موجود.');
    if (expense.cancelled_at) throw domainError('المصروف ده ملغي بالفعل.');

    db.prepare("UPDATE expenses SET cancelled_at = datetime('now', 'localtime') WHERE id = ?").run(expenseId);
    return expense;
  })();
}

function createOwnerCash({ kind, movedAt, amount, safe, note = '' }) {
  if (kind !== 'in' && kind !== 'out') throw domainError('نوع الحركة غير صحيح.');
  const cleanNote = String(note || '').trim();
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Number.isSafeInteger(amount) || amount <= 0) throw domainError('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidSafe(safe)) throw domainError('اختار الخزنة.');
  validateMovementDate(movedAt, kind === 'in' ? 'الفلوس' : 'السحب');

  return db.transaction(() => {
    if (kind === 'out') {
      assertSafeHasFunds(safe, amount);
    }

    const result = db.prepare(`
      INSERT INTO owner_cash (kind, safe, moved_at, amount, note)
      VALUES (?, ?, ?, ?, ?)
    `).run(kind, safe, movedAt, amount, cleanNote);

    return Number(result.lastInsertRowid);
  })();
}

function cancelOwnerCash(id) {
  const entryId = Number(id);
  if (!Number.isInteger(entryId)) throw domainError('الحركة مش موجودة.');

  return db.transaction(() => {
    const entry = db.prepare('SELECT * FROM owner_cash WHERE id = ?').get(entryId);
    if (!entry) throw domainError('الحركة مش موجودة.');
    if (entry.cancelled_at) throw domainError('الحركة دي ملغية بالفعل.');

    if (entry.kind === 'in') {
      const available = getSafeBalance(entry.safe);
      if (entry.amount > available) {
        throw domainError(insufficientSafeCancelMessage(entry.safe, available, entry.amount));
      }
    }

    db.prepare("UPDATE owner_cash SET cancelled_at = datetime('now', 'localtime') WHERE id = ?").run(entryId);
    return entry;
  })();
}

function createSafeTransfer({ fromSafe, toSafe, amount, movedAt, note = '' }) {
  const cleanNote = String(note || '').trim();
  if (!isValidSafe(fromSafe) || !isValidSafe(toSafe)) throw domainError('اختار الخزنتين.');
  if (fromSafe === toSafe) throw domainError('اختار خزنة مختلفة للتحويل إليها.');
  if (!Number.isSafeInteger(amount) || amount <= 0) throw domainError('اكتب مبلغ تحويل صحيح أكبر من صفر.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  validateMovementDate(movedAt, 'التحويل');

  return db.transaction(() => {
    assertSafeHasFunds(fromSafe, amount);
    const result = db.prepare(`
      INSERT INTO safe_transfers (from_safe, to_safe, amount, moved_at, note)
      VALUES (?, ?, ?, ?, ?)
    `).run(fromSafe, toSafe, amount, movedAt, cleanNote);

    return Number(result.lastInsertRowid);
  })();
}

function cancelSafeTransfer(id) {
  const transferId = Number(id);
  if (!Number.isInteger(transferId)) throw domainError('التحويل مش موجود.');

  return db.transaction(() => {
    const transfer = db.prepare('SELECT * FROM safe_transfers WHERE id = ?').get(transferId);
    if (!transfer) throw domainError('التحويل مش موجود.');
    if (transfer.cancelled_at) throw domainError('التحويل ده ملغي بالفعل.');

    const available = getSafeBalance(transfer.to_safe);
    if (transfer.amount > available) {
      throw domainError(insufficientSafeCancelMessage(transfer.to_safe, available, transfer.amount));
    }

    db.prepare("UPDATE safe_transfers SET cancelled_at = datetime('now', 'localtime') WHERE id = ?").run(transferId);
    return transfer;
  })();
}

function getSafeLedger({ safe = 'all', from = '', to = '' } = {}) {
  const filterSafe = isValidSafe(safe) ? safe : 'all';
  const settings = db.prepare('SELECT opening_cash_balance, opening_wallet_balance FROM settings WHERE id = 1').get();
  const events = [];

  function pushIfMatch(item) {
    if (filterSafe === 'all' || item.safe === filterSafe) {
      events.push(item);
    }
  }

  for (const s of ['cash', 'wallet']) {
    const paidCol = s === 'cash' ? 'paid_cash' : 'paid_wallet';

    const sales = db.prepare(`
      SELECT sl.id, sl.invoice_no, sl.sale_date, sl.created_at, sl.${paidCol} AS amount, c.name AS customer_name
      FROM sales sl
      LEFT JOIN customers c ON c.id = sl.customer_id
      WHERE sl.${paidCol} > 0
    `).all();
    for (const row of sales) {
      pushIfMatch({
        date: row.sale_date,
        createdAt: row.created_at,
        sortOrder: 10,
        safe: s,
        delta: row.amount,
        type: 'مبيعات',
        description: `فاتورة بيع ${row.invoice_no}${row.customer_name ? ` — ${row.customer_name}` : ' (نقدي)'}`,
        href: `/sales/${row.id}`
      });
    }

    const custPayments = db.prepare(`
      SELECT cp.id, cp.customer_id, cp.paid_at, cp.created_at, cp.amount, cp.note, c.name AS customer_name
      FROM customer_payments cp
      JOIN customers c ON c.id = cp.customer_id
      WHERE cp.safe = ? AND cp.cancelled_at IS NULL
    `).all(s);
    for (const row of custPayments) {
      pushIfMatch({
        date: row.paid_at,
        createdAt: row.created_at,
        sortOrder: 20,
        safe: s,
        delta: row.amount,
        type: 'دفعة عميل',
        description: `تحصيل من ${row.customer_name}${row.note ? ` (${row.note})` : ''}`,
        href: `/customers/${row.customer_id}`
      });
    }

    const purchaseReturns = db.prepare(`
      SELECT pr.id, pr.purchase_id, pr.return_date, pr.created_at, pr.refund AS amount, sp.name AS supplier_name
      FROM purchase_returns pr
      JOIN purchases p ON p.id = pr.purchase_id
      JOIN suppliers sp ON sp.id = p.supplier_id
      WHERE pr.refund > 0 AND pr.refund_safe = ?
    `).all(s);
    for (const row of purchaseReturns) {
      pushIfMatch({
        date: row.return_date,
        createdAt: row.created_at,
        sortOrder: 30,
        safe: s,
        delta: row.amount,
        type: 'مرتجع توريد',
        description: `استرداد من المورد ${row.supplier_name} (فاتورة #${row.purchase_id})`,
        href: `/purchases/${row.purchase_id}`
      });
    }

    const purchases = db.prepare(`
      SELECT p.id, p.invoice_no, p.purchase_date, p.created_at, p.${paidCol} AS amount, sp.name AS supplier_name
      FROM purchases p
      JOIN suppliers sp ON sp.id = p.supplier_id
      WHERE p.${paidCol} > 0
    `).all();
    for (const row of purchases) {
      pushIfMatch({
        date: row.purchase_date,
        createdAt: row.created_at,
        sortOrder: 40,
        safe: s,
        delta: -row.amount,
        type: 'توريد',
        description: `فاتورة توريد #${row.id}${row.invoice_no ? ` (${row.invoice_no})` : ''} — ${row.supplier_name}`,
        href: `/purchases/${row.id}`
      });
    }

    const supPayments = db.prepare(`
      SELECT spm.id, spm.supplier_id, spm.paid_at, spm.created_at, spm.amount, spm.note, sp.name AS supplier_name
      FROM supplier_payments spm
      JOIN suppliers sp ON sp.id = spm.supplier_id
      WHERE spm.safe = ? AND spm.cancelled_at IS NULL
    `).all(s);
    for (const row of supPayments) {
      pushIfMatch({
        date: row.paid_at,
        createdAt: row.created_at,
        sortOrder: 50,
        safe: s,
        delta: -row.amount,
        type: 'دفعة مورد',
        description: `سداد للمورد ${row.supplier_name}${row.note ? ` (${row.note})` : ''}`,
        href: `/suppliers/${row.supplier_id}`
      });
    }

    const saleReturns = db.prepare(`
      SELECT sr.id, sr.sale_id, sr.return_date, sr.created_at, sr.refund AS amount, sl.invoice_no, c.name AS customer_name
      FROM sale_returns sr
      JOIN sales sl ON sl.id = sr.sale_id
      LEFT JOIN customers c ON c.id = sl.customer_id
      WHERE sr.refund > 0 AND sr.refund_safe = ?
    `).all(s);
    for (const row of saleReturns) {
      pushIfMatch({
        date: row.return_date,
        createdAt: row.created_at,
        sortOrder: 60,
        safe: s,
        delta: -row.amount,
        type: 'مرتجع بيع',
        description: `رد فلوس فاتورة ${row.invoice_no}${row.customer_name ? ` — ${row.customer_name}` : ''}`,
        href: `/sales/${row.sale_id}`
      });
    }

    const expenses = db.prepare(`
      SELECT id, expense_date, created_at, description, amount
      FROM expenses
      WHERE safe = ? AND cancelled_at IS NULL
    `).all(s);
    for (const row of expenses) {
      pushIfMatch({
        date: row.expense_date,
        createdAt: row.created_at,
        sortOrder: 70,
        safe: s,
        delta: -row.amount,
        type: 'مصروف',
        description: row.description,
        href: '/safes?tab=expenses'
      });
    }

    const ownerMovements = db.prepare(`
      SELECT id, kind, moved_at, created_at, amount, note
      FROM owner_cash
      WHERE safe = ? AND cancelled_at IS NULL
    `).all(s);
    for (const row of ownerMovements) {
      pushIfMatch({
        date: row.moved_at,
        createdAt: row.created_at,
        sortOrder: 80,
        safe: s,
        delta: row.kind === 'in' ? row.amount : -row.amount,
        type: row.kind === 'in' ? 'إيداع مالك' : 'سحب شخصي',
        description: `${row.kind === 'in' ? 'فلوس من صاحب المحل' : 'سحب شخصي لصاحب المحل'}${row.note ? ` (${row.note})` : ''}`,
        href: `/safes?tab=${row.kind === 'in' ? 'deposit' : 'withdraw'}`
      });
    }
  }

  const transfers = db.prepare(`
    SELECT id, from_safe, to_safe, amount, moved_at, created_at, note
    FROM safe_transfers
    WHERE cancelled_at IS NULL
  `).all();

  for (const row of transfers) {
    if (filterSafe === 'all') {
      events.push({
        date: row.moved_at,
        createdAt: row.created_at,
        sortOrder: 90,
        safe: row.from_safe,
        delta: 0,
        displayAmount: row.amount,
        type: 'تحويل بين الخزن',
        description: `تحويل ${formatMoney(row.amount)} من ${safeLabel(row.from_safe)} إلى ${safeLabel(row.to_safe)}${row.note ? ` (${row.note})` : ''}`,
        href: '/safes?tab=transfer'
      });
    } else if (row.from_safe === filterSafe) {
      events.push({
        date: row.moved_at,
        createdAt: row.created_at,
        sortOrder: 90,
        safe: row.from_safe,
        delta: -row.amount,
        type: 'تحويل صادر',
        description: `تحويل إلى ${safeLabel(row.to_safe)}${row.note ? ` (${row.note})` : ''}`,
        href: '/safes?tab=transfer'
      });
    } else if (row.to_safe === filterSafe) {
      events.push({
        date: row.moved_at,
        createdAt: row.created_at,
        sortOrder: 90,
        safe: row.to_safe,
        delta: row.amount,
        type: 'تحويل وارد',
        description: `تحويل من ${safeLabel(row.from_safe)}${row.note ? ` (${row.note})` : ''}`,
        href: '/safes?tab=transfer'
      });
    }
  }

  events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });

  const openingBalance = filterSafe === 'cash'
    ? settings.opening_cash_balance
    : (filterSafe === 'wallet'
      ? settings.opening_wallet_balance
      : settings.opening_cash_balance + settings.opening_wallet_balance);

  let running = openingBalance;
  let startingBalance = openingBalance;
  const visible = [];

  for (const item of events) {
    running += item.delta;
    if (from && item.date < from) {
      startingBalance = running;
      continue;
    }
    if (to && item.date > to) continue;

    visible.push({
      ...item,
      balanceAfter: running
    });
  }

  return {
    safe: filterSafe,
    openingBalance,
    startingBalance,
    endingBalance: visible.length ? visible[visible.length - 1].balanceAfter : startingBalance,
    movements: visible.reverse()
  };
}

module.exports = {
  SAFE_LABELS,
  isValidSafe,
  safeLabel,
  insufficientSafeMessage,
  insufficientSafeCancelMessage,
  getSafeBalance,
  getSafeBalances,
  assertSafeHasFunds,
  updateOpeningSafeBalances,
  createExpense,
  cancelExpense,
  createOwnerCash,
  cancelOwnerCash,
  createSafeTransfer,
  cancelSafeTransfer,
  getSafeLedger
};
