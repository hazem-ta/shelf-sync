const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, parseMoney } = require('../lib/money');
const { todayInput, isValidDateInput, isFutureDate, displayDate } = require('../lib/date');

const router = express.Router();

const TABS = [
  { key: 'expenses', label: 'المصروفات' },
  { key: 'withdraw', label: 'سحب شخصي' },
  { key: 'deposit', label: 'فلوس من صاحب المحل' }
];

function tabs(active) {
  return `<nav class="tabs" aria-label="المصروفات والفلوس">
    ${TABS.map((tab) => (
      `<a class="tab${active === tab.key ? ' is-active' : ''}" href="/expenses?tab=${tab.key}">${tab.label}</a>`
    )).join('')}
  </nav>`;
}

function normalizeTab(value) {
  return TABS.some((tab) => tab.key === value) ? value : 'expenses';
}

function renderMoneyPage(req, res, { tab = 'expenses', form = {}, errors = [], notice = '' } = {}) {
  tab = normalizeTab(tab);

  const expenses = db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC').all();
  const ownerRows = db.prepare('SELECT * FROM owner_cash WHERE kind = ? ORDER BY moved_at DESC, id DESC')
    .all(tab === 'deposit' ? 'in' : 'out');

  const expenseRows = expenses.map((expense) => `
    <tr>
      <td>${escapeHtml(displayDate(expense.expense_date))}</td>
      <td>${escapeHtml(expense.description)}</td>
      <td class="money">${formatMoney(expense.amount)}</td>
    </tr>`).join('');

  const ownerTableRows = ownerRows.map((item) => `
    <tr>
      <td>${escapeHtml(displayDate(item.moved_at))}</td>
      <td class="money">${formatMoney(item.amount)}</td>
    </tr>`).join('');

  let formCard = '';
  let listCard = '';

  if (tab === 'expenses') {
    formCard = `
      <section class="card">
        <h2>إضافة مصروف</h2>
        <form method="post" action="/expenses" class="form-grid">
          <label>
            المصروف
            <input type="text" name="description" maxlength="200" value="${escapeHtml(form.description)}" required>
          </label>
          <label>
            المبلغ
            <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
          </label>
          <label>
            التاريخ
            <input type="date" name="expense_date" value="${escapeHtml(form.expense_date || todayInput())}" required>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">حفظ المصروف</button>
          </div>
        </form>
      </section>
    `;

    listCard = `
      <section class="card table-card">
        <div class="card-head">
          <h2>المصروفات</h2>
          <span class="muted-small">${expenses.length} مصروف</span>
        </div>
        ${expenses.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المصروف</th>
                  <th>المبلغ</th>
                </tr>
              </thead>
              <tbody>${expenseRows}</tbody>
            </table>
          </div>` : '<div class="empty-state"><p>مفيش مصروفات لسه.</p></div>'}
      </section>
    `;
  } else {
    const isDeposit = tab === 'deposit';
    const action = isDeposit ? '/expenses/deposit' : '/expenses/withdraw';
    const title = isDeposit ? 'إضافة فلوس من صاحب المحل' : 'تسجيل سحب شخصي';

    formCard = `
      <section class="card">
        <h2>${title}</h2>
        <form method="post" action="${action}" class="form-grid">
          <label>
            المبلغ
            <input type="text" name="amount" inputmode="decimal" value="${escapeHtml(form.amount)}" required>
          </label>
          <label>
            التاريخ
            <input type="date" name="moved_at" value="${escapeHtml(form.moved_at || todayInput())}" required>
          </label>
          <div class="form-actions">
            <button type="submit" class="btn">${isDeposit ? 'حفظ الفلوس' : 'حفظ السحب'}</button>
          </div>
        </form>
      </section>
    `;

    listCard = `
      <section class="card table-card">
        <div class="card-head">
          <h2>${isDeposit ? 'فلوس من صاحب المحل' : 'السحب الشخصي'}</h2>
          <span class="muted-small">${ownerRows.length} ${isDeposit ? 'إيداع' : 'سحب'}</span>
        </div>
        ${ownerRows.length ? `
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المبلغ</th>
                </tr>
              </thead>
              <tbody>${ownerTableRows}</tbody>
            </table>
          </div>` : `<div class="empty-state"><p>${isDeposit ? 'مفيش فلوس من صاحب المحل لسه.' : 'مفيش سحب شخصي لسه.'}</p></div>`}
      </section>
    `;
  }

  res.send(renderPage({
    title: 'المصروفات والفلوس',
    active: '/expenses',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>المصروفات والفلوس</h1>
        </div>
      </header>

      ${tabs(tab)}
      ${notice ? `<div class="notice" role="status">${notice}</div>` : ''}
      ${renderErrors(errors)}

      ${formCard}
      ${listCard}
    `
  }));
}

router.get('/', (req, res) => {
  const tab = normalizeTab(String(req.query.tab || 'expenses'));
  const notices = {
    expenses: 'اتسجل المصروف.',
    withdraw: 'اتسجل السحب.',
    deposit: 'اتسجلت الفلوس.'
  };
  const notice = req.query.saved === '1' ? notices[tab] : '';

  renderMoneyPage(req, res, { tab, notice });
});

router.post('/', (req, res) => {
  const form = {
    description: String(req.body.description || '').trim(),
    amount: String(req.body.amount || '').trim(),
    expense_date: String(req.body.expense_date || '').trim()
  };
  const errors = [];
  const amount = parseMoney(form.amount);

  if (!form.description) errors.push('اكتب اسم المصروف.');
  if (form.description.length > 200) errors.push('اسم المصروف طويل جدًا.');
  if (amount === null || amount <= 0) errors.push('اكتب مبلغ صحيح أكبر من صفر.');
  if (!isValidDateInput(form.expense_date)) errors.push('اختار تاريخ صحيح.');
  if (isFutureDate(form.expense_date)) errors.push('تاريخ المصروف مش ممكن يكون في المستقبل.');

  if (errors.length) {
    return renderMoneyPage(req, res, { tab: 'expenses', form, errors });
  }

  db.prepare(`
    INSERT INTO expenses (expense_date, description, amount)
    VALUES (?, ?, ?)
  `).run(form.expense_date, form.description, amount);

  res.redirect('/expenses?saved=1&tab=expenses');
});

function ownerCashHandler(kind) {
  return (req, res) => {
    const tab = kind === 'in' ? 'deposit' : 'withdraw';
    const form = {
      amount: String(req.body.amount || '').trim(),
      moved_at: String(req.body.moved_at || '').trim()
    };
    const errors = [];
    const amount = parseMoney(form.amount);

    if (amount === null || amount <= 0) errors.push('اكتب مبلغ صحيح أكبر من صفر.');
    if (!isValidDateInput(form.moved_at)) errors.push('اختار تاريخ صحيح.');
    if (isFutureDate(form.moved_at)) errors.push('التاريخ مش ممكن يكون في المستقبل.');

    if (errors.length) {
      return renderMoneyPage(req, res, { tab, form, errors });
    }

    db.prepare(`
      INSERT INTO owner_cash (kind, moved_at, amount)
      VALUES (?, ?, ?)
    `).run(kind, form.moved_at, amount);

    res.redirect(`/expenses?saved=1&tab=${tab}`);
  };
}

router.post('/withdraw', ownerCashHandler('out'));
router.post('/deposit', ownerCashHandler('in'));

module.exports = router;
