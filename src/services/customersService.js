const db = require('../db');
const { normalizeName } = require('../lib/names');
const { normalizePhone, isValidPhone } = require('../lib/phone');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { isValidSafe, getSafeBalance, assertSafeHasFunds, insufficientSafeCancelMessage, safeLabel } = require('./safesService');
const { domainError } = require('./errors');

function getCustomerBalance(customerId) {
  const row = db.prepare(`
    SELECT
      COALESCE((SELECT opening_balance FROM customers WHERE id = ?), 0)
      + COALESCE((SELECT SUM(total - paid_cash - paid_wallet) FROM sales WHERE customer_id = ?), 0)
      - COALESCE((
          SELECT SUM(sr.credit)
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = ?
        ), 0)
      - COALESCE((SELECT SUM(amount) FROM customer_payments WHERE customer_id = ? AND cancelled_at IS NULL), 0) AS balance
  `).get(customerId, customerId, customerId, customerId);

  return row ? row.balance : 0;
}

function getCustomerDebtTotal() {
  return db.prepare('SELECT id FROM customers').all()
    .reduce((sum, customer) => sum + Math.max(getCustomerBalance(customer.id), 0), 0);
}

function listCustomers({ search = '' } = {}) {
  const rows = db.prepare(`
    SELECT c.*,
      c.opening_balance
      + COALESCE((SELECT SUM(total - paid_cash - paid_wallet) FROM sales WHERE customer_id = c.id), 0)
      - COALESCE((
          SELECT SUM(sr.credit)
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = c.id
        ), 0)
      - COALESCE((SELECT SUM(amount) FROM customer_payments WHERE customer_id = c.id AND cancelled_at IS NULL), 0) AS balance,
      (SELECT COUNT(*) FROM sales WHERE customer_id = c.id) AS sales_count
    FROM customers c
    ORDER BY c.name ASC
  `).all();

  const query = normalizeName(search);
  const phoneQuery = normalizePhone(search);

  if (!query && !phoneQuery) return rows;

  return rows.filter((c) => {
    const textMatch = query && normalizeName(`${c.name} ${c.address}`).includes(query);
    const phoneMatch = phoneQuery && c.normalized_phone.includes(phoneQuery);
    return textMatch || phoneMatch;
  });
}

function getCustomer(id) {
  const customerId = Number(id);
  if (!Number.isInteger(customerId)) return null;
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) || null;
}

function validateCustomerInput({ name, phone, address = '', openingBalance = 0, note = '' }) {
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanAddress = String(address || '').trim();
  const cleanNote = String(note || '').trim();

  if (!cleanName) throw domainError('اكتب اسم العميل.');
  if (cleanName.length > 120) throw domainError('اسم العميل طويل جدًا.');
  if (!cleanPhone) throw domainError('اكتب رقم موبايل العميل (إجباري).');
  if (!isValidPhone(cleanPhone)) throw domainError('رقم الموبايل مش صحيح (اكتب 7 إلى 15 رقم).');
  if (cleanAddress.length > 200) throw domainError('العنوان طويل جدًا.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Number.isSafeInteger(openingBalance) || openingBalance < 0) {
    throw domainError('اكتب رصيد سابق صحيح (صفر أو أكبر).');
  }

  const normalizedName = normalizeName(cleanName);
  const normalizedPhone = normalizePhone(cleanPhone);

  return {
    cleanName,
    cleanPhone,
    cleanAddress,
    cleanNote,
    normalizedName,
    normalizedPhone,
    openingBalance
  };
}

