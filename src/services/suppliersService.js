const db = require('../db');
const { normalizeName } = require('../lib/names');
const { normalizePhone, isValidPhone } = require('../lib/phone');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { isValidSafe, assertSafeHasFunds, safeLabel } = require('./safesService');
const { domainError } = require('./errors');

function getSupplierBalance(supplierId) {
  const row = db.prepare(`
    SELECT
      COALESCE((SELECT opening_balance FROM suppliers WHERE id = ?), 0)
      + COALESCE((SELECT SUM(total - paid_cash - paid_wallet) FROM purchases WHERE supplier_id = ?), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE supplier_id = ? AND cancelled_at IS NULL), 0)
      - COALESCE((
          SELECT SUM(pr.credit)
          FROM purchase_returns pr
          JOIN purchases p ON p.id = pr.purchase_id
          WHERE p.supplier_id = ?
        ), 0) AS balance
  `).get(supplierId, supplierId, supplierId, supplierId);

  return row ? row.balance : 0;
}

function getSupplierDebtTotal() {
  return db.prepare('SELECT id FROM suppliers').all()
    .reduce((sum, supplier) => sum + Math.max(getSupplierBalance(supplier.id), 0), 0);
}

function listSuppliers({ search = '' } = {}) {
  const rows = db.prepare(`
    SELECT s.*,
      s.opening_balance
      + COALESCE((SELECT SUM(total - paid_cash - paid_wallet) FROM purchases WHERE supplier_id = s.id), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE supplier_id = s.id AND cancelled_at IS NULL), 0)
      - COALESCE((
          SELECT SUM(pr.credit)
          FROM purchase_returns pr
          JOIN purchases p ON p.id = pr.purchase_id
          WHERE p.supplier_id = s.id
        ), 0) AS balance,
      (SELECT COUNT(*) FROM purchases WHERE supplier_id = s.id) AS purchases_count
    FROM suppliers s
    ORDER BY s.name ASC
  `).all();

  const query = normalizeName(search);
  const phoneQuery = normalizePhone(search);

  if (!query && !phoneQuery) return rows;

  return rows.filter((s) => {
    const textMatch = query && normalizeName(`${s.name} ${s.company}`).includes(query);
    const phoneMatch = phoneQuery && s.normalized_phone.includes(phoneQuery);
    return textMatch || phoneMatch;
  });
}

function getSupplier(id) {
  const supplierId = Number(id);
  if (!Number.isInteger(supplierId)) return null;
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId) || null;
}

function validateSupplierInput({ name, phone, company, openingBalance = 0, note = '' }) {
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanCompany = String(company || '').trim();
  const cleanNote = String(note || '').trim();

  if (!cleanName) throw domainError('اكتب اسم المورد.');
  if (cleanName.length > 120) throw domainError('اسم المورد طويل جدًا.');
  if (!cleanPhone) throw domainError('اكتب رقم موبايل المورد (إجباري).');
  if (!isValidPhone(cleanPhone)) throw domainError('رقم الموبايل مش صحيح (اكتب 7 إلى 15 رقم).');
  if (!cleanCompany) throw domainError('اكتب اسم الشركة (إجباري).');
  if (cleanCompany.length > 120) throw domainError('اسم الشركة طويل جدًا.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Number.isSafeInteger(openingBalance) || openingBalance < 0) {
    throw domainError('اكتب رصيد سابق صحيح (صفر أو أكبر).');
  }

  const normalizedName = normalizeName(cleanName);
  const normalizedPhone = normalizePhone(cleanPhone);

  return {
    cleanName,
    cleanPhone,
    cleanCompany,
    cleanNote,
    normalizedName,
    normalizedPhone,
    openingBalance
  };
}

