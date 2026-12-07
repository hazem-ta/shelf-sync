const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney, parseMoney } = require('../lib/money');
const { todayInput, isValidDateInput, isFutureDate, displayDate } = require('../lib/date');
const { getCashBalance, insufficientCashMessage, insufficientCashCancelMessage } = require('../lib/totals');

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

  const expenseRows = expenses.map((expense) => {
    const action = expense.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/expenses/${expense.id}/cancel" class="inline-form" onsubmit="return confirm('متأكد إنك عايز تلغي المصروف ده؟')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

    return `
    <tr${expense.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(expense.expense_date))}</td>
      <td>${escapeHtml(expense.description)}</td>
      <td class="money">${formatMoney(expense.amount)}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');

  const ownerTableRows = ownerRows.map((item) => {
    const confirmText = item.kind === 'in'
      ? 'متأكد إنك عايز تلغي الإيداع ده؟'
      : 'متأكد إنك عايز تلغي السحب ده؟';
    const action = item.cancelled_at
      ? '<span class="badge-cancelled">ملغي</span>'
      : `<form method="post" action="/expenses/owner/${item.id}/cancel" class="inline-form" onsubmit="return confirm('${confirmText}')"><button type="submit" class="btn btn-small btn-secondary">إلغاء</button></form>`;

    return `
    <tr${item.cancelled_at ? ' class="is-cancelled"' : ''}>
      <td>${escapeHtml(displayDate(item.moved_at))}</td>
      <td class="money">${formatMoney(item.amount)}</td>
      <td>${action}</td>
    </tr>`;
  }).join('');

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
                  <th></th>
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
                  <th></th>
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
  const savedNotices = {
    expenses: 'اتسجل المصروف.',
    withdraw: 'اتسجل السحب.',
    deposit: 'اتسجلت الفلوس.'
  };
  const cancelledNotices = {
    expenses: 'اتلغى المصروف.',
    withdraw: 'اتلغى السحب.',
    deposit: 'اتلغت الفلوس.'
  };
  const notice = req.query.saved === '1'
    ? savedNotices[tab]
    : (req.query.cancelled === '1' ? cancelledNotices[tab] : '');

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

  if (amount !== null && amount > 0) {
    const cashBalance = getCashBalance();
    if (amount > cashBalance) errors.push(insufficientCashMessage(cashBalance));
  }

  if (errors.length) {
    return renderMoneyPage(req, res, { tab: 'expenses', form, errors });
  }

  const addExpense = db.transaction(() => {
    const currentCash = getCashBalance();
    if (amount > currentCash) {
      const error = new Error('insufficient_cash');
      error.userMessage = insufficientCashMessage(currentCash);
      throw error;
    }

    db.prepare(`
      INSERT INTO expenses (expense_date, description, amount)
      VALUES (?, ?, ?)
    `).run(form.expense_date, form.description, amount);
  });

  try {
    addExpense();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderMoneyPage(req, res, { tab: 'expenses', form, errors: [error.userMessage] });
  }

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

    if (kind === 'out' && amount !== null && amount > 0) {
      const cashBalance = getCashBalance();
      if (amount > cashBalance) errors.push(insufficientCashMessage(cashBalance));
    }

    if (errors.length) {
      return renderMoneyPage(req, res, { tab, form, errors });
    }

    const moveCash = db.transaction(() => {
      if (kind === 'out') {
        const currentCash = getCashBalance();
        if (amount > currentCash) {
          const error = new Error('insufficient_cash');
          error.userMessage = insufficientCashMessage(currentCash);
          throw error;
        }
      }

      db.prepare(`
        INSERT INTO owner_cash (kind, moved_at, amount)
        VALUES (?, ?, ?)
      `).run(kind, form.moved_at, amount);
    });

    try {
      moveCash();
    } catch (error) {
      if (!error.userMessage) throw error;
      return renderMoneyPage(req, res, { tab, form, errors: [error.userMessage] });
    }

    res.redirect(`/expenses?saved=1&tab=${tab}`);
  };
}

router.post('/withdraw', ownerCashHandler('out'));
router.post('/deposit', ownerCashHandler('in'));

router.post('/:id/cancel', (req, res, next) => {
  const expenseId = Number(req.params.id);
  if (!Number.isInteger(expenseId)) return next();

  const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(expenseId);
  if (!expense) return next();

  if (expense.cancelled_at !== null) {
    return renderMoneyPage(req, res, { tab: 'expenses', errors: ['المصروف ده ملغي بالفعل.'] });
  }

  const cancelExpense = db.transaction(() => {
    const result = db.prepare(`
      UPDATE expenses
      SET cancelled_at = datetime('now', 'localtime')
      WHERE id = ? AND cancelled_at IS NULL
    `).run(expenseId);

    if (result.changes !== 1) {
      const error = new Error('already_cancelled');
      error.userMessage = 'المصروف ده ملغي بالفعل.';
      throw error;
    }
  });

  try {
    cancelExpense();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderMoneyPage(req, res, { tab: 'expenses', errors: [error.userMessage] });
  }

  res.redirect('/expenses?cancelled=1&tab=expenses');
});

router.post('/owner/:id/cancel', (req, res, next) => {
  const entryId = Number(req.params.id);
  if (!Number.isInteger(entryId)) return next();

  const entry = db.prepare('SELECT * FROM owner_cash WHERE id = ?').get(entryId);
  if (!entry) return next();

  const tab = entry.kind === 'in' ? 'deposit' : 'withdraw';
  const errors = [];

  if (entry.cancelled_at !== null) {
    errors.push('العملية دي ملغية بالفعل.');
  } else if (entry.kind === 'in') {
    const cashBalance = getCashBalance();
    if (entry.amount > cashBalance) {
      errors.push(insufficientCashCancelMessage(cashBalance, entry.amount));
    }
  }

  if (errors.length) {
    return renderMoneyPage(req, res, { tab, errors });
  }

  const cancelOwnerCash = db.transaction(() => {
    const current = db.prepare('SELECT * FROM owner_cash WHERE id = ?').get(entryId);
    if (!current || current.cancelled_at !== null) {
      const error = new Error('already_cancelled');
      error.userMessage = 'العملية دي ملغية بالفعل.';
      throw error;
    }

    if (current.kind === 'in') {
      const currentCash = getCashBalance();
      if (current.amount > currentCash) {
        const error = new Error('insufficient_cash');
        error.userMessage = insufficientCashCancelMessage(currentCash, current.amount);
        throw error;
      }
    }

    const result = db.prepare(`
      UPDATE owner_cash
      SET cancelled_at = datetime('now', 'localtime')
      WHERE id = ? AND cancelled_at IS NULL
    `).run(entryId);

    if (result.changes !== 1) {
      const error = new Error('already_cancelled');
      error.userMessage = 'العملية دي ملغية بالفعل.';
      throw error;
    }
  });

  try {
    cancelOwnerCash();
  } catch (error) {
    if (!error.userMessage) throw error;
    return renderMoneyPage(req, res, { tab, errors: [error.userMessage] });
  }

  res.redirect(`/expenses?cancelled=1&tab=${tab}`);
});

module.exports = router;