function createCustomer({ name, phone, address = '', openingBalance = 0, note = '' }, { returnExistingOnMatch = false } = {}) {
  const v = validateCustomerInput({ name, phone, address, openingBalance, note });

  const byName = db.prepare('SELECT * FROM customers WHERE normalized_name = ?').get(v.normalizedName);
  if (byName) {
    if (returnExistingOnMatch) return { ...byName, existing: true };
    throw domainError('العميل ده متسجل قبل كده بنفس الاسم.');
  }

  const byPhone = db.prepare('SELECT * FROM customers WHERE normalized_phone = ?').get(v.normalizedPhone);
  if (byPhone) {
    if (returnExistingOnMatch) return { ...byPhone, existing: true };
    throw domainError(`رقم الموبايل ده متسجل بالفعل للعميل «${byPhone.name}».`);
  }

  const result = db.prepare(`
    INSERT INTO customers (name, normalized_name, phone, normalized_phone, address, opening_balance, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(v.cleanName, v.normalizedName, v.cleanPhone, v.normalizedPhone, v.cleanAddress, v.openingBalance, v.cleanNote);

  return {
    ...getCustomer(Number(result.lastInsertRowid)),
    existing: false
  };
}

function updateCustomer(id, { name, phone, address = '', openingBalance = 0, note = '' }) {
  const existing = getCustomer(id);
  if (!existing) throw domainError('العميل مش موجود.');

  const v = validateCustomerInput({ name, phone, address, openingBalance, note });

  const byName = db.prepare('SELECT id FROM customers WHERE normalized_name = ? AND id != ?').get(v.normalizedName, existing.id);
  if (byName) throw domainError('فيه عميل تاني متسجل بنفس الاسم.');

  const byPhone = db.prepare('SELECT id, name FROM customers WHERE normalized_phone = ? AND id != ?').get(v.normalizedPhone, existing.id);
  if (byPhone) throw domainError(`رقم الموبايل ده متسجل للعميل «${byPhone.name}».`);

  return db.transaction(() => {
    const currentBalance = getCustomerBalance(existing.id);
    const newBalance = currentBalance - existing.opening_balance + v.openingBalance;
    if (newBalance < 0) {
      throw domainError('مينفعش تعديل الرصيد السابق بالرقم ده لأنه هيخلي حساب العميل بالسالب بعد الدفعات والمرتجعات المسجلة.');
    }

    db.prepare(`
      UPDATE customers
      SET name = ?, normalized_name = ?, phone = ?, normalized_phone = ?, address = ?, opening_balance = ?, note = ?
      WHERE id = ?
    `).run(v.cleanName, v.normalizedName, v.cleanPhone, v.normalizedPhone, v.cleanAddress, v.openingBalance, v.cleanNote, existing.id);

    return getCustomer(existing.id);
  })();
}

function getCustomerPaymentTargets(customerId) {
  const customer = getCustomer(customerId);
  if (!customer) return { openingRemaining: 0, openSales: [] };

  const balance = Math.max(0, getCustomerBalance(customer.id));
  const openingPaidRow = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total
    FROM customer_payments
    WHERE customer_id = ? AND sale_id IS NULL AND cancelled_at IS NULL
  `).get(customer.id);
  const openingPaid = openingPaidRow ? openingPaidRow.total : 0;
  const openingRemaining = Math.min(Math.max(0, customer.opening_balance - openingPaid), balance);

  const sales = db.prepare(`
    SELECT s.*,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.cancelled_at IS NULL) AS later_paid,
      (SELECT COALESCE(SUM(sr.credit), 0) FROM sale_returns sr WHERE sr.sale_id = s.id) AS returned_credit
    FROM sales s
    WHERE s.customer_id = ?
    ORDER BY s.sale_date ASC, s.id ASC
  `).all(customer.id);

  const openSales = sales
    .map((s) => {
      const rawRemaining = Math.max(0, s.total - s.paid_cash - s.paid_wallet - s.later_paid - s.returned_credit);
      const remaining = Math.min(rawRemaining, balance);
      return { ...s, remaining };
    })
    .filter((s) => s.remaining > 0);

  return { openingRemaining, openSales };
}

