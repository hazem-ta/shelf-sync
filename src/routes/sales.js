const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, parseMoney } = require('../lib/money');
const { unitLabel, unitStep, parseQuantity, formatQuantity } = require('../lib/quantity');
const { todayInput, isValidDateInput, isFutureDate, displayDate } = require('../lib/date');
const { getCustomerBalance } = require('../lib/balances');
const { getCashBalance, insufficientCashCancelMessage } = require('../lib/totals');
const { normalizeName } = require('../lib/names');

const router = express.Router();

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function tabs(active) {
  return `<nav class="tabs" aria-label="المبيعات والعملاء">
    <a class="tab${active === 'sales' ? ' is-active' : ''}" href="/sales">فواتير البيع</a>
    <a class="tab${active === 'customers' ? ' is-active' : ''}" href="/sales/customers">العملاء</a>
  </nav>`;
}

function getCustomers() {
  return db.prepare(`
    SELECT c.id, c.name, c.phone,
      COALESCE((SELECT SUM(total - paid) FROM sales WHERE customer_id = c.id), 0)
      - COALESCE((
          SELECT SUM(sr.credit)
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = c.id
        ), 0)
      - COALESCE((SELECT SUM(amount) FROM customer_payments WHERE customer_id = c.id AND cancelled_at IS NULL), 0) AS balance
    FROM customers c
    ORDER BY c.name
  `).all();
}

function getCustomer(id) {
  const customerId = Number(id);
  if (!Number.isInteger(customerId)) return null;
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
}

function findCustomerByName(name) {
  const target = normalizeName(name);
  return db.prepare('SELECT id, name FROM customers').all()
    .find((customer) => normalizeName(customer.name) === target) || null;
}

function getSale(id) {
  const saleId = Number(id);
  if (!Number.isInteger(saleId)) return null;

  return db.prepare(`
    SELECT s.*, c.name AS customer_name
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    WHERE s.id = ?
  `).get(saleId);
}

function getSaleItems(id) {
  return db.prepare(`
    SELECT si.*, pr.name, pr.unit
    FROM sale_items si
    JOIN products pr ON pr.id = si.product_id
    WHERE si.sale_id = ?
    ORDER BY si.id
  `).all(id);
}

function productOptions(products, selectedId = '') {
  return products.map((product) => (
    `<option value="${product.id}" data-unit="${product.unit}" data-price="${product.sale_price}"${String(product.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(product.name)} (${unitLabel(product.unit)}) - متاح ${formatQuantity(product.unit, product.stock_qty)}</option>`
  )).join('');
}

function lineTotalFor(unit, quantity, price) {
  if (quantity === null || quantity <= 0 || price <= 0) return 0;
  return unit === 'meter'
    ? Math.round((quantity * price) / 100)
    : quantity * price;
}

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

function lineRow(line, products) {
  const selectedId = String(line.product_id || '');
  const product = products.find((item) => String(item.id) === selectedId);
  const unit = product ? product.unit : '';
  const price = product ? product.sale_price : 0;
  const quantity = product && line.qty !== ''
    ? parseQuantity(unit, line.qty)
    : null;
  const lineTotal = lineTotalFor(unit, quantity, price);

  return `<tr class="line-row"><td><select name="product_id" class="line-product"><option value="">اختار منتج</option>${productOptions(products, selectedId)}</select></td><td><input type="number" name="qty" class="line-qty" min="0" step="${unit ? unitStep(unit) : '0.01'}" value="${escapeHtml(line.qty)}"></td><td class="line-price money">${formatMoney(price)}</td><td class="line-total money" data-total="${lineTotal}">${formatMoney(lineTotal)}</td><td><button type="button" class="btn btn-small btn-secondary remove-line">حذف</button></td></tr>`;
}