function createSupplier({ name, phone, company, openingBalance = 0, note = '' }, { returnExistingOnMatch = false } = {}) {
  const v = validateSupplierInput({ name, phone, company, openingBalance, note });

  const byName = db.prepare('SELECT * FROM suppliers WHERE normalized_name = ?').get(v.normalizedName);
  if (byName) {
    if (returnExistingOnMatch) return { ...byName, existing: true };
    throw domainError('المورد ده متسجل قبل كده بنفس الاسم.');
  }

  const byPhone = db.prepare('SELECT * FROM suppliers WHERE normalized_phone = ?').get(v.normalizedPhone);
  if (byPhone) {
    if (returnExistingOnMatch) return { ...byPhone, existing: true };
    throw domainError(`رقم الموبايل ده متسجل بالفعل للمورد «${byPhone.name}».`);
  }

  const result = db.prepare(`
    INSERT INTO suppliers (name, normalized_name, phone, normalized_phone, company, opening_balance, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(v.cleanName, v.normalizedName, v.cleanPhone, v.normalizedPhone, v.cleanCompany, v.openingBalance, v.cleanNote);

  return {
    ...getSupplier(Number(result.lastInsertRowid)),
    existing: false
  };
}

function updateSupplier(id, { name, phone, company, openingBalance = 0, note = '' }) {
  const existing = getSupplier(id);
  if (!existing) throw domainError('المورد مش موجود.');

  const v = validateSupplierInput({ name, phone, company, openingBalance, note });

  const byName = db.prepare('SELECT id FROM suppliers WHERE normalized_name = ? AND id != ?').get(v.normalizedName, existing.id);
  if (byName) throw domainError('فيه مورد تاني متسجل بنفس الاسم.');

  const byPhone = db.prepare('SELECT id, name FROM suppliers WHERE normalized_phone = ? AND id != ?').get(v.normalizedPhone, existing.id);
  if (byPhone) throw domainError(`رقم الموبايل ده متسجل للمورد «${byPhone.name}».`);

  return db.transaction(() => {
    const currentBalance = getSupplierBalance(existing.id);
    const newBalance = currentBalance - existing.opening_balance + v.openingBalance;
    if (newBalance < 0) {
      throw domainError('مينفعش تعديل الرصيد السابق بالرقم ده لأنه هيخلي حساب المورد بالسالب بعد الدفعات والمرتجعات المسجلة.');
    }

    db.prepare(`
      UPDATE suppliers
      SET name = ?, normalized_name = ?, phone = ?, normalized_phone = ?, company = ?, opening_balance = ?, note = ?
      WHERE id = ?
    `).run(v.cleanName, v.normalizedName, v.cleanPhone, v.normalizedPhone, v.cleanCompany, v.openingBalance, v.cleanNote, existing.id);

    return getSupplier(existing.id);
  })();
}

function getSupplierPaymentTargets(supplierId) {
  const supplier = getSupplier(supplierId);
  if (!supplier) return { openingRemaining: 0, openPurchases: [] };

  const balance = Math.max(0, getSupplierBalance(supplier.id));
  const openingPaidRow = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total
    FROM supplier_payments
    WHERE supplier_id = ? AND purchase_id IS NULL AND cancelled_at IS NULL
  `).get(supplier.id);
  const openingPaid = openingPaidRow ? openingPaidRow.total : 0;
  const openingRemaining = Math.min(Math.max(0, supplier.opening_balance - openingPaid), balance);

  const purchases = db.prepare(`
    SELECT p.*,
      (SELECT COALESCE(SUM(sp.amount), 0) FROM supplier_payments sp WHERE sp.purchase_id = p.id AND sp.cancelled_at IS NULL) AS later_paid,
      (SELECT COALESCE(SUM(pr.credit), 0) FROM purchase_returns pr WHERE pr.purchase_id = p.id) AS returned_credit
    FROM purchases p
    WHERE p.supplier_id = ?
    ORDER BY p.purchase_date ASC, p.id ASC
  `).all(supplier.id);

  const openPurchases = purchases
    .map((p) => {
      const rawRemaining = Math.max(0, p.total - p.paid_cash - p.paid_wallet - p.later_paid - p.returned_credit);
      const remaining = Math.min(rawRemaining, balance);
      return { ...p, remaining };
    })
    .filter((p) => p.remaining > 0);

  return { openingRemaining, openPurchases };
}

