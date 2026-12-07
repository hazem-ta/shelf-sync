const db = require('../db');
const { normalizeName } = require('../lib/names');
const { isValidDateInput, isFutureDate } = require('../lib/date');
const { getProduct } = require('./productsService');
const { getSupplier } = require('./suppliersService');
const { assertSafeHasFunds } = require('./safesService');
const { domainError } = require('./errors');

function listPurchases({ search = '', status = 'all' } = {}) {
  const rows = db.prepare(`
    SELECT p.*,
      s.name AS supplier_name,
      s.company AS supplier_company,
      s.phone AS supplier_phone,
      (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS items_count,
      (SELECT COALESCE(SUM(pr.total), 0) FROM purchase_returns pr WHERE pr.purchase_id = p.id) AS returned_total
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY p.id DESC
  `).all();

  const query = normalizeName(search);

  return rows.filter((row) => {
    const paid = row.paid_cash + row.paid_wallet;
    const remaining = row.total - paid;
    if (status === 'open' && remaining <= 0) return false;
    if (!query) return true;

    const haystack = normalizeName(`#${row.id} ${row.invoice_no} ${row.supplier_name} ${row.supplier_company} ${row.supplier_phone}`);
    return haystack.includes(query);
  });
}

function getPurchase(id) {
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId)) return null;

  return db.prepare(`
    SELECT p.*, s.name AS supplier_name, s.company AS supplier_company, s.phone AS supplier_phone
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId) || null;
}

function getPurchaseItems(purchaseId) {
  return db.prepare(`
    SELECT pi.*,
      pr.stock_qty AS current_stock_qty,
      pr.minor_sale_price,
      pr.major_sale_price,
      COALESCE((
        SELECT SUM(pri.qty)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0) AS returned_qty,
      COALESCE((
        SELECT SUM(pri.line_total)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0) AS returned_line_total
    FROM purchase_items pi
    JOIN products pr ON pr.id = pi.product_id
    WHERE pi.purchase_id = ?
    ORDER BY pi.id ASC
  `).all(purchaseId);
}

function createPurchase({
  supplierId,
  invoiceNo = '',
  purchaseDate,
  lines,
  discount = 0,
  paidCash = 0,
  paidWallet = 0,
  note = ''
}) {
  const cleanInvoiceNo = String(invoiceNo || '').trim();
  const cleanNote = String(note || '').trim();

  if (!isValidDateInput(purchaseDate)) throw domainError('اختار تاريخ صحيح.');
  if (isFutureDate(purchaseDate)) throw domainError('تاريخ الفاتورة مش ممكن يكون في المستقبل.');
  if (cleanInvoiceNo.length > 60) throw domainError('رقم فاتورة المورد طويل جدًا.');
  if (cleanNote.length > 300) throw domainError('الملاحظة طويلة جدًا.');

  const sId = Number(supplierId);
  if (!Number.isInteger(sId) || !getSupplier(sId)) throw domainError('اختار المورد.');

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

    const unitPrice = Number(raw.unitPrice);
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
      throw domainError(`اكتب سعر شراء صحيح للمنتج "${product.name}".`);
    }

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
      lineTotal
    });
  }

  const subtotal = preparedLines.reduce((sum, l) => sum + l.lineTotal, 0);
  if (discount >= subtotal) {
    throw domainError('الخصم لازم يكون أقل من إجمالي الأصناف.');
  }

  const total = subtotal - discount;
  if (paidCash + paidWallet > total) {
    throw domainError('إجمالي المدفوع (كاش + محفظة) أكبر من صافي الفاتورة.');
  }

  return db.transaction(() => {
    const supplier = getSupplier(sId);
    if (!supplier) throw domainError('المورد مش موجود.');

    if (paidCash > 0) assertSafeHasFunds('cash', paidCash);
    if (paidWallet > 0) assertSafeHasFunds('wallet', paidWallet);

    const result = db.prepare(`
      INSERT INTO purchases (
        supplier_id, invoice_no, purchase_date,
        subtotal, discount, total,
        paid_cash, paid_wallet, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      supplier.id,
      cleanInvoiceNo,
      purchaseDate,
      subtotal,
      discount,
      total,
      paidCash,
      paidWallet,
      cleanNote
    );

    const purchaseId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO purchase_items (
        purchase_id, product_id, product_name, company_name,
        unit_type, unit_label, unit_factor,
        qty, base_qty, unit_price, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateStockAndCost = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty + ?,
          minor_purchase_price = ?,
          major_purchase_price = ?
      WHERE id = ?
    `);

    const priceWarnings = [];

    for (const line of preparedLines) {
      const currentProduct = getProduct(line.productId);
      if (!currentProduct) throw domainError('فيه منتج مش موجود.');

      insertItem.run(
        purchaseId,
        line.productId,
        line.productName,
        line.companyName,
        line.unitType,
        line.unitLabel,
        line.unitFactor,
        line.qty,
        line.baseQty,
        line.unitPrice,
        line.lineTotal
      );

      let newMinorPurchase = currentProduct.minor_purchase_price;
      let newMajorPurchase = currentProduct.major_purchase_price;

      if (line.unitType === 'minor') {
        newMinorPurchase = line.unitPrice;
        if (currentProduct.major_unit_id) {
          newMajorPurchase = line.unitPrice * currentProduct.major_factor;
        }
      } else {
        newMajorPurchase = line.unitPrice;
        newMinorPurchase = Math.max(1, Math.round(line.unitPrice / currentProduct.major_factor));
      }

      updateStockAndCost.run(line.baseQty, newMinorPurchase, newMajorPurchase, currentProduct.id);

      if (
        newMinorPurchase >= currentProduct.minor_sale_price
        || (currentProduct.major_unit_id && newMajorPurchase >= currentProduct.major_sale_price)
      ) {
        priceWarnings.push({
          productId: currentProduct.id,
          productName: currentProduct.name,
          newPurchasePrice: line.unitPrice,
          unitLabel: line.unitLabel,
          currentSalePrice: line.unitType === 'major' ? currentProduct.major_sale_price : currentProduct.minor_sale_price
        });
      }
    }

    return { purchaseId, priceWarnings };
  })();
}

module.exports = {
  listPurchases,
  getPurchase,
  getPurchaseItems,
  createPurchase
};