function renderSaleForm(req, res, { form, errors = [] } = {}) {
  const products = db.prepare('SELECT * FROM products ORDER BY name').all();
  const customers = getCustomers();

  if (!products.length) {
    return res.send(renderPage({
      title: 'فاتورة بيع جديدة',
      active: '/sales',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>فاتورة بيع جديدة</h1></div></header>
        ${tabs('sales')}
        <div class="card empty-state">
          <p>ضيف منتج الأول عشان تقدر تسجل فاتورة بيع.</p>
          <a class="btn" href="/products">إضافة منتج</a>
        </div>
      `
    }));
  }

  form = {
    customer_id: '',
    sale_date: todayInput(),
    discount: '',
    paid: '',
    note: '',
    lines: [],
    ...form
  };

  const lines = form.lines.length
    ? form.lines
    : [{ product_id: '', qty: '' }];

  const customerOptions = customers.map((customer) => (
    `<option value="${customer.id}"${String(form.customer_id) === String(customer.id) ? ' selected' : ''}>${escapeHtml(customer.name)}</option>`
  )).join('');

  const rows = lines.map((line) => lineRow(line, products)).join('');

  res.send(renderPage({
    title: 'فاتورة بيع جديدة',
    active: '/sales',
    settings: res.locals.settings,
    focus: true,
    focusBack: '/sales',
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة بيع جديدة</h1>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card">
        <form method="post" action="/sales" id="sale-form" class="form">
          <div class="form-grid">
            <label>
              التاريخ
              <input type="date" name="sale_date" value="${escapeHtml(form.sale_date)}" required>
            </label>
            <label>
              العميل
              <select name="customer_id">
                <option value="">بدون عميل (بيع نقدي)</option>
                ${customerOptions}
              </select>
            </label>
            <label>
              الخصم (اختياري)
              <input type="text" name="discount" inputmode="decimal" value="${escapeHtml(form.discount)}">
            </label>
            <label>
              المدفوع
              <input type="text" name="paid" inputmode="decimal" value="${escapeHtml(form.paid)}" required>
            </label>
          </div>

          <details class="quick-add" data-quick-add data-endpoint="/sales/customers/quick" data-select="customer_id">
            <summary class="btn">إضافة عميل جديد</summary>
            <div class="quick-add-body">
              <div class="quick-add-row">
                <label>
                  اسم العميل
                  <input type="text" maxlength="120" data-quick-name autocomplete="off">
                </label>
                <label>
                  رقم الموبايل (اختياري)
                  <input type="tel" maxlength="40" data-quick-phone autocomplete="off">
                </label>
              </div>
              <div class="quick-add-actions">
                <button type="button" class="btn btn-small" data-quick-save>إضافة العميل</button>
                <span class="quick-add-error" data-quick-error role="alert"></span>
              </div>
            </div>
          </details>

          <p class="muted-small">رقم الفاتورة بيتولد تلقائيًا. اكتبه في الدفتر.</p>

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
            <div>إجمالي الأصناف: <strong id="invoice-subtotal">0.00 ج.م</strong></div>
            <div>الخصم: <strong id="invoice-discount">0.00 ج.م</strong></div>
            <div>الصافي: <strong id="invoice-total">0.00 ج.م</strong></div>
            <div>المتبقي: <strong id="invoice-remaining">0.00 ج.م</strong></div>
          </div>

          <div class="form-actions">
            <button type="submit" class="btn">حفظ الفاتورة</button>
            <a class="btn btn-secondary" href="/sales">رجوع</a>
          </div>
        </form>
      </section>

      <template id="line-template">${lineRow({ product_id: '', qty: '' }, products)}</template>
      <script src="/js/sale-form.js"></script>
      <script src="/js/quick-add.js"></script>
    `
  }));
}

function renderSalesPage(req, res, { notice = '', search = '' } = {}) {
  const allSales = db.prepare(`
    SELECT s.*, c.name AS customer_name
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY s.id DESC
  `).all();

  const term = normalizeName(search);
  const sales = term
    ? allSales.filter((sale) => normalizeName(`${sale.invoice_no} ${sale.customer_name || ''}`).includes(term))
    : allSales;

  const rows = sales.map((sale) => `
    <tr>
      <td><strong>${escapeHtml(sale.invoice_no)}</strong></td>
      <td>${escapeHtml(displayDate(sale.sale_date))}</td>
      <td>${sale.customer_name ? escapeHtml(sale.customer_name) : 'بيع نقدي'}</td>
      <td class="money">${formatMoney(sale.total)}</td>
      <td class="money">${formatMoney(sale.paid)}</td>
      <td class="money">${formatMoney(sale.total - sale.paid)}</td>
      <td><div class="row-actions"><a class="link" href="/sales/${sale.id}">تفاصيل</a><a class="link" href="/sales/${sale.id}/print">طباعة</a></div></td>
    </tr>`).join('');

  const searchForm = `
    <form class="search-form" method="get" action="/sales" role="search">
      <input type="search" name="q" value="${escapeHtml(search)}" placeholder="رقم الفاتورة أو اسم العميل" aria-label="بحث في فواتير البيع">
      <button type="submit" class="btn btn-small">بحث</button>
    </form>`;

  const emptyState = term
    ? `<div class="empty-state"><p>مفيش فواتير مطابقة لـ «${escapeHtml(search)}».</p><a class="btn btn-secondary" href="/sales">مسح البحث</a></div>`
    : '<div class="empty-state"><p>مفيش فواتير بيع لسه. ابدأ بفاتورة بيع جديدة.</p></div>';

  res.send(renderPage({
    title: 'المبيعات',
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المبيعات والعملاء</h1>
        </div>
        <div class="page-actions">
          <a class="btn" href="/sales/new">فاتورة بيع جديدة</a>
        </div>
      </header>

      ${tabs('sales')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}

      <section class="card table-card">
        <div class="card-head">
          <h2>فواتير البيع</h2>
          <span class="muted-small">${sales.length} فاتورة</span>
        </div>
        ${searchForm}
        ${sales.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الفاتورة</th>
                  <th>التاريخ</th>
                  <th>العميل</th>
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

function renderCustomersPage(req, res, { form = {}, errors = [], notice = '' } = {}) {
  const customers = getCustomers();

  const rows = customers.map((customer) => `
    <tr>
      <td>${escapeHtml(customer.name)}</td>
      <td>${customer.phone ? escapeHtml(customer.phone) : '—'}</td>
      <td class="money">${formatMoney(customer.balance)}</td>
      <td><a class="link" href="/sales/customers/${customer.id}">تفاصيل</a></td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'العملاء',
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المبيعات والعملاء</h1>
        </div>
      </header>

      ${tabs('customers')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <h2>إضافة عميل</h2>
        <form method="post" action="/sales/customers" class="form-grid">
          <label>
            اسم العميل
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            رقم الموبايل (اختياري)
            <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">إضافة العميل</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كل العملاء</h2>
          <span class="muted-small">${customers.length} عميل</span>
        </div>
        ${customers.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>العميل</th>
                  <th>الموبايل</th>
                  <th>المتبقي عليه</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش عملاء لسه. ضيف أول عميل من الفورم فوق.</p></div>'}
      </section>
    `
  }));
}

function renderCustomerPage(req, res, customer, { form = {}, errors = [], notice = '' } = {}) {
  const sales = db.prepare('SELECT * FROM sales WHERE customer_id = ? ORDER BY id DESC').all(customer.id);
  const payments = db.prepare('SELECT * FROM customer_payments WHERE customer_id = ? ORDER BY id DESC').all(customer.id);
  const balance = getCustomerBalance(customer.id);

  const rows = sales.map((sale) => `
    <tr>
      <td>${escapeHtml(sale.invoice_no)}</td>
      <td>${escapeHtml(displayDate(sale.sale_date))}</td>
      <td class="money">${formatMoney(sale.total)}</td>
      <td class="money">${formatMoney(sale.paid)}</td>
      <td class="money">${formatMoney(sale.total - sale.paid)}</td>
      <td><div class="row-actions"><a class="link" href="/sales/${sale.id}">تفاصيل</a><a class="link" href="/sales/${sale.id}/print">طباعة</a></div></td>
    </tr>`).join('');

  const paymentRows = payments.map((payment) => {
    const action = payment.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/sales/customers/${customer.id}/payments/${payment.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي الدفعة دي؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

    return `
    <tr${payment.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(payment.paid_at))}</td>
      <td class="money">${formatMoney(payment.amount)}</td>
      <td>${payment.note ? escapeHtml(payment.note) : '—'}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');

  res.send(renderPage({
    title: customer.name,
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>${escapeHtml(customer.name)}</h1>
          <p class="muted">${customer.phone ? escapeHtml(customer.phone) : 'عميل'}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/sales/customers">رجوع للعملاء</a>
        </div>
      </header>

      ${tabs('customers')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">المتبقي على العميل</span><strong class="money">${formatMoney(balance)}</strong></div>
          <div><span class="muted-small">عدد فواتير البيع</span><strong>${sales.length}</strong></div>
        </div>

        ${balance > 0 ? `
          <h2 class="section-heading">تسجيل دفعة من العميل</h2>
          <form method="post" action="/sales/customers/${customer.id}/payments" class="form-grid">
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
          </form>` : '<p class="muted">مفيش متبقي على العميل.</p>'}
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>فواتير البيع</h2></div>
        ${sales.length ? `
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
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش فواتير بيع للعميل ده.</p></div>'}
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
          </div>` : '<div class="empty-state"><p>مفيش دفعات من العميل ده.</p></div>'}
      </section>
    `
  }));
}

function renderPrintPage(req, res, sale) {
  const items = getSaleItems(sale.id);
  const settings = res.locals.settings;
  const shopName = settings.shop_name || 'محل الأدوات الكهربائية';

  const itemRows = items.map((item) => `
    <tr>
      <td>${escapeHtml(item.name)}</td>
      <td>${unitLabel(item.unit)}</td>
      <td>${formatQuantity(item.unit, item.qty)}</td>
      <td>${formatMoney(item.unit_price)}</td>
      <td>${formatMoney(item.line_total)}</td>
    </tr>`).join('');

  res.send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>فاتورة بيع ${escapeHtml(sale.invoice_no)}</title>
  <link rel="stylesheet" href="/css/app.css">
  <link rel="stylesheet" href="/css/print.css">
</head>
<body class="print-page">
  <div class="print-actions no-print">
    <button type="button" class="btn" onclick="window.print()">طباعة</button>
    <a class="btn btn-secondary" href="/sales/${sale.id}">رجوع</a>
  </div>
  <p class="print-hint no-print">في نافذة الطباعة: اختار مقاس A4، وشيل علامة "رأس الصفحة وتذييلها" لو ظاهرة عشان تطلع نضيفة.</p>

  <header class="print-head">
    <div>
      <h1>${escapeHtml(shopName)}</h1>
      ${settings.shop_address ? `<p>${escapeHtml(settings.shop_address)}</p>` : ''}
      ${settings.shop_phone ? `<p>${escapeHtml(settings.shop_phone)}</p>` : ''}
    </div>
    <div class="print-invoice-meta">
      <h2>فاتورة بيع</h2>
      <p>رقم: ${escapeHtml(sale.invoice_no)}</p>
      <p>التاريخ: ${escapeHtml(displayDate(sale.sale_date))}</p>
      ${sale.customer_name ? `<p>العميل: ${escapeHtml(sale.customer_name)}</p>` : ''}
    </div>
  </header>

  <table class="print-table">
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

  <div class="print-totals">
    ${sale.discount > 0 ? `
      <div>إجمالي الأصناف: <strong>${formatMoney(sale.total + sale.discount)}</strong></div>
      <div>الخصم: <strong>${formatMoney(sale.discount)}</strong></div>
      <div>الصافي: <strong>${formatMoney(sale.total)}</strong></div>
    ` : `
      <div>الإجمالي: <strong>${formatMoney(sale.total)}</strong></div>
    `}
    <div>المدفوع: <strong>${formatMoney(sale.paid)}</strong></div>
    <div>المتبقي: <strong>${formatMoney(sale.total - sale.paid)}</strong></div>
  </div>

  ${sale.note ? `<p class="print-note">ملاحظة: ${escapeHtml(sale.note)}</p>` : ''}

  <footer class="print-footer">
    <span>شكراً لتعاملكم معنا</span>
    ${settings.shop_phone ? `<span>${escapeHtml(settings.shop_phone)}</span>` : ''}
  </footer>
</body>
</html>`);
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتحفظت الفاتورة واتخصمت من المخزون.' : '';
  renderSalesPage(req, res, { notice, search: String(req.query.q || '').trim() });
});

router.get('/new', (req, res) => {
  renderSaleForm(req, res);
});

router.post('/', (req, res) => {
  const form = {
    customer_id: String(req.body.customer_id || ''),
    sale_date: String(req.body.sale_date || ''),
    discount: String(req.body.discount ?? '').trim(),
    paid: String(req.body.paid ?? '').trim(),
    note: String(req.body.note || '').trim(),
    lines: []
  };
  const errors = [];

  if (!isValidDateInput(form.sale_date)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.sale_date)) errors.push('تاريخ الفاتورة مش ممكن يكون في المستقبل.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');

  const customerId = form.customer_id === '' ? null : Number(form.customer_id);
  const customer = customerId === null
    ? null
    : (Number.isInteger(customerId) ? db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) : null);

  if (form.customer_id !== '' && !customer) errors.push('اختار العميل.');

  const products = db.prepare('SELECT * FROM products').all();
  const productMap = new Map(products.map((product) => [String(product.id), product]));
  const productIds = asArray(req.body.product_id);
  const quantities = asArray(req.body.qty);
  const lines = [];
  const requested = new Map();

  for (let index = 0; index < productIds.length; index += 1) {
    const productId = String(productIds[index] || '').trim();
    const quantityRaw = String(quantities[index] ?? '').trim();

    if (!productId && !quantityRaw) continue;

    form.lines.push({ product_id: productId, qty: quantityRaw });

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

    const lineTotal = lineTotalFor(product.unit, quantity, product.sale_price);
    if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
      errors.push(`إجمالي السطر للمنتج "${product.name}" غير صحيح.`);
      continue;
    }

    lines.push({ product, quantity, lineTotal });
    requested.set(product.id, (requested.get(product.id) || 0) + quantity);
  }

  if (!form.lines.length) errors.push('ضيف منتج واحد على الأقل.');

  for (const [productId, quantity] of requested) {
    const product = productMap.get(String(productId));
    if (quantity > product.stock_qty) {
      errors.push(`المخزون المتاح من "${product.name}" ${formatQuantity(product.unit, product.stock_qty)}، والكمية المطلوبة ${formatQuantity(product.unit, quantity)}.`);
    }
  }

  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const discount = form.discount === '' ? 0 : parseMoney(form.discount);
  const paid = form.paid === '' ? 0 : parseMoney(form.paid);

  if (discount === null || discount < 0) {
    errors.push('اكتب مبلغ الخصم صح.');
  } else if (subtotal > 0 && discount >= subtotal) {
    errors.push('الخصم لازم يكون أقل من إجمالي الأصناف.');
  }

  const total = discount !== null ? Math.max(0, subtotal - discount) : subtotal;

  if (paid === null || paid < 0) {
    errors.push('اكتب المبلغ المدفوع صح.');
  } else if (discount === null || subtotal === 0 || discount < subtotal) {
    if (paid > total) {
      errors.push(discount > 0 ? 'المدفوع أكبر من صافي الفاتورة.' : 'المدفوع أكبر من إجمالي الفاتورة.');
    } else if (paid < total && !customer) {
      errors.push('اختار العميل عشان الفاتورة فيها متبقي.');
    }
  }

  if (errors.length) {
    return renderSaleForm(req, res, { form, errors });
  }

  const createSale = db.transaction(() => {
    const invoiceNo = nextInvoiceSerial();
    const result = db.prepare(`
      INSERT INTO sales (customer_id, invoice_no, sale_date, total, discount, paid, note)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(customer ? customer.id : null, invoiceNo, form.sale_date, total, discount, paid, form.note);

    const saleId = Number(result.lastInsertRowid);
    const updateStock = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty - ?
      WHERE id = ? AND stock_qty >= ?
    `);
    const insertItem = db.prepare(`
      INSERT INTO sale_items (sale_id, product_id, qty, unit_price, unit_cost, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const line of lines) {
      const stockResult = updateStock.run(line.quantity, line.product.id, line.quantity);
      if (stockResult.changes !== 1) {
        const error = new Error('insufficient_stock');
        error.userMessage = `المخزون المتاح من "${line.product.name}" أقل من الكمية المطلوبة.`;
        throw error;
      }

      insertItem.run(
        saleId,
        line.product.id,
        line.quantity,
        line.product.sale_price,
        line.product.last_purchase_price,
        line.lineTotal
      );
    }

    return saleId;
  });

  try {
    const saleId = createSale();
    res.redirect(`/sales/${saleId}?saved=1`);
  } catch (error) {
    if (error.userMessage) {
      return renderSaleForm(req, res, { form, errors: [error.userMessage] });
    }

    if (error.code && error.code.startsWith('SQLITE_CONSTRAINT')) {
      return renderSaleForm(req, res, { form, errors: ['حصل تعارض في رقم الفاتورة. جرّب تحفظ تاني.'] });
    }

    throw error;
  }
});

router.get('/customers', (req, res) => {
  const notice = req.query.saved === '1' ? 'تمت إضافة العميل.' : '';
  renderCustomersPage(req, res, { notice });
});

router.post('/customers', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim()
  };
  const errors = [];

  if (!form.name) errors.push('اكتب اسم العميل.');
  if (form.name.length > 120) errors.push('اسم العميل طويل جدًا.');
  if (form.phone.length > 40) errors.push('رقم الموبايل طويل جدًا.');
  if (form.name && findCustomerByName(form.name)) {
    errors.push('الاسم ده موجود بالفعل. لو ده شخص تاني ضيف لقب يميزه (زي: محمد السباك).');
  }

  if (errors.length) {
    return renderCustomersPage(req, res, { form, errors });
  }

  db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(form.name, form.phone);
  res.redirect('/sales/customers?saved=1');
});

