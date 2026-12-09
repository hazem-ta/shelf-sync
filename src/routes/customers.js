const express = require('express');
const { ASSET_VERSION, renderPage, renderErrors, renderSafeSelector, renderSafeBadge } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { todayInput, displayDate } = require('../lib/date');
const { getSafeBalances } = require('../services/safesService');
const customersService = require('../services/customersService');

const router = express.Router();

function renderCustomersPage(req, res, { form = {}, errors = [], notice = '', search = '' } = {}) {
  const customers = customersService.listCustomers({ search });
  const totalDebt = customers.reduce((sum, c) => sum + Math.max(c.balance, 0), 0);
  const isUnfilteredEmpty = !search && customers.length === 0;
  const hasFormInput = Boolean(form.name || form.phone || form.address || form.opening_balance || form.note);
  const openAddPanel = isUnfilteredEmpty || errors.length > 0 || hasFormInput;

  const rows = customers.map((customer) => `
    <tr>
      <td><strong>${escapeHtml(customer.name)}</strong></td>
      <td>${escapeHtml(customer.phone)}</td>
      <td>${customer.address ? escapeHtml(customer.address) : '—'}</td>
      <td class="money" data-sort-value="${customer.balance}">${formatMoney(customer.balance)}</td>
      <td data-sort-value="${customer.sales_count}">${customer.sales_count}</td>
      <td class="row-actions">
        <a class="link" href="/customers/${customer.id}">كشف الحساب</a>
        <a class="link" href="/customers/${customer.id}/edit">تعديل</a>
      </td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'العملاء',
    active: '/customers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>العملاء</h1>
          <p class="muted">إدارة بيانات العملاء وكشوف الحساب وتحصيل الدفعات</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/sales">فواتير البيع</a>
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}

      <section class="summary-grid" aria-label="ملخص العملاء">
        <div class="summary-tile">
          <span class="summary-label">عدد العملاء المعروض</span>
          <strong class="summary-value">${customers.length}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">إجمالي المتبقي على العملاء</span>
          <strong class="summary-value">${formatMoney(totalDebt)}</strong>
        </div>
      </section>

      <section class="card add-panel-card">
        <details class="add-panel"${openAddPanel ? ' open' : ''}>
          <summary class="add-panel-summary"><span>+ إضافة عميل جديد</span></summary>
          <div class="add-panel-body">
            <form method="post" action="/customers" class="form-grid">
              <label>
                اسم العميل *
                <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
              </label>
              <label>
                رقم الموبايل *
                <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}" required>
              </label>
              <label>
                العنوان (اختياري)
                <input type="text" name="address" maxlength="200" value="${escapeHtml(form.address)}">
              </label>
              <label>
                رصيد سابق على العميل (اختياري)
                <input type="text" name="opening_balance" inputmode="decimal" placeholder="0.00" value="${escapeHtml(form.opening_balance)}">
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
              <div class="form-actions">
                <button type="submit" class="btn">إضافة العميل</button>
              </div>
            </form>
          </div>
        </details>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كل العملاء (${customers.length})</h2>
          <form method="get" action="/customers" class="search-form">
            <input type="search" name="q" value="${escapeHtml(search)}" placeholder="ابحث بالاسم أو الموبايل أو العنوان...">
            <button type="submit" class="btn btn-small btn-secondary">بحث</button>
            ${search ? '<a class="btn btn-small btn-secondary" href="/customers">الكل</a>' : ''}
          </form>
        </div>
        ${customers.length ? `
          <div class="table-wrap">
            <table data-sortable>
              <thead>
                <tr>
                  <th data-sort="text">العميل</th>
                  <th>الموبايل</th>
                  <th>العنوان</th>
                  <th data-sort="number">المتبقي عليه</th>
                  <th data-sort="number">عدد الفواتير</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : (search
            ? '<div class="empty-state"><p>مفيش عملاء مطابقين. ضيف عميل جديد من الفورم فوق.</p><a class="btn btn-secondary" href="/customers">امسح البحث</a></div>'
            : '<div class="empty-state"><p>مفيش عملاء مطابقين. ضيف عميل جديد من الفورم فوق.</p></div>')}
      </section>
    `
  }));
}

function renderCustomerEditPage(req, res, customer, { form, errors = [] } = {}) {
  res.send(renderPage({
    title: `تعديل عميل - ${customer.name}`,
    active: '/customers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>تعديل بيانات العميل</h1>
          <p class="muted">${escapeHtml(customer.name)}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/customers/${customer.id}">رجوع لكشف الحساب</a>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card form-card">
        <form method="post" action="/customers/${customer.id}/edit" class="form">
          <label>
            اسم العميل *
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            رقم الموبايل *
            <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}" required>
          </label>
          <label>
            العنوان (اختياري)
            <input type="text" name="address" maxlength="200" value="${escapeHtml(form.address)}">
          </label>
          <label>
            رصيد سابق على العميل (الافتتاحي)
            <input type="text" name="opening_balance" inputmode="decimal" value="${escapeHtml(form.opening_balance)}" required>
          </label>
          <label>
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">حفظ التعديلات</button>
            <a class="btn btn-secondary" href="/customers/${customer.id}">إلغاء</a>
          </div>
        </form>
      </section>
    `
  }));
}

