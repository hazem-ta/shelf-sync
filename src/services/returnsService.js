const db = require('../db');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { getSale, getSaleItems } = require('./salesService');
const { getPurchase, getPurchaseItems } = require('./purchasesService');
const { getCustomerBalance } = require('./customersService');
const { getSupplierBalance } = require('./suppliersService');
const { isValidSafe, assertSafeHasFunds } = require('./safesService');
const { domainError } = require('./errors');

function defaultInvoiceRefundSafe(invoice) {
  if (invoice.paid_wallet > invoice.paid_cash) return 'wallet';
  return 'cash';
}

function getReturnedInvoiceTotals(tableName, fkColumn, invoiceId) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(total), 0) AS total,
           COALESCE(SUM(credit), 0) AS credit
    FROM ${tableName}
    WHERE ${fkColumn} = ?
  `).get(invoiceId);
  return {
    returnedTotal: row ? row.total : 0,
    priorCredits: row ? row.credit : 0
  };
}

function computeReturnLineTotal(item, qty) {
  const remainingQty = item.qty - item.returned_qty;
  const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);
  if (qty === remainingQty) return remainingTotal;
  return Math.min(qty * item.unit_price, remainingTotal);
}

function computeInvoiceNetReturn(invoice, items, requestedLines, grossTotal, returnedTotal) {
  const remainingInvoiceTotal = Math.max(0, invoice.total - returnedTotal);
  if (invoice.discount <= 0) {
    return Math.min(grossTotal, remainingInvoiceTotal);
  }

  const allRemainingReturned = items.every((item) => {
    const remainingQty = item.qty - item.returned_qty;
    if (remainingQty === 0) return true;
    const req = requestedLines.find((l) => l.item.id === item.id);
    return req && req.qty === remainingQty;
  });

  if (allRemainingReturned) {
    return remainingInvoiceTotal;
  }

  const proportional = Math.round((grossTotal * invoice.total) / invoice.subtotal);
  return Math.min(proportional, remainingInvoiceTotal);
}

function computeReturnSettlement({
  hasParty,
  partyBalance,
  invoiceTotal,
  invoicePaid,
  priorCredits,
  netReturn,
  settlementMode
}) {
  if (!hasParty) {
    return { credit: 0, refund: netReturn };
  }

  const openPartyDebt = Math.max(0, partyBalance);
  const invoiceInitialDebt = Math.max(0, invoiceTotal - invoicePaid);
  const invoiceOpenDebt = Math.min(Math.max(0, invoiceInitialDebt - priorCredits), openPartyDebt);

  const credit = settlementMode === 'account'
    ? Math.min(netReturn, openPartyDebt)
    : Math.min(netReturn, invoiceOpenDebt);

  return {
    credit,
    refund: netReturn - credit
  };
}

function getSaleReturnContext(saleId) {
  const sale = getSale(saleId);
  if (!sale) return null;

  const items = getSaleItems(sale.id);
  const { returnedTotal, priorCredits } = getReturnedInvoiceTotals('sale_returns', 'sale_id', sale.id);
  const partyBalance = sale.customer_id ? getCustomerBalance(sale.customer_id) : 0;
  const invoiceInitialDebt = Math.max(0, sale.total - (sale.paid_cash + sale.paid_wallet));
  const invoiceOpenDebt = Math.min(
    Math.max(0, invoiceInitialDebt - priorCredits),
    Math.max(0, partyBalance)
  );

  return {
    sale,
    items,
    remainingItems: items.filter((item) => item.qty > item.returned_qty),
    returnedTotal,
    remainingSaleTotal: Math.max(0, sale.total - returnedTotal),
    priorCredits,
    partyBalance,
    invoiceOpenDebt,
    hasOlderAccountDebt: Boolean(sale.customer_id && partyBalance > invoiceOpenDebt),
    defaultSafe: defaultInvoiceRefundSafe(sale)
  };
}

function getPurchaseReturnContext(purchaseId) {
  const purchase = getPurchase(purchaseId);
  if (!purchase) return null;

  const items = getPurchaseItems(purchase.id);
  const { returnedTotal, priorCredits } = getReturnedInvoiceTotals('purchase_returns', 'purchase_id', purchase.id);
  const partyBalance = getSupplierBalance(purchase.supplier_id);
  const invoiceInitialDebt = Math.max(0, purchase.total - (purchase.paid_cash + purchase.paid_wallet));
  const invoiceOpenDebt = Math.min(
    Math.max(0, invoiceInitialDebt - priorCredits),
    Math.max(0, partyBalance)
  );

  return {
    purchase,
    items,
    remainingItems: items.filter((item) => item.qty > item.returned_qty && item.current_stock_qty >= item.unit_factor),
    returnedTotal,
    remainingPurchaseTotal: Math.max(0, purchase.total - returnedTotal),
    priorCredits,
    partyBalance,
    invoiceOpenDebt,
    hasOlderAccountDebt: partyBalance > invoiceOpenDebt,
    defaultSafe: defaultInvoiceRefundSafe(purchase)
  };
}

function createSaleReturn({
  saleId,
  returnDate,
  lines,
  settlementMode = 'invoice',
  refundSafe = null,
  note = ''
}) {
  const cleanNote = String(note || '').trim();
  const mode = settlementMode === 'account' ? 'account' : 'invoice';

  if (!isValidDateInput(returnDate)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(returnDate)) throw domainError('تاريخ المرتجع مش ممكن يكون في المستقبل.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Array.isArray(lines) || !lines.length) throw domainError('اختار كمية مرتجعة لمنتج واحد على الأقل.');

  return db.transaction(() => {
    const sale = getSale(saleId);
    if (!sale) throw domainError('فاتورة البيع مش موجودة.');

    const items = getSaleItems(sale.id);
    const computedLines = [];

    for (const req of lines) {
      const item = items.find((i) => i.id === Number(req.saleItemId));
      if (!item) throw domainError('فيه صنف مش موجود في الفاتورة دي.');

      const qty = Number(req.qty);
      const remaining = item.qty - item.returned_qty;
      if (!Number.isInteger(qty) || qty < 1) {
        throw domainError(`الكمية المرتجعة للمنتج "${item.product_name}" لازم تكون عدد صحيح 1 على الأقل.`);
      }
      if (qty > remaining) {
        throw domainError(`الكمية المرتجعة من "${item.product_name}" أكبر من المتبقي في الفاتورة (${remaining} ${item.unit_label}).`);
      }

      const lineTotal = computeReturnLineTotal(item, qty);
      if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
        throw domainError(`إجمالي المرتجع للمنتج "${item.product_name}" غير صحيح.`);
      }

      computedLines.push({
        item,
        qty,
        baseQty: qty * item.unit_factor,
        lineTotal
      });
    }

    const grossTotal = computedLines.reduce((sum, l) => sum + l.lineTotal, 0);
    const { returnedTotal, priorCredits } = getReturnedInvoiceTotals('sale_returns', 'sale_id', sale.id);
    const total = computeInvoiceNetReturn(sale, items, computedLines, grossTotal, returnedTotal);

    if (total <= 0) {
      throw domainError('مبلغ المرتجع الصافي صفر بعد الخصم.');
    }

    const partyBalance = sale.customer_id ? getCustomerBalance(sale.customer_id) : 0;
    const { credit, refund } = computeReturnSettlement({
      hasParty: Boolean(sale.customer_id),
      partyBalance,
      invoiceTotal: sale.total,
      invoicePaid: sale.paid_cash + sale.paid_wallet,
      priorCredits,
      netReturn: total,
      settlementMode: sale.customer_id ? mode : 'invoice'
    });

    let resolvedSafe = null;
    if (refund > 0) {
      resolvedSafe = refundSafe || defaultInvoiceRefundSafe(sale);
      if (!isValidSafe(resolvedSafe)) throw domainError('اختار الخزنة اللي هيرجع منها المبلغ.');
      assertSafeHasFunds(resolvedSafe, refund);
    }

    const result = db.prepare(`
      INSERT INTO sale_returns (
        sale_id, return_date, gross_total, total,
        credit, refund, refund_safe, settlement_mode, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sale.id,
      returnDate,
      grossTotal,
      total,
      credit,
      refund,
      resolvedSafe,
      sale.customer_id ? mode : 'invoice',
      cleanNote
    );

    const returnId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO sale_return_items (
        return_id, sale_item_id, product_id, product_name,
        unit_label, unit_factor, qty, base_qty,
        unit_price, unit_cost, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateStock = db.prepare('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ?');

    for (const line of computedLines) {
      insertItem.run(
        returnId,
        line.item.id,
        line.item.product_id,
        line.item.product_name,
        line.item.unit_label,
        line.item.unit_factor,
        line.qty,
        line.baseQty,
        line.item.unit_price,
        line.item.unit_cost,
        line.lineTotal
      );
      updateStock.run(line.baseQty, line.item.product_id);
    }

    return { returnId, total, credit, refund, refundSafe: resolvedSafe };
  })();
}

