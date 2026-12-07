const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney } = require('../lib/money');
const { unitLabel, unitStep, parseQuantity, formatQuantity } = require('../lib/quantity');
const { todayInput, isValidDateInput, isFutureDate, displayDate } = require('../lib/date');
const { getCustomerBalance, getSupplierBalance } = require('../lib/balances');
const { getCashBalance, insufficientCashMessage } = require('../lib/totals');

const router = express.Router();

function tabs(active) {
  return `<nav class="tabs" aria-label="المرتجعات">
    <a class="tab${active === 'sales' ? ' is-active' : ''}" href="/returns">مرتجع بيع</a>
    <a class="tab${active === 'purchases' ? ' is-active' : ''}" href="/returns/purchases">مرتجع شراء</a>
  </nav>`;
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

function getPurchase(id) {
  const purchaseId = Number(id);
  if (!Number.isInteger(purchaseId)) return null;

  return db.prepare(`
    SELECT p.*, s.name AS supplier_name
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId);
}

function getSaleItems(saleId) {
  return db.prepare(`
    SELECT si.*, pr.name, pr.unit, pr.stock_qty,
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
    JOIN products pr ON pr.id = si.product_id
    WHERE si.sale_id = ?
    ORDER BY si.id
  `).all(saleId);
}

function getPurchaseItems(purchaseId) {
  return db.prepare(`
    SELECT pi.*, pr.name, pr.unit, pr.stock_qty,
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
    ORDER BY pi.id
  `).all(purchaseId);
}

function lineTotalFor(unit, quantity, price) {
  if (quantity === null || quantity <= 0 || price <= 0) return 0;
  return unit === 'meter'
    ? Math.round((quantity * price) / 100)
    : quantity * price;
}

function returnLineTotalFor(item, quantity) {
  const remainingQty = item.qty - item.returned_qty;
  const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);

  if (quantity === remainingQty) {
    return remainingTotal;
  }

  const raw = lineTotalFor(item.unit, quantity, item.unit_price);
  return Math.min(raw, remainingTotal);
}

function getReturnedSaleTotal(saleId) {
  const row = db.prepare('SELECT COALESCE(SUM(total), 0) AS value FROM sale_returns WHERE sale_id = ?').get(saleId);
  return row ? row.value : 0;
}

function saleReturnTotalFor(sale, grossTotal, returnedSaleTotal) {
  const remainingSaleTotal = Math.max(0, sale.total - returnedSaleTotal);

  if (sale.discount <= 0) {
    return Math.min(grossTotal, remainingSaleTotal);
  }

  const subtotal = sale.total + sale.discount;
  if (subtotal <= 0) return 0;

  const proportional = Math.round((grossTotal * sale.total) / subtotal);
  return Math.min(proportional, remainingSaleTotal);
}

function saleOptions(sales, selectedId) {
  return sales.map((sale) => (
    `<option value="${sale.id}"${String(sale.id) === String(selectedId) ? ' selected' : ''}>${escapeHtml(sale.invoice_no)} - ${escapeHtml(displayDate(sale.sale_date))} - ${sale.customer_name ? escapeHtml(sale.customer_name) : 'بيع نقدي'} - ${formatMoney(sale.total)}</option>`
  )).join('');
}

function purchaseOptions(purchases, selectedId) {
  return purchases.map((purchase) => (
    `<option value="${purchase.id}"${String(purchase.id) === String(selectedId) ? ' selected' : ''}>#${purchase.id}${purchase.invoice_no ? ` (${escapeHtml(purchase.invoice_no)})` : ''} - ${escapeHtml(displayDate(purchase.purchase_date))} - ${escapeHtml(purchase.supplier_name)} - ${formatMoney(purchase.total)}</option>`
  )).join('');
}

