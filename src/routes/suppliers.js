const express = require('express');
const { ASSET_VERSION, renderPage, renderErrors, renderSafeSelector, renderSafeBadge } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { todayInput, displayDate } = require('../lib/date');
const { getSafeBalances } = require('../services/safesService');
const suppliersService = require('../services/suppliersService');

const router = express.Router();

function renderSuppliersPage(req, res, { form = {}, errors = [], notice = '', search = '' } = {}) {
  const suppliers = suppliersService.listSuppliers({ search });
  const totalDebt = suppliers.reduce((sum, s) => sum + Math.max(s.balance, 0), 0);
  const isUnfilteredEmpty = !search && suppliers.length === 0;
  const hasFormInput = Boolean(form.name || form.phone || form.company || form.opening_balance || form.note);
  const openAddPanel = isUnfilteredEmpty || errors.length > 0 || hasFormInput;

  const rows = suppliers.map((supplier) => `
    <tr>
      <td><strong>${escapeHtml(supplier.name)}</strong></td>
      <td>${escapeHtml(supplier.company)}</td>
      <td>${escapeHtml(supplier.phone)}</td>
      <td class="money" data-sort-value="${supplier.balance}">${formatMoney(supplier.balance)}</td>
      <td data-sort-value="${supplier.purchases_count}">${supplier.purchases_count}</td>
      <td class="row-actions">
        <a class="link" href="/suppliers/${supplier.id}">كشف الحساب</a>
        <a class="link" href="/suppliers/${supplier.id}/edit">تعديل</a>
      </td>
    </tr>`).join('');

  res.send(renderPage({
    title: 'الموردين',
    active: '/suppliers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>الموردين</h1>
          <p class="muted">إدارة بيانات الموردين وكشوف الحساب وسداد المستحقات</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/purchases">فواتير التوريد</a>
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}

      <section class="summary-grid" aria-label="ملخص الموردين">
        <div class="summary-tile">
          <span class="summary-label">عدد الموردين المعروض</span>
          <strong class="summary-value">${suppliers.length}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">إجمالي المتبقي للموردين</span>
          <strong class="summary-value">${formatMoney(totalDebt)}</strong>
        </div>
      </section>

      <section class="card add-panel-card">
        <details class="add-panel"${openAddPanel ? ' open' : ''}>
          <summary class="add-panel-summary"><span>+ إضافة مورد جديد</span></summary>
          <div class="add-panel-body">
            <form method="post" action="/suppliers" class="form-grid">
              <label>
                اسم المورد *
                <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
              </label>
              <label>
                رقم الموبايل *
                <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}" required>
              </label>
              <label>
                اسم الشركة *
                <input type="text" name="company" maxlength="120" value="${escapeHtml(form.company)}" required>
              </label>
              <label>
                رصيد سابق للمورد (اختياري)
                <input type="text" name="opening_balance" inputmode="decimal" placeholder="0.00" value="${escapeHtml(form.opening_balance)}">
              </label>
              <label>
                ملاحظة (اختياري)
                <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
              </label>
              <div class="form-actions">
                <button type="submit" class="btn">إضافة المورد</button>
              </div>
            </form>
          </div>
        </details>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>كل الموردين (${suppliers.length})</h2>
          <form method="get" action="/suppliers" class="search-form">
            <input type="search" name="q" value="${escapeHtml(search)}" placeholder="ابحث بالاسم أو الشركة أو الموبايل...">
            <button type="submit" class="btn btn-small btn-secondary">بحث</button>
            ${search ? '<a class="btn btn-small btn-secondary" href="/suppliers">الكل</a>' : ''}
          </form>
        </div>
        ${suppliers.length ? `
          <div class="table-wrap">
            <table data-sortable>
              <thead>
                <tr>
                  <th data-sort="text">المورد</th>
                  <th data-sort="text">الشركة</th>
                  <th>الموبايل</th>
                  <th data-sort="number">المتبقي له</th>
                  <th data-sort="number">عدد الفواتير</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : (search
            ? '<div class="empty-state"><p>مفيش موردين مطابقين. ضيف مورد جديد من الفورم فوق.</p><a class="btn btn-secondary" href="/suppliers">امسح البحث</a></div>'
            : '<div class="empty-state"><p>مفيش موردين مطابقين. ضيف مورد جديد من الفورم فوق.</p></div>')}
      </section>
    `
  }));
}

