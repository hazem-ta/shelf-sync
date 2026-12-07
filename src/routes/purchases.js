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
const suppliersService = require('../services/suppliersService');
const purchasesService = require('../services/purchasesService');
const returnsService = require('../services/returnsService');

const router = express.Router();

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function renderPurchasesList(req, res, { search = '', status = 'all' } = {}) {
  const purchases = purchasesService.listPurchases({ search, status });

  const rows = purchases.map((p) => {
    const paid = p.paid_cash + p.paid_wallet;
    const remaining = p.total - paid;
    const safeChips = [
      p.paid_cash > 0 ? renderSafeBadge('cash', { text: `كاش ${formatMoney(p.paid_cash)}` }) : '',
      p.paid_wallet > 0 ? renderSafeBadge('wallet', { text: `محفظة ${formatMoney(p.paid_wallet)}` }) : ''
    ].filter(Boolean);
    const safeCell = safeChips.length
      ? `<div class="safe-inline-list">${safeChips.join('')}</div>`
      : '<span class="muted-small">آجل</span>';

    return `
      <tr>
        <td><strong>#${p.id}</strong>${p.invoice_no ? `<div class="muted-small">${escapeHtml(p.invoice_no)}</div>` : ''}</td>
        <td>${escapeHtml(displayDate(p.purchase_date))}</td>
        <td>
          <a class="link" href="/suppliers/${p.supplier_id}">${escapeHtml(p.supplier_name)}</a>
          <div class="muted-small">${escapeHtml(p.supplier_company)}</div>
        </td>
        <td class="money">${formatMoney(p.total)}</td>
        <td>${safeCell}</td>
        <td class="money">${formatMoney(remaining)}</td>
        <td class="row-actions">
          <a class="link" href="/purchases/${p.id}">تفاصيل</a>
          <a class="link" href="/returns/purchases/new?purchase_id=${p.id}">مرتجع</a>
        </td>
      </tr>`;
  }).join('');

  res.send(renderPage({
    title: 'فواتير التوريد',
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فواتير التوريد (الشراء)</h1>
          <p class="muted">تسجيل فواتير الموردين وإضافة البضاعة للمخزون</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/suppliers">صفحة الموردين</a>
          <a class="btn" href="/purchases/new">فاتورة توريد جديدة</a>
        </div>
      </header>

      <section class="card table-card">
        <div class="card-head">
          <div class="filter-pills">
            <h2>سجل التوريدات (${purchases.length})</h2>
            <a class="btn btn-small ${status !== 'open' ? '' : 'btn-secondary'}" href="/purchases${search ? `?q=${encodeURIComponent(search)}` : ''}">الكل</a>
            <a class="btn btn-small ${status === 'open' ? '' : 'btn-secondary'}" href="/purchases?status=open${search ? `&q=${encodeURIComponent(search)}` : ''}">متبقي عليها</a>
          </div>
          <form method="get" action="/purchases" class="search-form">
            ${status === 'open' ? '<input type="hidden" name="status" value="open">' : ''}
            <input type="search" name="q" value="${escapeHtml(search)}" placeholder="ابحث برقم الفاتورة أو اسم المورد أو الشركة...">
            <button type="submit" class="btn btn-small btn-secondary">بحث</button>
          </form>
        </div>
        ${purchases.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>الفاتورة</th>
                  <th>التاريخ</th>
                  <th>المورد</th>
                  <th>الصافي</th>
                  <th>المدفوع</th>
                  <th>المتبقي</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش فواتير توريد مطابقة لسه.</p><a class="btn" href="/purchases/new">أول فاتورة توريد</a></div>'}
      </section>
    `
  }));
}

function renderPurchaseForm(req, res, { form = {}, errors = [] } = {}) {
  const products = productsService.listProducts();
  const suppliers = suppliersService.listSuppliers();
  const units = unitsService.listUnits();
  const safes = getSafeBalances();

  form = {
    supplier_id: '',
    invoice_no: '',
    purchase_date: todayInput(),
    discount: '',
    paid_cash: '',
    paid_wallet: '',
    pay_safe: 'cash',
    note: '',
    lines: [],
    ...form
  };

  const lines = form.lines.length ? form.lines : [{ product_id: '', unit_type: 'minor', qty: '', unit_price: '' }];
  const supplierOpts = suppliers.map((s) => (
    `<option value="${s.id}"${String(form.supplier_id) === String(s.id) ? ' selected' : ''}>${escapeHtml(s.name)} — ${escapeHtml(s.company)}</option>`
  )).join('');

  const rowsHtml = lines.map((line) => renderInvoiceLineRow(line, products, 'purchase')).join('');
  const templateRow = renderInvoiceLineRow({ product_id: '', unit_type: 'minor', qty: '', unit_price: '' }, products, 'purchase');
  const paySection = renderPaymentSection({
    safes,
    paidCash: form.paid_cash,
    paidWallet: form.paid_wallet,
    paySafe: form.pay_safe
  });
  const paidTouched = form.paid_cash !== '' || form.paid_wallet !== '';

  const unitOpts = units.map((u) => `<option value="${u.id}">${escapeHtml(u.name)}</option>`).join('');

  res.send(renderPage({
    title: 'فاتورة توريد جديدة',
    active: '/purchases',
    settings: res.locals.settings,
    focus: true,
    focusBack: '/purchases',
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة توريد جديدة</h1>
          <p class="muted">إضافة بضاعة جديدة للمخزون وتحديث آخر سعر شراء تلقائيًا</p>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card">
        <script id="products-catalog" type="application/json">${JSON.stringify(products).replace(/</g, '\\u003c')}</script>

        <form method="post" action="/purchases" id="invoice-form" class="form invoice-form"
          data-mode="purchase"
          data-split-init="${paySection.isSplit ? '1' : '0'}"
          data-paid-touched="${paidTouched ? '1' : '0'}">

          <div class="invoice-meta-grid is-purchase">
            <label>
              المورد *
              <div class="inline-add-row">
                <select name="supplier_id" data-searchable data-placeholder="ابحث عن المورد..." required>
                  <option value="">اختار المورد</option>
                  ${supplierOpts}
                </select>
                <button type="button" class="btn btn-small btn-soft" id="open-quick-party">+ مورد</button>
              </div>
            </label>
            <label>
              تاريخ الفاتورة *
              <input type="date" name="purchase_date" value="${escapeHtml(form.purchase_date)}" required>
            </label>
            <label>
              رقم فاتورة المورد (اختياري)
              <input type="text" name="invoice_no" maxlength="60" value="${escapeHtml(form.invoice_no)}">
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
                    <th>سعر الشراء</th>
                    <th>إجمالي الصنف</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody id="lines-body">${rowsHtml}</tbody>
              </table>
            </div>
            <div class="invoice-lines-actions">
              <button type="button" id="add-line" class="btn btn-soft">+ إضافة سطر</button>
              <button type="button" id="open-quick-product" class="btn btn-secondary">+ تعريف صنف جديد سريع</button>
            </div>
          </div>

          <div class="invoice-totals">
            <div class="invoice-total-item"><span>إجمالي الأصناف</span><strong id="invoice-subtotal">0.00 ج.م</strong></div>
            <div class="invoice-total-item"><span>الخصم</span><strong id="invoice-discount">0.00 ج.م</strong></div>
            <div class="invoice-total-item is-net"><span>صافي الفاتورة</span><strong id="invoice-total">0.00 ج.م</strong></div>
            <div class="invoice-total-item is-remaining"><span>المتبقي للمورد</span><strong id="invoice-remaining">0.00 ج.م</strong></div>
          </div>

          ${paySection.html}

          <div class="form-actions invoice-submit-bar">
            <button type="submit" class="btn">حفظ فاتورة التوريد</button>
            <a class="btn btn-secondary" href="/purchases">رجوع</a>
          </div>
        </form>

        <template id="line-template">${templateRow}</template>
      </section>

      ${renderDefineMajorModal(units)}

      <dialog id="quick-party-modal" class="shop-modal" data-endpoint="/suppliers/quick" data-select="supplier_id">
        <div class="modal-head">
          <h3>إضافة مورد جديد سريع</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
        </div>
        <div class="form">
          <label>اسم المورد * <input type="text" data-field="name" maxlength="120"></label>
          <label>رقم الموبايل * <input type="tel" data-field="phone" maxlength="40"></label>
          <label>اسم الشركة * <input type="text" data-field="company" maxlength="120"></label>
          <span class="quick-add-error" id="qp-error" role="alert"></span>
          <div class="form-actions">
            <button type="button" class="btn" id="qp-save">حفظ واختيار المورد</button>
          </div>
        </div>
      </dialog>

      <dialog id="quick-product-modal" class="shop-modal">
        <div class="modal-head">
          <h3>تعريف صنف جديد سريع (يبدأ بكمية 0)</h3>
          <button type="button" class="btn btn-small btn-secondary" data-close-modal>إغلاق</button>
        </div>
        <div class="form">
          <label>اسم المنتج * <input type="text" id="qprod-name" maxlength="120"></label>
          <label>اسم الشركة / الماركة <input type="text" id="qprod-company" maxlength="120"></label>
          <label>
            الوحدة الصغرى *
            <select id="qprod-minor-unit">${unitOpts}</select>
          </label>
          <label>سعر الشراء للصغرى * <input type="text" id="qprod-buy" inputmode="decimal"></label>
          <label>سعر البيع للصغرى * <input type="text" id="qprod-sell" inputmode="decimal"></label>
          <label>حد تنبيه النواقص <input type="number" id="qprod-threshold" min="0" step="1" value="5"></label>
          <span class="quick-add-error" id="qprod-error" role="alert"></span>
          <div class="form-actions">
            <button type="button" class="btn" id="qprod-save">حفظ وإضافة للفاتورة</button>
          </div>
        </div>
      </dialog>

      <script src="/js/invoice-form.js?v=${ASSET_VERSION}"></script>
    `
  }));
}

function renderPurchaseDetail(req, res, purchaseId) {
  const purchase = purchasesService.getPurchase(purchaseId);
  if (!purchase) return null;

  const items = purchasesService.getPurchaseItems(purchase.id);
  const returns = returnsService.listPurchaseReturns().filter((r) => r.purchase_id === purchase.id);
  const paid = purchase.paid_cash + purchase.paid_wallet;
  const remaining = purchase.total - paid;
  const saved = req.query.saved === '1';

  const priceWarnings = items.filter((item) => {
    const curSale = item.unit_type === 'major' ? item.major_sale_price : item.minor_sale_price;
    return curSale && item.unit_price >= curSale;
  });

  const rows = items.map((item) => `
    <tr>
      <td>
        <a class="link" href="/products/${item.product_id}/edit"><strong>${escapeHtml(item.product_name)}</strong></a>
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

  return renderPage({
    title: `فاتورة توريد #${purchase.id}`,
    active: '/purchases',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>فاتورة توريد #${purchase.id}</h1>
          <p class="muted">${escapeHtml(purchase.supplier_name)} — ${escapeHtml(purchase.supplier_company)}</p>
        </div>
        <div class="page-actions">
          <a class="btn" href="/returns/purchases/new?purchase_id=${purchase.id}">تسجيل مرتجع توريد</a>
          <a class="btn btn-secondary" href="/suppliers/${purchase.supplier_id}">كشف حساب المورد</a>
          <a class="btn btn-secondary" href="/purchases">كل فواتير التوريد</a>
        </div>
      </header>

      ${saved ? '<div class="notice" role="status">اتحفظت فاتورة التوريد وزادت الكميات في المخزون.</div>' : ''}

      ${priceWarnings.length ? `
        <div class="alert-warning" role="alert">
          <strong>تنبيه تسعير:</strong> فيه أصناف في الفاتورة دي سعر شرائها الجديد وصل أو عدى سعر البيع الحالي:
          <ul>
            ${priceWarnings.map((w) => `<li>${escapeHtml(w.product_name)} (${escapeHtml(w.unit_label)}): الشراء ${formatMoney(w.unit_price)} — البيع الحالي ${formatMoney(w.unit_type === 'major' ? w.major_sale_price : w.minor_sale_price)} (<a class="link" href="/products/${w.product_id}/edit">عدّل سعر البيع</a>)</li>`).join('')}
          </ul>
        </div>` : ''}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">التاريخ</span><strong>${escapeHtml(displayDate(purchase.purchase_date))}</strong></div>
          <div><span class="muted-small">رقم فاتورة المورد</span><strong>${purchase.invoice_no ? escapeHtml(purchase.invoice_no) : '—'}</strong></div>
          <div><span class="muted-small">إجمالي الأصناف</span><strong class="money">${formatMoney(purchase.subtotal)}</strong></div>
          <div><span class="muted-small">الخصم</span><strong class="money">${formatMoney(purchase.discount)}</strong></div>
          <div><span class="muted-small">الصافي</span><strong class="money">${formatMoney(purchase.total)}</strong></div>
          <div><span class="muted-small">مدفوع كاش</span><strong class="money">${formatMoney(purchase.paid_cash)}</strong></div>
          <div><span class="muted-small">مدفوع محفظة</span><strong class="money">${formatMoney(purchase.paid_wallet)}</strong></div>
          <div><span class="muted-small">المتبقي للمورد</span><strong class="money">${formatMoney(remaining)}</strong></div>
        </div>
        ${purchase.note ? `<p class="muted" style="margin-top:14px">ملاحظة: ${escapeHtml(purchase.note)}</p>` : ''}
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
                <th>سعر الشراء</th>
                <th>إجمالي الصنف</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>

      ${returns.length ? `
        <section class="card table-card">
          <div class="card-head"><h2>مرتجعات التوريد على الفاتورة</h2></div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>المرتجع</th>
                  <th>التاريخ</th>
                  <th>الإجمالي</th>
                  <th>خصم من الحساب</th>
                  <th>استرداد فلوس</th>
                  <th>الخزنة</th>
                </tr>
              </thead>
              <tbody>${returnRows}</tbody>
            </table>
          </div>
        </section>` : ''}
    `
  });
}

router.get('/', (req, res) => {
  renderPurchasesList(req, res, {
    search: String(req.query.q || '').trim(),
    status: req.query.status === 'open' ? 'open' : 'all'
  });
});

router.get('/new', (req, res) => {
  renderPurchaseForm(req, res);
});

router.post('/', (req, res) => {
  const productIds = asArray(req.body.product_id);
  const unitTypes = asArray(req.body.unit_type);
  const qtys = asArray(req.body.qty);
  const prices = asArray(req.body.unit_price);

  const form = {
    supplier_id: String(req.body.supplier_id || '').trim(),
    invoice_no: String(req.body.invoice_no || '').trim(),
    purchase_date: String(req.body.purchase_date || '').trim(),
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
    form.lines.push({ product_id: productId, unit_type: unitType, qty: qtyRaw, unit_price: priceRaw });

    const qty = parseWholeQty(qtyRaw, { min: 1 });
    if (qty === null) {
      errors.push('الكمية في كل سطر لازم تكون عدد صحيح 1 على الأقل (مفيش كسور).');
      continue;
    }

    const unitPrice = parseMoney(priceRaw);
    if (unitPrice === null || unitPrice <= 0) {
      errors.push('اكتب سعر شراء صحيح أكبر من صفر في كل سطر.');
      continue;
    }

    lines.push({ productId, unitType, qty, unitPrice });
  }

  const discount = form.discount === '' ? 0 : parseMoney(form.discount);
  const paidCash = form.paid_cash === '' ? 0 : parseMoney(form.paid_cash);
  const paidWallet = form.paid_wallet === '' ? 0 : parseMoney(form.paid_wallet);

  if (discount === null || discount < 0) errors.push('اكتب مبلغ الخصم صح.');
  if (paidCash === null || paidCash < 0) errors.push('اكتب المبلغ المدفوع من الكاش صح.');
  if (paidWallet === null || paidWallet < 0) errors.push('اكتب المبلغ المدفوع من المحفظة صح.');

  if (errors.length) {
    return renderPurchaseForm(req, res, { form, errors });
  }

  try {
    const { purchaseId } = purchasesService.createPurchase({
      supplierId: form.supplier_id,
      invoiceNo: form.invoice_no,
      purchaseDate: form.purchase_date,
      lines,
      discount,
      paidCash,
      paidWallet,
      note: form.note
    });
    res.redirect(`/purchases/${purchaseId}?saved=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    renderPurchaseForm(req, res, { form, errors: [error.userMessage] });
  }
});

router.get('/:id', (req, res, next) => {
  const html = renderPurchaseDetail(req, res, req.params.id);
  if (!html) return next();
  res.send(html);
});

module.exports = router;
