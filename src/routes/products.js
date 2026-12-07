const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { unitLabel, unitStep, parseQuantity, formatQuantity } = require('../lib/quantity');
const { displayDate } = require('../lib/date');
const { normalizeName } = require('../lib/names');

const router = express.Router();

const UNIT_OPTIONS = [
  { value: 'piece', label: 'قطعة' },
  { value: 'roll', label: 'رول' },
  { value: 'meter', label: 'متر' }
];

function getProduct(id) {
  const productId = Number(id);
  if (!Number.isInteger(productId)) return null;
  return db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
}

function isProductStockLocked(productId) {
  const row = db.prepare(`
    SELECT EXISTS(SELECT 1 FROM sale_items WHERE product_id = ?)
      OR EXISTS(SELECT 1 FROM purchase_items WHERE product_id = ?) AS used
  `).get(productId, productId);
  return Boolean(row && row.used);
}

function getProducts() {
  return db.prepare('SELECT * FROM products ORDER BY id DESC').all();
}

function findProductByNameAndUnit(name, unit, excludeId = null) {
  const target = normalizeName(name);
  return db.prepare('SELECT id, name, unit FROM products').all()
    .find((product) => (
      normalizeName(product.name) === target
      && product.unit === unit
      && product.id !== excludeId
    )) || null;
}

function unitOptions(selected) {
  return UNIT_OPTIONS.map((option) => (
    `<option value="${option.value}"${selected === option.value ? ' selected' : ''}>${option.label}</option>`
  )).join('');
}

function quantityInput(unit, quantity) {
  return unit === 'meter'
    ? String(Number((quantity / 100).toFixed(2)))
    : String(quantity);
}

function renderProductsPage(req, res, { form = {}, errors = [], notice = '' } = {}) {
  const products = getProducts();
  const openingDone = Boolean(res.locals.settings.opening_stock_done);

  const rows = products.map((product) => `
    <tr>
      <td>${escapeHtml(product.name)}</td>
      <td>${unitLabel(product.unit)}</td>
      <td class="money">${formatMoney(product.sale_price)}</td>
      <td class="money">${formatQuantity(product.unit, product.stock_qty)}</td>
      <td><a class="link" href="/products/${product.id}/edit">تعديل</a></td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'المنتجات',
    active: '/products',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المنتجات</h1>
        </div>
        <div class="page-actions">
          ${openingDone
            ? '<span class="muted-small">التوريدة الافتتاحية اتسجلت.</span>'
            : '<a class="btn btn-secondary" href="/products/opening-stock">التوريدة الافتتاحية</a>'}
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <h2>إضافة منتج</h2>
        <form method="post" action="/products" class="form-grid">
          <label>
            اسم المنتج
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            وحدة البيع
            <select name="unit" required>
              <option value="">اختار الوحدة</option>
              ${unitOptions(form.unit)}
            </select>
          </label>
          <label>
            الكمية
            <input type="text" name="stock_qty" inputmode="decimal" value="${escapeHtml(form.stock_qty)}" required>
          </label>
          <label>
            سعر الشراء للوحدة
            <input type="text" name="purchase_price" inputmode="decimal" value="${escapeHtml(form.purchase_price)}" required>
          </label>
          <label>
            سعر البيع
            <input type="text" name="sale_price" inputmode="decimal" value="${escapeHtml(form.sale_price)}" required>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">إضافة المنتج</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كل المنتجات</h2>
          <span class="muted-small">${products.length} منتج</span>
        </div>
        ${products.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>الوحدة</th>
                  <th>سعر البيع</th>
                  <th>المخزون</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش منتجات لسه. ضيف أول منتج من الفورم فوق.</p></div>'}
      </section>
    `
  }));
}