function recordCustomerPayment({ customerId, saleId = null, forOpeningBalance = false, amount, safe, paidAt, note = '' }) {
  const id = Number(customerId);
  const cleanNote = String(note || '').trim();
  if (!Number.isSafeInteger(amount) || amount <= 0) throw domainError('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidSafe(safe)) throw domainError('اختار الخزنة.');
  if (!isValidDateInput(paidAt)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(paidAt)) throw domainError('تاريخ الدفعة مش ممكن يكون في المستقبل.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');

  const hasSaleId = saleId !== null && saleId !== undefined && String(saleId).trim() !== '';
  const isOpening = Boolean(forOpeningBalance);
  if ((hasSaleId && isOpening) || (!hasSaleId && !isOpening)) {
    throw domainError('اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.');
  }

  let targetSaleId = null;
  if (hasSaleId) {
    targetSaleId = Number(saleId);
    if (!Number.isInteger(targetSaleId) || targetSaleId <= 0) {
      throw domainError('اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.');
    }
  }

  return db.transaction(() => {
    const customer = getCustomer(id);
    if (!customer) throw domainError('العميل مش موجود.');

    const balance = getCustomerBalance(customer.id);
    if (balance <= 0) throw domainError('مفيش متبقي على العميل ده.');
    if (amount > balance) {
      throw domainError('المبلغ أكبر من المتبقي على العميل.');
    }

    let resolvedSaleId = null;
    if (isOpening) {
      const openingPaidRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total
        FROM customer_payments
        WHERE customer_id = ? AND sale_id IS NULL AND cancelled_at IS NULL
      `).get(customer.id);
      const openingPaid = openingPaidRow ? openingPaidRow.total : 0;
      const openingRemaining = Math.max(0, customer.opening_balance - openingPaid);
      if (openingRemaining <= 0) {
        throw domainError('الرصيد السابق للعميل ده مسدد بالكامل بالفعل.');
      }
      if (amount > openingRemaining) {
        throw domainError('المبلغ أكبر من المتبقي على الرصيد السابق.');
      }
    } else {
      const sale = db.prepare(`
        SELECT s.*,
          (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.cancelled_at IS NULL) AS later_paid,
          (SELECT COALESCE(SUM(sr.credit), 0) FROM sale_returns sr WHERE sr.sale_id = s.id) AS returned_credit
        FROM sales s
        WHERE s.id = ? AND s.customer_id = ?
      `).get(targetSaleId, customer.id);
      if (!sale) {
        throw domainError('الفاتورة المختارة مش موجودة أو مش تابعة للعميل ده.');
      }
      const saleRemaining = Math.max(0, sale.total - sale.paid_cash - sale.paid_wallet - sale.later_paid - sale.returned_credit);
      if (saleRemaining <= 0) {
        throw domainError('الفاتورة دي مسددة بالكامل بالفعل.');
      }
      if (amount > saleRemaining) {
        throw domainError('المبلغ أكبر من المتبقي على الفاتورة المختارة.');
      }
      resolvedSaleId = sale.id;
    }

    const result = db.prepare(`
      INSERT INTO customer_payments (customer_id, sale_id, amount, safe, paid_at, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(customer.id, resolvedSaleId, amount, safe, paidAt, cleanNote);

    return Number(result.lastInsertRowid);
  })();
}

function cancelCustomerPayment({ customerId, paymentId }) {
  const cId = Number(customerId);
  const pId = Number(paymentId);

  return db.transaction(() => {
    const payment = db.prepare('SELECT * FROM customer_payments WHERE id = ? AND customer_id = ?').get(pId, cId);
    if (!payment) throw domainError('الدفعة مش موجودة.');
    if (payment.cancelled_at) throw domainError('الدفعة دي ملغية بالفعل.');

    try {
      assertSafeHasFunds(payment.safe, payment.amount);
    } catch (err) {
      const available = getSafeBalance(payment.safe);
      throw domainError(insufficientSafeCancelMessage(payment.safe, available, payment.amount));
    }

    db.prepare("UPDATE customer_payments SET cancelled_at = datetime('now', 'localtime') WHERE id = ?").run(payment.id);
    return payment;
  })();
}

function getCustomerStatement(customerId) {
  const customer = getCustomer(customerId);
  if (!customer) return null;

  const sales = db.prepare('SELECT * FROM sales WHERE customer_id = ? ORDER BY sale_date ASC, id ASC').all(customer.id);
  const returns = db.prepare(`
    SELECT sr.*, s.invoice_no
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    WHERE s.customer_id = ?
    ORDER BY sr.return_date ASC, sr.id ASC
  `).all(customer.id);
  const payments = db.prepare(`
    SELECT cp.*, s.invoice_no AS sale_invoice_no
    FROM customer_payments cp
    LEFT JOIN sales s ON s.id = cp.sale_id
    WHERE cp.customer_id = ?
    ORDER BY cp.paid_at ASC, cp.id ASC
  `).all(customer.id);

  const entries = [];

  for (const s of sales) {
    const paid = s.paid_cash + s.paid_wallet;
    entries.push({
      date: s.sale_date,
      createdAt: s.created_at,
      sortOrder: 10,
      type: 'فاتورة بيع',
      description: `فاتورة ${s.invoice_no} (إجمالي ${s.total === paid ? 'مدفوع بالكامل' : 'آجل/جزئي'})`,
      debit: s.total - paid,
      credit: 0,
      invoiceTotal: s.total,
      invoicePaid: paid,
      href: `/sales/${s.id}`
    });
  }

  for (const r of returns) {
    entries.push({
      date: r.return_date,
      createdAt: r.created_at,
      sortOrder: 20,
      type: 'مرتجع بيع',
      description: `مرتجع على فاتورة ${r.invoice_no}${r.refund > 0 ? ' (جزء مسترد فلوس)' : ''}`,
      debit: 0,
      credit: r.credit,
      href: `/sales/${r.sale_id}`
    });
  }

  for (const p of payments) {
    if (p.cancelled_at) continue;
    const hasSale = Boolean(p.sale_id && p.sale_invoice_no);
    entries.push({
      date: p.paid_at,
      createdAt: p.created_at,
      sortOrder: 30,
      type: 'دفعة سداد',
      description: hasSale
        ? `دفعة سداد فاتورة ${p.sale_invoice_no} (${safeLabel(p.safe)})${p.note ? ` — ${p.note}` : ''}`
        : `${customer.opening_balance > 0 ? 'دفعة على الرصيد السابق' : 'دفعة سداد'} (${safeLabel(p.safe)})${p.note ? ` — ${p.note}` : ''}`,
      debit: 0,
      credit: p.amount,
      href: hasSale ? `/sales/${p.sale_id}` : null
    });
  }

  entries.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });

  let running = customer.opening_balance;
  const rows = [];

  if (customer.opening_balance > 0) {
    rows.push({
      date: customer.created_at.slice(0, 10),
      type: 'رصيد سابق',
      description: 'رصيد افتتاحي من الدفتر السابق',
      debit: customer.opening_balance,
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
    customer,
    balance: getCustomerBalance(customer.id),
    rows,
    sales,
    returns,
    payments,
    paymentTargets: getCustomerPaymentTargets(customer.id)
  };
}

module.exports = {
  getCustomerBalance,
  getCustomerDebtTotal,
  listCustomers,
  getCustomer,
  getCustomerPaymentTargets,
  createCustomer,
  updateCustomer,
  recordCustomerPayment,
  cancelCustomerPayment,
  getCustomerStatement
};