function renderSupplierEditPage(req, res, supplier, { form, errors = [] } = {}) {
  res.send(renderPage({
    title: `تعديل مورد - ${supplier.name}`,
    active: '/suppliers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>تعديل بيانات المورد</h1>
          <p class="muted">${escapeHtml(supplier.name)} — ${escapeHtml(supplier.company)}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/suppliers/${supplier.id}">رجوع لكشف الحساب</a>
        </div>
      </header>

      ${renderErrors(errors)}

      <section class="card form-card">
        <form method="post" action="/suppliers/${supplier.id}/edit" class="form">
          <label>
            اسم المورد *
            <input type="text" name="name" maxlength="120" value="${escapeHtml(form.name)}" required>
          </label>
          <label>
            رقم الموبايل *
            <input type="tel" name="phone" maxlength="40" value="${escapeHtml(form.phone)}" required>
          </label>
          <label>
            اسم الشركة *
            <input type="text" name="company" maxlength="120" value="${escapeHtml(form.company)}" required>
          </label>
          <label>
            رصيد سابق للمورد (الافتتاحي)
            <input type="text" name="opening_balance" inputmode="decimal" value="${escapeHtml(form.opening_balance)}" required>
          </label>
          <label>
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">حفظ التعديلات</button>
            <a class="btn btn-secondary" href="/suppliers/${supplier.id}">إلغاء</a>
          </div>
        </form>
      </section>
    `
  }));
}

function renderSupplierDetailPage(req, res, supplierId, { form = {}, errors = [], notice = '' } = {}) {
  const statement = suppliersService.getSupplierStatement(supplierId);
  if (!statement) return null;

  const { supplier, balance, rows, payments } = statement;
  const paymentTargets = statement.paymentTargets || { openingRemaining: 0, openPurchases: [] };
  const safes = getSafeBalances();

  const targetOptions = paymentTargets.openPurchases.map((p) => ({
    value: `purchase:${p.id}`,
    label: `فاتورة #${p.id}${p.invoice_no ? ` (${p.invoice_no})` : ''} (${displayDate(p.purchase_date)}) — متبقي ${formatMoney(p.remaining)}`,
    remaining: moneyInput(p.remaining)
  }));
  if (paymentTargets.openingRemaining > 0) {
    targetOptions.push({
      value: 'opening',
      label: `الرصيد السابق (الافتتاحي) — متبقي ${formatMoney(paymentTargets.openingRemaining)}`,
      remaining: moneyInput(paymentTargets.openingRemaining)
    });
  }

  const queryPurchaseId = req.query && req.query.purchase_id ? `purchase:${String(req.query.purchase_id).trim()}` : '';
  let selectedTarget = form.payment_target || '';
  if (!selectedTarget && queryPurchaseId && targetOptions.some((o) => o.value === queryPurchaseId)) {
    selectedTarget = queryPurchaseId;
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
    const targetCell = payment.purchase_id
      ? `<a class="link" href="/purchases/${payment.purchase_id}">فاتورة #${payment.purchase_id}${payment.purchase_invoice_no ? ` (${escapeHtml(payment.purchase_invoice_no)})` : ''}</a>`
      : (supplier.opening_balance > 0 ? 'الرصيد السابق' : 'حساب عام');
    const action = payment.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/suppliers/${supplier.id}/payments/${payment.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي الدفعة دي؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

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
    title: `كشف حساب مورد - ${supplier.name}`,
    active: '/suppliers',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>${escapeHtml(supplier.name)}</h1>
          <p class="muted">${escapeHtml(supplier.company)} • ${escapeHtml(supplier.phone)}</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/suppliers/${supplier.id}/print" target="_blank">طباعة كشف الحساب A4</a>
          <a class="btn btn-secondary" href="/suppliers/${supplier.id}/edit">تعديل البيانات</a>
          <a class="btn btn-secondary" href="/suppliers">كل الموردين</a>
        </div>
      </header>

      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}

      <section class="card">
        <div class="info-grid">
          <div><span class="muted-small">المتبقي للمورد حاليًا</span><strong class="money">${formatMoney(balance)}</strong></div>
          <div><span class="muted-small">الشركة</span><strong>${escapeHtml(supplier.company)}</strong></div>
          <div><span class="muted-small">الموبايل</span><strong>${escapeHtml(supplier.phone)}</strong></div>
          <div><span class="muted-small">الرصيد السابق</span><strong class="money">${formatMoney(supplier.opening_balance)}</strong></div>
        </div>

        ${balance > 0 ? `
          <h2 class="section-heading" id="record-payment">تسجيل دفعة سداد للمورد</h2>
          <form method="post" action="/suppliers/${supplier.id}/payments" class="form-grid">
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
      label: 'صرف الدفعة من',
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
              var hasQueryTarget = ${JSON.stringify(Boolean(queryPurchaseId && selectedTarget === queryPurchaseId))};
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
          </script>` : '<p class="muted" style="margin-top:16px">مفيش مستحقات متبقية للمورد ده حاليًا.</p>'}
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
                  <th>له (مدين)</th>
                  <th>سداد / مرتجع (دائن)</th>
                  <th>الرصيد بعد الحركة</th>
                </tr>
              </thead>
              <tbody>${statementRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش حركات مسجلة للمورد ده لسه.</p></div>'}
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
          </div>` : '<div class="empty-state"><p>مفيش دفعات مسجلة للمورد ده.</p></div>'}
      </section>
    `
  });
}