function renderEditPage(req, res, product, { form, errors = [], stockLocked = isProductStockLocked(product.id) } = {}) {
  res.send(renderPage({
    title: 'تعديل منتج',
    active: '/products',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>تعديل منتج</h1>
          <p class="muted">${escapeHtml(product.name)}</p>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card form-card">
        <form method="post" action="/products/${product.id}/edit" class="form">
          <label>
            اسم المنتج
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          ${stockLocked ? '' : `
          <label>
            الكمية الحالية
            <input type="text" name="stock_qty" inputmode="decimal" value="${escapeHtml(form.stock_qty)}" required>
          </label>`}
          <label>
            سعر الشراء للوحدة
            <input type="text" name="purchase_price" inputmode="decimal" value="${escapeHtml(form.purchase_price)}" required>
          </label>
          <label>
            سعر البيع
            <input type="text" name="sale_price" inputmode="decimal" value="${escapeHtml(form.sale_price)}" required>
          </label>

          <div class="info-grid">
            <div><span class="muted-small">وحدة البيع</span><strong>${unitLabel(product.unit)}</strong></div>
            <div><span class="muted-small">المخزون الحالي</span><strong>${formatQuantity(product.unit, product.stock_qty)}</strong></div>
          </div>
          ${stockLocked ? '<div class="muted-small">الكمية بتتغير من فواتير البيع والشراء والمرتجعات بس.</div>' : ''}

          <div class="form-actions">
            <button type="submit" class="btn">حفظ التعديل</button>
            <a class="btn btn-secondary" href="/products">رجوع</a>
          </div>
        </form>
      </section>
    `
  }));
}

function renderOpeningPage(req, res, { form = { qty: {}, cost: {} }, errors = [], notice = '' } = {}) {
  const settings = res.locals.settings;
  const products = db.prepare('SELECT * FROM products ORDER BY name').all();
  const done = Boolean(settings.opening_stock_done);

  if (done) {
    return res.send(renderPage({
      title: 'التوريدة الافتتاحية',
      active: '/products',
      settings,
      content: `
        <header class="page-head">
          <div>
            <h1>التوريدة الافتتاحية</h1>
          </div>
        </header>
        ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
        <div class="card empty-state">
          <p>التوريدة الافتتاحية اتسجلت بتاريخ ${escapeHtml(displayDate(settings.opening_stock_at))}.</p>
          <a class="btn" href="/products">رجوع للمنتجات</a>
        </div>
      `
    }));
  }

  if (!products.length) {
    return res.send(renderPage({
      title: 'التوريدة الافتتاحية',
      active: '/products',
      settings,
      content: `
        <header class="page-head"><div><h1>التوريدة الافتتاحية</h1></div></header>
        <div class="card empty-state">
          <p>مفيش منتجات لسه. ضيف المنتجات الأول وبعدين سجّل التوريدة الافتتاحية.</p>
          <a class="btn" href="/products">رجوع للمنتجات</a>
        </div>
      `
    }));
  }

  const rows = products.map((product) => `
    <tr>
      <td>${escapeHtml(product.name)}</td>
      <td>${unitLabel(product.unit)}</td>
      <td class="money">${formatQuantity(product.unit, product.stock_qty)}</td>
      <td>
        <input type="number" name="qty_${product.id}" min="0" step="${unitStep(product.unit)}" value="${escapeHtml(form.qty[product.id] ?? '')}">
        <span class="muted-small">${unitLabel(product.unit)}</span>
      </td>
      <td>
        <input type="text" name="cost_${product.id}" inputmode="decimal" value="${escapeHtml(form.cost[product.id] ?? '')}">
      </td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'التوريدة الافتتاحية',
    active: '/products',
    settings,
    content: `
      <header class="page-head">
        <div>
          <h1>التوريدة الافتتاحية</h1>
        </div>
      </header>

      ${renderErrors(errors)}

      <div class="alert-warning">
        التوريدة الافتتاحية بتتعمل مرة واحدة بس. راجع الكميات والأسعار قبل الحفظ.
      </div>

      <section class="card table-card">
        <form method="post" action="/products/opening-stock" onsubmit="return confirm('متأكد إن الكميات والأسعار صح؟ التوريدة الافتتاحية بتتعمل مرة واحدة.')">
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>الوحدة</th>
                  <th>المخزون الحالي</th>
                  <th>الكمية الافتتاحية</th>
                  <th>سعر الشراء للوحدة</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn">حفظ التوريدة الافتتاحية</button>
            <a class="btn btn-secondary" href="/products">رجوع</a>
          </div>
        </form>
      </section>
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1'
    ? 'تمت إضافة المنتج.'
    : (req.query.updated === '1' ? 'اتحفظت تعديلات المنتج.' : '');

  renderProductsPage(req, res, { notice });
});

router.post('/', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    unit: String(req.body.unit || ''),
    sale_price: String(req.body.sale_price || '').trim(),
    stock_qty: String(req.body.stock_qty || '').trim(),
    purchase_price: String(req.body.purchase_price || '').trim()
  };
  const errors = [];

  if (!form.name) errors.push('اكتب اسم المنتج.');
  if (form.name.length > 120) errors.push('اسم المنتج طويل جدًا.');
  if (!UNIT_OPTIONS.some((option) => option.value === form.unit)) errors.push('اختار وحدة البيع.');

  if (form.name && UNIT_OPTIONS.some((option) => option.value === form.unit)
    && findProductByNameAndUnit(form.name, form.unit)) {
    errors.push('المنتج ده موجود بالفعل بنفس الوحدة.');
  }

  const salePrice = parseMoney(form.sale_price);
  if (salePrice === null || salePrice <= 0) errors.push('اكتب سعر بيع صحيح أكبر من صفر.');

  const stockQty = parseQuantity(form.unit, form.stock_qty);
  if (stockQty === null || stockQty < 0) errors.push('اكتب الكمية.');

  const purchasePrice = parseMoney(form.purchase_price);
  if (purchasePrice === null || purchasePrice <= 0) {
    errors.push('اكتب سعر شراء صحيح أكبر من صفر.');
  }

  if (errors.length) {
    return renderProductsPage(req, res, { form, errors });
  }

  db.prepare(`
    INSERT INTO products (name, unit, sale_price, stock_qty, last_purchase_price)
    VALUES (?, ?, ?, ?, ?)
  `).run(form.name, form.unit, salePrice, stockQty, purchasePrice);

  res.redirect('/products?saved=1');
});

router.get('/:id/edit', (req, res, next) => {
  const product = getProduct(req.params.id);
  if (!product) return next();

  const stockLocked = isProductStockLocked(product.id);
  renderEditPage(req, res, product, {
    stockLocked,
    form: {
      name: product.name,
      sale_price: moneyInput(product.sale_price),
      stock_qty: quantityInput(product.unit, product.stock_qty),
      purchase_price: product.last_purchase_price ? moneyInput(product.last_purchase_price) : ''
    }
  });
});

router.post('/:id/edit', (req, res, next) => {
  const product = getProduct(req.params.id);
  if (!product) return next();

  const stockLocked = isProductStockLocked(product.id);
  const form = {
    name: String(req.body.name || '').trim(),
    sale_price: String(req.body.sale_price || '').trim(),
    stock_qty: String(req.body.stock_qty || '').trim(),
    purchase_price: String(req.body.purchase_price || '').trim()
  };
  const errors = [];

  if (!form.name) errors.push('اكتب اسم المنتج.');
  if (form.name.length > 120) errors.push('اسم المنتج طويل جدًا.');
  if (form.name && findProductByNameAndUnit(form.name, product.unit, product.id)) {
    errors.push('فيه منتج تاني بنفس الاسم والوحدة.');
  }

  const salePrice = parseMoney(form.sale_price);
  if (salePrice === null || salePrice <= 0) errors.push('اكتب سعر بيع صحيح أكبر من صفر.');

  const stockQty = stockLocked ? product.stock_qty : parseQuantity(product.unit, form.stock_qty);
  if (!stockLocked && (form.stock_qty === '' || stockQty === null || stockQty < 0)) {
    errors.push('اكتب كمية صحيحة.');
  }

  const purchasePrice = parseMoney(form.purchase_price);
  if (purchasePrice === null || purchasePrice <= 0) {
    errors.push('اكتب سعر شراء صحيح أكبر من صفر.');
  }

  if (errors.length) {
    return renderEditPage(req, res, product, { form, errors, stockLocked });
  }

  const updateProduct = db.transaction(() => {
    if (isProductStockLocked(product.id)) {
      db.prepare(`
        UPDATE products
        SET name = ?, sale_price = ?, last_purchase_price = ?
        WHERE id = ?
      `).run(form.name, salePrice, purchasePrice, product.id);
      return;
    }

    db.prepare(`
      UPDATE products
      SET name = ?, sale_price = ?, stock_qty = ?, last_purchase_price = ?
      WHERE id = ?
    `).run(form.name, salePrice, stockQty, purchasePrice, product.id);
  });

  updateProduct();

  res.redirect('/products?updated=1');
});

router.get('/opening-stock', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتحفظت التوريدة الافتتاحية.' : '';
  renderOpeningPage(req, res, { notice });
});

router.post('/opening-stock', (req, res) => {
  if (res.locals.settings.opening_stock_done) {
    return res.redirect('/products/opening-stock');
  }

  const products = db.prepare('SELECT * FROM products ORDER BY name').all();
  const form = { qty: {}, cost: {} };
  const items = [];
  const errors = [];

  for (const product of products) {
    const qtyRaw = String(req.body[`qty_${product.id}`] ?? '').trim();
    const costRaw = String(req.body[`cost_${product.id}`] ?? '').trim();
    form.qty[product.id] = qtyRaw;
    form.cost[product.id] = costRaw;

    if (qtyRaw === '') {
      if (costRaw !== '') {
        errors.push(`اكتب كمية افتتاحية للمنتج "${product.name}" أو سيب سعر الشراء فاضي.`);
      }
      continue;
    }

    const quantity = parseQuantity(product.unit, qtyRaw);
    if (quantity === null || quantity < 0) {
      errors.push(`الكمية الافتتاحية للمنتج "${product.name}" مش صحيحة.`);
      continue;
    }
    if (quantity === 0) continue;

    const cost = parseMoney(costRaw);
    if (cost === null || cost <= 0) {
      errors.push(`اكتب سعر شراء صحيح للمنتج "${product.name}".`);
      continue;
    }

    items.push({ productId: product.id, quantity, cost });
  }

  if (!errors.length && !items.length) {
    errors.push('اكتب كمية افتتاحية لمنتج واحد على الأقل.');
  }

  if (errors.length) {
    return renderOpeningPage(req, res, { form, errors });
  }

  const applyOpeningStock = db.transaction(() => {
    const current = db.prepare('SELECT opening_stock_done FROM settings WHERE id = 1').get();
    if (current.opening_stock_done) {
      const error = new Error('opening_stock_done');
      error.userMessage = 'التوريدة الافتتاحية اتسجلت قبل كده.';
      throw error;
    }

    const updateProduct = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty + ?, last_purchase_price = ?
      WHERE id = ?
    `);

    for (const item of items) {
      updateProduct.run(item.quantity, item.cost, item.productId);
    }

    db.prepare(`
      UPDATE settings
      SET opening_stock_done = 1, opening_stock_at = datetime('now', 'localtime')
      WHERE id = 1
    `).run();
  });

  try {
    applyOpeningStock();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderOpeningPage(req, res, { form, errors: [error.userMessage] });
  }

  res.redirect('/products/opening-stock?saved=1');
});

module.exports = router;
