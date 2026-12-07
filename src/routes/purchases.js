const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { unitLabel, unitStep, parseQuantity, formatQuantity } = require('../lib/quantity');
const { todayInput, isValidDateInput, isFutureDate, displayDate } = require('../lib/date');
const { getSupplierBalance } = require('../lib/balances');
const { getCashBalance, insufficientCashMessage } = require('../lib/totals');
const { normalizeName } = require('../lib/names');

const router = express.Router();

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function tabs(active) {
  return `<nav class="tabs" aria-label="المشتريات والموردين">
    <a class="tab${active === 'purchases' ? ' is-active' : ''}" href="/purchases">فواتير الشراء</a>
    <a class="tab${active === 'suppliers' ? ' is-active' : ''}" href="/purchases/suppliers">الموردين</a>
  </nav>`;
}

function getSuppliers() {
  return db.prepare(`
    SELECT s.id, s.name, s.phone,
      COALESCE((SELECT SUM(total - paid) FROM purchases WHERE supplier_id = s.id), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE supplier_id = s.id AND cancelled_at IS NULL), 0)
      - COALESCE((
          SELECT SUM(pr.credit)
          FROM purchase_returns pr
          JOIN purchases p ON p.id = pr.purchase_id
          WHERE p.supplier_id = s.id
        ), 0) AS balance
    FROM suppliers s
    ORDER BY s.name
  `).all();
}

function getSupplier(id) {
  const supplierId = Number(id);
  if (!Number.isInteger(supplierId)) return null;
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
}

function findSupplierByName(name) {
  const target = normalizeName(name);
  return db.prepare('SELECT id, name FROM suppliers').all()
    .find((supplier) => normalizeName(supplier.name) === target) || null;
}

function renderSuppliersPage(req, res, { form = {}, errors = [], notice = '' } = {}) {
  const suppliers = getSuppliers();

  const rows = suppliers.map((supplier) => `
    <tr>
      <td>${escapeHtml(supplier.name)}</td>
      <td>${supplier.phone ? escapeHtml(supplier.phone) : '—'}</td>
      <td class="money">${formatMoney(supplier.balance)}</td>
      <td><a class="link" href="/purchases/suppliers/${supplier.id}">تفاصيل</a></td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'الموردين',
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المشتريات والموردين</h1>
        </div>
      </header>

      ${tabs('suppliers')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <h2>إضافة مورد</h2>
        <form method="post" action="/purchases/suppliers" class="form-grid">
          <label>
            اسم المورد
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            رقم الموبايل (اختياري)
            <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">إضافة المورد</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كل الموردين</h2>
          <span class="muted-small">${suppliers.length} مورد</span>
        </div>
        ${suppliers.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المورد</th>
                  <th>الموبايل</th>
                  <th>المتبقي عليه</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش موردين لسه. ضيف أول مورد من الفورم فوق.</p></div>'}
      </section>
    `
  }));
}

function renderSupplierPage(req, res, supplier, { form = {}, errors = [], notice = '' } = {}) {
  const purchases = db.prepare('SELECT * FROM purchases WHERE supplier_id = ? ORDER BY id DESC').all(supplier.id);
  const payments = db.prepare('SELECT * FROM supplier_payments WHERE supplier_id = ? ORDER BY id DESC').all(supplier.id);
  const balance = getSupplierBalance(supplier.id);

  const purchaseRows = purchases.map((purchase) => `
    <tr>
      <td>#${purchase.id}${purchase.invoice_no ? `<span class="muted-small"> (${escapeHtml(purchase.invoice_no)})</span>` : ''}</td>
      <td>${escapeHtml(displayDate(purchase.purchase_date))}</td>
      <td class="money">${formatMoney(purchase.total)}</td>
      <td class="money">${formatMoney(purchase.paid)}</td>
      <td class="money">${formatMoney(purchase.total - purchase.paid)}</td>
      <td><a class="link" href="/purchases/${purchase.id}">تفاصيل</a></td>
    </tr>`).join('');

  const paymentRows = payments.map((payment) => {
    const action = payment.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/purchases/suppliers/${supplier.id}/payments/${payment.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي الدفعة دي؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

    return `
    <tr${payment.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(payment.paid_at))}</td>
      <td class="money">${formatMoney(payment.amount)}</td>
      <td>${payment.note ? escapeHtml(payment.note) : '—'}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');

  res.send(renderPage({
    title: supplier.name,
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>${escapeHtml(supplier.name)}</h1>
          <p class="muted">${supplier.phone ? escapeHtml(supplier.phone) : 'مورد'}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/purchases/suppliers">رجوع للموردين</a>
        </div>
      </header>

      ${tabs('suppliers')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">المتبقي للمورد</span><strong class="money">${formatMoney(balance)}</strong></div>
          <div><span class="muted-small">عدد فواتير الشراء</span><strong>${purchases.length}</strong></div>
        </div>

        ${balance > 0 ? `
          <h2 class="section-heading">تسجيل دفعة للمورد</h2>
          <form method="post" action="/purchases/suppliers/${supplier.id}/payments" class="form-grid">
            <label>
              المبلغ
              <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
            </label>
            <label>
              التاريخ
              <input type="date" name="paid_at" value="${escapeHtml(form.paid_at || todayInput())}" required>
            </label>
            <label>
              ملاحظة (اختياري)
              <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
            </label>
            <div class="form-actions">
              <button type="submit" class="btn">تسجيل الدفعة</button>
            </div>
          </form>` : '<p class="muted">مفيش متبقي للمورد.</p>'}
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>فواتير الشراء</h2></div>
        ${purchases.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الفاتورة</th>
                  <th>التاريخ</th>
                  <th>الإجمالي</th>
                  <th>المدفوع</th>
                  <th>المتبقي قبل المرتجع</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${purchaseRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش فواتير شراء للمورد ده.</p></div>'}
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>الدفعات</h2></div>
        ${payments.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${paymentRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش دفعات للمورد ده.</p></div>'}
      </section>
    `
  }));
}

