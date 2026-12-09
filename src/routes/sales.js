const express = require('express');
const { ASSET_VERSION, renderPage, renderErrors, renderSafeBadge } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, parseMoney } = require('../lib/money');
const { parseWholeQty } = require('../lib/quantity');
const { todayInput, displayDate } = require('../lib/date');
const { renderInvoiceLineRow, renderPaymentSection, renderDefineMajorModal } = require('../lib/invoiceView');
const { getSafeBalances } = require('../services/safesService');
const unitsService = require('../services/unitsService');
const productsService = require('../services/productsService');
const customersService = require('../services/customersService');
const salesService = require('../services/salesService');
const returnsService = require('../services/returnsService');

const router = express.Router();

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function renderSalesList(req, res, { search = '', status = 'all' } = {}) {
  const sales = salesService.listSales({ search, status });

  const rows = sales.map((s) => {
    const paidCashTotal = s.paid_cash + (s.later_paid_cash || 0);
    const paidWalletTotal = s.paid_wallet + (s.later_paid_wallet || 0);
    const paid = paidCashTotal + paidWalletTotal;
    // Clamp at 0 because settlementMode='account' can apply return credit to older account debt.
    const remaining = Math.max(0, s.total - paid - (s.returned_credit || 0));
    const safeChips = [
      paidCashTotal > 0 ? renderSafeBadge('cash', { text: `كاش ${formatMoney(paidCashTotal)}` }) : '',
      paidWalletTotal > 0 ? renderSafeBadge('wallet', { text: `محفظة ${formatMoney(paidWalletTotal)}` }) : ''
    ].filter(Boolean);
    const safeCell = safeChips.length
      ? `<div class="safe-inline-list">${safeChips.join('')}</div>`
      : '<span class="muted-small">آجل</span>';

    return `
      <tr>
        <td><strong>${escapeHtml(s.invoice_no)}</strong></td>
        <td data-sort-value="${escapeHtml(s.sale_date)}">${escapeHtml(displayDate(s.sale_date))}</td>
        <td>${s.customer_id ? `<a class="link" href="/customers/${s.customer_id}">${escapeHtml(s.customer_name)}</a><div class="muted-small">${escapeHtml(s.customer_phone)}</div>` : 'عميل نقدي (طياري)'}</td>
        <td class="money" data-sort-value="${s.total}">${formatMoney(s.total)}</td>
        <td data-sort-value="${paid}">${safeCell}</td>
        <td class="money" data-sort-value="${remaining}">${formatMoney(remaining)}</td>
        <td class="row-actions">
          <a class="link" href="/sales/${s.id}">تفاصيل</a>
          <a class="link" href="/sales/${s.id}/print" target="_blank">طباعة</a>
          <a class="link" href="/returns/sales/new?sale_id=${s.id}">مرتجع</a>
        </td>
      </tr>`;
  }).join('');

  res.send(renderPage({
    title: 'فواتير البيع',
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فواتير البيع</h1>
          <p class="muted">إصدار فواتير البيع وطباعة A4 ومتابعة التحصيل</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/customers">صفحة العملاء</a>
          <a class="btn" href="/sales/new">فاتورة بيع جديدة</a>
        </div>
      </header>

      <section class="card table-card">
        <div class="card-head">
          <div class="filter-pills">
            <h2>سجل فواتير البيع (${sales.length})</h2>
            <a class="btn btn-small ${status !== 'open' ? '' : 'btn-secondary'}" href="/sales${search ? `?q=${encodeURIComponent(search)}` : ''}">الكل</a>
            <a class="btn btn-small ${status === 'open' ? '' : 'btn-secondary'}" href="/sales?status=open${search ? `&q=${encodeURIComponent(search)}` : ''}">متبقي عليها</a>
          </div>
          <form method="get" action="/sales" class="search-form">
            ${status === 'open' ? '<input type="hidden" name="status" value="open">' : ''}
            <input type="search" name="q" value="${escapeHtml(search)}" placeholder="ابحث برقم الفاتورة أو اسم/موبايل العميل...">
            <button type="submit" class="btn btn-small btn-secondary">بحث</button>
            ${search ? `<a class="btn btn-small btn-secondary" href="/sales${status === 'open' ? '?status=open' : ''}">الكل</a>` : ''}
          </form>
        </div>
        ${sales.length ? `
          <div class="table-wrap">
            <table data-sortable>
              <thead>
                <tr>
                  <th data-sort="text">رقم الفاتورة</th>
                  <th data-sort="date">التاريخ</th>
                  <th data-sort="text">العميل</th>
                  <th data-sort="number">الصافي</th>
                  <th data-sort="number">المدفوع</th>
                  <th data-sort="number">المتبقي</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : (search
          ? '<div class="empty-state"><p>مفيش فواتير بيع مطابقة للبحث.</p><a class="btn btn-secondary" href="/sales">امسح البحث</a></div>'
          : '<div class="empty-state"><p>مفيش فواتير بيع مطابقة لسه.</p><a class="btn" href="/sales/new">أول فاتورة بيع</a></div>')}
      </section>
    `
  }));
}

function renderSaleForm(req, res, { form = {}, errors = [] } = {}) {
  const products = productsService.listProducts();
  const customers = customersService.listCustomers();
  const units = unitsService.listUnits();
  const safes = getSafeBalances();

  if (!products.length) {
    return res.send(renderPage({
      title: 'فاتورة بيع جديدة',
      active: '/sales',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>فاتورة بيع جديدة</h1></div></header>
        <div class="card empty-state">
          <p>ضيف المنتجات الأول وبعدين سجّل الأرصدة الافتتاحية أو فاتورة توريد عشان تقدر تبيع.</p>
          <a class="btn" href="/products">المنتجات</a>
        </div>
      `
    }));
  }

  form = {
    customer_id: '',
    sale_date: todayInput(),
    discount: '',
    paid_cash: '',
    paid_wallet: '',
    pay_safe: 'cash',
    note: '',
    lines: [],
    ...form
  };

  const lines = form.lines.length ? form.lines : [{ product_id: '', unit_type: 'minor', qty: '', unit_price: '' }];
  const customerOpts = customers.map((c) => (
    `<option value="${c.id}"${String(form.customer_id) === String(c.id) ? ' selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.phone)})</option>`
  )).join('');

  const rowsHtml = lines.map((line) => renderInvoiceLineRow(line, products, 'sale')).join('');
  const templateRow = renderInvoiceLineRow({ product_id: '', unit_type: 'minor', qty: '', unit_price: '' }, products, 'sale');
  const paySection = renderPaymentSection({
    safes,
    paidCash: form.paid_cash,
    paidWallet: form.paid_wallet,
    paySafe: form.pay_safe
  });
  const paidTouched = form.paid_cash !== '' || form.paid_wallet !== '';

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
          <p class="muted">رقم الفاتورة بيتولد تلقائيًا • البيع النقدي الطياري للدفع الكامل فقط</p>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card">
        <script id="products-catalog" type="application/json">${JSON.stringify(products).replace(/</g, '\\u003c')}</script>

        <form method="post" action="/sales" id="invoice-form" class="form invoice-form"
          data-mode="sale"
          data-split-init="${paySection.isSplit ? '1' : '0'}"
          data-paid-touched="${paidTouched ? '1' : '0'}">

          <div class="invoice-meta-grid is-sale">
            <label>
              العميل
              <div class="inline-add-row">
                <select name="customer_id" data-searchable data-placeholder="عميل نقدي (أو ابحث عن عميل)...">
                  <option value="">عميل نقدي (طياري — دفع كامل)</option>
                  ${customerOpts}
                </select>
                <button type="button" class="btn btn-small btn-soft" id="open-quick-party">+ عميل</button>
              </div>
            </label>
            <label>
              تاريخ الفاتورة *
              <input type="date" name="sale_date" value="${escapeHtml(form.sale_date)}" required>
            </label>
            <label>
              الخصم على الفاتورة (اختياري)
              <input type="text" name="discount" inputmode="decimal" placeholder="0.00" value="${escapeHtml(form.discount)}">
            </label>
          </div>

          <label>
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>

          <div class="invoice-lines-section">
            <div class="table-wrap">
              <table class="lines-table invoice-lines-table">
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>الوحدة</th>
                    <th>الكمية</th>
                    <th>سعر البيع</th>
                    <th>إجمالي الصنف</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody id="lines-body">${rowsHtml}</tbody>
              </table>
            </div>
            <div class="invoice-lines-actions">
              <button type="button" id="add-line" class="btn btn-soft">+ إضافة سطر</button>
            </div>
          </div>

          <div class="invoice-totals">
            <div class="invoice-total-item"><span>إجمالي الأصناف</span><strong id="invoice-subtotal">0.00 ج.م</strong></div>
            <div class="invoice-total-item"><span>الخصم</span><strong id="invoice-discount">0.00 ج.م</strong></div>
            <div class="invoice-total-item is-net"><span>صافي الفاتورة</span><strong id="invoice-total">0.00 ج.م</strong></div>
            <div class="invoice-total-item is-remaining"><span>المتبقي على العميل</span><strong id="invoice-remaining">0.00 ج.م</strong></div>
          </div>

          ${paySection.html}

          <div class="invoice-sticky-foot" aria-label="ملخص الفاتورة">
            <div class="sticky-metric"><span>الصافي</span><strong id="sticky-total">0.00 ج.م</strong></div>
            <div class="sticky-metric is-remaining"><span>المتبقي</span><strong id="sticky-remaining">0.00 ج.م</strong></div>
            <button type="submit" class="btn">حفظ الفاتورة</button>
          </div>
        </form>

        <template id="line-template">${templateRow}</template>
      </section>

      ${renderDefineMajorModal(units)}

      <dialog id="quick-party-modal" class="shop-modal" data-endpoint="/customers/quick" data-select="customer_id" aria-labelledby="qp-title">
        <div class="modal-head">
          <h3 id="qp-title">إضافة عميل جديد سريع</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
        </div>
        <div class="form">
          <label>اسم العميل * <input type="text" data-field="name" maxlength="120"></label>
          <label>رقم الموبايل * <input type="tel" data-field="phone" maxlength="40"></label>
          <label>العنوان (اختياري) <input type="text" data-field="address" maxlength="200"></label>
          <span class="quick-add-error" id="qp-error" role="alert"></span>
          <div class="form-actions">
            <button type="button" class="btn" id="qp-save">حفظ واختيار العميل</button>
          </div>
        </div>
      </dialog>

      <script src="/js/invoice-form.js?v=${ASSET_VERSION}"></script>
    `
  }));
}

function renderSaleDetail(req, res, saleId) {
  const sale = salesService.getSale(saleId);
  if (!sale) return null;

  const items = salesService.getSaleItems(sale.id);
  const returns = returnsService.listSaleReturns().filter((r) => r.sale_id === sale.id);
  const payments = salesService.listSalePayments(sale.id);
  const paidAtSale = sale.paid_cash + sale.paid_wallet;
  const laterPaid = sale.later_paid || 0;
  const paid = paidAtSale + laterPaid;
  const remaining = Math.max(0, sale.total - paid - (sale.returned_credit || 0));
  const saved = req.query.saved === '1';

  const rows = items.map((item) => `
    <tr>
      <td>
        <strong>${escapeHtml(item.product_name)}</strong>
        ${item.company_name ? `<div class="muted-small">${escapeHtml(item.company_name)}</div>` : ''}
      </td>
      <td>${escapeHtml(item.unit_label)}${item.unit_factor > 1 ? ` <span class="muted-small">(${item.unit_factor})</span>` : ''}</td>
      <td>${item.qty}</td>
      <td class="money">${formatMoney(item.unit_price)}</td>
      <td class="money"><strong>${formatMoney(item.line_total)}</strong></td>
    </tr>`).join('');

  const returnRows = returns.map((r) => `
    <tr>
      <td>#${r.id}</td>
      <td>${escapeHtml(displayDate(r.return_date))}</td>
      <td class="money">${formatMoney(r.total)}</td>
      <td class="money">${formatMoney(r.credit)}</td>
      <td class="money">${formatMoney(r.refund)}</td>
      <td>${r.refund > 0 ? renderSafeBadge(r.refund_safe) : '—'}</td>
    </tr>`).join('');

  const paymentRows = payments.map((p) => `
    <tr${p.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(p.paid_at))}</td>
      <td>${renderSafeBadge(p.safe)}</td>
      <td class="money">${formatMoney(p.amount)}</td>
      <td>${p.note ? escapeHtml(p.note) : '—'}</td>
      <td>${p.cancelled_at ? '<span class="badge-cancelled">ملغي</span>' : '<span class="status-pill is-paid">سارية</span>'}</td>
    </tr>`).join('');

  return renderPage({
    title: `فاتورة بيع ${sale.invoice_no}`,
    active: '/sales',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة بيع رقم ${escapeHtml(sale.invoice_no)}</h1>
          <p class="muted">${sale.customer_id ? `${escapeHtml(sale.customer_name)} (${escapeHtml(sale.customer_phone)})` : 'عميل نقدي (طياري)'}</p>
        </div>
        <div class="page-actions">
          ${remaining > 0 && sale.customer_id ? `<a class="btn" href="/customers/${sale.customer_id}?sale_id=${sale.id}#record-payment">تسجيل دفعة</a>` : ''}
          <a class="btn" href="/sales/${sale.id}/print" target="_blank">طباعة A4</a>
          <a class="btn btn-secondary" href="/returns/sales/new?sale_id=${sale.id}">تسجيل مرتجع بيع</a>
          <a class="btn btn-secondary" href="/sales/new">فاتورة بيع جديدة</a>
          <a class="btn btn-secondary" href="/sales">كل الفواتير</a>
        </div>
      </header>

      ${saved ? `
        <div class="success-card" role="status">
          <div>
            <span class="success-label">اتحفظت الفاتورة بنجاح • رقم الفاتورة:</span>
            <strong class="success-number">${escapeHtml(sale.invoice_no)}</strong>
            <span class="success-note">تقدر تكتب الرقم ده في الدفتر الورقي أو تطبع الفاتورة A4.</span>
          </div>
          <a class="btn" href="/sales/${sale.id}/print" target="_blank">طباعة A4</a>
        </div>` : ''}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(sale.sale_date))}</strong></div>
          <div><span class="muted-small">إجمالي الأصناف</span><strong class="money">${formatMoney(sale.subtotal)}</strong></div>
          <div><span class="muted-small">الخصم</span><strong class="money">${formatMoney(sale.discount)}</strong></div>
          <div><span class="muted-small">صافي الفاتورة</span><strong class="money">${formatMoney(sale.total)}</strong></div>
          <div><span class="muted-small">مدفوع كاش</span><strong class="money">${formatMoney(sale.paid_cash + (sale.later_paid_cash || 0))}</strong></div>
          <div><span class="muted-small">مدفوع محفظة</span><strong class="money">${formatMoney(sale.paid_wallet + (sale.later_paid_wallet || 0))}</strong></div>
          <div><span class="muted-small">دفعات سداد لاحقة</span><strong class="money">${formatMoney(laterPaid)}</strong></div>
          <div><span class="muted-small">المتبقي</span><strong class="money">${formatMoney(remaining)}</strong></div>
        </div>
        ${sale.note ? `<p class="muted" style="margin-top:14px">ملاحظة: ${escapeHtml(sale.note)}</p>` : ''}
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>أصناف الفاتورة</h2></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الصنف</th>
                <th>الوحدة</th>
                <th>الكمية</th>
                <th>سعر الوحدة</th>
                <th>إجمالي الصنف</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>

      ${returns.length ? `
        <section class="card table-card">
          <div class="card-head"><h2>مرتجعات البيع على الفاتورة</h2></div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المرتجع</th>
                  <th>التاريخ</th>
                  <th>الإجمالي</th>
                  <th>خصم من الحساب</th>
                  <th>رد فلوس</th>
                  <th>الخزنة</th>
                </tr>
              </thead>
              <tbody>${returnRows}</tbody>
            </table>
          </div>
        </section>` : ''}

      ${payments.length ? `
        <section class="card table-card">
          <div class="card-head"><h2>دفعات السداد على الفاتورة</h2></div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الخزنة</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>${paymentRows}</tbody>
            </table>
          </div>
        </section>` : ''}
    `
  });
}

router.get('/', (req, res) => {
  renderSalesList(req, res, {
    search: String(req.query.q || '').trim(),
    status: req.query.status === 'open' ? 'open' : 'all'
  });
});

router.get('/new', (req, res) => {
  renderSaleForm(req, res);
});

router.post('/', (req, res) => {
  const productIds = asArray(req.body.product_id);
  const unitTypes = asArray(req.body.unit_type);
  const qtys = asArray(req.body.qty);
  const prices = asArray(req.body.unit_price);

  const form = {
    customer_id: String(req.body.customer_id || '').trim(),
    sale_date: String(req.body.sale_date || '').trim(),
    discount: String(req.body.discount || '').trim(),
    paid_cash: String(req.body.paid_cash || '').trim(),
    paid_wallet: String(req.body.paid_wallet || '').trim(),
    pay_safe: String(req.body.pay_safe || 'cash'),
    note: String(req.body.note || '').trim(),
    lines: []
  };

  const errors = [];
  const lines = [];

  for (let i = 0; i < productIds.length; i += 1) {
    const productId = String(productIds[i] || '').trim();
    const unitType = String(unitTypes[i] || 'minor').trim();
    const qtyRaw = String(qtys[i] ?? '').trim();
    const priceRaw = String(prices[i] ?? '').trim();

    if (!productId && !qtyRaw && !priceRaw) continue;
    const lineErrors = {};
    let hasLineError = false;

    if (!productId) {
      lineErrors.product_id = true;
      lineErrors.message = 'اختار الصنف.';
      errors.push('اختار الصنف في كل سطر مملوء.');
      hasLineError = true;
    }

    const qty = parseWholeQty(qtyRaw, { min: 1 });
    if (qty === null) {
      lineErrors.qty = true;
      lineErrors.message = lineErrors.message || 'الكمية لازم تكون عدد صحيح 1 على الأقل.';
      errors.push('الكمية في كل سطر لازم تكون عدد صحيح 1 على الأقل (مفيش كسور).');
      hasLineError = true;
    }

    const unitPrice = parseMoney(priceRaw);
    if (unitPrice === null || unitPrice <= 0) {
      lineErrors.unit_price = true;
      lineErrors.message = lineErrors.message || 'اكتب سعر بيع أكبر من صفر.';
      errors.push('اكتب سعر بيع صحيح أكبر من صفر في كل سطر.');
      hasLineError = true;
    }

    form.lines.push({ product_id: productId, unit_type: unitType, qty: qtyRaw, unit_price: priceRaw, errors: hasLineError ? lineErrors : null });
    if (!hasLineError) lines.push({ productId, unitType, qty, unitPrice });
  }

  const discount = form.discount === '' ? 0 : parseMoney(form.discount);
  const paidCash = form.paid_cash === '' ? 0 : parseMoney(form.paid_cash);
  const paidWallet = form.paid_wallet === '' ? 0 : parseMoney(form.paid_wallet);

  if (discount === null || discount < 0) errors.push('اكتب مبلغ الخصم صح.');
  if (paidCash === null || paidCash < 0) errors.push('اكتب المبلغ المدفوع من الكاش صح.');
  if (paidWallet === null || paidWallet < 0) errors.push('اكتب المبلغ المدفوع من المحفظة صح.');

  const uniqueErrors = [...new Set(errors)];
  if (uniqueErrors.length) {
    return renderSaleForm(req, res, { form, errors: uniqueErrors });
  }

  try {
    const { saleId } = salesService.createSale({
      customerId: form.customer_id || null,
      saleDate: form.sale_date,
      lines,
      discount,
      paidCash,
      paidWallet,
      note: form.note
    });
    res.redirect(`/sales/${saleId}?saved=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSaleForm(req, res, { form, errors: [error.userMessage] });
  }
});

router.get('/:id', (req, res, next) => {
  const html = renderSaleDetail(req, res, req.params.id);
  if (!html) return next();
  res.send(html);
});

router.get('/:id/print', (req, res, next) => {
  const sale = salesService.getSale(req.params.id);
  if (!sale) return next();

  const items = salesService.getSaleItems(sale.id);
  const settings = res.locals.settings;
  const shopName = settings.shop_name || 'إدارة المحل';
  const paid = sale.paid_cash + sale.paid_wallet + (sale.later_paid || 0);
  const remaining = Math.max(0, sale.total - paid - (sale.returned_credit || 0));

  const rows = items.map((item) => `
    <tr>
      <td>${escapeHtml(item.product_name)}${item.company_name ? ` (${escapeHtml(item.company_name)})` : ''}</td>
      <td>${escapeHtml(item.unit_label)}</td>
      <td>${item.qty}</td>
      <td class="money">${formatMoney(item.unit_price)}</td>
      <td class="money">${formatMoney(item.line_total)}</td>
    </tr>`).join('');

  res.send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <title>فاتورة بيع ${escapeHtml(sale.invoice_no)}</title>
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}">
  <link rel="stylesheet" href="/css/print.css?v=${ASSET_VERSION}">
</head>
<body class="print-page">
  <div class="print-actions no-print">
    <button type="button" class="btn" onclick="window.print()">طباعة الفاتورة</button>
    <a class="btn btn-secondary" href="/sales/${sale.id}">رجوع للفاتورة</a>
  </div>

  <header class="print-head">
    <div>
      <h1>${escapeHtml(shopName)}</h1>
      ${settings.shop_address ? `<p>${escapeHtml(settings.shop_address)}</p>` : ''}
      ${settings.shop_phone ? `<p>موبايل: ${escapeHtml(settings.shop_phone)}</p>` : ''}
    </div>
    <div class="print-invoice-meta">
      <h2>فاتورة بيع رقم ${escapeHtml(sale.invoice_no)}</h2>
      <p>التاريخ: ${escapeHtml(displayDate(sale.sale_date))}</p>
      <p>العميل: ${sale.customer_id ? escapeHtml(sale.customer_name) : 'عميل نقدي'}</p>
      ${sale.customer_phone ? `<p>موبايل: ${escapeHtml(sale.customer_phone)}</p>` : ''}
      ${sale.customer_address ? `<p>العنوان: ${escapeHtml(sale.customer_address)}</p>` : ''}
    </div>
  </header>

  <table class="print-table">
    <thead>
      <tr>
        <th>الصنف</th>
        <th>الوحدة</th>
        <th>الكمية</th>
        <th>سعر الوحدة</th>
        <th>إجمالي الصنف</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="print-totals">
    ${sale.discount > 0 ? `
      <div><span>إجمالي الأصناف:</span><strong class="money">${formatMoney(sale.subtotal)}</strong></div>
      <div><span>الخصم:</span><strong class="money">${formatMoney(sale.discount)}</strong></div>
    ` : ''}
    <div><span>صافي الفاتورة:</span><strong class="money">${formatMoney(sale.total)}</strong></div>
    <div><span>المدفوع:</span><strong class="money">${formatMoney(paid)}</strong></div>
    <div><span>المتبقي:</span><strong class="money">${formatMoney(remaining)}</strong></div>
  </div>

  ${sale.note ? `<p class="print-note">ملاحظة: ${escapeHtml(sale.note)}</p>` : ''}

  <footer class="print-footer">
    <span>${escapeHtml(shopName)}</span>
    <span>شكرًا لتعاملكم معنا</span>
  </footer>
</body>
</html>`);
});

module.exports = router;