function renderReturnsPage(req, res, { notice = '' } = {}) {
  const returns = db.prepare(`
    SELECT sr.*, s.invoice_no, s.sale_date, c.name AS customer_name
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY sr.id DESC
  `).all();

  const rows = returns.map((item) => `
    <tr>
      <td>#${item.id}</td>
      <td>${escapeHtml(displayDate(item.return_date))}</td>
      <td><a class="link" href="/sales/${item.sale_id}">${escapeHtml(item.invoice_no)}</a></td>
      <td>${item.customer_name ? escapeHtml(item.customer_name) : 'بيع نقدي'}</td>
      <td class="money">${formatMoney(item.total)}</td>
      <td class="money">${formatMoney(item.credit)}</td>
      <td class="money">${formatMoney(item.refund)}</td>
      <td>${item.note ? escapeHtml(item.note) : '—'}</td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'المرتجعات',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المرتجعات</h1>
        </div>
        <div class="page-actions">
          <a class="btn" href="/returns/sales/new">مرتجع بيع جديد</a>
        </div>
      </header>

      ${tabs('sales')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}

      <section class="card table-card">
        <div class="card-head">
          <h2>مرتجعات البيع</h2>
          <span class="muted-small">${returns.length} مرتجع</span>
        </div>
        ${returns.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المرتجع</th>
                  <th>التاريخ</th>
                  <th>الفاتورة</th>
                  <th>العميل</th>
                  <th>الإجمالي</th>
                  <th>خصم من المتبقي</th>
                  <th>كاش</th>
                  <th>ملاحظة</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش مرتجعات بيع لسه.</p></div>'}
      </section>
    `
  }));
}

function renderPurchaseReturnsPage(req, res, { notice = '' } = {}) {
  const returns = db.prepare(`
    SELECT pr.*, p.invoice_no, p.purchase_date, s.name AS supplier_name
    FROM purchase_returns pr
    JOIN purchases p ON p.id = pr.purchase_id
    JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY pr.id DESC
  `).all();

  const rows = returns.map((item) => `
    <tr>
      <td>#${item.id}</td>
      <td>${escapeHtml(displayDate(item.return_date))}</td>
      <td><a class="link" href="/purchases/${item.purchase_id}">#${item.purchase_id}${item.invoice_no ? ` (${escapeHtml(item.invoice_no)})` : ''}</a></td>
      <td>${escapeHtml(item.supplier_name)}</td>
      <td class="money">${formatMoney(item.total)}</td>
      <td class="money">${formatMoney(item.credit)}</td>
      <td class="money">${formatMoney(item.refund)}</td>
      <td>${item.note ? escapeHtml(item.note) : '—'}</td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'مرتجعات الشراء',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المرتجعات</h1>
        </div>
        <div class="page-actions">
          <a class="btn" href="/returns/purchases/new">مرتجع شراء جديد</a>
        </div>
      </header>

      ${tabs('purchases')}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}

      <section class="card table-card">
        <div class="card-head">
          <h2>مرتجعات الشراء</h2>
          <span class="muted-small">${returns.length} مرتجع</span>
        </div>
        ${returns.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المرتجع</th>
                  <th>التاريخ</th>
                  <th>الفاتورة</th>
                  <th>المورد</th>
                  <th>الإجمالي</th>
                  <th>خصم من المتبقي</th>
                  <th>كاش</th>
                  <th>ملاحظة</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش مرتجعات شراء لسه.</p></div>'}
      </section>
    `
  }));
}