router.get('/', (req, res) => {
  const notice = req.query.saved === '1'
    ? 'تمت إضافة المورد.'
    : (req.query.updated === '1' ? 'اتحفظت تعديلات المورد.' : '');
  renderSuppliersPage(req, res, { notice, search: String(req.query.q || '').trim() });
});

router.post('/', (req, res) => {
  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim(),
    company: String(req.body.company || '').trim(),
    opening_balance: String(req.body.opening_balance || '').trim(),
    note: String(req.body.note || '').trim()
  };

  const openingBalance = form.opening_balance === '' ? 0 : parseMoney(form.opening_balance);
  if (openingBalance === null || openingBalance < 0) {
    return renderSuppliersPage(req, res, { form, errors: ['اكتب رصيد سابق صحيح (صفر أو أكبر).'] });
  }

  try {
    suppliersService.createSupplier({
      name: form.name,
      phone: form.phone,
      company: form.company,
      openingBalance,
      note: form.note
    });
    res.redirect('/suppliers?saved=1');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSuppliersPage(req, res, { form, errors: [error.userMessage] });
  }
});

router.post('/quick', (req, res) => {
  try {
    const supplier = suppliersService.createSupplier({
      name: req.body.name,
      phone: req.body.phone,
      company: req.body.company,
      openingBalance: 0
    }, { returnExistingOnMatch: true });

    res.json({
      id: supplier.id,
      name: supplier.name,
      company: supplier.company,
      phone: supplier.phone,
      label: `${supplier.name} — ${supplier.company}`,
      existing: Boolean(supplier.existing)
    });
  } catch (error) {
    if (!error.userMessage) throw error;
    res.status(400).json({ error: error.userMessage });
  }
});

router.get('/:id', (req, res, next) => {
  const notice = req.query.paid === '1'
    ? 'اتسجلت الدفعة واتخصمت من الخزنة.'
    : (req.query.cancelled === '1'
      ? 'اتلغت الدفعة ورجع المبلغ للخزنة.'
      : (req.query.updated === '1' ? 'اتحفظت تعديلات المورد.' : ''));
  const html = renderSupplierDetailPage(req, res, req.params.id, { notice });
  if (!html) return next();
  res.send(html);
});

router.get('/:id/edit', (req, res, next) => {
  const supplier = suppliersService.getSupplier(req.params.id);
  if (!supplier) return next();

  renderSupplierEditPage(req, res, supplier, {
    form: {
      name: supplier.name,
      phone: supplier.phone,
      company: supplier.company,
      opening_balance: moneyInput(supplier.opening_balance),
      note: supplier.note
    }
  });
});

