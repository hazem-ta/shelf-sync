const express = require('express');
const db = require('../db');
const { SAFE_ICONS, renderPage, renderErrors, renderSafeSelector, renderSafeBadge, renderSafeCards } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, moneyInput, parseMoney } = require('../lib/money');
const { todayInput, displayDate } = require('../lib/date');
const safesService = require('../services/safesService');

const router = express.Router();

const TABS = [
  { key: 'ledger', label: 'حركة الخزن' },
  { key: 'expenses', label: 'المصروفات' },
  { key: 'transfer', label: 'تحويل بين الخزنتين' },
  { key: 'withdraw', label: 'سحب شخصي' },
  { key: 'deposit', label: 'فلوس من صاحب المحل' }
];

function normalizeTab(value) {
  return TABS.some((t) => t.key === value) ? value : 'ledger';
}

function tabs(active) {
  return `<nav class="tabs" aria-label="الخزن والمصاريف">
    ${TABS.map((t) => `<a class="tab${active === t.key ? ' is-active' : ''}" href="/safes?tab=${t.key}">${t.label}</a>`).join('')}
  </nav>`;
}

function renderSafesPage(req, res, { tab = 'ledger', form = {}, errors = [], notice = '' } = {}) {
  tab = normalizeTab(tab);
  const balances = safesService.getSafeBalances();
  const settings = res.locals.settings;
  const safeLabels = {
    cashText: formatMoney(balances.cash),
    walletText: formatMoney(balances.wallet)
  };

  const filterSafe = tab === 'ledger'
    ? (safesService.isValidSafe(req.query.safe) ? req.query.safe : 'all')
    : '';

  const heroCards = `
    <section class="home-safes" aria-label="أرصدة الخزن الحالية">
      ${renderSafeCards({
    cashText: safeLabels.cashText,
    walletText: safeLabels.walletText,
    totalText: formatMoney(balances.total),
    totalHref: '/safes?tab=ledger',
    activeFilter: filterSafe,
    showTotalCta: false
  })}
    </section>
  `;

  let bodyHtml = '';

  if (tab === 'ledger') {
    const ledger = safesService.getSafeLedger({ safe: filterSafe });

    const ledgerRows = ledger.movements.map((m) => `
      <tr>
        <td>${escapeHtml(displayDate(m.date))}</td>
        <td>${renderSafeBadge(m.safe)}</td>
        <td>${escapeHtml(m.type)}</td>
        <td>${m.href ? `<a class="link" href="${m.href}">${escapeHtml(m.description)}</a>` : escapeHtml(m.description)}</td>
        <td class="money ${m.delta > 0 ? 'statement-credit' : (m.delta < 0 ? 'statement-debit' : '')}">
          ${m.delta > 0 ? `+${formatMoney(m.delta)}` : (m.delta < 0 ? formatMoney(m.delta) : (m.displayAmount ? formatMoney(m.displayAmount) : '—'))}
        </td>
        <td class="money"><strong>${formatMoney(m.balanceAfter)}</strong></td>
      </tr>`).join('');

    bodyHtml = `
      <section class="card">
        <details${form._openingSubmitted ? ' open' : ''}>
          <summary style="cursor:pointer;font-weight:700;color:var(--accent-dark)">تعديل الرصيد الافتتاحي للخزن (أول يوم تشغيل)</summary>
          <form method="post" action="/safes/opening" class="form-grid" style="margin-top:14px">
            <label>
              الرصيد الافتتاحي لخزنة الكاش
              <input type="text" name="opening_cash_balance" inputmode="decimal" value="${escapeHtml(form.opening_cash_balance ?? moneyInput(settings.opening_cash_balance))}" required>
            </label>
            <label>
              الرصيد الافتتاحي للمحفظة الإلكترونية
              <input type="text" name="opening_wallet_balance" inputmode="decimal" value="${escapeHtml(form.opening_wallet_balance ?? moneyInput(settings.opening_wallet_balance))}" required>
            </label>
            <div class="form-actions">
              <button type="submit" class="btn">حفظ الأرصدة الافتتاحية</button>
            </div>
          </form>
        </details>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <div class="filter-pills">
            <h2>سجل حركات الخزن</h2>
            <a class="btn btn-small ${filterSafe === 'all' ? '' : 'btn-secondary'}" href="/safes?tab=ledger">الكل</a>
            <a class="btn btn-small ${filterSafe === 'cash' ? '' : 'btn-secondary'}" href="/safes?tab=ledger&safe=cash">خزنة الكاش</a>
            <a class="btn btn-small ${filterSafe === 'wallet' ? '' : 'btn-secondary'}" href="/safes?tab=ledger&safe=wallet">المحفظة</a>
          </div>
          <span class="muted-small">رصيد البداية: ${formatMoney(ledger.openingBalance)}</span>
        </div>
        ${ledger.movements.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الخزنة</th>
                  <th>النوع</th>
                  <th>البيان</th>
                  <th>الحركة</th>
                  <th>الرصيد بعدها</th>
                </tr>
              </thead>
              <tbody>${ledgerRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش حركات مسجلة في الخزنة دي لسه.</p></div>'}
      </section>
    `;
  } else if (tab === 'expenses') {
    const expenses = db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all();
    const rows = expenses.map((e) => {
      const action = e.cancelled_at
        ? '<span class="badge-cancelled">ملغي</span>'
        : `<form method="post" action="/safes/expenses/${e.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي المصروف ده؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;
      return `
        <tr${e.cancelled_at ? ' class="is-cancelled"' : ''}>
          <td>${escapeHtml(displayDate(e.expense_date))}</td>
          <td>${renderSafeBadge(e.safe)}</td>
          <td>${escapeHtml(e.description)}</td>
          <td class="money">${formatMoney(e.amount)}</td>
          <td>${e.note ? escapeHtml(e.note) : '—'}</td>
          <td>${action}</td>
        </tr>`;
    }).join('');

    bodyHtml = `
      <section class="card">
        <h2>إضافة مصروف</h2>
        <form method="post" action="/safes/expenses" class="form-grid">
          <label class="field-span-2">
            بند المصروف *
            <input type="text" name="description" maxlength="200" placeholder="مثلاً: كهرباء، إيجار، شحن" value="${escapeHtml(form.description)}" required>
          </label>
          <label>
            المبلغ *
            <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
          </label>
          <label>
            التاريخ *
            <input type="date" name="expense_date" value="${escapeHtml(form.expense_date || todayInput())}" required>
          </label>
          ${renderSafeSelector({ name: 'safe', selected: form.safe || 'cash', label: 'الصرف من خزنة', balances: safeLabels })}
          <label class="field-span-2">
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">حفظ المصروف</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>سجل المصروفات</h2>
          <span class="muted-small">${expenses.length} مصروف</span>
        </div>
        ${expenses.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الخزنة</th>
                  <th>البند</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش مصروفات متسجلة لسه.</p></div>'}
      </section>
    `;
  } else if (tab === 'transfer') {
    const transfers = db.prepare('SELECT * FROM safe_transfers ORDER BY moved_at DESC, id DESC').all();
    const rows = transfers.map((t) => {
      const action = t.cancelled_at
        ? '<span class="badge-cancelled">ملغي</span>'
        : `<form method="post" action="/safes/transfer/${t.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي التحويل ده؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;
      return `
        <tr${t.cancelled_at ? ' class="is-cancelled"' : ''}>
          <td>${escapeHtml(displayDate(t.moved_at))}</td>
          <td><span class="safe-transfer-flow">${renderSafeBadge(t.from_safe)}<span class="safe-transfer-arrow" aria-hidden="true">←</span>${renderSafeBadge(t.to_safe)}</span></td>
          <td class="money">${formatMoney(t.amount)}</td>
          <td>${t.note ? escapeHtml(t.note) : '—'}</td>
          <td>${action}</td>
        </tr>`;
    }).join('');

    const dir = form.direction || 'wallet_to_cash';

    bodyHtml = `
      <section class="card">
        <h2>تحويل رصيد بين الخزنتين</h2>
        <form method="post" action="/safes/transfer" class="form-grid is-transfer-form">
          <div class="safe-field">
            <span class="field-label">اتجاه التحويل</span>
            <div class="safe-switch" role="radiogroup" aria-label="اتجاه التحويل">
              <label class="safe-option is-wallet">
                <input type="radio" name="direction" value="wallet_to_cash"${dir !== 'cash_to_wallet' ? ' checked' : ''}>
                <span class="safe-opt-main">
                  <span class="safe-opt-icon" aria-hidden="true">${SAFE_ICONS.wallet}</span>
                  <span class="safe-opt-name">المحفظة ← الكاش</span>
                </span>
                <span class="safe-opt-balance">${escapeHtml(safeLabels.walletText)}</span>
              </label>
              <label class="safe-option is-cash">
                <input type="radio" name="direction" value="cash_to_wallet"${dir === 'cash_to_wallet' ? ' checked' : ''}>
                <span class="safe-opt-main">
                  <span class="safe-opt-icon" aria-hidden="true">${SAFE_ICONS.cash}</span>
                  <span class="safe-opt-name">الكاش ← المحفظة</span>
                </span>
                <span class="safe-opt-balance">${escapeHtml(safeLabels.cashText)}</span>
              </label>
            </div>
          </div>
          <label>
            المبلغ *
            <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
          </label>
          <label>
            التاريخ *
            <input type="date" name="moved_at" value="${escapeHtml(form.moved_at || todayInput())}" required>
          </label>
          <label class="field-span-2">
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">تنفيذ التحويل</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>سجل التحويلات</h2>
          <span class="muted-small">${transfers.length} تحويل</span>
        </div>
        ${transfers.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الاتجاه</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش تحويلات بين الخزن لسه.</p></div>'}
      </section>
    `;
  } else {
    const isDeposit = tab === 'deposit';
    const kind = isDeposit ? 'in' : 'out';
    const ownerRows = db.prepare('SELECT * FROM owner_cash WHERE kind = ? ORDER BY moved_at DESC, id DESC').all(kind);

    const rows = ownerRows.map((item) => {
      const confirmText = isDeposit ? 'متأكد إنك عايز تلغي الإيداع ده؟' : 'متأكد إنك عايز تلغي السحب ده؟';
      const action = item.cancelled_at
        ? '<span class="badge-cancelled">ملغي</span>'
        : `<form method="post" action="/safes/owner/${item.id}/cancel" class="inline-form" onsubmit="return confirm('${confirmText}')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;
      return `
        <tr${item.cancelled_at ? ' class="is-cancelled"' : ''}>
          <td>${escapeHtml(displayDate(item.moved_at))}</td>
          <td>${renderSafeBadge(item.safe)}</td>
          <td class="money">${formatMoney(item.amount)}</td>
          <td>${item.note ? escapeHtml(item.note) : '—'}</td>
          <td>${action}</td>
        </tr>`;
    }).join('');

    bodyHtml = `
      <section class="card">
        <h2>${isDeposit ? 'إيداع فلوس من صاحب المحل' : 'تسجيل سحب شخصي لصاحب المحل'}</h2>
        <form method="post" action="/safes/${isDeposit ? 'deposit' : 'withdraw'}" class="form-grid">
          <label>
            المبلغ *
            <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
          </label>
          <label>
            التاريخ *
            <input type="date" name="moved_at" value="${escapeHtml(form.moved_at || todayInput())}" required>
          </label>
          ${renderSafeSelector({
      name: 'safe',
      selected: form.safe || 'cash',
      label: isDeposit ? 'إيداع في خزنة' : 'السحب من خزنة',
      balances: safeLabels
    })}
          <label class="field-span-2">
            ملاحظة (اختياري)
            <input type="text" name="note" maxlength="300" value="${escapeHtml(form.note)}">
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">${isDeposit ? 'حفظ الإيداع' : 'حفظ السحب'}</button>
          </div>
        </form>
      </section>

      <section class="card table-card">
        <div class="card-head">
          <h2>${isDeposit ? 'إيداعات صاحب المحل' : 'السحب الشخصي'}</h2>
          <span class="muted-small">${ownerRows.length} حركة</span>
        </div>
        ${ownerRows.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الخزنة</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>` : `<div class="empty-state"><p>${isDeposit ? 'مفيش إيداعات لسه.' : 'مفيش سحب شخصي لسه.'}</p></div>`}
      </section>
    `;
  }

  res.send(renderPage({
    title: 'الخزن والمصاريف',
    active: '/safes',
    settings,
    content: `
      <header class="page-head">
        <div>
          <h1>الخزن والمصاريف</h1>
          <p class="muted">متابعة خزنة الكاش والمحفظة الإلكترونية والمصاريف وسحب وإيداع المالك</p>
        </div>
      </header>

      ${heroCards}
      ${tabs(tab)}
      ${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
      ${renderErrors(errors)}
      ${bodyHtml}
    `
  }));
}

router.get('/', (req, res) => {
  const tab = normalizeTab(String(req.query.tab || 'ledger'));
  const notices = {
    opening: 'اتحفظت الأرصدة الافتتاحية للخزن.',
    expense: 'اتسجل المصروف واتخصم من الخزنة.',
    transfer: 'تم التحويل بين الخزنتين بنجاح.',
    withdraw: 'اتسجل السحب الشخصي.',
    deposit: 'اتضاف المبلغ للخزنة.',
    cancelled: 'تم إلغاء الحركة وتعديل رصيد الخزنة.'
  };
  const notice = notices[String(req.query.msg || '')] || '';
  renderSafesPage(req, res, { tab, notice });
});

router.post('/opening', (req, res) => {
  const form = {
    _openingSubmitted: true,
    opening_cash_balance: String(req.body.opening_cash_balance || '').trim(),
    opening_wallet_balance: String(req.body.opening_wallet_balance || '').trim()
  };

  const cashBalance = parseMoney(form.opening_cash_balance);
  const walletBalance = parseMoney(form.opening_wallet_balance);

  if (cashBalance === null || walletBalance === null) {
    return renderSafesPage(req, res, {
      tab: 'ledger',
      form,
      errors: ['اكتب أرصدة افتتاحية صحيحة (صفر أو أكبر).']
    });
  }

  try {
    safesService.updateOpeningSafeBalances({ cashBalance, walletBalance });
    res.redirect('/safes?tab=ledger&msg=opening');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSafesPage(req, res, { tab: 'ledger', form, errors: [error.userMessage] });
  }
});

router.post('/expenses', (req, res) => {
  const form = {
    description: String(req.body.description || '').trim(),
    amount: String(req.body.amount || '').trim(),
    expense_date: String(req.body.expense_date || '').trim(),
    safe: String(req.body.safe || 'cash'),
    note: String(req.body.note || '').trim()
  };

  const amount = parseMoney(form.amount);
  if (amount === null || amount <= 0) {
    return renderSafesPage(req, res, { tab: 'expenses', form, errors: ['اكتب مبلغ صحيح أكبر من صفر.'] });
  }

  try {
    safesService.createExpense({
      expenseDate: form.expense_date,
      description: form.description,
      amount,
      safe: form.safe,
      note: form.note
    });
    res.redirect('/safes?tab=expenses&msg=expense');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSafesPage(req, res, { tab: 'expenses', form, errors: [error.userMessage] });
  }
});

router.post('/expenses/:id/cancel', (req, res) => {
  try {
    safesService.cancelExpense(req.params.id);
    res.redirect('/safes?tab=expenses&msg=cancelled');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSafesPage(req, res, { tab: 'expenses', errors: [error.userMessage] });
  }
});

router.get('/transfer', (req, res) => res.redirect('/safes?tab=transfer'));

router.post('/transfer', (req, res) => {
  const direction = String(req.body.direction || 'wallet_to_cash');
  const fromSafe = direction === 'cash_to_wallet' ? 'cash' : 'wallet';
  const toSafe = direction === 'cash_to_wallet' ? 'wallet' : 'cash';

  const form = {
    direction,
    amount: String(req.body.amount || '').trim(),
    moved_at: String(req.body.moved_at || '').trim(),
    note: String(req.body.note || '').trim()
  };

  const amount = parseMoney(form.amount);
  if (amount === null || amount <= 0) {
    return renderSafesPage(req, res, { tab: 'transfer', form, errors: ['اكتب مبلغ تحويل صحيح أكبر من صفر.'] });
  }

  try {
    safesService.createSafeTransfer({
      fromSafe,
      toSafe,
      amount,
      movedAt: form.moved_at,
      note: form.note
    });
    res.redirect('/safes?tab=transfer&msg=transfer');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSafesPage(req, res, { tab: 'transfer', form, errors: [error.userMessage] });
  }
});

router.post('/transfer/:id/cancel', (req, res) => {
  try {
    safesService.cancelSafeTransfer(req.params.id);
    res.redirect('/safes?tab=transfer&msg=cancelled');
  } catch (error) {
    if (!error.userMessage) throw error;
    renderSafesPage(req, res, { tab: 'transfer', errors: [error.userMessage] });
  }
});

function ownerCashRoute(kind) {
  const tab = kind === 'in' ? 'deposit' : 'withdraw';
  return (req, res) => {
    const form = {
      amount: String(req.body.amount || '').trim(),
      moved_at: String(req.body.moved_at || '').trim(),
      safe: String(req.body.safe || 'cash'),
      note: String(req.body.note || '').trim()
    };

    const amount = parseMoney(form.amount);
    if (amount === null || amount <= 0) {
      return renderSafesPage(req, res, { tab, form, errors: ['اكتب مبلغ صحيح أكبر من صفر.'] });
    }

    try {
      safesService.createOwnerCash({
        kind,
        movedAt: form.moved_at,
        amount,
        safe: form.safe,
        note: form.note
      });
      res.redirect(`/safes?tab=${tab}&msg=${tab}`);
    } catch (error) {
      if (!error.userMessage) throw error;
      renderSafesPage(req, res, { tab, form, errors: [error.userMessage] });
    }
  };
}

router.post('/withdraw', ownerCashRoute('out'));
router.post('/deposit', ownerCashRoute('in'));

router.post('/owner/:id/cancel', (req, res) => {
  let targetTab = 'withdraw';
  try {
    const entry = safesService.cancelOwnerCash(req.params.id);
    targetTab = entry.kind === 'in' ? 'deposit' : 'withdraw';
    res.redirect(`/safes?tab=${targetTab}&msg=cancelled`);
  } catch (error) {
    if (!error.userMessage) throw error;
    const row = db.prepare('SELECT kind FROM owner_cash WHERE id = ?').get(Number(req.params.id));
    if (row) targetTab = row.kind === 'in' ? 'deposit' : 'withdraw';
    renderSafesPage(req, res, { tab: targetTab, errors: [error.userMessage] });
  }
});

module.exports = router;