function renderSaleReturnPage(req, res, { saleId = null, form = {}, errors = [] } = {}) {
  const sales = db.prepare(`
    SELECT s.*, c.name AS customer_name
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    ORDER BY s.id DESC
  `).all();

  if (!sales.length) {
    return res.send(renderPage({
      title: 'مرتجع بيع جديد',
      active: '/returns',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>مرتجع بيع جديد</h1></div></header>
        ${tabs('sales')}
        <div class="card empty-state">
          <p>مفيش فواتير بيع لسه. لازم يكون فيه فاتورة بيع عشان تسجل مرتجع.</p>
          <a class="btn" href="/sales/new">فاتورة بيع جديدة</a>
        </div>
      `
    }));
  }

  const selectedSale = saleId ? getSale(saleId) : null;
  if (saleId && !selectedSale) errors = errors.concat('فاتورة البيع مش موجودة.');

  form = {
    return_date: todayInput(),
    note: '',
    qty: {},
    ...form
  };

  const selectForm = `
    <section class="card">
      <h2>اختار فاتورة البيع</h2>
      <form method="get" action="/returns/sales/new" class="form-grid">
        <label>
          الفاتورة
          <select name="sale_id" required>
            <option value="">اختار فاتورة</option>
            ${saleOptions(sales, selectedSale ? selectedSale.id : '')}
          </select>
        </label>
        <div class="form-actions">
          <button type="submit" class="btn btn-secondary">عرض الأصناف</button>
        </div>
      </form>
    </section>
  `;

  let details = '';

  if (selectedSale) {
    const items = getSaleItems(selectedSale.id);
    const remainingItems = items.filter((item) => item.qty > item.returned_qty);
    const balance = selectedSale.customer_id ? getCustomerBalance(selectedSale.customer_id) : 0;
    const returnedSaleTotal = getReturnedSaleTotal(selectedSale.id);
    const remainingSaleTotal = Math.max(0, selectedSale.total - returnedSaleTotal);
    const saleSubtotal = selectedSale.total + selectedSale.discount;

    if (!remainingItems.length) {
      details = `
        <div class="card empty-state">
          <p>كل أصناف الفاتورة دي اتارجعت.</p>
        </div>
      `;
    } else {
      const rows = items.map((item) => {
        const remaining = item.qty - item.returned_qty;
        const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);
        const max = item.unit === 'meter' ? remaining / 100 : remaining;
        const input = remaining > 0
          ? `<input type="number" name="qty_${item.id}" class="return-qty" min="0" step="${unitStep(item.unit)}" max="${max}" data-unit="${item.unit}" data-price="${item.unit_price}" data-remaining-qty="${remaining}" data-remaining-total="${remainingTotal}" value="${escapeHtml(form.qty[item.id] ?? '')}">`
          : '<span class="muted-small">تم ارتجاعه بالكامل</span>';

        return `<tr>
          <td>${escapeHtml(item.name)}</td>
          <td>${unitLabel(item.unit)}</td>
          <td>${formatQuantity(item.unit, item.qty)}</td>
          <td>${formatQuantity(item.unit, item.returned_qty)}</td>
          <td>${formatQuantity(item.unit, remaining)}</td>
          <td class="money">${formatMoney(item.unit_price)}</td>
          <td>${input}</td>
          <td class="return-line-total money">0.00 ج.م</td>
        </tr>`;
      }).join('');

      details = `
        <section class="card">
          <div class="info-grid">
            <div><span class="muted-small">رقم الفاتورة</span><strong>${escapeHtml(selectedSale.invoice_no)}</strong></div>
            <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(selectedSale.sale_date))}</strong></div>
            <div><span class="muted-small">العميل</span><strong>${selectedSale.customer_name ? escapeHtml(selectedSale.customer_name) : 'بيع نقدي'}</strong></div>
            ${selectedSale.discount > 0 ? `
              <div><span class="muted-small">إجمالي الأصناف</span><strong class="money">${formatMoney(saleSubtotal)}</strong></div>
              <div><span class="muted-small">الخصم</span><strong class="money">${formatMoney(selectedSale.discount)}</strong></div>
              <div><span class="muted-small">صافي الفاتورة</span><strong class="money">${formatMoney(selectedSale.total)}</strong></div>
            ` : `
              <div><span class="muted-small">إجمالي الفاتورة</span><strong class="money">${formatMoney(selectedSale.total)}</strong></div>
            `}
            <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(selectedSale.paid)}</strong></div>
            <div><span class="muted-small">المتبقي على العميل</span><strong class="money">${formatMoney(balance)}</strong></div>
          </div>
        </section>

        <section class="card">
          <div class="alert-warning">
            المرتجع هيتخصم من متبقي العميل الأول، والباقي هيرجع كاش.${selectedSale.discount > 0 ? ' الفاتورة دي عليها خصم، فالمرتجع بيتحسب بنسبة الصافي بعد الخصم.' : ''}
          </div>

          <form method="post" action="/returns/sales" id="return-form" class="form" data-balance="${balance}" data-sale-total="${selectedSale.total}" data-sale-subtotal="${saleSubtotal}" data-remaining-sale-total="${remainingSaleTotal}">
            <input type="hidden" name="sale_id" value="${selectedSale.id}">

            <div class="form-grid">
              <label>
                تاريخ المرتجع
                <input type="date" name="return_date" value="${escapeHtml(form.return_date)}" required>
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
            </div>

            <div class="table-wrap">
              <table class="lines-table return-table">
                <thead>
                  <tr>
                    <th>المنتج</th>
                    <th>الوحدة</th>
                    <th>المباع</th>
                    <th>المرتجع قبل كده</th>
                    <th>المتبقي</th>
                    <th>سعر الوحدة</th>
                    <th>الكمية المرتجعة</th>
                    <th>الإجمالي</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>

            <div class="invoice-totals">
              ${selectedSale.discount > 0 ? '<div>إجمالي الأصناف قبل الخصم: <strong id="return-gross">0.00 ج.م</strong></div>' : ''}
              <div>إجمالي المرتجع: <strong id="return-total">0.00 ج.م</strong></div>
              <div>هيتخصم من المتبقي: <strong id="return-credit">0.00 ج.م</strong></div>
              <div>هيرجع كاش: <strong id="return-refund">0.00 ج.م</strong></div>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn">حفظ مرتجع البيع</button>
              <a class="btn btn-secondary" href="/returns">رجوع</a>
            </div>
          </form>
        </section>

        <script src="/js/return-form.js"></script>
      `;
    }
  } else {
    details = '<div class="card empty-state"><p>اختار فاتورة بيع من فوق عشان تظهر أصنافها.</p></div>';
  }

  res.send(renderPage({
    title: 'مرتجع بيع جديد',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>مرتجع بيع جديد</h1>
        </div>
      </header>

      ${tabs('sales')}
      ${renderErrors(errors)}
      ${selectForm}
      ${details}
    `
  }));
}