function productOptions(products, selectedId = '') {
  return products.map((product) => {
    const price = product.last_purchase_price > 0 ? moneyInput(product.last_purchase_price) : '';
    return `<option value="${product.id}" data-unit="${product.unit}" data-price="${price}"${String(product.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(product.name)} (${unitLabel(product.unit)})</option>`;
  }).join('');
}

function lineRow(line, products) {
  const selectedId = String(line.product_id || '');
  const product = products.find((item) => String(item.id) === selectedId);
  const unit = product ? product.unit : '';

  return `<tr class="line-row"><td><select name="product_id" class="line-product"><option value="">اختار منتج</option>${productOptions(products, selectedId)}</select></td><td><input type="number" name="qty" class="line-qty" min="0" step="${unit ? unitStep(unit) : '0.01'}" value="${escapeHtml(line.qty)}"></td><td><input type="text" name="unit_price" class="line-price" inputmode="decimal" value="${escapeHtml(line.unit_price)}"></td><td class="line-total money">0.00 ج.م</td><td><button type="button" class="btn btn-small btn-secondary remove-line">حذف</button></td></tr>`;
}

function renderPurchaseForm(req, res, { form, errors = [] } = {}) {
  const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY name').all();
  const products = db.prepare('SELECT * FROM products ORDER BY name').all();

  if (!suppliers.length || !products.length) {
    const needsSupplier = !suppliers.length;
    return res.send(renderPage({
      title: 'فاتورة شراء جديدة',
      active: '/purchases',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>فاتورة شراء جديدة</h1></div></header>
        ${tabs('purchases')}
        <div class="card empty-state">
          <p>${needsSupplier ? 'ضيف مورد الأول عشان تقدر تسجل فاتورة شراء.' : 'ضيف منتج الأول عشان تقدر تسجل فاتورة شراء.'}</p>
          <a class="btn" href="${needsSupplier ? '/purchases/suppliers' : '/products'}">${needsSupplier ? 'إضافة مورد' : 'إضافة منتج'}</a>
        </div>
      `
    }));
  }

  form = {
    supplier_id: '',
    invoice_no: '',
    purchase_date: todayInput(),
    note: '',
    paid: '',
    lines: [],
    ...form
  };

  const lines = form.lines && form.lines.length
    ? form.lines
    : [{ product_id: '', qty: '', unit_price: '' }];

  const supplierOptions = suppliers.map((supplier) => (
    `<option value="${supplier.id}"${String(form.supplier_id) === String(supplier.id) ? ' selected' : ''}>${escapeHtml(supplier.name)}</option>`
  )).join('');

  const rows = lines.map((line) => lineRow(line, products)).join('');

  res.send(renderPage({
    title: 'فاتورة شراء جديدة',
    active: '/purchases',
    settings: res.locals.settings,
    focus: true,
    focusBack: '/purchases',
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة شراء جديدة</h1>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card">
        <form method="post" action="/purchases" id="purchase-form" class="form">
          <div class="form-grid">
            <label>
              المورد
              <select name="supplier_id" required>
                <option value="">اختار المورد</option>
                ${supplierOptions}
              </select>
            </label>
            <label>
              رقم فاتورة المورد (اختياري)
              <input type="text" name="invoice_no" maxlength="60" value="${escapeHtml(form.invoice_no)}">
            </label>
            <label>
              التاريخ
              <input type="date" name="purchase_date" value="${escapeHtml(form.purchase_date)}" required>
            </label>
            <label>
              المدفوع للمورد
              <input type="text" name="paid" inputmode="decimal" value="${escapeHtml(form.paid)}" required>
            </label>
          </div>

          <details class="quick-add" data-quick-add data-endpoint="/purchases/suppliers/quick" data-select="supplier_id">
            <summary class="btn">إضافة مورد جديد</summary>
            <div class="quick-add-body">
              <div class="quick-add-row">
                <label>
                  اسم المورد
                  <input type="text" maxlength="120" data-quick-name autocomplete="off">
                </label>
                <label>
                  رقم الموبايل (اختياري)
                  <input type="tel" maxlength="40" data-quick-phone autocomplete="off">
                </label>
              </div>
              <div class="quick-add-actions">
                <button type="button" class="btn btn-small" data-quick-save>إضافة المورد</button>
                <span class="quick-add-error" data-quick-error role="alert"></span>
              </div>
            </div>
          </details>

          <label>
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>

          <div class="table-wrap">
            <table class="lines-table">
              <thead>
                <tr>
                  <th>المنتج</th>
                  <th>الكمية</th>
                  <th>سعر الوحدة</th>
                  <th>الإجمالي</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="lines-body">${rows}</tbody>
            </table>
          </div>

          <div class="form-actions">
            <button type="button" id="add-line" class="btn btn-secondary">إضافة سطر</button>
          </div>

          <div class="invoice-totals">
            <div>الإجمالي: <strong id="invoice-total">0.00 ج.م</strong></div>
            <div>المتبقي: <strong id="invoice-remaining">0.00 ج.م</strong></div>
          </div>

          <div class="form-actions">
            <button type="submit" class="btn">حفظ الفاتورة</button>
            <a class="btn btn-secondary" href="/purchases">رجوع</a>
          </div>
        </form>
      </section>

      <template id="line-template">${lineRow({ product_id: '', qty: '', unit_price: '' }, products)}</template>
      <script src="/js/purchase-form.js"></script>
      <script src="/js/quick-add.js"></script>
    `
  }));
}

function renderPurchasesPage(req, res, { notice = '', search = '' } = {}) {
  const allPurchases = db.prepare(`
    SELECT p.*, s.name AS supplier_name
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY p.id DESC
  `).all();

  const term = normalizeName(search);
  const purchases = term
    ? allPurchases.filter((purchase) => normalizeName(`${purchase.id} ${purchase.invoice_no || ''} ${purchase.supplier_name}`).includes(term))
    : allPurchases;

  const rows = purchases.map((purchase) => `
    <tr>
      <td>
        <strong>#${purchase.id}</strong>
        ${purchase.invoice_no ? `<span class="muted-small"> (${escapeHtml(purchase.invoice_no)})</span>` : ''}
      </td>
      <td>${escapeHtml(displayDate(purchase.purchase_date))}</td>
      <td>${escapeHtml(purchase.supplier_name)}</td>
      <td class="money">${formatMoney(purchase.total)}</td>
      <td class="money">${formatMoney(purchase.paid)}</td>
      <td class="money">${formatMoney(purchase.total - purchase.paid)}</td>
      <td><a class="link" href="/purchases/${purchase.id}">تفاصيل</a></td>
    </tr>`).join('');

  const searchForm = `
    <form class="search-form" method="get" action="/purchases" role="search">
      <input type="search" name="q" value="${escapeHtml(search)}" placeholder="رقم الفاتورة أو اسم المورد" aria-label="بحث في فواتير الشراء">
      <button type="submit" class="btn btn-small">بحث</button>
    </form>`;

  const emptyState = term
    ? `<div class="empty-state"><p>مفيش فواتير مطابقة لـ «${escapeHtml(search)}».</p><a class="btn btn-secondary" href="/purchases">مسح البحث</a></div>`
    : '<div class="empty-state"><p>مفيش فواتير شراء لسه. ابدأ بفاتورة شراء جديدة.</p></div>';

  res.send(renderPage({
    title: 'المشتريات',
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المشتريات والموردين</h1>
        </div>
        <div class="page-actions">
          <a class="btn" href="/purchases/new">فاتورة شراء جديدة</a>
        </div>
      </header>

      ${tabs('purchases')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}

      <section class="card table-card">
        <div class="card-head">
          <h2>فواتير الشراء</h2>
          <span class="muted-small">${purchases.length} فاتورة</span>
        </div>
        ${searchForm}
        ${purchases.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الفاتورة</th>
                  <th>التاريخ</th>
                  <th>المورد</th>
                  <th>الإجمالي</th>
                  <th>المدفوع</th>
                  <th>المتبقي قبل المرتجع</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : emptyState}
      </section>
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتحفظت الفاتورة.' : '';
  renderPurchasesPage(req, res, { notice, search: String(req.query.q || '').trim() });
});

router.get('/new', (req, res) => {
  renderPurchaseForm(req, res);
});

router.post('/', (req, res) => {
  const form = {
    supplier_id: String(req.body.supplier_id || ''),
    invoice_no: String(req.body.invoice_no || '').trim(),
    purchase_date: String(req.body.purchase_date || ''),
    note: String(req.body.note || '').trim(),
    paid: String(req.body.paid ?? '').trim(),
    lines: []
  };
  const errors = [];

  if (form.invoice_no.length > 60) errors.push('رقم فاتورة المورد طويل جدًا.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');
  if (!isValidDateInput(form.purchase_date)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.purchase_date)) errors.push('تاريخ الفاتورة مش ممكن يكون في المستقبل.');

  const supplierId = Number(form.supplier_id);
  const supplier = Number.isInteger(supplierId)
    ? db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId)
    : null;
  if (!supplier) errors.push('اختار المورد.');

  const products = db.prepare('SELECT * FROM products').all();
  const productMap = new Map(products.map((product) => [String(product.id), product]));
  const productIds = asArray(req.body.product_id);
  const quantities = asArray(req.body.qty);
  const prices = asArray(req.body.unit_price);
  const lines = [];

  for (let index = 0; index < productIds.length; index += 1) {
    const productId = String(productIds[index] || '').trim();
    const quantityRaw = String(quantities[index] ?? '').trim();
    const priceRaw = String(prices[index] ?? '').trim();

    if (!productId && !quantityRaw && !priceRaw) continue;

    form.lines.push({ product_id: productId, qty: quantityRaw, unit_price: priceRaw });

    if (!productId) {
      errors.push('اختار المنتج في كل سطر فيه بيانات.');
      continue;
    }

    const product = productMap.get(productId);
    if (!product) {
      errors.push('فيه منتج مش موجود.');
      continue;
    }

    const quantity = parseQuantity(product.unit, quantityRaw);
    if (quantity === null || quantity <= 0) {
      errors.push(`اكتب كمية صحيحة للمنتج "${product.name}".`);
      continue;
    }

    const unitPrice = parseMoney(priceRaw);
    if (unitPrice === null || unitPrice <= 0) {
      errors.push(`اكتب سعر شراء صحيح للمنتج "${product.name}".`);
      continue;
    }

    const lineTotal = product.unit === 'meter'
      ? Math.round((quantity * unitPrice) / 100)
      : quantity * unitPrice;

    if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
      errors.push(`إجمالي السطر للمنتج "${product.name}" غير صحيح.`);
      continue;
    }

    lines.push({ product, quantity, unitPrice, lineTotal });
  }

  if (!form.lines.length) errors.push('ضيف منتج واحد على الأقل.');

  const total = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const paid = form.paid === '' ? 0 : parseMoney(form.paid);

  if (paid === null || paid < 0) {
    errors.push('اكتب المبلغ المدفوع صح.');
  } else if (paid > total) {
    errors.push('المدفوع أكبر من إجمالي الفاتورة.');
  } else if (paid > 0) {
    const cashBalance = getCashBalance();
    if (paid > cashBalance) errors.push(insufficientCashMessage(cashBalance));
  }

  if (errors.length) {
    return renderPurchaseForm(req, res, { form, errors });
  }

  const createPurchase = db.transaction(() => {
    if (paid > 0) {
      const currentCash = getCashBalance();
      if (paid > currentCash) {
        const error = new Error('insufficient_cash');
        error.userMessage = insufficientCashMessage(currentCash);
        throw error;
      }
    }

    const result = db.prepare(`
      INSERT INTO purchases (supplier_id, invoice_no, purchase_date, total, paid, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(supplier.id, form.invoice_no, form.purchase_date, total, paid, form.note);

    const purchaseId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO purchase_items (purchase_id, product_id, qty, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?)
    `);
    const updateProduct = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty + ?, last_purchase_price = ?
      WHERE id = ?
    `);

    for (const line of lines) {
      insertItem.run(purchaseId, line.product.id, line.quantity, line.unitPrice, line.lineTotal);
      updateProduct.run(line.quantity, line.unitPrice, line.product.id);
    }

    return purchaseId;
  });

  try {
    const purchaseId = createPurchase();
    res.redirect(`/purchases/${purchaseId}?saved=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderPurchaseForm(req, res, { form, errors: [error.userMessage] });
  }
});

router.get('/suppliers', (req, res) => {
  const notice = req.query.saved === '1' ? 'تمت إضافة المورد.' : '';
  renderSuppliersPage(req, res, { notice });
});

router.post('/suppliers', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim()
  };
  const errors = [];

  if (!form.name) errors.push('اكتب اسم المورد.');
  if (form.name.length > 120) errors.push('اسم المورد طويل جدًا.');
  if (form.phone.length > 40) errors.push('رقم الموبايل طويل جدًا.');
  if (form.name && findSupplierByName(form.name)) {
    errors.push('الاسم ده موجود بالفعل. لو ده شخص تاني ضيف لقب يميزه (زي: محمد السباك).');
  }

  if (errors.length) {
    return renderSuppliersPage(req, res, { form, errors });
  }

  db.prepare('INSERT INTO suppliers (name, phone) VALUES (?, ?)').run(form.name, form.phone);
  res.redirect('/purchases/suppliers?saved=1');
});