router.post('/:id/edit', (req, res, next) => {
  const supplier = suppliersService.getSupplier(req.params.id);
  if (!supplier) return next();

  const form = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim(),
    company: String(req.body.company || '').trim(),
    opening_balance: String(req.body.opening_balance || '').trim(),
    note: String(req.body.note || '').trim()
  };

  const openingBalance = form.opening_balance === '' ? 0 : parseMoney(form.opening_balance);
  if (openingBalance === null || openingBalance < 0) {
    return renderSupplierEditPage(req, res, supplier, { form, errors: ['اكتب رصيد سابق صحيح.'] });
  }

  try {
    suppliersService.updateSupplier(supplier.id, {
      name: form.name,
      phone: form.phone,
      company: form.company,
      openingBalance,
      note: form.note
    });
    res.redirect(`/suppliers/${supplier.id}?updated=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSupplierEditPage(req, res, supplier, { form, errors: [error.userMessage] });
  }
});

router.post('/:id/payments', (req, res, next) => {
  const supplier = suppliersService.getSupplier(req.params.id);
  if (!supplier) return next();

  const form = {
    payment_target: String(req.body.payment_target || '').trim(),
    amount: String(req.body.amount || '').trim(),
    paid_at: String(req.body.paid_at || '').trim(),
    safe: String(req.body.safe || 'cash'),
    note: String(req.body.note || '').trim()
  };

  let purchaseId = null;
  let forOpeningBalance = false;
  const purchaseMatch = /^purchase:(\d+)$/.exec(form.payment_target);
  if (form.payment_target === 'opening') {
    forOpeningBalance = true;
  } else if (purchaseMatch) {
    purchaseId = Number(purchaseMatch[1]);
  } else {
    return res.send(renderSupplierDetailPage(req, res, supplier.id, {
      form,
      errors: ['اختار الفاتورة أو الرصيد السابق اللي بتسدد عليه.']
    }));
  }

  const amount = parseMoney(form.amount);
  if (amount === null || amount <= 0) {
    return res.send(renderSupplierDetailPage(req, res, supplier.id, {
      form,
      errors: ['اكتب مبلغ صحيح أكبر من صفر.']
    }));
  }

  try {
    suppliersService.recordSupplierPayment({
      supplierId: supplier.id,
      purchaseId,
      forOpeningBalance,
      amount,
      safe: form.safe,
      paidAt: form.paid_at,
      note: form.note
    });
    res.redirect(`/suppliers/${supplier.id}?paid=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    res.send(renderSupplierDetailPage(req, res, supplier.id, {
      form,
      errors: [error.userMessage]
    }));
  }
});

router.post('/:id/payments/:paymentId/cancel', (req, res, next) => {
  const supplier = suppliersService.getSupplier(req.params.id);
  if (!supplier) return next();

  try {
    suppliersService.cancelSupplierPayment({
      supplierId: supplier.id,
      paymentId: req.params.paymentId
    });
    res.redirect(`/suppliers/${supplier.id}?cancelled=1`);
  } catch (error) {
    if (!error.userMessage) throw error;
    res.send(renderSupplierDetailPage(req, res, supplier.id, {
      errors: [error.userMessage]
    }));
  }
});

router.get('/:id/print', (req, res, next) => {
  const statement = suppliersService.getSupplierStatement(req.params.id);
  if (!statement) return next();

  const settings = res.locals.settings;
  const shopName = settings.shop_name || 'إدارة المحل';
  const { supplier, balance, rows } = statement;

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
  <title>كشف حساب مورد - ${escapeHtml(supplier.name)}</title>
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}">
  <link rel="stylesheet" href="/css/print.css?v=${ASSET_VERSION}">
</head>
<body class="print-page">
  <div class="print-actions no-print">
    <button type="button" class="btn" onclick="window.print()">طباعة كشف الحساب</button>
    <a class="btn btn-secondary" href="/suppliers/${supplier.id}">رجوع للمورد</a>
  </div>
  <header class="print-head">
    <div>
      <h1>${escapeHtml(shopName)}</h1>
      ${settings.shop_address ? `<p>${escapeHtml(settings.shop_address)}</p>` : ''}
      ${settings.shop_phone ? `<p>موبايل: ${escapeHtml(settings.shop_phone)}</p>` : ''}
    </div>
    <div class="print-invoice-meta">
      <h2>كشف حساب مورد</h2>
      <p>المورد: ${escapeHtml(supplier.name)}</p>
      <p>الشركة: ${escapeHtml(supplier.company)}</p>
      <p>الموبايل: ${escapeHtml(supplier.phone)}</p>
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
          <th>له</th>
          <th>سداد / مرتجع</th>
          <th>الرصيد</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>` : '<p>لا توجد حركات مسجلة.</p>'}
  <div class="print-totals">
    <div><span>إجمالي الرصيد المتبقي للمورد:</span><strong class="money">${formatMoney(balance)}</strong></div>
  </div>
  <footer class="print-footer">
    <span>${escapeHtml(shopName)}</span>
    <span>كشف حساب مطبوع من البرنامج</span>
  </footer>
</body>
</html>`);
});

module.exports = router;