function createPurchaseReturn({
  purchaseId,
  returnDate,
  lines,
  settlementMode = 'invoice',
  refundSafe = null,
  note = ''
}) {
  const cleanNote = String(note || '').trim();
  const mode = settlementMode === 'account' ? 'account' : 'invoice';

  if (!isValidDateInput(returnDate)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(returnDate)) throw domainError('تاريخ المرتجع مش ممكن يكون في المستقبل.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');
  if (!Array.isArray(lines) || !lines.length) throw domainError('اختار كمية مرتجعة لمنتج واحد على الأقل.');

  return db.transaction(() => {
    const purchase = getPurchase(purchaseId);
    if (!purchase) throw domainError('فاتورة التوريد مش موجودة.');

    const items = getPurchaseItems(purchase.id);
    const computedLines = [];

    for (const req of lines) {
      const item = items.find((i) => i.id === Number(req.purchaseItemId));
      if (!item) throw domainError('فيه صنف مش موجود في الفاتورة دي.');

      const qty = Number(req.qty);
      const remaining = item.qty - item.returned_qty;
      if (!Number.isInteger(qty) || qty < 1) {
        throw domainError(`الكمية المرتجعة للمنتج "${item.product_name}" لازم تكون عدد صحيح 1 على الأقل.`);
      }
      if (qty > remaining) {
        throw domainError(`الكمية المرتجعة من "${item.product_name}" أكبر من المتبقي في الفاتورة (${remaining} ${item.unit_label}).`);
      }

      const baseQty = qty * item.unit_factor;
      const lineTotal = computeReturnLineTotal(item, qty);
      if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
        throw domainError(`إجمالي المرتجع للمنتج "${item.product_name}" غير صحيح.`);
      }

      computedLines.push({
        item,
        qty,
        baseQty,
        lineTotal
      });
    }

    const grossTotal = computedLines.reduce((sum, l) => sum + l.lineTotal, 0);
    const { returnedTotal, priorCredits } = getReturnedInvoiceTotals('purchase_returns', 'purchase_id', purchase.id);
    const total = computeInvoiceNetReturn(purchase, items, computedLines, grossTotal, returnedTotal);

    if (total <= 0) {
      throw domainError('مبلغ المرتجع الصافي صفر بعد الخصم.');
    }

    const partyBalance = getSupplierBalance(purchase.supplier_id);
    const { credit, refund } = computeReturnSettlement({
      hasParty: true,
      partyBalance,
      invoiceTotal: purchase.total,
      invoicePaid: purchase.paid_cash + purchase.paid_wallet,
      priorCredits,
      netReturn: total,
      settlementMode: mode
    });

    let resolvedSafe = null;
    if (refund > 0) {
      resolvedSafe = refundSafe || defaultInvoiceRefundSafe(purchase);
      if (!isValidSafe(resolvedSafe)) throw domainError('اختار الخزنة اللي هيدخل فيها المبلغ المسترد.');
    }

    const result = db.prepare(`
      INSERT INTO purchase_returns (
        purchase_id, return_date, gross_total, total,
        credit, refund, refund_safe, settlement_mode, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      purchase.id,
      returnDate,
      grossTotal,
      total,
      credit,
      refund,
      resolvedSafe,
      mode,
      cleanNote
    );

    const returnId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO purchase_return_items (
        return_id, purchase_item_id, product_id, product_name,
        unit_label, unit_factor, qty, base_qty, unit_price, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const decrementStock = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty - ?
      WHERE id = ? AND stock_qty >= ?
    `);

    for (const line of computedLines) {
      const stockRes = decrementStock.run(line.baseQty, line.item.product_id, line.baseQty);
      if (stockRes.changes !== 1) {
        throw domainError(`المخزون الحالي من "${line.item.product_name}" أقل من الكمية اللي عايز ترجعها للمورد.`);
      }

      insertItem.run(
        returnId,
        line.item.id,
        line.item.product_id,
        line.item.product_name,
        line.item.unit_label,
        line.item.unit_factor,
        line.qty,
        line.baseQty,
        line.item.unit_price,
        line.lineTotal
      );
    }

    return { returnId, total, credit, refund, refundSafe: resolvedSafe };
  })();
}

function listSaleReturns() {
  return db.prepare(`
    SELECT sr.*, s.invoice_no, s.sale_date, c.name AS customer_name
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY sr.id DESC
  `).all();
}

function listPurchaseReturns() {
  return db.prepare(`
    SELECT pr.*, p.invoice_no, p.purchase_date, sp.name AS supplier_name
    FROM purchase_returns pr
    JOIN purchases p ON p.id = pr.purchase_id
    JOIN suppliers sp ON sp.id = p.supplier_id
    ORDER BY pr.id DESC
  `).all();
}

module.exports = {
  getSaleReturnContext,
  getPurchaseReturnContext,
  createSaleReturn,
  createPurchaseReturn,
  listSaleReturns,
  listPurchaseReturns
};
