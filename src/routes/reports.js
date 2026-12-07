const express = require('express');
const { renderPage, renderErrors, renderSafeBadge } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatMoney } = require('../lib/money');
const { monthRange, isValidDateInput } = require('../lib/date');
const { getReportSummary } = require('../services/reportsService');

const router = express.Router();

function moneyClass(value) {
  return `money${value < 0 ? ' is-negative' : ''}`;
}

function renderReportsPage(req, res, { from = '', to = '', errors = [] } = {}) {
  const summary = getReportSummary({ from, to });
  const month = monthRange();
  const isMonth = from === month.from && to === month.to;
  const isAll = !from && !to;

  const periodText = from && to
    ? `من ${from} إلى ${to}`
    : (from ? `من ${from}` : (to ? `إلى ${to}` : 'كل الفترة'));

  const lowRows = summary.lowStockProducts.map((p) => `
    <tr>
      <td><a class="link" href="/products/${p.id}/edit">${escapeHtml(p.name)}</a></td>
      <td>${p.company ? escapeHtml(p.company) : '—'}</td>
      <td>${escapeHtml(p.stock_display)}</td>
      <td>${p.low_stock_threshold} ${escapeHtml(p.minor_unit_name)}</td>
      <td>${p.main_supplier_name ? `${escapeHtml(p.main_supplier_name)} (${escapeHtml(p.main_supplier_phone)})` : '—'}</td>
    </tr>`).join('');

  const report = `
    <section class="report-kpis" aria-label="ملخص الفترة">
      <div class="report-kpi">
        <span class="report-kpi-label">صافي البيع</span>
        <strong class="report-kpi-value ${moneyClass(summary.netSales)}">${formatMoney(summary.netSales)}</strong>
        <span class="report-kpi-note">${formatMoney(summary.salesTotal)} بيع − ${formatMoney(summary.saleReturnsTotal)} مرتجع</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">صافي التوريد</span>
        <strong class="report-kpi-value ${moneyClass(summary.netPurchases)}">${formatMoney(summary.netPurchases)}</strong>
        <span class="report-kpi-note">${formatMoney(summary.purchasesTotal)} توريد − ${formatMoney(summary.purchaseReturnsTotal)} مرتجع</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">مجمل ربح البضاعة</span>
        <strong class="report-kpi-value ${moneyClass(summary.grossProfit)}">${formatMoney(summary.grossProfit)}</strong>
        <span class="report-kpi-note">صافي البيع − تكلفة البضاعة المباعة وقت البيع</span>
      </div>
      <div class="report-kpi">
        <span class="report-kpi-label">صافي ربح المحل (بعد المصاريف)</span>
        <strong class="report-kpi-value ${moneyClass(summary.netProfit)}">${formatMoney(summary.netProfit)}</strong>
        <span class="report-kpi-note">مجمل الربح − المصروفات (${formatMoney(summary.expensesTotal)})</span>
      </div>
    </section>

    <p class="muted-small report-note">صافي الربح = مجمل ربح البضاعة − المصروفات التشغيلية. السحب الشخصي وإيداعات المالك لا تدخل في الربح أو المصروف.</p>

    <div class="report-grid">
      <section class="card">
        <div class="card-head"><h2>المبيعات</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>إجمالي قبل الخصم</span><strong class="money">${formatMoney(summary.salesSubtotal)}</strong></div>
          <div class="stat-row"><span>خصومات البيع</span><strong class="money">${formatMoney(summary.salesDiscount)}</strong></div>
          <div class="stat-row"><span>إجمالي فواتير البيع</span><strong class="money">${formatMoney(summary.salesTotal)}</strong></div>
          <div class="stat-row"><span>مرتجعات البيع</span><strong class="money">${formatMoney(summary.saleReturnsTotal)}</strong></div>
          <div class="stat-row is-total"><span>صافي البيع</span><strong class="money">${formatMoney(summary.netSales)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>التوريدات (الشراء)</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>إجمالي قبل الخصم</span><strong class="money">${formatMoney(summary.purchasesSubtotal)}</strong></div>
          <div class="stat-row"><span>خصومات التوريد</span><strong class="money">${formatMoney(summary.purchasesDiscount)}</strong></div>
          <div class="stat-row"><span>إجمالي فواتير التوريد</span><strong class="money">${formatMoney(summary.purchasesTotal)}</strong></div>
          <div class="stat-row"><span>مرتجعات التوريد</span><strong class="money">${formatMoney(summary.purchaseReturnsTotal)}</strong></div>
          <div class="stat-row is-total"><span>صافي التوريد</span><strong class="money">${formatMoney(summary.netPurchases)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>المصروفات وحركة المالك</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>المصروفات التشغيلية</span><strong class="money">${formatMoney(summary.expensesTotal)}</strong></div>
          <div class="stat-row"><span>سحب شخصي للمالك</span><strong class="money">${formatMoney(summary.ownerOutTotal)}</strong></div>
          <div class="stat-row"><span>إيداع من صاحب المحل</span><strong class="money">${formatMoney(summary.ownerInTotal)}</strong></div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>الأرصدة الحالية (اللحظية)</h2></div>
        <div class="stat-list">
          <div class="stat-row"><span>${renderSafeBadge('cash', { text: 'خزنة الكاش (الدرج)' })}</span><strong class="money">${formatMoney(summary.safeBalances.cash)}</strong></div>
          <div class="stat-row"><span>${renderSafeBadge('wallet', { text: 'المحفظة الإلكترونية' })}</span><strong class="money">${formatMoney(summary.safeBalances.wallet)}</strong></div>
          <div class="stat-row is-total"><span>إجمالي السيولة</span><strong class="money">${formatMoney(summary.safeBalances.total)}</strong></div>
          <div class="stat-row"><span>قيمة المخزون بالتكلفة</span><strong class="money">${formatMoney(summary.inventoryValue)}</strong></div>
          <div class="stat-row"><span>المتبقي على العملاء</span><strong class="money">${formatMoney(summary.customerDebtTotal)}</strong></div>
          <div class="stat-row"><span>المتبقي للموردين</span><strong class="money">${formatMoney(summary.supplierDebtTotal)}</strong></div>
        </div>
      </section>
    </div>

    <section class="card table-card" style="margin-top:16px">
      <div class="card-head">
        <h2>تقرير نواقص المخزون للطلب</h2>
        <span class="muted-small">${summary.lowStockProducts.length} صنف</span>
      </div>
      ${summary.lowStockProducts.length ? `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الصنف</th>
                <th>الشركة</th>
                <th>المتوفر</th>
                <th>حد التنبيه</th>
                <th>المورد الرئيسي</th>
              </tr>
            </thead>
            <tbody>${lowRows}</tbody>
          </table>
        </div>` : '<div class="empty-state"><p>كل الأصناف مخزونها أعلى من حد التنبيه.</p></div>'}
    </section>
  `;

  res.send(renderPage({
    title: 'التقارير',
    active: '/reports',
    settings: res.locals.settings,
    content: `
      <header class="page-head">
        <div>
          <h1>التقارير</h1>
          <p class="muted">متابعة الأرباح والمبيعات والتوريدات وحالة الخزن والنواقص</p>
        </div>
      </header>

      <section class="card period-card">
        <div class="period-bar">
          <div class="period-quick" aria-label="فترات سريعة">
            <a class="btn btn-small${isMonth ? '' : ' btn-secondary'}" href="/reports?period=month">الشهر الحالي</a>
            <a class="btn btn-small${isAll ? '' : ' btn-secondary'}" href="/reports">كل الفترة</a>
          </div>
          <form method="get" action="/reports" class="period-form">
            <label>من <input type="date" name="from" value="${escapeHtml(from)}"></label>
            <label>إلى <input type="date" name="to" value="${escapeHtml(to)}"></label>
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
    errors.push('تاريخ البداية لازم يكون قبل أو نفس تاريخ النهاية.');
  }

  renderReportsPage(req, res, { from, to, errors });
});

module.exports = router;
