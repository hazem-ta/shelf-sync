const db = require('../db');
const { normalizeName } = require('../lib/names');
const { normalizePhone } = require('../lib/phone');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { formatStockDisplay } = require('../lib/quantity');
const { getProduct } = require('./productsService');
const { getCustomer } = require('./customersService');
const { domainError } = require('./errors');

function nextInvoiceSerial() {
  const settings = db.prepare('SELECT next_invoice_serial FROM settings WHERE id = 1').get();
  let serial = settings.next_invoice_serial;
  let invoiceNo = String(serial).padStart(4, '0');

  while (db.prepare('SELECT 1 FROM sales WHERE invoice_no = ?').get(invoiceNo)) {
    serial += 1;
    invoiceNo = String(serial).padStart(4, '0');
  }

  db.prepare('UPDATE settings SET next_invoice_serial = ? WHERE id = 1').run(serial + 1);
  return invoiceNo;
}

function listSales({ search = '', status = 'all' } = {}) {
  const rows = db.prepare(`
    SELECT s.*,
      c.name AS customer_name,
      c.phone AS customer_phone,
      (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS items_count,
      (SELECT COALESCE(SUM(sr.credit), 0) FROM sale_returns sr WHERE sr.sale_id = s.id) AS returned_credit,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.cancelled_at IS NULL) AS later_paid,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.safe = 'cash' AND cp.cancelled_at IS NULL) AS later_paid_cash,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.safe = 'wallet' AND cp.cancelled_at IS NULL) AS later_paid_wallet
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY s.id DESC
  `).all();

  const query = normalizeName(search);
  const phoneQuery = normalizePhone(search);

  return rows.filter((row) => {
    const paid = row.paid_cash + row.paid_wallet + row.later_paid;
    // Note: with settlementMode='account', credit can exceed this invoice's remaining; > 0 matches return-form open debt.
    const remaining = row.total - paid - row.returned_credit;
    if (status === 'open' && remaining <= 0) return false;
    if (!query && !phoneQuery) return true;

    const textMatch = query && normalizeName(`${row.invoice_no} ${row.customer_name || 'عميل نقدي'}`).includes(query);
    const phoneMatch = phoneQuery && row.customer_phone && normalizePhone(row.customer_phone).includes(phoneQuery);
    return textMatch || phoneMatch;
  });
}

function getSale(id) {
  const saleId = Number(id);
  if (!Number.isInteger(saleId)) return null;

  return db.prepare(`
    SELECT s.*,
      c.name AS customer_name,
      c.phone AS customer_phone,
      c.address AS customer_address,
      (SELECT COALESCE(SUM(sr.credit), 0) FROM sale_returns sr WHERE sr.sale_id = s.id) AS returned_credit,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.cancelled_at IS NULL) AS later_paid,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.safe = 'cash' AND cp.cancelled_at IS NULL) AS later_paid_cash,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.safe = 'wallet' AND cp.cancelled_at IS NULL) AS later_paid_wallet
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    WHERE s.id = ?
  `).get(saleId) || null;
}

function getSaleItems(saleId) {
  return db.prepare(`
    SELECT si.*,
      COALESCE((
        SELECT SUM(sri.qty)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS returned_qty,
      COALESCE((
        SELECT SUM(sri.line_total)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS returned_line_total
    FROM sale_items si
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `).all(saleId);
}

