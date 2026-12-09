const express = require('express');
const { ASSET_VERSION, renderPage, renderErrors, renderSafeSelector, renderSafeBadge } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney } = require('../lib/money');
const { parseWholeQty } = require('../lib/quantity');
const { todayInput, displayDate } = require('../lib/date');
const { getSafeBalances, safeLabel } = require('../services/safesService');
const salesService = require('../services/salesService');
const purchasesService = require('../services/purchasesService');
const returnsService = require('../services/returnsService');

const router = express.Router();

function tabs(active) {
  return `<nav class="tabs" aria-label="المرتجعات">
    <a class="tab${active === 'sales' ? ' is-active' : ''}" href="/returns">مرتجع بيع</a>
    <a class="tab${active === 'purchases' ? ' is-active' : ''}" href="/returns/purchases">مرتجع توريد</a>
  </nav>`;
}

function renderSaleReturnsList(req, res, { notice = '' } = {}) {
  const returns = returnsService.listSaleReturns();
  const rows = returns.map((item) => `
    <tr>
      <td>#${item.id}</td>
      <td>${escapeHtml(displayDate(item.return_date))}</td>
      <td><a class="link" href="/sales/${item.sale_id}">${escapeHtml(item.invoice_no)}</a></td>
      <td>${item.customer_name ? escapeHtml(item.customer_name) : 'عميل نقدي'}</td>
      <td class="money">${formatMoney(item.total)}</td>
      <td class="money">${formatMoney(item.credit)}</td>
      <td class="money">${formatMoney(item.refund)}</td>
      <td>${item.refund > 0 ? renderSafeBadge(item.refund_safe) : '—'}</td>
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
          <p class="muted">تسجيل ومتابعة مرتجعات البيع والتوريد</p>
        </div>
        <div class="page-actions">
          <a class="btn" href="/returns/sales/new">مرتجع بيع جديد</a>
        </div>
      </header>

      ${tabs('sales')}
      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}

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
                  <th>خصم من الحساب</th>
                  <th>رد فلوس</th>
                  <th>الخزنة</th>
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

function renderPurchaseReturnsList(req, res, { notice = '' } = {}) {
  const returns = returnsService.listPurchaseReturns();
  const rows = returns.map((item) => `
    <tr>
      <td>#${item.id}</td>
      <td>${escapeHtml(displayDate(item.return_date))}</td>
      <td><a class="link" href="/purchases/${item.purchase_id}">#${item.purchase_id}${item.invoice_no ? ` (${escapeHtml(item.invoice_no)})` : ''}</a></td>
      <td>${escapeHtml(item.supplier_name)}</td>
      <td class="money">${formatMoney(item.total)}</td>
      <td class="money">${formatMoney(item.credit)}</td>
      <td class="money">${formatMoney(item.refund)}</td>
      <td>${item.refund > 0 ? renderSafeBadge(item.refund_safe) : '—'}</td>
      <td>${item.note ? escapeHtml(item.note) : '—'}</td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'مرتجعات التوريد',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المرتجعات</h1>
          <p class="muted">تسجيل ومتابعة مرتجعات البيع والتوريد</p>
        </div>
        <div class="page-actions">
          <a class="btn" href="/returns/purchases/new">مرتجع توريد جديد</a>
        </div>
      </header>

      ${tabs('purchases')}
      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}

      <section class="card table-card">
        <div class="card-head">
          <h2>مرتجعات التوريد</h2>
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
                  <th>خصم من الحساب</th>
                  <th>استرداد فلوس</th>
                  <th>الخزنة</th>
                  <th>ملاحظة</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش مرتجعات توريد لسه.</p></div>'}
      </section>
    `
  }));
}

function renderSaleReturnForm(req, res, { saleId = null, form = {}, errors = [] } = {}) {
  const sales = salesService.listSales();
  if (!sales.length) {
    return res.send(renderPage({
      title: 'مرتجع بيع جديد',
      active: '/returns',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>مرتجع بيع جديد</h1></div></header>
        ${tabs('sales')}
        <div class="card empty-state">
          <p>مفيش فواتير بيع لسه.</p>
          <a class="btn" href="/sales/new">فاتورة بيع جديدة</a>
        </div>
      `
    }));
  }

  const context = saleId ? returnsService.getSaleReturnContext(saleId) : null;
  if (saleId && !context) errors = errors.concat('فاتورة البيع مش موجودة.');

  const saleOptions = sales.map((s) => (
    `<option value="${s.id}"${String(s.id) === String(saleId || '') ? ' selected' : ''}>${escapeHtml(s.invoice_no)} — ${escapeHtml(displayDate(s.sale_date))} — ${s.customer_name ? escapeHtml(s.customer_name) : 'عميل نقدي'} — ${formatMoney(s.total)}</option>`
  )).join('');

  form = {
    return_date: todayInput(),
    settlement_mode: 'invoice',
    refund_safe: context ? context.defaultSafe : 'cash',
    note: '',
    qty: {},
    ...form
  };

  let details = '<div class="card empty-state"><p>اختار فاتورة بيع من فوق عشان تظهر أصنافها.</p></div>';

  if (context) {
    const { sale, items, remainingItems, remainingSaleTotal, partyBalance, invoiceOpenDebt, hasOlderAccountDebt } = context;
    const safes = getSafeBalances();
    const paid = sale.paid_cash + sale.paid_wallet + (sale.later_paid || 0);

    if (!remainingItems.length) {
      details = '<div class="card empty-state"><p>كل أصناف الفاتورة دي اتارجعت بالفعل.</p></div>';
    } else {
      const rows = items.map((item) => {
        const remaining = item.qty - item.returned_qty;
        const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);
        const input = remaining > 0
          ? `<input type="number" name="qty_${item.id}" class="return-qty" min="0" max="${remaining}" step="1" data-price="${item.unit_price}" data-remaining-qty="${remaining}" data-remaining-total="${remainingTotal}" value="${escapeHtml(form.qty[item.id] ?? '')}" placeholder="0">`
          : '<span class="muted-small">مرتجع بالكامل</span>';

        return `
          <tr>
            <td><strong>${escapeHtml(item.product_name)}</strong></td>
            <td>${escapeHtml(item.unit_label)}</td>
            <td>${item.qty}</td>
            <td>${item.returned_qty}</td>
            <td>${remaining}</td>
            <td class="money">${formatMoney(item.unit_price)}</td>
            <td>${input}</td>
            <td class="return-line-total money">0.00 ج.م</td>
          </tr>`;
      }).join('');

      details = `
        <section class="card">
          <div class="info-grid">
            <div><span class="muted-small">رقم الفاتورة</span><strong>${escapeHtml(sale.invoice_no)}</strong></div>
            <div><span class="muted-small">العميل</span><strong>${sale.customer_id ? escapeHtml(sale.customer_name) : 'عميل نقدي'}</strong></div>
            <div><span class="muted-small">صافي الفاتورة</span><strong class="money">${formatMoney(sale.total)}</strong></div>
            <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(paid)}</strong></div>
            <div><span class="muted-small">المتبقي على الفاتورة</span><strong class="money">${formatMoney(invoiceOpenDebt)}</strong></div>
            ${sale.customer_id ? `<div><span class="muted-small">إجمالي حساب العميل</span><strong class="money">${formatMoney(partyBalance)}</strong></div>` : ''}
          </div>
        </section>

        <section class="card">
          <form method="post" action="/returns/sales" id="return-form" class="form"
            data-has-party="${sale.customer_id ? '1' : '0'}"
            data-invoice-debt="${invoiceOpenDebt}"
            data-party-balance="${partyBalance}"
            data-invoice-total="${sale.total}"
            data-invoice-subtotal="${sale.subtotal}"
            data-remaining-total="${remainingSaleTotal}">
            <input type="hidden" name="sale_id" value="${sale.id}">

            <div class="form-grid">
              <label>
                تاريخ المرتجع *
                <input type="date" name="return_date" value="${escapeHtml(form.return_date)}" required>
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
            </div>

            ${hasOlderAccountDebt ? `
              <div class="safe-field">
                <span class="field-label">طريقة تسوية المرتجع (العميل عليه حساب قديم بجانب الفاتورة)</span>
                <div class="safe-pills">
                  <label class="safe-pill">
                    <input type="radio" name="settlement_mode" value="invoice"${form.settlement_mode !== 'account' ? ' checked' : ''}>
                    <span>على الفاتورة دي الأول، والمدفوع يرجع فلوس</span>
                  </label>
                  <label class="safe-pill">
                    <input type="radio" name="settlement_mode" value="account"${form.settlement_mode === 'account' ? ' checked' : ''}>
                    <span>خصم المبلغ كله من حساب العميل</span>
                  </label>
                </div>
              </div>` : ''}

            <div id="refund-safe-wrap">
              ${renderSafeSelector({
        name: 'refund_safe',
        selected: form.refund_safe,
        label: 'رد الفلوس من خزنة',
        balances: { cashText: formatMoney(safes.cash), walletText: formatMoney(safes.wallet) }
      })}
            </div>

            <div class="table-wrap">
              <table class="lines-table return-table">
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>الوحدة</th>
                    <th>المباع</th>
                    <th>مرتجع سابق</th>
                    <th>المتاح للارتجاع</th>
                    <th>سعر الوحدة</th>
                    <th>الكمية المرتجعة</th>
                    <th>إجمالي الصنف</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>

            <div class="invoice-totals">
              ${sale.discount > 0 ? '<div>إجمالي قبل الخصم: <strong id="return-gross">0.00 ج.م</strong></div>' : ''}
              <div>صافي المرتجع: <strong id="return-total">0.00 ج.م</strong></div>
              <div>خصم من الحساب: <strong id="return-credit">0.00 ج.م</strong></div>
              <div>يرجع فلوس للعميل: <strong id="return-refund">0.00 ج.م</strong></div>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn">حفظ مرتجع البيع</button>
              <a class="btn btn-secondary" href="/returns">رجوع</a>
            </div>
          </form>
        </section>

        <script src="/js/return-form.js?v=${ASSET_VERSION}"></script>
      `;
    }
  }

  res.send(renderPage({
    title: 'مرتجع بيع جديد',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head"><div><h1>مرتجع بيع جديد</h1></div></header>
      ${tabs('sales')}
      ${renderErrors(errors)}

      <section class="card">
        <h2>اختار فاتورة البيع</h2>
        <form method="get" action="/returns/sales/new" class="form-grid">
          <label>
            الفاتورة
            <select name="sale_id" data-searchable data-placeholder="ابحث برقم الفاتورة أو اسم العميل..." required>
              <option value="">اختار فاتورة</option>
              ${saleOptions}
            </select>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn btn-secondary">عرض الأصناف</button>
          </div>
        </form>
      </section>

      ${details}
    `
  }));
}

function renderPurchaseReturnForm(req, res, { purchaseId = null, form = {}, errors = [] } = {}) {
  const purchases = purchasesService.listPurchases();
  if (!purchases.length) {
    return res.send(renderPage({
      title: 'مرتجع توريد جديد',
      active: '/returns',
      settings: res.locals.settings,
      content: `
        <header class="page-head"><div><h1>مرتجع توريد جديد</h1></div></header>
        ${tabs('purchases')}
        <div class="card empty-state">
          <p>مفيش فواتير توريد لسه.</p>
          <a class="btn" href="/purchases/new">فاتورة توريد جديدة</a>
        </div>
      `
    }));
  }

  const context = purchaseId ? returnsService.getPurchaseReturnContext(purchaseId) : null;
  if (purchaseId && !context) errors = errors.concat('فاتورة التوريد مش موجودة.');

  const purchaseOptions = purchases.map((p) => (
    `<option value="${p.id}"${String(p.id) === String(purchaseId || '') ? ' selected' : ''}>#${p.id}${p.invoice_no ? ` (${escapeHtml(p.invoice_no)})` : ''} — ${escapeHtml(displayDate(p.purchase_date))} — ${escapeHtml(p.supplier_name)} — ${formatMoney(p.total)}</option>`
  )).join('');

  form = {
    return_date: todayInput(),
    settlement_mode: 'invoice',
    refund_safe: context ? context.defaultSafe : 'cash',
    note: '',
    qty: {},
    ...form
  };

  let details = '<div class="card empty-state"><p>اختار فاتورة توريد من فوق عشان تظهر أصنافها.</p></div>';

  if (context) {
    const { purchase, items, remainingItems, remainingPurchaseTotal, partyBalance, invoiceOpenDebt, hasOlderAccountDebt } = context;
    const safes = getSafeBalances();
    const paid = purchase.paid_cash + purchase.paid_wallet + (purchase.later_paid || 0);

    if (!remainingItems.length) {
      details = '<div class="card empty-state"><p>مفيش أصناف متبقية ينفع ترجعها للمورد (أو المخزون اتباع).</p></div>';
    } else {
      const rows = items.map((item) => {
        const remainingInvoice = item.qty - item.returned_qty;
        const maxByStock = Math.floor(item.current_stock_qty / item.unit_factor);
        const maxQty = Math.min(remainingInvoice, maxByStock);
        const remainingTotal = Math.max(0, item.line_total - item.returned_line_total);
        const input = maxQty > 0
          ? `<input type="number" name="qty_${item.id}" class="return-qty" min="0" max="${maxQty}" step="1" data-price="${item.unit_price}" data-remaining-qty="${remainingInvoice}" data-remaining-total="${remainingTotal}" value="${escapeHtml(form.qty[item.id] ?? '')}" placeholder="0">`
          : '<span class="muted-small">المخزون غير متاح</span>';

        return `
          <tr>
            <td><strong>${escapeHtml(item.product_name)}</strong></td>
            <td>${escapeHtml(item.unit_label)}</td>
            <td>${item.qty}</td>
            <td>${item.returned_qty}</td>
            <td>${maxQty}</td>
            <td class="money">${formatMoney(item.unit_price)}</td>
            <td>${input}</td>
            <td class="return-line-total money">0.00 ج.م</td>
          </tr>`;
      }).join('');

      details = `
        <section class="card">
          <div class="info-grid">
            <div><span class="muted-small">الفاتورة</span><strong>#${purchase.id}${purchase.invoice_no ? ` (${escapeHtml(purchase.invoice_no)})` : ''}</strong></div>
            <div><span class="muted-small">المورد</span><strong>${escapeHtml(purchase.supplier_name)}</strong></div>
            <div><span class="muted-small">صافي الفاتورة</span><strong class="money">${formatMoney(purchase.total)}</strong></div>
            <div><span class="muted-small">المدفوع</span><strong class="money">${formatMoney(paid)}</strong></div>
            <div><span class="muted-small">المتبقي على الفاتورة</span><strong class="money">${formatMoney(invoiceOpenDebt)}</strong></div>
            <div><span class="muted-small">إجمالي حساب المورد</span><strong class="money">${formatMoney(partyBalance)}</strong></div>
          </div>
        </section>

        <section class="card">
          <form method="post" action="/returns/purchases" id="return-form" class="form"
            data-has-party="1"
            data-invoice-debt="${invoiceOpenDebt}"
            data-party-balance="${partyBalance}"
            data-invoice-total="${purchase.total}"
            data-invoice-subtotal="${purchase.subtotal}"
            data-remaining-total="${remainingPurchaseTotal}">
            <input type="hidden" name="purchase_id" value="${purchase.id}">

            <div class="form-grid">
              <label>
                تاريخ المرتجع *
                <input type="date" name="return_date" value="${escapeHtml(form.return_date)}" required>
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
            </div>

            ${hasOlderAccountDebt ? `
              <div class="safe-field">
                <span class="field-label">طريقة تسوية المرتجع</span>
                <div class="safe-pills">
                  <label class="safe-pill">
                    <input type="radio" name="settlement_mode" value="invoice"${form.settlement_mode !== 'account' ? ' checked' : ''}>
                    <span>على الفاتورة دي الأول، والباقي يرجع فلوس</span>
                  </label>
                  <label class="safe-pill">
                    <input type="radio" name="settlement_mode" value="account"${form.settlement_mode === 'account' ? ' checked' : ''}>
                    <span>خصم المبلغ كله من حساب المورد</span>
                  </label>
                </div>
              </div>` : ''}

            <div id="refund-safe-wrap">
              ${renderSafeSelector({
        name: 'refund_safe',
        selected: form.refund_safe,
        label: 'استلام الفلوس في خزنة',
        balances: { cashText: formatMoney(safes.cash), walletText: formatMoney(safes.wallet) }
      })}
            </div>

            <div class="table-wrap">
              <table class="lines-table return-table">
                <thead>
                  <tr>
                    <th>الصنف</th>
                    <th>الوحدة</th>
                    <th>المشتري</th>
                    <th>مرتجع سابق</th>
                    <th>المتاح للارتجاع</th>
                    <th>سعر الوحدة</th>
                    <th>الكمية المرتجعة</th>
                    <th>إجمالي الصنف</th>
                  </tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>
            </div>

            <div class="invoice-totals">
              ${purchase.discount > 0 ? '<div>إجمالي قبل الخصم: <strong id="return-gross">0.00 ج.م</strong></div>' : ''}
              <div>صافي المرتجع: <strong id="return-total">0.00 ج.م</strong></div>
              <div>خصم من الحساب: <strong id="return-credit">0.00 ج.م</strong></div>
              <div>يسترد فلوس من المورد: <strong id="return-refund">0.00 ج.م</strong></div>
            </div>

            <div class="form-actions">
              <button type="submit" class="btn">حفظ مرتجع التوريد</button>
              <a class="btn btn-secondary" href="/returns/purchases">رجوع</a>
            </div>
          </form>
        </section>

        <script src="/js/return-form.js?v=${ASSET_VERSION}"></script>
      `;
    }
  }

  res.send(renderPage({
    title: 'مرتجع توريد جديد',
    active: '/returns',
    settings: res.locals.settings,
    content: `
      <header class="page-head"><div><h1>مرتجع توريد جديد</h1></div></header>
      ${tabs('purchases')}
      ${renderErrors(errors)}

      <section class="card">
        <h2>اختار فاتورة التوريد</h2>
        <form method="get" action="/returns/purchases/new" class="form-grid">
          <label>
            الفاتورة
            <select name="purchase_id" data-searchable data-placeholder="ابحث برقم الفاتورة أو اسم المورد..." required>
              <option value="">اختار فاتورة</option>
              ${purchaseOptions}
            </select>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn btn-secondary">عرض الأصناف</button>
          </div>
        </form>
      </section>

      ${details}
    `
  }));
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتسجل مرتجع البيع واتعدّل المخزون والخزنة.' : '';
  renderSaleReturnsList(req, res, { notice });
});

