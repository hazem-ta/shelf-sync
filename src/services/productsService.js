const db = require('../db');
const { normalizeName } = require('../lib/names');
const { formatStockDisplay } = require('../lib/quantity');
const { domainError } = require('./errors');

const BASE_SELECT = `
  SELECT p.*,
    mu.name AS minor_unit_name,
    ju.name AS major_unit_name,
    sp.name AS main_supplier_name,
    sp.phone AS main_supplier_phone,
    sp.company AS main_supplier_company
  FROM products p
  JOIN units mu ON mu.id = p.minor_unit_id
  LEFT JOIN units ju ON ju.id = p.major_unit_id
  LEFT JOIN suppliers sp ON sp.id = p.main_supplier_id
`;

function enrichProduct(row) {
  if (!row) return null;
  return {
    ...row,
    is_low_stock: row.stock_qty <= row.low_stock_threshold,
    stock_display: formatStockDisplay({
      stockQty: row.stock_qty,
      minorUnitLabel: row.minor_unit_name,
      majorUnitLabel: row.major_unit_name || '',
      majorFactor: row.major_factor
    })
  };
}

function getProduct(id) {
  const productId = Number(id);
  if (!Number.isInteger(productId)) return null;
  return enrichProduct(db.prepare(`${BASE_SELECT} WHERE p.id = ?`).get(productId));
}

function listProducts({ search = '', filter = 'all', supplierId = null } = {}) {
  const rows = db.prepare(`${BASE_SELECT} ORDER BY p.id DESC`).all().map(enrichProduct);
  const query = normalizeName(search);

  return rows.filter((product) => {
    if (filter === 'low' && !product.is_low_stock) return false;
    if (supplierId && product.main_supplier_id !== Number(supplierId)) return false;
    if (!query) return true;

    const haystack = normalizeName(
      `${product.name} ${product.company} ${product.main_supplier_name || ''} ${product.minor_unit_name} ${product.major_unit_name || ''}`
    );
    return haystack.includes(query);
  });
}

function listLowStockProducts() {
  return db.prepare(`
    ${BASE_SELECT}
    WHERE p.is_active = 1 AND p.stock_qty <= p.low_stock_threshold
    ORDER BY p.stock_qty ASC, p.name ASC
  `).all().map(enrichProduct);
}