function createSale({
  customerId = null,
  saleDate,
  lines,
  discount = 0,
  paidCash = 0,
  paidWallet = 0,
  note = ''
}) {
  const cleanNote = String(note || '').trim();
  if (!isValidDateInput(saleDate)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(saleDate)) throw domainError('تاريخ الفاتورة مش ممكن يكون في المستقبل.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');

  let resolvedCustomerId = null;
  if (customerId !== null && customerId !== undefined && String(customerId).trim() !== '') {
    resolvedCustomerId = Number(customerId);
    if (!Number.isInteger(resolvedCustomerId) || !getCustomer(resolvedCustomerId)) {
      throw domainError('العميل المختار مش موجود.');
    }
  }

  if (!Array.isArray(lines) || !lines.length) {
    throw domainError('ضيف منتج واحد على الأقل.');
  }

  if (!Number.isSafeInteger(discount) || discount < 0) {
    throw domainError('اكتب مبلغ الخصم صح.');
  }
  if (!Number.isSafeInteger(paidCash) || paidCash < 0) {
    throw domainError('اكتب المبلغ المدفوع من الكاش صح.');
  }
  if (!Number.isSafeInteger(paidWallet) || paidWallet < 0) {
    throw domainError('اكتب المبلغ المدفوع من المحفظة صح.');
  }

  const preparedLines = [];
  const requestedByProduct = new Map();

  for (const raw of lines) {
    const product = getProduct(raw.productId);
    if (!product) throw domainError('فيه منتج مختار مش موجود.');

    const unitType = raw.unitType === 'major' ? 'major' : 'minor';
    if (unitType === 'major' && !product.major_unit_id) {
      throw domainError(`المنتج "${product.name}" ملوش وحدة كبرى.`);
    }

    const qty = Number(raw.qty);
    if (!Number.isInteger(qty) || qty < 1) {
      throw domainError(`الكمية للمنتج "${product.name}" لازم تكون عدد صحيح 1 على الأقل (مفيش كسور).`);
    }

    const defaultSalePrice = unitType === 'major' ? product.major_sale_price : product.minor_sale_price;
    const unitPrice = raw.unitPrice !== undefined && raw.unitPrice !== null
      ? Number(raw.unitPrice)
      : defaultSalePrice;

    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
      throw domainError(`اكتب سعر بيع صحيح للمنتج "${product.name}".`);
    }

    const unitCost = unitType === 'major' ? product.major_purchase_price : product.minor_purchase_price;
    const unitFactor = unitType === 'major' ? product.major_factor : 1;
    const unitLabel = unitType === 'major' ? product.major_unit_name : product.minor_unit_name;
    const baseQty = qty * unitFactor;
    const lineTotal = qty * unitPrice;

    if (!Number.isSafeInteger(baseQty) || !Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
      throw domainError(`إجمالي السطر للمنتج "${product.name}" غير صحيح.`);
    }

    preparedLines.push({
      productId: product.id,
      productName: product.name,
      companyName: product.company,
      unitType,
      unitLabel,
      unitFactor,
      qty,
      baseQty,
      unitPrice,
      unitCost,
      lineTotal
    });

    requestedByProduct.set(product.id, (requestedByProduct.get(product.id) || 0) + baseQty);
  }

  for (const [productId, needed] of requestedByProduct) {
    const product = getProduct(productId);
    if (needed > product.stock_qty) {
      const availText = formatStockDisplay({
        stockQty: product.stock_qty,
        minorUnitLabel: product.minor_unit_name,
        majorUnitLabel: product.major_unit_name,
        majorFactor: product.major_factor
      });
      throw domainError(`المخزون المتاح من "${product.name}" هو ${availText} فقط، والكمية المطلوبة أكبر من المتاح.`);
    }
  }

  const subtotal = preparedLines.reduce((sum, l) => sum + l.lineTotal, 0);
  if (discount >= subtotal) {
    throw domainError('الخصم لازم يكون أقل من إجمالي الأصناف.');
  }

  const total = subtotal - discount;
  const totalPaid = paidCash + paidWallet;

  if (totalPaid > total) {
    throw domainError('إجمالي المدفوع (كاش + محفظة) أكبر من صافي الفاتورة.');
  }
  if (totalPaid < total && !resolvedCustomerId) {
    throw domainError('اختار عميل مسجل لأن الفاتورة فيها متبقي (آجل). البيع بدون عميل متاح للدفع الكامل فقط.');
  }

  return db.transaction(() => {
    if (resolvedCustomerId && !getCustomer(resolvedCustomerId)) {
      throw domainError('العميل مش موجود.');
    }

    const invoiceNo = nextInvoiceSerial();
    const result = db.prepare(`
      INSERT INTO sales (
        customer_id, invoice_no, sale_date,
        subtotal, discount, total,
        paid_cash, paid_wallet, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      resolvedCustomerId,
      invoiceNo,
      saleDate,
      subtotal,
      discount,
      total,
      paidCash,
      paidWallet,
      cleanNote
    );

    const saleId = Number(result.lastInsertRowid);
    const decrementStock = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty - ?
      WHERE id = ? AND stock_qty >= ?
    `);
    const insertItem = db.prepare(`
      INSERT INTO sale_items (
        sale_id, product_id, product_name, company_name,
        unit_type, unit_label, unit_factor,
        qty, base_qty, unit_price, unit_cost, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const line of preparedLines) {
      const stockRes = decrementStock.run(line.baseQty, line.productId, line.baseQty);
      if (stockRes.changes !== 1) {
        throw domainError(`المخزون المتاح من "${line.productName}" أقل من الكمية المطلوبة.`);
      }

      insertItem.run(
        saleId,
        line.productId,
        line.productName,
        line.companyName,
        line.unitType,
        line.unitLabel,
        line.unitFactor,
        line.qty,
        line.baseQty,
        line.unitPrice,
        line.unitCost,
        line.lineTotal
      );
    }

    return { saleId, invoiceNo };
  })();
}

function listRecentSales(limit = 6) {
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 6));
  return db.prepare(`
    SELECT s.id, s.invoice_no, s.sale_date, s.customer_id, s.total, s.paid_cash, s.paid_wallet,
      c.name AS customer_name,
      (SELECT COALESCE(SUM(sr.credit), 0) FROM sale_returns sr WHERE sr.sale_id = s.id) AS returned_credit,
      (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.sale_id = s.id AND cp.cancelled_at IS NULL) AS later_paid
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY s.id DESC
    LIMIT ?
  `).all(safeLimit);
}

function listSalePayments(saleId) {
  const id = Number(saleId);
  if (!Number.isInteger(id)) return [];
  return db.prepare(`
    SELECT *
    FROM customer_payments
    WHERE sale_id = ?
    ORDER BY paid_at DESC, id DESC
  `).all(id);
}

module.exports = {
  listSales,
  listRecentSales,
  getSale,
  getSaleItems,
  listSalePayments,
  createSale
};