router.get('/purchases', (req, res) => {
  const notice = req.query.saved === '1' ? 'اتسجل مرتجع التوريد واتعدّل المخزون والخزنة.' : '';
  renderPurchaseReturnsList(req, res, { notice });
});

router.get('/sales/new', (req, res) => {
  renderSaleReturnForm(req, res, { saleId: req.query.sale_id || null });
});

router.post('/sales', (req, res) => {
  const saleId = String(req.body.sale_id || '').trim();
  const form = {
    return_date: String(req.body.return_date || '').trim(),
    settlement_mode: String(req.body.settlement_mode || 'invoice'),
    refund_safe: String(req.body.refund_safe || 'cash'),
    note: String(req.body.note || '').trim(),
    qty: {}
  };

  const items = saleId ? salesService.getSaleItems(Number(saleId)) : [];
  const lines = [];
  const errors = [];

  for (const item of items) {
    const raw = String(req.body[`qty_${item.id}`] ?? '').trim();
    form.qty[item.id] = raw;
    if (raw === '' || raw === '0') continue;

    const qty = parseWholeQty(raw, { min: 1 });
    if (qty === null) {
      errors.push(`الكمية المرتجعة للمنتج "${item.product_name}" لازم تكون عدد صحيح 1 على الأقل.`);
      continue;
    }
    lines.push({ saleItemId: item.id, qty });
  }

  if (errors.length) {
    return renderSaleReturnForm(req, res, { saleId, form, errors });
  }

  try {
    returnsService.createSaleReturn({
      saleId,
      returnDate: form.return_date,
      lines,
      settlementMode: form.settlement_mode,
      refundSafe: form.refund_safe,
      note: form.note
    });
    res.redirect('/returns?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSaleReturnForm(req, res, { saleId, form, errors: [error.userMessage] });
  }
});

router.get('/purchases/new', (req, res) => {
  renderPurchaseReturnForm(req, res, { purchaseId: req.query.purchase_id || null });
});

router.post('/purchases', (req, res) => {
  const purchaseId = String(req.body.purchase_id || '').trim();
  const form = {
    return_date: String(req.body.return_date || '').trim(),
    settlement_mode: String(req.body.settlement_mode || 'invoice'),
    refund_safe: String(req.body.refund_safe || 'cash'),
    note: String(req.body.note || '').trim(),
    qty: {}
  };

  const items = purchaseId ? purchasesService.getPurchaseItems(Number(purchaseId)) : [];
  const lines = [];
  const errors = [];

  for (const item of items) {
    const raw = String(req.body[`qty_${item.id}`] ?? '').trim();
    form.qty[item.id] = raw;
    if (raw === '' || raw === '0') continue;

    const qty = parseWholeQty(raw, { min: 1 });
    if (qty === null) {
      errors.push(`الكمية المرتجعة للمنتج "${item.product_name}" لازم تكون عدد صحيح 1 على الأقل.`);
      continue;
    }
    lines.push({ purchaseItemId: item.id, qty });
  }

  if (errors.length) {
    return renderPurchaseReturnForm(req, res, { purchaseId, form, errors });
  }

  try {
    returnsService.createPurchaseReturn({
      purchaseId,
      returnDate: form.return_date,
      lines,
      settlementMode: form.settlement_mode,
      refundSafe: form.refund_safe,
      note: form.note
    });
    res.redirect('/returns/purchases?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderPurchaseReturnForm(req, res, { purchaseId, form, errors: [error.userMessage] });
  }
});

module.exports = router;