function recordSupplierPayment({ supplierId, purchaseId = null, forOpeningBalance = false, amount, safe, paidAt, note = '' }) {
  const id = Number(supplierId);
  const cleanNote = String(note || '').trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) throw domainError('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidSafe(safe)) throw domainError('اختار الخزنة.');
  if (!isValidDateInput(paidAt)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(paidAt)) throw domainError('تاريخ الدفعة مش ممكن يكون في المستقبل.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');

  const hasPurchaseId = purchaseId !== null && purchaseId !== undefined && String(purchaseId).trim() !== '';
  const isOpening = Boolean(forOpeningBalance);
  if ((hasPurchaseId && isOpening) || (!hasPurchaseId && !isOpening)) {
    throw domainError('اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.');
  }

  let targetPurchaseId = null;
  if (hasPurchaseId) {
    targetPurchaseId = Number(purchaseId);
    if (!Number.isInteger(targetPurchaseId) || targetPurchaseId <= 0) {
      throw domainError('اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.');
    }
  }

  return db.transaction(() => {
    const supplier = getSupplier(id);
    if (!supplier) throw domainError('المورد مش موجود.');

    const balance = getSupplierBalance(supplier.id);
    if (balance <= 0) throw domainError('مفيش متبقي للمورد ده.');
    if (amount > balance) throw domainError('المبلغ أكبر من المتبقي للمورد.');

    let resolvedPurchaseId = null;
    if (isOpening) {
      const openingPaidRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total
        FROM supplier_payments
        WHERE supplier_id = ? AND purchase_id IS NULL AND cancelled_at IS NULL
      `).get(supplier.id);
      const openingPaid = openingPaidRow ? openingPaidRow.total : 0;
      const openingRemaining = Math.max(0, supplier.opening_balance - openingPaid);
      if (openingRemaining <= 0) {
        throw domainError('الرصيد السابق للمورد ده مسدد بالكامل بالفعل.');
      }
      if (amount > openingRemaining) {
        throw domainError('المبلغ أكبر من المتبقي على الرصيد السابق.');
      }
    } else {
      const purchase = db.prepare(`
        SELECT p.*,
          (SELECT COALESCE(SUM(sp.amount), 0) FROM supplier_payments sp WHERE sp.purchase_id = p.id AND sp.cancelled_at IS NULL) AS later_paid,
          (SELECT COALESCE(SUM(pr.credit), 0) FROM purchase_returns pr WHERE pr.purchase_id = p.id) AS returned_credit
        FROM purchases p
        WHERE p.id = ? AND p.supplier_id = ?
      `).get(targetPurchaseId, supplier.id);
      if (!purchase) {
        throw domainError('الفاتورة المختارة مش موجودة أو مش تابعة للمورد ده.');
      }
      const purchaseRemaining = Math.max(0, purchase.total - purchase.paid_cash - purchase.paid_wallet - purchase.later_paid - purchase.returned_credit);
      if (purchaseRemaining <= 0) {
        throw domainError('الفاتورة دي مسددة بالكامل بالفعل.');
      }
      if (amount > purchaseRemaining) {
        throw domainError('المبلغ أكبر من المتبقي على الفاتورة المختارة.');
      }
      resolvedPurchaseId = purchase.id;
    }

    assertSafeHasFunds(safe, amount);

    const result = db.prepare(`
      INSERT INTO supplier_payments (supplier_id, purchase_id, amount, safe, paid_at, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(supplier.id, resolvedPurchaseId, amount, safe, paidAt, cleanNote);

    return Number(result.lastInsertRowid);
  })();
}

function cancelSupplierPayment({ supplierId, paymentId }) {
  const sId = Number(supplierId);
  const pId = Number(paymentId);

  return db.transaction(() => {
    const payment = db.prepare('SELECT * FROM supplier_payments WHERE id = ? AND supplier_id = ?').get(pId, sId);
    if (!payment) throw domainError('الدفعة مش موجودة.');
    if (payment.cancelled_at) throw domainError('الدفعة دي ملغية بالفعل.');

    db.prepare("UPDATE supplier_payments SET cancelled_at = datetime('now', 'localtime') WHERE id = ?").run(payment.id);
    return payment;
  })();
}

function getSupplierStatement(supplierId) {
  const supplier = getSupplier(supplierId);
  if (!supplier) return null;

  const purchases = db.prepare('SELECT * FROM purchases WHERE supplier_id = ? ORDER BY purchase_date ASC, id ASC').all(supplier.id);
  const returns = db.prepare(`
    SELECT pr.*, p.invoice_no
    FROM purchase_returns pr
    JOIN purchases p ON p.id = pr.purchase_id
    WHERE p.supplier_id = ?
    ORDER BY pr.return_date ASC, pr.id ASC
  `).all(supplier.id);
  const payments = db.prepare(`
    SELECT sp.*, pr.invoice_no AS purchase_invoice_no
    FROM supplier_payments sp
    LEFT JOIN purchases pr ON pr.id = sp.purchase_id
    WHERE sp.supplier_id = ?
    ORDER BY sp.paid_at ASC, sp.id ASC
  `).all(supplier.id);

  const entries = [];

  for (const p of purchases) {
    const paid = p.paid_cash + p.paid_wallet;
    entries.push({
      date: p.purchase_date,
      createdAt: p.created_at,
      sortOrder: 10,
      type: 'فاتورة توريد',
      description: `فاتورة #${p.id}${p.invoice_no ? ` (${p.invoice_no})` : ''}`,
      debit: p.total - paid,
      credit: 0,
      invoiceTotal: p.total,
      invoicePaid: paid,
      href: `/purchases/${p.id}`
    });
  }

  for (const r of returns) {
    entries.push({
      date: r.return_date,
      createdAt: r.created_at,
      sortOrder: 20,
      type: 'مرتجع توريد',
      description: `مرتجع على فاتورة #${r.purchase_id}${r.invoice_no ? ` (${r.invoice_no})` : ''}${r.refund > 0 ? ' (جزء مسترد فلوس)' : ''}`,
      debit: 0,
      credit: r.credit,
      href: `/purchases/${r.purchase_id}`
    });
  }

  for (const pay of payments) {
    if (pay.cancelled_at) continue;
    entries.push({
      date: pay.paid_at,
      createdAt: pay.created_at,
      sortOrder: 30,
      type: 'دفعة سداد',
      description: pay.purchase_id
        ? `سداد فاتورة #${pay.purchase_id}${pay.purchase_invoice_no ? ` (${pay.purchase_invoice_no})` : ''} (${safeLabel(pay.safe)})${pay.note ? ` — ${pay.note}` : ''}`
        : `${supplier.opening_balance > 0 ? 'سداد على الرصيد السابق' : 'دفعة سداد'} (${safeLabel(pay.safe)})${pay.note ? ` — ${pay.note}` : ''}`,
      debit: 0,
      credit: pay.amount,
      href: pay.purchase_id ? `/purchases/${pay.purchase_id}` : null
    });
  }

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });

  let running = supplier.opening_balance;
  const rows = [];

  if (supplier.opening_balance > 0) {
    rows.push({
      date: supplier.created_at.slice(0, 10),
      type: 'رصيد سابق',
      description: 'رصيد افتتاحي مستحق للمورد من الدفتر السابق',
      debit: supplier.opening_balance,
      credit: 0,
      balanceAfter: running,
      href: null
    });
  }

  for (const entry of entries) {
    running = running + entry.debit - entry.credit;
    rows.push({
      ...entry,
      balanceAfter: running
    });
  }

  return {
    supplier,
    balance: getSupplierBalance(supplier.id),
    rows,
    purchases,
    returns,
    payments,
    paymentTargets: getSupplierPaymentTargets(supplier.id)
  };
}

module.exports = {
  getSupplierBalance,
  getSupplierDebtTotal,
  listSuppliers,
  getSupplier,
  getSupplierPaymentTargets,
  createSupplier,
  updateSupplier,
  recordSupplierPayment,
  cancelSupplierPayment,
  getSupplierStatement
};