router.post('/customers/quick', (req, res) => {
  const name = String(req.body.name || '').trim();
  const phone = String(req.body.phone || '').trim();

  if (!name) return res.status(400).json({ error: 'اكتب اسم العميل.' });
  if (name.length > 120) return res.status(400).json({ error: 'اسم العميل طويل جدًا.' });
  if (phone.length > 40) return res.status(400).json({ error: 'رقم الموبايل طويل جدًا.' });

  const existing = findCustomerByName(name);
  if (existing) {
    return res.json({ id: existing.id, name: existing.name, existing: true });
  }

  const result = db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, phone);
  res.json({ id: Number(result.lastInsertRowid), name });
});

router.get('/customers/:id', (req, res, next) => {
  const customer = getCustomer(req.params.id);
  if (!customer) return next();

  const notice = req.query.paid === '1'
    ? 'اتسجلت الدفعة.'
    : (req.query.cancelled === '1' ? 'اتلغت الدفعة.' : '');
  renderCustomerPage(req, res, customer, { notice });
});

router.post('/customers/:id/payments', (req, res, next) => {
  const customer = getCustomer(req.params.id);
  if (!customer) return next();

  const form = {
    amount: String(req.body.amount || '').trim(),
    paid_at: String(req.body.paid_at || '').trim(),
    note: String(req.body.note || '').trim()
  };
  const errors = [];
  const amount = parseMoney(form.amount);
  const balance = getCustomerBalance(customer.id);

  if (amount === null || amount <= 0) errors.push('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidDateInput(form.paid_at)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.paid_at)) errors.push('تاريخ الدفعة مش ممكن يكون في المستقبل.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');
  if (amount !== null && amount > balance) errors.push('المبلغ أكبر من المتبقي على العميل.');

  if (errors.length) {
    return renderCustomerPage(req, res, customer, { form, errors });
  }

  const payCustomer = db.transaction(() => {
    const currentBalance = getCustomerBalance(customer.id);
    if (amount > currentBalance) {
      const error = new Error('amount_too_high');
      error.userMessage = 'المبلغ أكبر من المتبقي على العميل.';
      throw error;
    }

    db.prepare(`
      INSERT INTO customer_payments (customer_id, amount, paid_at, note)
      VALUES (?, ?, ?, ?)
    `).run(customer.id, amount, form.paid_at, form.note);
  });

  try {
    payCustomer();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderCustomerPage(req, res, customer, { form, errors: [error.userMessage] });
  }

  res.redirect(`/sales/customers/${customer.id}?paid=1`);
});

router.post('/customers/:id/payments/:paymentId/cancel', (req, res, next) => {
  const customer = getCustomer(req.params.id);
  if (!customer) return next();

  const paymentId = Number(req.params.paymentId);
  if (!Number.isInteger(paymentId)) return next();

  const payment = db.prepare('SELECT * FROM customer_payments WHERE id = ? AND customer_id = ?')
    .get(paymentId, customer.id);
  if (!payment) return next();

  const errors = [];

  if (payment.cancelled_at !== null) {
    errors.push('الدفعة دي ملغية بالفعل.');
  } else {
    const cashBalance = getCashBalance();
    if (payment.amount > cashBalance) {
      errors.push(insufficientCashCancelMessage(cashBalance, payment.amount));
    }
  }

  if (errors.length) {
    return renderCustomerPage(req, res, customer, { errors });
  }

  const cancelPayment = db.transaction(() => {
    const current = db.prepare('SELECT * FROM customer_payments WHERE id = ? AND customer_id = ?')
      .get(paymentId, customer.id);
    if (!current || current.cancelled_at !== null) {
      const error = new Error('already_cancelled');
      error.userMessage = 'الدفعة دي ملغية بالفعل.';
      throw error;
    }

    const currentCash = getCashBalance();
    if (current.amount > currentCash) {
      const error = new Error('insufficient_cash');
      error.userMessage = insufficientCashCancelMessage(currentCash, current.amount);
      throw error;
    }

    const result = db.prepare(`
      UPDATE customer_payments
      SET cancelled_at = datetime('now', 'localtime')
      WHERE id = ? AND customer_id = ? AND cancelled_at IS NULL
    `).run(paymentId, customer.id);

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
    return renderCustomerPage(req, res, customer, { errors: [error.userMessage] });
  }

  res.redirect(`/sales/customers/${customer.id}?cancelled=1`);
});

router.get('/:id/print', (req, res, next) => {
  const sale = getSale(req.params.id);
  if (!sale) return next();

  renderPrintPage(req, res, sale);
});

router.get('/:id', (req, res, next) => {
  const sale = getSale(req.params.id);
  if (!sale) return next();

  const items = getSaleItems(sale.id);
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
    title: `فاتورة بيع ${sale.invoice_no}`,
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة بيع ${escapeHtml(sale.invoice_no)}</h1>
          <p class="muted">${sale.customer_name ? escapeHtml(sale.customer_name) : 'بيع نقدي'} - ${escapeHtml(displayDate(sale.sale_date))}</p>
        </div>
        <div class="page-actions">
          <a class="btn" href="/sales/${sale.id}/print">طباعة</a>
          <a class="btn btn-secondary" href="/returns/sales/new?sale_id=${sale.id}">مرتجع من الفاتورة</a>
          <a class="btn btn-secondary" href="/sales">رجوع للمبيعات</a>
        </div>
      </header>

      ${tabs('sales')}
      ${saved ? `<section class="success-card" role="status">
        <div>
          <span class="success-label">اتحفظت الفاتورة واتخصمت من المخزون</span>
          <strong class="success-number">${escapeHtml(sale.invoice_no)}</strong>
          <span class="success-note">اكتب الرقم ده في الدفتر.</span>
        </div>
        <a class="btn" href="/sales/${sale.id}/print">اطبع الفاتورة</a>
      </section>` : ''}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">رقم الفاتورة</span><strong>${escapeHtml(sale.invoice_no)}</strong></div>
          <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(sale.sale_date))}</strong></div>
          <div><span class="muted-small">العميل</span><strong>${sale.customer_id ? `<a class="link" href="/sales/customers/${sale.customer_id}">${escapeHtml(sale.customer_name)}</a>` : 'بيع نقدي'}</strong></div>
          <div><span class="muted-small">ملاحظة</span><strong>${sale.note ? escapeHtml(sale.note) : '—'}</strong></div>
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
          ${sale.discount > 0 ? `
            <div><span class="muted-small">إجمالي الأصناف</span><strong class="money">${formatMoney(sale.total + sale.discount)}</strong></div>
            <div><span class="muted-small">الخصم</span><strong class="money">${formatMoney(sale.discount)}</strong></div>
            <div><span class="muted-small">صافي الفاتورة</span><strong class="money">${formatMoney(sale.total)}</strong></div>
          ` : `
            <div><span class="muted-small">إجمالي الفاتورة</span><strong class="money">${formatMoney(sale.total)}</strong></div>
          `}
          <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(sale.paid)}</strong></div>
          <div><span class="muted-small">المتبقي قبل المرتجع</span><strong class="money">${formatMoney(sale.total - sale.paid)}</strong></div>
        </div>
      </section>
    `
  }));
});

module.exports = router;