router.post('/suppliers/quick', (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = String(req.body.phone || '').trim();

  if (!name) return res.status(400).json({ error: 'اكتب اسم المورد.' });
  if (name.length > 120) return res.status(400).json({ error: 'اسم المورد طويل جدًا.' });
  if (phone.length > 40) return res.status(400).json({ error: 'رقم الموبايل طويل جدًا.' });

  const existing = findSupplierByName(name);
  if (existing) {
    return res.json({ id: existing.id, name: existing.name, existing: true });
  }

  const result = db.prepare('INSERT INTO suppliers (name, phone) VALUES (?, ?)').run(name, phone);
  res.json({ id: Number(result.lastInsertRowid), name });
});

router.get('/suppliers/:id', (req, res, next) => {
  const supplier = getSupplier(req.params.id);
  if (!supplier) return next();

  const notice = req.query.paid === '1'
    ? 'اتسجلت الدفعة.'
    : (req.query.cancelled === '1' ? 'اتلغت الدفعة.' : '');
  renderSupplierPage(req, res, supplier, { notice });
});

router.post('/suppliers/:id/payments', (req, res, next) => {
  const supplier = getSupplier(req.params.id);
  if (!supplier) return next();

  const form = {
    amount: String(req.body.amount || '').trim(),
    paid_at: String(req.body.paid_at || '').trim(),
    note: String(req.body.note || '').trim()
  };
  const errors = [];
  const amount = parseMoney(form.amount);
  const balance = getSupplierBalance(supplier.id);

  if (amount === null || amount <= 0) errors.push('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidDateInput(form.paid_at)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.paid_at)) errors.push('تاريخ الدفعة مش ممكن يكون في المستقبل.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');
  if (amount !== null && amount > balance) errors.push('المبلغ أكبر من المتبقي للمورد.');
  if (amount !== null && amount > 0) {
    const cashBalance = getCashBalance();
    if (amount > cashBalance) errors.push(insufficientCashMessage(cashBalance));
  }

  if (errors.length) {
    return renderSupplierPage(req, res, supplier, { form, errors });
  }

  const paySupplier = db.transaction(() => {
    const currentBalance = getSupplierBalance(supplier.id);
    if (amount > currentBalance) {
      const error = new Error('amount_too_high');
      error.userMessage = 'المبلغ أكبر من المتبقي للمورد.';
      throw error;
    }

    const currentCash = getCashBalance();
    if (amount > currentCash) {
      const error = new Error('insufficient_cash');
      error.userMessage = insufficientCashMessage(currentCash);
      throw error;
    }

    db.prepare(`
      INSERT INTO supplier_payments (supplier_id, amount, paid_at, note)
      VALUES (?, ?, ?, ?)
    `).run(supplier.id, amount, form.paid_at, form.note);
  });

  try {
    paySupplier();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderSupplierPage(req, res, supplier, { form, errors: [error.userMessage] });
  }

  res.redirect(`/purchases/suppliers/${supplier.id}?paid=1`);
});

router.post('/suppliers/:id/payments/:paymentId/cancel', (req, res, next) => {
  const supplier = getSupplier(req.params.id);
  if (!supplier) return next();

  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(paymentId)) return next();

  const payment = db.prepare('SELECT * FROM supplier_payments WHERE id = ? AND supplier_id = ?')
    .get(paymentId, supplier.id);
  if (!payment) return next();

  if (payment.cancelled_at !== null) {
    return renderSupplierPage(req, res, supplier, { errors: ['الدفعة دي ملغية بالفعل.'] });
  }

  const cancelPayment = db.transaction(() => {
    const result = db.prepare(`
      UPDATE supplier_payments
      SET cancelled_at = datetime('now', 'localtime')
      WHERE id = ? AND supplier_id = ? AND cancelled_at IS NULL
    `).run(paymentId, supplier.id);

    if (result.changes !== 1) {
      const error = new Error('already_cancelled');
      error.userMessage = 'الدفعة دي ملغية بالفعل.';
      throw error;
    }
  });

  try {
    cancelPayment();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderSupplierPage(req, res, supplier, { errors: [error.userMessage] });
  }

  res.redirect(`/purchases/suppliers/${supplier.id}?cancelled=1`);
});

