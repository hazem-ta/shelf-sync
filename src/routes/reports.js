const express = require('express');
const db = require('../db');
const { renderPage, renderErrors } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney } = require('../lib/money');
const { monthRange, isValidDateInput } = require('../lib/date');
const { getCashBalance, getInventoryValue, getCustomerDebtTotal, getSupplierDebtTotal } = require('../lib/totals');

const router = express.Router();

function sumBetween(sql, from, to) {
  const row = db.prepare(sql).get(from, to);
  return row ? row.value : 0;
}

function getProfit(from, to) {
  const saleItems = db.prepare(`
    SELECT si.qty, si.unit_cost, si.line_total, p.unit
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    WHERE s.sale_date BETWEEN ? AND ?
  `).all(from, to);

  let salesProfit = 0;

  for (const item of saleItems) {
    const cost = item.unit === 'meter'
      ? Math.round((item.qty * item.unit_cost) / 100)
      : item.qty * item.unit_cost;

    salesProfit += item.line_total - cost;
  }

  const salesDiscount = sumBetween(
    'SELECT COALESCE(SUM(discount), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    from,
    to
  );
  salesProfit -= salesDiscount;

  const returnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sale_returns WHERE return_date BETWEEN ? AND ?',
    from,
    to
  );

  const returnItems = db.prepare(`
    SELECT sri.qty, si.unit_cost, p.unit
    FROM sale_return_items sri
    JOIN sale_returns sr ON sr.id = sri.return_id
    JOIN sale_items si ON si.id = sri.sale_item_id
    JOIN products p ON p.id = sri.product_id
    WHERE sr.return_date BETWEEN ? AND ?
  `).all(from, to);

  let returnsCost = 0;

  for (const item of returnItems) {
    const cost = item.unit === 'meter'
      ? Math.round((item.qty * item.unit_cost) / 100)
      : item.qty * item.unit_cost;

    returnsCost += cost;
  }

  return salesProfit - (returnsTotal - returnsCost);
}

function moneyClass(value) {
  return `money${value < 0 ? ' is-negative' : ''}`;
}