function getLowStockCount() {
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM products
    WHERE is_active = 1 AND stock_qty <= low_stock_threshold
  `).get();
  return row ? row.count : 0;
}

function findDuplicateProduct(name, company, excludeId = null) {
  const targetName = normalizeName(name);
  const targetCompany = normalizeName(company);
  return db.prepare('SELECT id, name, company FROM products').all()
    .find((p) => (
      p.id !== excludeId
      && normalizeName(p.name) === targetName
      && normalizeName(p.company) === targetCompany
    )) || null;
}

function validateCommonProductFields({ name, company, mainSupplierId, lowStockThreshold }) {
  const cleanName = String(name || '').trim();
  const cleanCompany = String(company || '').trim();

  if (!cleanName) throw domainError('اكتب اسم المنتج.');
  if (cleanName.length > 120) throw domainError('اسم المنتج طويل جدًا.');
  if (cleanCompany.length > 120) throw domainError('اسم الشركة طويل جدًا.');

  let supplierId = null;
  if (mainSupplierId !== undefined && mainSupplierId !== null && String(mainSupplierId).trim() !== '') {
    supplierId = Number(mainSupplierId);
    const supplier = Number.isInteger(supplierId)
      ? db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId)
      : null;
    if (!supplier) throw domainError('المورد الرئيسي المختار مش موجود.');
  }

  const threshold = lowStockThreshold === undefined || lowStockThreshold === null || lowStockThreshold === ''
    ? 5
    : Number(lowStockThreshold);
  if (!Number.isInteger(threshold) || threshold < 0) {
    throw domainError('حد تنبيه نقص المخزون لازم يكون رقم صحيح أكبر من أو يساوي صفر.');
  }

  return { cleanName, cleanCompany, supplierId, threshold };
}

function createProduct({
  name,
  company = '',
  mainSupplierId = null,
  minorUnitId,
  minorPurchasePrice,
  minorSalePrice,
  majorUnitId = null,
  majorFactor = null,
  majorPurchasePrice = null,
  majorSalePrice = null,
  lowStockThreshold = 5
}) {
  const { cleanName, cleanCompany, supplierId, threshold } = validateCommonProductFields({
    name,
    company,
    mainSupplierId,
    lowStockThreshold
  });

  if (findDuplicateProduct(cleanName, cleanCompany)) {
    throw domainError('المنتج ده موجود بالفعل بنفس الاسم والشركة.');
  }

  const minorId = Number(minorUnitId);
  const minorUnit = Number.isInteger(minorId)
    ? db.prepare('SELECT id FROM units WHERE id = ?').get(minorId)
    : null;
  if (!minorUnit) throw domainError('اختار وحدة القياس الصغرى.');

  if (!Number.isSafeInteger(minorPurchasePrice) || minorPurchasePrice <= 0) {
    throw domainError('اكتب سعر شراء صحيح للوحدة الصغرى أكبر من صفر.');
  }
  if (!Number.isSafeInteger(minorSalePrice) || minorSalePrice <= 0) {
    throw domainError('اكتب سعر بيع صحيح للوحدة الصغرى أكبر من صفر.');
  }

  let resolvedMajorId = null;
  let resolvedFactor = null;
  let resolvedMajorPurchase = null;
  let resolvedMajorSale = null;

  const hasMajorInput = majorUnitId !== undefined && majorUnitId !== null && String(majorUnitId).trim() !== '';
  if (hasMajorInput) {
    resolvedMajorId = Number(majorUnitId);
    const majorUnit = Number.isInteger(resolvedMajorId)
      ? db.prepare('SELECT id FROM units WHERE id = ?').get(resolvedMajorId)
      : null;
    if (!majorUnit) throw domainError('اختار وحدة القياس الكبرى.');
    if (resolvedMajorId === minorId) throw domainError('الوحدة الكبرى لازم تكون مختلفة عن الوحدة الصغرى.');

    resolvedFactor = Number(majorFactor);
    if (!Number.isInteger(resolvedFactor) || resolvedFactor < 2) {
      throw domainError('معامل التحويل (العدد جوه الوحدة الكبرى) لازم يكون رقم صحيح 2 على الأقل.');
    }

    resolvedMajorPurchase = (majorPurchasePrice !== null && majorPurchasePrice !== undefined)
      ? majorPurchasePrice
      : minorPurchasePrice * resolvedFactor;
    resolvedMajorSale = (majorSalePrice !== null && majorSalePrice !== undefined)
      ? majorSalePrice
      : minorSalePrice * resolvedFactor;

    if (!Number.isSafeInteger(resolvedMajorPurchase) || resolvedMajorPurchase <= 0) {
      throw domainError('اكتب سعر شراء صحيح للوحدة الكبرى أكبر من صفر.');
    }
    if (!Number.isSafeInteger(resolvedMajorSale) || resolvedMajorSale <= 0) {
      throw domainError('اكتب سعر بيع صحيح للوحدة الكبرى أكبر من صفر.');
    }
  }

  const result = db.prepare(`
    INSERT INTO products (
      name, company, main_supplier_id,
      minor_unit_id, major_unit_id, major_factor,
      minor_purchase_price, minor_sale_price,
      major_purchase_price, major_sale_price,
      stock_qty, opening_qty, low_stock_threshold
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
  `).run(
    cleanName,
    cleanCompany,
    supplierId,
    minorId,
    resolvedMajorId,
    resolvedFactor,
    minorPurchasePrice,
    minorSalePrice,
    resolvedMajorPurchase,
    resolvedMajorSale,
    threshold
  );

  return getProduct(Number(result.lastInsertRowid));
}

function updateProduct(id, {
  name,
  company = '',
  mainSupplierId = null,
  minorPurchasePrice,
  minorSalePrice,
  majorPurchasePrice = null,
  majorSalePrice = null,
  lowStockThreshold = 5
}) {
  const existing = getProduct(id);
  if (!existing) throw domainError('المنتج مش موجود.');

  const { cleanName, cleanCompany, supplierId, threshold } = validateCommonProductFields({
    name,
    company,
    mainSupplierId,
    lowStockThreshold
  });

  if (findDuplicateProduct(cleanName, cleanCompany, existing.id)) {
    throw domainError('فيه منتج تاني بنفس الاسم والشركة.');
  }

  if (!Number.isSafeInteger(minorPurchasePrice) || minorPurchasePrice <= 0) {
    throw domainError('اكتب سعر شراء صحيح للوحدة الصغرى أكبر من صفر.');
  }
  if (!Number.isSafeInteger(minorSalePrice) || minorSalePrice <= 0) {
    throw domainError('اكتب سعر بيع صحيح للوحدة الصغرى أكبر من صفر.');
  }

  let resolvedMajorPurchase = null;
  let resolvedMajorSale = null;

  if (existing.major_unit_id) {
    resolvedMajorPurchase = (majorPurchasePrice !== null && majorPurchasePrice !== undefined)
      ? majorPurchasePrice
      : minorPurchasePrice * existing.major_factor;
    resolvedMajorSale = (majorSalePrice !== null && majorSalePrice !== undefined)
      ? majorSalePrice
      : minorSalePrice * existing.major_factor;

    if (!Number.isSafeInteger(resolvedMajorPurchase) || resolvedMajorPurchase <= 0) {
      throw domainError('اكتب سعر شراء صحيح للوحدة الكبرى أكبر من صفر.');
    }
    if (!Number.isSafeInteger(resolvedMajorSale) || resolvedMajorSale <= 0) {
      throw domainError('اكتب سعر بيع صحيح للوحدة الكبرى أكبر من صفر.');
    }
  }

  db.prepare(`
    UPDATE products
    SET name = ?,
        company = ?,
        main_supplier_id = ?,
        minor_purchase_price = ?,
        minor_sale_price = ?,
        major_purchase_price = ?,
        major_sale_price = ?,
        low_stock_threshold = ?
    WHERE id = ?
  `).run(
    cleanName,
    cleanCompany,
    supplierId,
    minorPurchasePrice,
    minorSalePrice,
    resolvedMajorPurchase,
    resolvedMajorSale,
    threshold,
    existing.id
  );

  return getProduct(existing.id);
}

function defineMajorUnit(productId, {
  majorUnitId,
  majorFactor,
  majorPurchasePrice = null,
  majorSalePrice = null
}) {
  return db.transaction(() => {
    const product = getProduct(productId);
    if (!product) throw domainError('المنتج مش موجود.');
    if (product.major_unit_id) {
      throw domainError('المنتج ده متعرف له وحدة كبرى بالفعل.');
    }

    const resolvedMajorId = Number(majorUnitId);
    const unit = Number.isInteger(resolvedMajorId)
      ? db.prepare('SELECT * FROM units WHERE id = ?').get(resolvedMajorId)
      : null;
    if (!unit) throw domainError('اختار الوحدة الكبرى.');
    if (resolvedMajorId === product.minor_unit_id) {
      throw domainError('الوحدة الكبرى لازم تكون مختلفة عن الوحدة الصغرى.');
    }

    const factor = Number(majorFactor);
    if (!Number.isInteger(factor) || factor < 2) {
      throw domainError('العدد داخل الوحدة الكبرى لازم يكون رقم صحيح 2 على الأقل.');
    }

    const purchasePrice = (majorPurchasePrice !== null && majorPurchasePrice !== undefined)
      ? majorPurchasePrice
      : product.minor_purchase_price * factor;
    const salePrice = (majorSalePrice !== null && majorSalePrice !== undefined)
      ? majorSalePrice
      : product.minor_sale_price * factor;

    if (!Number.isSafeInteger(purchasePrice) || purchasePrice <= 0) {
      throw domainError('اكتب سعر شراء صحيح للوحدة الكبرى أكبر من صفر.');
    }
    if (!Number.isSafeInteger(salePrice) || salePrice <= 0) {
      throw domainError('اكتب سعر بيع صحيح للوحدة الكبرى أكبر من صفر.');
    }

    db.prepare(`
      UPDATE products
      SET major_unit_id = ?,
          major_factor = ?,
          major_purchase_price = ?,
          major_sale_price = ?
      WHERE id = ? AND major_unit_id IS NULL
    `).run(resolvedMajorId, factor, purchasePrice, salePrice, product.id);

    return getProduct(product.id);
  })();
}

function applyOpeningStock(entries) {
  if (!Array.isArray(entries) || !entries.length) {
    throw domainError('اكتب كمية افتتاحية لمنتج واحد على الأقل.');
  }

  return db.transaction(() => {
    const settings = db.prepare('SELECT opening_stock_done FROM settings WHERE id = 1').get();
    if (settings.opening_stock_done) {
      throw domainError('الأرصدة الافتتاحية اتسجلت قبل كده ومش مسموح تتعدل تاني.');
    }

    let anyPositive = false;
    const updates = [];

    for (const entry of entries) {
      const product = getProduct(entry.productId);
      if (!product) throw domainError('فيه منتج مش موجود.');

      const majorQty = Number(entry.majorQty || 0);
      const minorQty = Number(entry.minorQty || 0);

      if (!Number.isInteger(majorQty) || majorQty < 0 || !Number.isInteger(minorQty) || minorQty < 0) {
        throw domainError(`الكمية الافتتاحية للمنتج "${product.name}" لازم تكون رقم صحيح 0 أو أكبر.`);
      }
      if (majorQty > 0 && !product.major_unit_id) {
        throw domainError(`المنتج "${product.name}" ملوش وحدة كبرى.`);
      }

      const totalBaseQty = product.major_unit_id
        ? (majorQty * product.major_factor) + minorQty
        : minorQty;

      if (totalBaseQty > 0) anyPositive = true;
      updates.push({ id: product.id, totalBaseQty });
    }

    if (!anyPositive) {
      throw domainError('اكتب كمية افتتاحية أكبر من صفر لمنتج واحد على الأقل.');
    }

    const updateStmt = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty + ?, opening_qty = ?
      WHERE id = ?
    `);

    for (const item of updates) {
      if (item.totalBaseQty > 0) {
        updateStmt.run(item.totalBaseQty, item.totalBaseQty, item.id);
      }
    }

    db.prepare(`
      UPDATE settings
      SET opening_stock_done = 1, opening_stock_at = datetime('now', 'localtime')
      WHERE id = 1
    `).run();

    return updates.length;
  })();
}

function getInventoryValue() {
  const row = db.prepare(`
    SELECT COALESCE(SUM(stock_qty * minor_purchase_price), 0) AS total
    FROM products
  `).get();
  return row ? row.total : 0;
}

module.exports = {
  getProduct,
  listProducts,
  listLowStockProducts,
  getLowStockCount,
  createProduct,
  updateProduct,
  defineMajorUnit,
  applyOpeningStock,
  getInventoryValue
};