router.get('/:id', (req, res, next) => {
  const purchaseId = Number(req.params.id);
  if (!Number.isInteger(purchaseId)) return next();

  const purchase = db.prepare(`
    SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId);

  if (!purchase) return next();

  const items = db.prepare(`
    SELECT pi.*, pr.name, pr.unit
    FROM purchase_items pi
    JOIN products pr ON pr.id = pi.product_id
    WHERE pi.purchase_id = ?
    ORDER BY pi.id
  `).all(purchaseId);

  const saved = req.query.saved === '1';

  const itemRows = items.map((item) => `
    <tr>
      <td>${escapeHtml(item.name)}</td>
      <td>${unitLabel(item.unit)}</td>
      <td>${formatQuantity(item.unit, item.qty)}</td>
      <td class="money">${formatMoney(item.unit_price)}</td>
      <td class="money">${formatMoney(item.line_total)}</td>
    </tr>`).join('');

  res.send(renderPage({
    title: `فاتورة شراء #${purchase.id}`,
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة شراء #${purchase.id}</h1>
          <p class="muted">${escapeHtml(purchase.supplier_name)} - ${escapeHtml(displayDate(purchase.purchase_date))}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/returns/purchases/new?purchase_id=${purchase.id}">مرتجع من الفاتورة</a>
          <a class="btn btn-secondary" href="/purchases">رجوع للمشتريات</a>
        </div>
      </header>

      ${tabs('purchases')}
      ${saved ? `<section class="success-card" role="status">
        <div>
          <span class="success-label">اتحفظت الفاتورة واتضافت للمخزون</span>
          <strong class="success-number">#${purchase.id}</strong>
          <span class="success-note">${escapeHtml(purchase.supplier_name)} - ${formatMoney(purchase.total)}</span>
        </div>
        <a class="btn btn-secondary" href="/purchases/new">فاتورة شراء جديدة</a>
      </section>` : ''}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">المورد</span><strong>${escapeHtml(purchase.supplier_name)}</strong></div>
          <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(purchase.purchase_date))}</strong></div>
          <div><span class="muted-small">رقم فاتورة المورد</span><strong>${purchase.invoice_no ? escapeHtml(purchase.invoice_no) : '—'}</strong></div>
          <div><span class="muted-small">ملاحظة</span><strong>${purchase.note ? escapeHtml(purchase.note) : '—'}</strong></div>
        </div>
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>الأصناف</h2></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>المنتج</th>
                <th>الوحدة</th>
                <th>الكمية</th>
                <th>سعر الوحدة</th>
                <th>الإجمالي</th>
              </tr>
            </thead>
            <tbody>${itemRows}</tbody>
          </table>
        </div>
      </section>

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">إجمالي الفاتورة</span><strong class="money">${formatMoney(purchase.total)}</strong></div>
          <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(purchase.paid)}</strong></div>
          <div><span class="muted-small">المتبقي قبل المرتجع</span><strong class="money">${formatMoney(purchase.total - purchase.paid)}</strong></div>
        </div>
      </section>
    `
  }));
});

module.exports = router;