function renderReportsPage(req, res, { from = '', to = '', errors = [] } = {}) {
  const fromDate = from || '0000-01-01';
  const toDate = to || '9999-12-31';

  const salesTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const salesDiscountTotal = sumBetween(
    'SELECT COALESCE(SUM(discount), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const saleReturnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sale_returns WHERE return_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const purchasesTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM purchases WHERE purchase_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const purchaseReturnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM purchase_returns WHERE return_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const expensesTotal = sumBetween(
    'SELECT COALESCE(SUM(amount), 0) AS value FROM expenses WHERE cancelled_at IS NULL AND expense_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const ownerOutTotal = sumBetween(
    "SELECT COALESCE(SUM(amount), 0) AS value FROM owner_cash WHERE kind = 'out' AND cancelled_at IS NULL AND moved_at BETWEEN ? AND ?",
    fromDate,
    toDate
  );
  const ownerInTotal = sumBetween(
    "SELECT COALESCE(SUM(amount), 0) AS value FROM owner_cash WHERE kind = 'in' AND cancelled_at IS NULL AND moved_at BETWEEN ? AND ?",
    fromDate,
    toDate
  );
  const profit = getProfit(fromDate, toDate);
  const netSales = salesTotal - saleReturnsTotal;
  const netPurchases = purchasesTotal - purchaseReturnsTotal;
  const cashBalance = getCashBalance();

  const month = monthRange();
  const isMonth = from === month.from && to === month.to;
  const isAll = !from && !to;

  const periodText = from && to
    ? `من ${from} إلى ${to}`
    : (from ? `من ${from}` : (to ? `إلى ${to}` : 'كل الفترة'));

  const report = `
    <section class="report-kpis" aria-label="ملخص الفترة">
      <div class="report-kpi">
        <span class="report-kpi-label">صافي البيع</span>
        <strong class="report-kpi-value ${moneyClass(netSales)}">${formatMoney(netSales)}</strong>
        <span class="report-kpi-note">${formatMoney(salesTotal)} بيع − ${formatMoney(saleReturnsTotal)} مرتجع</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">صافي الشراء</span>
        <strong class="report-kpi-value ${moneyClass(netPurchases)}">${formatMoney(netPurchases)}</strong>
        <span class="report-kpi-note">${formatMoney(purchasesTotal)} شراء − ${formatMoney(purchaseReturnsTotal)} مرتجع</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">المصروفات</span>
        <strong class="report-kpi-value ${moneyClass(expensesTotal)}">${formatMoney(expensesTotal)}</strong>
        <span class="report-kpi-note">سحب شخصي ${formatMoney(ownerOutTotal)}</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">الربح البسيط</span>
        <strong class="report-kpi-value ${moneyClass(profit)}">${formatMoney(profit)}</strong>
        <span class="report-kpi-note">البيع − تكلفة الشراء</span>
      </div>
    </section>

    <p class="muted-small report-note">الربح البسيط = البيع بعد الخصم والمرتجع − تكلفة الشراء وقت البيع. مش بيحسب المصروفات ولا السحب الشخصي.</p>

    <div class="report-grid">
      <section class="card">
        <div class="card-head"><h2>المبيعات</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>إجمالي قبل الخصم</span><strong class="money">${formatMoney(salesTotal + salesDiscountTotal)}</strong></div>
          <div class="stat-row"><span>خصومات البيع</span><strong class="money">${formatMoney(salesDiscountTotal)}</strong></div>
          <div class="stat-row"><span>إجمالي فواتير البيع</span><strong class="money">${formatMoney(salesTotal)}</strong></div>
          <div class="stat-row"><span>مرتجعات البيع</span><strong class="money">${formatMoney(saleReturnsTotal)}</strong></div>
          <div class="stat-row is-total"><span>صافي البيع</span><strong class="money">${formatMoney(netSales)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>المشتريات</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>إجمالي فواتير الشراء</span><strong class="money">${formatMoney(purchasesTotal)}</strong></div>
          <div class="stat-row"><span>مرتجعات الشراء</span><strong class="money">${formatMoney(purchaseReturnsTotal)}</strong></div>
          <div class="stat-row is-total"><span>صافي الشراء</span><strong class="money">${formatMoney(netPurchases)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>المصروفات وفلوس صاحب المحل</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>المصروفات</span><strong class="money">${formatMoney(expensesTotal)}</strong></div>
          <div class="stat-row"><span>سحب شخصي</span><strong class="money">${formatMoney(ownerOutTotal)}</strong></div>
          <div class="stat-row"><span>فلوس دخلت من صاحب المحل</span><strong class="money">${formatMoney(ownerInTotal)}</strong></div>
        </div>
        <p class="muted-small">السحب الشخصي والفلوس اللي دخلت من صاحب المحل مش مصروفات، بس بيأثروا على رصيد الخزنة.</p>
      </section>

      <section class="card">
        <div class="card-head"><h2>الأرقام دلوقتي</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>رصيد الخزنة</span><strong class="${moneyClass(cashBalance)}">${formatMoney(cashBalance)}</strong></div>
          <div class="stat-row"><span>قيمة المخزون بتكلفة الشراء</span><strong class="money">${formatMoney(getInventoryValue())}</strong></div>
          <div class="stat-row"><span>المتبقي على العملاء</span><strong class="money">${formatMoney(getCustomerDebtTotal())}</strong></div>
          <div class="stat-row"><span>المتبقي للموردين</span><strong class="money">${formatMoney(getSupplierDebtTotal())}</strong></div>
        </div>
        <p class="muted-small">الأرقام دي كل الفترة لحد دلوقتي، مش مرتبطة بالفترة اللي فوق.</p>
      </section>
    </div>
  `;

  res.send(renderPage({
    title: 'التقارير',
    active: '/reports',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>التقارير</h1>
        </div>
      </header>

      <section class="card period-card">
        <div class="period-bar">
          <div class="period-quick" aria-label="فترات سريعة">
            <a class="btn btn-small${isMonth ? '' : ' btn-secondary'}" href="/reports?period=month">الشهر الحالي</a>
            <a class="btn btn-small${isAll ? '' : ' btn-secondary'}" href="/reports">كل الفترة</a>
          </div>
          <form method="get" action="/reports" class="period-form">
            <label>
              من
              <input type="date" name="from" value="${escapeHtml(from)}">
            </label>
            <label>
              إلى
              <input type="date" name="to" value="${escapeHtml(to)}">
            </label>
            <button type="submit" class="btn btn-small">اعرض</button>
          </form>
        </div>
        <p class="period-summary">الفترة المعروضة: <strong>${escapeHtml(periodText)}</strong></p>
      </section>

      ${renderErrors(errors)}
      ${errors.length ? '' : report}
    `
  }));
}

router.get('/', (req, res) => {
  const period = String(req.query.period || '').trim();
  let from = String(req.query.from || '').trim();
  let to = String(req.query.to || '').trim();
  const errors = [];

  if (period === 'month') {
    const range = monthRange();
    from = range.from;
    to = range.to;
  }

  if (from && !isValidDateInput(from)) errors.push('تاريخ البداية مش صحيح.');
  if (to && !isValidDateInput(to)) errors.push('تاريخ النهاية مش صحيح.');
  if (from && to && isValidDateInput(from) && isValidDateInput(to) && from > to) {
    errors.push('تاريخ البداية بعد تاريخ النهاية.');
  }

  renderReportsPage(req, res, { from, to, errors });
});

module.exports = router;