function renderPurchaseReturnPage(req, res, { purchaseId = null, form = {}, errors = [] } = {}) {
  const purchases = db.prepare(`
    SELECT p.*, s.name AS supplier_name
    FROM purchases p
    JOIN suppliers s ON s.id = p.supplier_id
    ORDER BY p.id DESC
  `).all();

  if (!purchases.length) {
    return res.send(renderPage({
      title: 'مرتجع شراء جديد',
      active: '/returns',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>مرتجع شراء جديد</h1></div></header>
        ${tabs('purchases')}
        <div class="card empty-state">
          <p>مفيش فواتير شراء لسه. لازم يكون فيه فاتورة شراء عشان تسجل مرتجع.</p>
          <a class="btn" href="/purchases/new">فاتورة شراء جديدة</a>
        </div>
      `
    }));
  }

  const selectedPurchase = purchaseId ? getPurchase(purchaseId) : null;
  if (purchaseId && !selectedPurchase) errors = errors.concat('فاتورة الشراء مش موجودة.');

  form = {
    return_date: todayInput(),
    note: '',
    qty: {},
    ...form
  };

  const selectForm = `
    <section class="card">
      <h2>اختار فاتورة الشراء</h2>
      <form method="get" action="/returns/purchases/new" class="form-grid">
        <label>
          الفاتورة
          <select name="purchase_id" required>
            <option value="">اختار فاتورة</option>
            ${purchaseOptions(purchases, selectedPurchase ? selectedPurchase.id : '')}
          </select>
        </label>
        <div class="form-actions">
          <button type="submit" class="btn btn-secondary">عرض الأصناف</button>
        </div>
      </form>
    </section>
  `;

  let details = '';

  if (selectedPurchase) {
    const items = getPurchaseItems(selectedPurchase.id);
    const remainingItems = items.filter((item) => item.qty > item.returned_qty && item.stock_qty > 0);
    const balance = getSupplierBalance(selectedPurchase.supplier_id);

    if (!remainingItems.length) {
      details = `
        <div class="card empty-state">
          <p>مفيش أصناف متبقية ترجعها من الفاتورة دي، أو المخزون الحالي صفر.</p>
        </div>
      `;
    } else {
      const rows = items.map((item) => {
        const remaining = item.qty - item.returned_qty;
        const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);
        const maxQty = Math.min(remaining, item.stock_qty);
        const max = item.unit === 'meter' ? maxQty / 100 : maxQty;
        const input = maxQty > 0
          ? `<input type="number" name="qty_${item.id}" class="return-qty" min="0" step="${unitStep(item.unit)}" max="${max}" data-unit="${item.unit}" data-price="${item.unit_price}" data-remaining-qty="${remaining}" data-remaining-total="${remainingTotal}" value="${escapeHtml(form.qty[item.id] ?? '')}">`
          : '<span class="muted-small">المخزون صفر</span>';

        return `<tr>
          <td>${escapeHtml(item.name)}</td>
          <td>${unitLabel(item.unit)}</td>
          <td>${formatQuantity(item.unit, item.qty)}</td>
          <td>${formatQuantity(item.unit, item.returned_qty)}</td>
          <td>${formatQuantity(item.unit, remaining)}</td>
          <td>${formatQuantity(item.unit, item.stock_qty)}</td>
          <td class="money">${formatMoney(item.unit_price)}</td>
          <td>${input}</td>
          <td class="return-line-total money">0.00 ج.م</td>
        </tr>`;
      }).join('');

      details = `
        <section class="card">
          <div class="info-grid">
            <div><span class="muted-small">الفاتورة</span><strong>#${selectedPurchase.id}${selectedPurchase.invoice_no ? ` (${escapeHtml(selectedPurchase.invoice_no)})` : ''}</strong></div>
            <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(selectedPurchase.purchase_date))}</strong></div>
            <div><span class="muted-small">المورد</span><strong>${escapeHtml(selectedPurchase.supplier_name)}</strong></div>
            <div><span class="muted-small">إجمالي الفاتورة</span><strong class="money">${formatMoney(selectedPurchase.total)}</strong></div>
            <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(selectedPurchase.paid)}</strong></div>
            <div><span class="muted-small">المتبقي للمورد</span><strong class="money">${formatMoney(balance)}</strong></div>
          </div>
        </section>

        <section class="card">
          <div class="alert-warning">
            المرتجع هيتخصم من متبقي المورد الأول، والباقي هيرجع كاش من المورد. ومش هينفع ترجع كمية أكبر من المخزون الحالي.
          </div>

          <form method="post" action="/returns/purchases" id="return-form" class="form" data-balance="${balance}">
            <input type="hidden" name="purchase_id" value="${selectedPurchase.id}">

            <div class="form-grid">
              <label>
                تاريخ المرتجع
                <input type="date" name="return_date" value="${escapeHtml(form.return_date)}" required>
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
            </div>

            <div class="table-wrap">
              <table class="lines-table return-table">
                <thead>
                  <tr>
                    <th>المنتج</th>
                    <th>الوحدة</th>
                    <th>المشتري</th>
                    <th>المرتجع قبل كده</th>
                    <th>المتبقي</th>
                    <th>المخزون الحالي</th>
                    <th>سعر الوحدة</th>
                    <th>الكمية المرتجعة</th>
                    <th>الإجمالي</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>

            <div class="invoice-totals">
              <div>إجمالي المرتجع: <strong id="return-total">0.00 ج.م</strong></div>
              <div>هيتخصم من المتبقي: <strong id="return-credit">0.00 ج.م</strong></div>
              <div>هيرجع كاش: <strong id="return-refund">0.00 ج.م</strong></div>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn">حفظ مرتجع الشراء</button>
              <a class="btn btn-secondary" href="/returns/purchases">رجوع</a>
            </div>
          </form>
        </section>

        <script src="/js/return-form.js"></script>
      `;
    }
  } else {
    details = '<div class="card empty-state"><p>اختار فاتورة شراء من فوق عشان تظهر أصنافها.</p></div>';
  }

  res.send(renderPage({
    title: 'مرتجع شراء جديد',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>مرتجع شراء جديد</h1>
        </div>
      </header>

      ${tabs('purchases')}
      ${renderErrors(errors)}
      ${selectForm}
      ${details}
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتسجل مرتجع البيع.' : '';
  renderReturnsPage(req, res, { notice });
});

router.get('/purchases', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتسجل مرتجع الشراء.' : '';
  renderPurchaseReturnsPage(req, res, { notice });
});

router.get('/sales/new', (req, res) => {
  renderSaleReturnPage(req, res, { saleId: req.query.sale_id || null });
});

router.post('/sales', (req, res) => {
  const form = {
    sale_id: String(req.body.sale_id || ''),
    return_date: String(req.body.return_date || ''),
    note: String(req.body.note || '').trim(),
    qty: {}
  };
  const errors = [];
  const sale = getSale(form.sale_id);

  if (!sale) errors.push('فاتورة البيع مش موجودة.');
  if (!isValidDateInput(form.return_date)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.return_date)) errors.push('تاريخ المرتجع مش ممكن يكون في المستقبل.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');

  if (!sale) {
    return renderSaleReturnPage(req, res, { form, errors });
  }

  const items = getSaleItems(sale.id);
  const lines = [];

  for (const item of items) {
    const raw = String(req.body[`qty_${item.id}`] ?? '').trim();
    form.qty[item.id] = raw;

    if (raw === '') continue;

    const quantity = parseQuantity(item.unit, raw);
    const remaining = item.qty - item.returned_qty;

    if (quantity === null || quantity <= 0) {
      errors.push(`اكتب كمية صحيحة للمنتج "${item.name}".`);
      continue;
    }

    if (quantity > remaining) {
      errors.push(`الكمية المرتجعة من "${item.name}" أكبر من المتبقي (${formatQuantity(item.unit, remaining)}).`);
      continue;
    }

    const lineTotal = returnLineTotalFor(item, quantity);
    if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
      errors.push(`إجمالي السطر للمنتج "${item.name}" غير صحيح.`);
      continue;
    }

    lines.push({ item, quantity, lineTotal });
  }

  if (!lines.length) errors.push('اختار كمية مرتجعة لمنتج واحد على الأقل.');

  const grossTotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const returnedSaleTotal = getReturnedSaleTotal(sale.id);
  const total = saleReturnTotalFor(sale, grossTotal, returnedSaleTotal);

  if (lines.length && !errors.length && total <= 0) {
    errors.push('مبلغ المرتجع الصافي صفر بعد الخصم.');
  }

  if (!errors.length && total > 0) {
    const balance = sale.customer_id ? getCustomerBalance(sale.customer_id) : 0;
    const credit = Math.min(total, Math.max(balance, 0));
    const refund = total - credit;

    if (refund > 0) {
      const cashBalance = getCashBalance();
      if (refund > cashBalance) errors.push(insufficientCashMessage(cashBalance));
    }
  }

  if (errors.length) {
    return renderSaleReturnPage(req, res, { saleId: sale.id, form, errors });
  }

  const createReturn = db.transaction(() => {
    const currentSale = getSale(sale.id);
    const currentItems = getSaleItems(sale.id);
    const computedLines = [];

    for (const line of lines) {
      const current = currentItems.find((item) => item.id === line.item.id);
      const remaining = current.qty - current.returned_qty;

      if (line.quantity > remaining) {
        const error = new Error('too_many_returned');
        error.userMessage = `الكمية المرتجعة من "${line.item.name}" أكبر من المتبقي.`;
        throw error;
      }

      const lineTotal = returnLineTotalFor(current, line.quantity);
      if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
        const error = new Error('invalid_line_total');
        error.userMessage = `إجمالي السطر للمنتج "${line.item.name}" غير صحيح.`;
        throw error;
      }

      computedLines.push({ item: line.item, quantity: line.quantity, lineTotal });
    }

    const txGrossTotal = computedLines.reduce((sum, line) => sum + line.lineTotal, 0);
    const txReturnedSaleTotal = getReturnedSaleTotal(currentSale.id);
    const txTotal = saleReturnTotalFor(currentSale, txGrossTotal, txReturnedSaleTotal);

    if (txTotal <= 0) {
      const error = new Error('zero_return_total');
      error.userMessage = 'مبلغ المرتجع الصافي صفر بعد الخصم.';
      throw error;
    }

    const balance = currentSale.customer_id ? getCustomerBalance(currentSale.customer_id) : 0;
    const credit = Math.min(txTotal, Math.max(balance, 0));
    const refund = txTotal - credit;

    if (refund > 0) {
      const currentCash = getCashBalance();
      if (refund > currentCash) {
        const error = new Error('insufficient_cash');
        error.userMessage = insufficientCashMessage(currentCash);
        throw error;
      }
    }

    const result = db.prepare(`
      INSERT INTO sale_returns (sale_id, return_date, total, credit, refund, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(currentSale.id, form.return_date, txTotal, credit, refund, form.note);

    const returnId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO sale_return_items (return_id, sale_item_id, product_id, qty, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const updateStock = db.prepare('UPDATE products SET stock_qty = stock_qty + ? WHERE id = ?');

    for (const line of computedLines) {
      insertItem.run(
        returnId,
        line.item.id,
        line.item.product_id,
        line.quantity,
        line.item.unit_price,
        line.lineTotal
      );
      updateStock.run(line.quantity, line.item.product_id);
    }
  });

  try {
    createReturn();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderSaleReturnPage(req, res, { saleId: sale.id, form, errors: [error.userMessage] });
  }

  res.redirect('/returns?saved=1');
});