function renderCustomerDetailPage(req, res, customerId, { form = {}, errors = [], notice = '' } = {}) {
  const statement = customersService.getCustomerStatement(customerId);
  if (!statement) return null;

  const { customer, balance, rows, payments } = statement;
  const paymentTargets = statement.paymentTargets || { openingRemaining: 0, openSales: [] };
  const safes = getSafeBalances();

  const targetOptions = paymentTargets.openSales.map((s) => ({
    value: `sale:${s.id}`,
    label: `فاتورة ${s.invoice_no} (${displayDate(s.sale_date)}) — متبقي ${formatMoney(s.remaining)}`,
    remaining: moneyInput(s.remaining)
  }));
  if (paymentTargets.openingRemaining > 0) {
    targetOptions.push({
      value: 'opening',
      label: `الرصيد السابق (الافتتاحي) — متبقي ${formatMoney(paymentTargets.openingRemaining)}`,
      remaining: moneyInput(paymentTargets.openingRemaining)
    });
  }

  const querySaleId = req.query && req.query.sale_id ? `sale:${String(req.query.sale_id).trim()}` : '';
  let selectedTarget = form.payment_target || '';
  if (!selectedTarget && querySaleId && targetOptions.some((o) => o.value === querySaleId)) {
    selectedTarget = querySaleId;
  } else if (!selectedTarget && targetOptions.length === 1) {
    selectedTarget = targetOptions[0].value;
  }

  const statementRows = rows.map((row) => `
    <tr>
      <td>${escapeHtml(displayDate(row.date))}</td>
      <td>${escapeHtml(row.type)}</td>
      <td>${row.href ? `<a class="link" href="${row.href}">${escapeHtml(row.description)}</a>` : escapeHtml(row.description)}</td>
      <td class="money ${row.debit > 0 ? 'statement-debit' : ''}">${row.debit > 0 ? formatMoney(row.debit) : '—'}</td>
      <td class="money ${row.credit > 0 ? 'statement-credit' : ''}">${row.credit > 0 ? formatMoney(row.credit) : '—'}</td>
      <td class="money"><strong>${formatMoney(row.balanceAfter)}</strong></td>
    </tr>`).join('');

  const paymentRows = payments.slice().reverse().map((payment) => {
    const targetCell = payment.sale_id && payment.sale_invoice_no
      ? `<a class="link" href="/sales/${payment.sale_id}">فاتورة ${escapeHtml(payment.sale_invoice_no)}</a>`
      : (customer.opening_balance > 0 ? 'الرصيد السابق' : 'حساب عام');
    const action = payment.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/customers/${customer.id}/payments/${payment.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي الدفعة دي؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

    return `
    <tr${payment.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(payment.paid_at))}</td>
      <td>${targetCell}</td>
      <td>${renderSafeBadge(payment.safe)}</td>
      <td class="money">${formatMoney(payment.amount)}</td>
      <td>${payment.note ? escapeHtml(payment.note) : '—'}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');

  return renderPage({
    title: `كشف حساب عميل - ${customer.name}`,
    active: '/customers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>${escapeHtml(customer.name)}</h1>
          <p class="muted">${escapeHtml(customer.phone)}${customer.address ? ` • ${escapeHtml(customer.address)}` : ''}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/customers/${customer.id}/print" target="_blank">طباعة كشف الحساب A4</a>
          <a class="btn btn-secondary" href="/customers/${customer.id}/edit">تعديل البيانات</a>
          <a class="btn btn-secondary" href="/customers">كل العملاء</a>
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">المتبقي على العميل حاليًا</span><strong class="money">${formatMoney(balance)}</strong></div>
          <div><span class="muted-small">الموبايل</span><strong>${escapeHtml(customer.phone)}</strong></div>
          <div><span class="muted-small">العنوان</span><strong>${customer.address ? escapeHtml(customer.address) : '—'}</strong></div>
          <div><span class="muted-small">الرصيد السابق</span><strong class="money">${formatMoney(customer.opening_balance)}</strong></div>
        </div>

        ${balance > 0 ? `
          <h2 class="section-heading" id="record-payment">تسجيل دفعة من العميل</h2>
          <form method="post" action="/customers/${customer.id}/payments" class="form-grid">
            <label class="field-span-2">
              السداد عن *
              <select name="payment_target" id="payment-target-select" required>
                ${targetOptions.length > 1 ? '<option value="">اختار الفاتورة أو الرصيد السابق...</option>' : ''}
                ${targetOptions.map((opt) => `<option value="${escapeHtml(opt.value)}" data-remaining="${escapeHtml(opt.remaining)}"${selectedTarget === opt.value ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}
              </select>
            </label>
            <label>
              المبلغ
              <input type="text" name="amount" id="payment-amount-input" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
            </label>
            <label>
              التاريخ
              <input type="date" name="paid_at" value="${escapeHtml(form.paid_at || todayInput())}" required>
            </label>
            ${renderSafeSelector({
      name: 'safe',
      selected: form.safe || 'cash',
      label: 'توريد الدفعة في',
      balances: { cashText: formatMoney(safes.cash), walletText: formatMoney(safes.wallet) }
    })}
            <label class="field-span-2">
              ملاحظة (اختياري)
              <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
            </label>
            <div class="form-actions">
              <button type="submit" class="btn">تسجيل الدفعة</button>
            </div>
          </form>
          <script>
            (function () {
              var sel = document.getElementById('payment-target-select');
              var amt = document.getElementById('payment-amount-input');
              if (!sel || !amt) return;
              var hasQueryTarget = ${JSON.stringify(Boolean(querySaleId && selectedTarget === querySaleId))};
              function syncTarget(isUserChange) {
                var opt = sel.options[sel.selectedIndex];
                var rem = opt && opt.dataset ? (opt.dataset.remaining || '') : '';
                amt.placeholder = rem;
                if ((isUserChange || hasQueryTarget) && (amt.value === '' || amt.dataset.autoFilled === '1')) {
                  amt.value = rem;
                  amt.dataset.autoFilled = rem ? '1' : '0';
                }
              }
              amt.addEventListener('input', function () {
                amt.dataset.autoFilled = '0';
              });
              sel.addEventListener('change', function () {
                syncTarget(true);
              });
              syncTarget(false);
            })();
          </script>` : '<p class="muted" style="margin-top:16px">مفيش متبقي على العميل ده حاليًا.</p>'}
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كشف الحساب الزمني</h2>
          <span class="muted-small">${rows.length} حركة</span>
        </div>
        ${rows.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>النوع</th>
                  <th>البيان</th>
                  <th>عليه (مدين)</th>
                  <th>سداد / مرتجع (دائن)</th>
                  <th>الرصيد بعد الحركة</th>
                </tr>
              </thead>
              <tbody>${statementRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش حركات مسجلة للعميل ده لسه.</p></div>'}
      </section>

      <section class="card table-card">
        <div class="card-head"><h2>سجل الدفعات المسجلة</h2></div>
        ${payments.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الفاتورة / الحساب</th>
                  <th>الخزنة</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${paymentRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش دفعات مسجلة للعميل ده.</p></div>'}
      </section>
    `
  });
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1'
    ? 'تمت إضافة العميل.'
    : (req.query.updated === '1' ? 'اتحفظت تعديلات العميل.' : '');
  renderCustomersPage(req, res, { notice, search: String(req.query.q || '').trim() });
});

router.post('/', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim(),
    address: String(req.body.address || '').trim(),
    opening_balance: String(req.body.opening_balance || '').trim(),
    note: String(req.body.note || '').trim()
  };

  const openingBalance = form.opening_balance === '' ? 0 : parseMoney(form.opening_balance);
  if (openingBalance === null || openingBalance < 0) {
    return renderCustomersPage(req, res, { form, errors: ['اكتب رصيد سابق صحيح (صفر أو أكبر).'] });
  }

  try {
    customersService.createCustomer({
      name: form.name,
      phone: form.phone,
      address: form.address,
      openingBalance,
      note: form.note
    });
    res.redirect('/customers?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderCustomersPage(req, res, { form, errors: [error.userMessage] });
  }
});

router.post('/quick', (req, res) => {
  try {
    const customer = customersService.createCustomer({
      name: req.body.name,
      phone: req.body.phone,
      address: req.body.address,
      openingBalance: 0
    }, { returnExistingOnMatch: true });

    res.json({
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      label: `${customer.name} (${customer.phone})`,
      existing: Boolean(customer.existing)
    });
  } catch (error) {
    if (!error.userMessage) throw error;
    res.status(400).json({ error: error.userMessage });
  }
});

router.get('/:id', (req, res, next) => {
  const notice = req.query.paid === '1'
    ? 'اتسجلت الدفعة واتضافت للخزنة.'
    : (req.query.cancelled === '1'
      ? 'اتلغت الدفعة واتخصمت من الخزنة.'
      : (req.query.updated === '1' ? 'اتحفظت تعديلات العميل.' : ''));
  const html = renderCustomerDetailPage(req, res, req.params.id, { notice });
  if (!html) return next();
  res.send(html);
});

router.get('/:id/edit', (req, res, next) => {
  const customer = customersService.getCustomer(req.params.id);
  if (!customer) return next();

  renderCustomerEditPage(req, res, customer, {
    form: {
      name: customer.name,
      phone: customer.phone,
      address: customer.address,
      opening_balance: moneyInput(customer.opening_balance),
      note: customer.note
    }
  });
});

router.post('/:id/edit', (req, res, next) => {
  const customer = customersService.getCustomer(req.params.id);
  if (!customer) return next();

  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim(),
    address: String(req.body.address || '').trim(),
    opening_balance: String(req.body.opening_balance || '').trim(),
    note: String(req.body.note || '').trim()
  };

  const openingBalance = form.opening_balance === '' ? 0 : parseMoney(form.opening_balance);
  if (openingBalance === null || openingBalance < 0) {
    return renderCustomerEditPage(req, res, customer, { form, errors: ['اكتب رصيد سابق صحيح.'] });
  }

  try {
    customersService.updateCustomer(customer.id, {
      name: form.name,
      phone: form.phone,
      address: form.address,
      openingBalance,
      note: form.note
    });
    res.redirect(`/customers/${customer.id}?updated=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    renderCustomerEditPage(req, res, customer, { form, errors: [error.userMessage] });
  }
});

router.post('/:id/payments', (req, res, next) => {
  const customer = customersService.getCustomer(req.params.id);
  if (!customer) return next();

  const form = {
    payment_target: String(req.body.payment_target || '').trim(),
    amount: String(req.body.amount || '').trim(),
    paid_at: String(req.body.paid_at || '').trim(),
    safe: String(req.body.safe || 'cash'),
    note: String(req.body.note || '').trim()
  };

  let saleId = null;
  let forOpeningBalance = false;
  const saleMatch = /^sale:(\d+)$/.exec(form.payment_target);
  if (form.payment_target === 'opening') {
    forOpeningBalance = true;
  } else if (saleMatch) {
    saleId = Number(saleMatch[1]);
  } else {
    return res.send(renderCustomerDetailPage(req, res, customer.id, {
      form,
      errors: ['اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.']
    }));
  }

  const amount = parseMoney(form.amount);
  if (amount === null || amount <= 0) {
    return res.send(renderCustomerDetailPage(req, res, customer.id, {
      form,
      errors: ['اكتب مبلغ صحيح أكبر من صفر.']
    }));
  }

  try {
    customersService.recordCustomerPayment({
      customerId: customer.id,
      saleId,
      forOpeningBalance,
      amount,
      safe: form.safe,
      paidAt: form.paid_at,
      note: form.note
    });
    res.redirect(`/customers/${customer.id}?paid=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    res.send(renderCustomerDetailPage(req, res, customer.id, {
      form,
      errors: [error.userMessage]
    }));
  }
});

router.post('/:id/payments/:paymentId/cancel', (req, res, next) => {
  const customer = customersService.getCustomer(req.params.id);
  if (!customer) return next();

  try {
    customersService.cancelCustomerPayment({
      customerId: customer.id,
      paymentId: req.params.paymentId
    });
    res.redirect(`/customers/${customer.id}?cancelled=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    res.send(renderCustomerDetailPage(req, res, customer.id, {
      errors: [error.userMessage]
    }));
  }
});

router.get('/:id/print', (req, res, next) => {
  const statement = customersService.getCustomerStatement(req.params.id);
  if (!statement) return next();

  const settings = res.locals.settings;
  const shopName = settings.shop_name || 'إدارة المحل';
  const { customer, balance, rows } = statement;

  const tableRows = rows.map((row) => `
    <tr>
      <td>${escapeHtml(displayDate(row.date))}</td>
      <td>${escapeHtml(row.type)}</td>
      <td>${escapeHtml(row.description)}</td>
      <td class="money">${row.debit > 0 ? formatMoney(row.debit) : '—'}</td>
      <td class="money">${row.credit > 0 ? formatMoney(row.credit) : '—'}</td>
      <td class="money">${formatMoney(row.balanceAfter)}</td>
    </tr>`).join('');

  res.send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <title>كشف حساب عميل - ${escapeHtml(customer.name)}</title>
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}">
  <link rel="stylesheet" href="/css/print.css?v=${ASSET_VERSION}">
</head>
<body class="print-page">
  <div class="print-actions no-print">
    <button type="button" class="btn" onclick="window.print()">طباعة كشف الحساب</button>
    <a class="btn btn-secondary" href="/customers/${customer.id}">رجوع للعميل</a>
  </div>
  <header class="print-head">
    <div>
      <h1>${escapeHtml(shopName)}</h1>
      ${settings.shop_address ? `<p>${escapeHtml(settings.shop_address)}</p>` : ''}
      ${settings.shop_phone ? `<p>موبايل: ${escapeHtml(settings.shop_phone)}</p>` : ''}
    </div>
    <div class="print-invoice-meta">
      <h2>كشف حساب عميل</h2>
      <p>العميل: ${escapeHtml(customer.name)}</p>
      <p>الموبايل: ${escapeHtml(customer.phone)}</p>
      ${customer.address ? `<p>العنوان: ${escapeHtml(customer.address)}</p>` : ''}
      <p>تاريخ الطباعة: ${escapeHtml(todayInput())}</p>
    </div>
  </header>
  ${rows.length ? `
    <table class="print-table">
      <thead>
        <tr>
          <th>التاريخ</th>
          <th>النوع</th>
          <th>البيان</th>
          <th>عليه</th>
          <th>سداد / مرتجع</th>
          <th>الرصيد</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>` : '<p>لا توجد حركات مسجلة.</p>'}
  <div class="print-totals">
    <div><span>إجمالي الرصيد المتبقي على العميل:</span><strong class="money">${formatMoney(balance)}</strong></div>
  </div>
  <footer class="print-footer">
    <span>${escapeHtml(shopName)}</span>
    <span>كشف حساب مطبوع من البرنامج</span>
  </footer>
</body>
</html>`);
});

module.exports = router;