router.get('/purchases/new', (req, res) => {
  renderPurchaseReturnPage(req, res, { purchaseId: req.query.purchase_id || null });
});

router.post('/purchases', (req, res) => {
  const form = {
    purchase_id: String(req.body.purchase_id || ''),
    return_date: String(req.body.return_date || ''),
    note: String(req.body.note || '').trim(),
    qty: {}
  };
  const errors = [];
  const purchase = getPurchase(form.purchase_id);

  if (!purchase) errors.push('فاتورة الشراء مش موجودة.');
  if (!isValidDateInput(form.return_date)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.return_date)) errors.push('تاريخ المرتجع مش ممكن يكون في المستقبل.');
  if (form.note.length > 300) errors.push('الملاحظة طويلة جدًا.');

  if (!purchase) {
    return renderPurchaseReturnPage(req, res, { form, errors });
  }

  const items = getPurchaseItems(purchase.id);
  const lines = [];

  for (const item of items) {
    const raw = String(req.body[`qty_${item.id}`] ?? '').trim();
    form.qty[item.id] = raw;

    if (raw === '') continue;

    const quantity = parseQuantity(item.unit, raw);
    const remaining = item.qty - item.returned_qty;

    if (quantity === null || quantity <= 0) {
      errors.push(`اكتب كمية صحيحة للمنتج "${item.name}".`);
      continue;
    }

    if (quantity > remaining) {
      errors.push(`الكمية المرتجعة من "${item.name}" أكبر من المتبقي (${formatQuantity(item.unit, remaining)}).`);
      continue;
    }

    if (quantity > item.stock_qty) {
      errors.push(`المخزون الحالي من "${item.name}" ${formatQuantity(item.unit, item.stock_qty)}، مش كافي للمرتجع.`);
      continue;
    }

    const lineTotal = returnLineTotalFor(item, quantity);
    if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
      errors.push(`إجمالي السطر للمنتج "${item.name}" غير صحيح.`);
      continue;
    }

    lines.push({ item, quantity, lineTotal });
  }

  if (!lines.length) errors.push('اختار كمية مرتجعة لمنتج واحد على الأقل.');

  if (errors.length) {
    return renderPurchaseReturnPage(req, res, { purchaseId: purchase.id, form, errors });
  }

  const createReturn = db.transaction(() => {
    const currentItems = getPurchaseItems(purchase.id);
    const computedLines = [];

    for (const line of lines) {
      const current = currentItems.find((item) => item.id === line.item.id);
      const remaining = current.qty - current.returned_qty;

      if (line.quantity > remaining) {
        const error = new Error('too_many_returned');
        error.userMessage = `الكمية المرتجعة من "${line.item.name}" أكبر من المتبقي.`;
        throw error;
      }

      const lineTotal = returnLineTotalFor(current, line.quantity);
      if (!Number.isSafeInteger(lineTotal) || lineTotal <= 0) {
        const error = new Error('invalid_line_total');
        error.userMessage = `إجمالي السطر للمنتج "${line.item.name}" غير صحيح.`;
        throw error;
      }

      computedLines.push({ item: line.item, quantity: line.quantity, lineTotal });
    }

    const txTotal = computedLines.reduce((sum, line) => sum + line.lineTotal, 0);
    const balance = getSupplierBalance(purchase.supplier_id);
    const credit = Math.min(txTotal, Math.max(balance, 0));
    const refund = txTotal - credit;

    const result = db.prepare(`
      INSERT INTO purchase_returns (purchase_id, return_date, total, credit, refund, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(purchase.id, form.return_date, txTotal, credit, refund, form.note);

    const returnId = Number(result.lastInsertRowid);
    const insertItem = db.prepare(`
      INSERT INTO purchase_return_items (return_id, purchase_item_id, product_id, qty, unit_price, line_total)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const updateStock = db.prepare(`
      UPDATE products
      SET stock_qty = stock_qty - ?
      WHERE id = ? AND stock_qty >= ?
    `);

    for (const line of computedLines) {
      const stockResult = updateStock.run(line.quantity, line.item.product_id, line.quantity);
      if (stockResult.changes !== 1) {
        const error = new Error('insufficient_stock');
        error.userMessage = `المخزون الحالي من "${line.item.name}" مش كافي للمرتجع.`;
        throw error;
      }

      insertItem.run(
        returnId,
        line.item.id,
        line.item.product_id,
        line.quantity,
        line.item.unit_price,
        line.lineTotal
      );
    }
  });

  try {
    createReturn();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderPurchaseReturnPage(req, res, { purchaseId: purchase.id, form, errors: [error.userMessage] });
  }

  res.redirect('/returns/purchases?saved=1');
});

module.exports = router;
