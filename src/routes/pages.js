const express = require('express');
const { saveSettings } = require('../lib/settings');
const { renderPage, renderSafeCards } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatDate, todayInput, displayDate } = require('../lib/date');
const { formatMoney } = require('../lib/money');
const { getBackupReminder } = require('../lib/backup');
const { getSafeBalances } = require('../services/safesService');
const { getInventoryValue, listLowStockProducts } = require('../services/productsService');
const { listCustomers } = require('../services/customersService');
const { getSupplierDebtTotal } = require('../services/suppliersService');
const { getTodayActivity } = require('../services/reportsService');
const { listRecentSales } = require('../services/salesService');

const router = express.Router();

function renderBackupReminder(reminder) {
  if (!reminder) return '';

  const text = reminder.kind === 'old'
    ? `آخر نسخة احتياطية من ${reminder.days <= 10 ? `${reminder.days} أيام` : `${reminder.days} يوم`}.`
    : 'لسه ما عملتش نسخة احتياطية لبيانات المحل.';

  return `
      <div class="alert-warning home-alert" role="status">
        <span>${text}</span>
        <a class="link" href="/backup">اعمل نسخة دلوقتي</a>
      </div>`;
}

function formatInvoiceCount(count) {
  if (count === 0) return 'لا توجد فواتير اليوم';
  if (count === 1) return 'فاتورة واحدة';
  if (count === 2) return 'فاتورتان';
  if (count <= 10) return `${count} فواتير`;
  return `${count} فاتورة`;
}

router.get('/', (req, res) => {
  const settings = res.locals.settings;
  const greeting = settings.shop_name
    ? `أهلاً بيك في ${escapeHtml(settings.shop_name)}`
    : 'أهلاً بيك في نظام إدارة المحل';

  const safes = getSafeBalances();
  const today = getTodayActivity(todayInput());
  const customers = listCustomers();
  const customerDebt = customers.reduce((sum, c) => sum + Math.max(c.balance, 0), 0);
  const supplierDebt = getSupplierDebtTotal();
  const inventoryValue = getInventoryValue();
  const recentSales = listRecentSales(6);
  const lowStock = listLowStockProducts();
  const backupReminder = renderBackupReminder(getBackupReminder());

  const recentSalesRows = recentSales.map((s) => {
    const paid = s.paid_cash + s.paid_wallet + (s.later_paid || 0);
    const remaining = Math.max(0, s.total - paid - (s.returned_credit || 0));
    const statusBadge = remaining <= 0
      ? '<span class="status-pill is-paid">مدفوعة</span>'
      : `<span class="status-pill is-due">متبقي ${formatMoney(remaining)}</span>`;

    return `
      <tr>
        <td>
          <a class="link invoice-num-link" href="/sales/${s.id}">#${escapeHtml(s.invoice_no)}</a>
          <div class="muted-small">${escapeHtml(displayDate(s.sale_date))}</div>
        </td>
        <td>${s.customer_id ? `<a class="link" href="/customers/${s.customer_id}">${escapeHtml(s.customer_name)}</a>` : '<span class="muted">عميل نقدي</span>'}</td>
        <td class="money"><strong>${formatMoney(s.total)}</strong></td>
        <td>${statusBadge}</td>
        <td class="row-actions">
          <a class="link" href="/sales/${s.id}/print" target="_blank">طباعة</a>
        </td>
      </tr>`;
  }).join('');

  const recentSalesPanel = `
    <section class="card table-card home-panel" aria-labelledby="home-recent-sales-title">
      <div class="card-head">
        <div>
          <h2 id="home-recent-sales-title">آخر فواتير البيع</h2>
        </div>
        <a class="btn btn-small btn-secondary" href="/sales">كل الفواتير</a>
      </div>
      ${recentSales.length ? `
        <div class="table-wrap">
          <table class="home-table">
            <thead>
              <tr>
                <th>الفاتورة</th>
                <th>العميل</th>
                <th>الإجمالي</th>
                <th>الحالة</th>
                <th></th>
              </tr>
            </thead>
            <tbody>${recentSalesRows}</tbody>
          </table>
        </div>` : `
        <div class="home-empty">
          <p>لسه ما أصدرتش فواتير بيع.</p>
          <a class="btn btn-small" href="/sales/new">+ ابدأ أول فاتورة بيع</a>
        </div>`}
    </section>`;

  const lowStockRows = lowStock.slice(0, 6).map((p) => `
    <tr>
      <td>
        <a class="link" href="/products/${p.id}/edit"><strong>${escapeHtml(p.name)}</strong></a>
        ${p.main_supplier_name ? `<div class="muted-small">${escapeHtml(p.main_supplier_name)}</div>` : ''}
      </td>
      <td><span class="stock-low-val">${escapeHtml(p.stock_display)}</span></td>
      <td class="muted-small">${p.low_stock_threshold} ${escapeHtml(p.minor_unit_name)}</td>
    </tr>`).join('');

  const lowStockPanel = `
    <section class="card table-card home-panel" aria-labelledby="home-low-stock-title">
      <div class="card-head">
        <div class="filter-pills">
          <h2 id="home-low-stock-title">نواقص المخزون</h2>
          ${lowStock.length
      ? `<span class="badge-warn">${lowStock.length} صنف</span>`
      : '<span class="status-pill is-paid">المخزون سليم</span>'}
        </div>
        ${lowStock.length ? `
          <div class="page-actions">
            <a class="btn btn-small btn-secondary" href="/products?filter=low">الكل</a>
            <a class="btn btn-small" href="/purchases/new">+ توريد</a>
          </div>` : ''}
      </div>
      ${lowStock.length ? `
        <div class="table-wrap">
          <table class="home-table">
            <thead>
              <tr>
                <th>الصنف</th>
                <th>المتاح</th>
                <th>الحد</th>
              </tr>
            </thead>
            <tbody>${lowStockRows}</tbody>
          </table>
        </div>` : `
        <div class="home-empty is-healthy">
          <p>كل الأصناف المتاحة فوق حد التنبيه حاليًا.</p>
        </div>`}
    </section>`;

  res.send(renderPage({
    title: 'الرئيسية',
    active: '/',
    settings,
    content: `${backupReminder}
      <header class="home-header" aria-labelledby="home-greeting">
        <div>
          <h1 id="home-greeting">${greeting}</h1>
          <p class="home-date">${formatDate()}</p>
        </div>
        <div class="home-header-actions">
          <a class="btn" href="/sales/new">+ فاتورة بيع جديدة</a>
          <a class="btn btn-soft" href="/purchases/new">+ فاتورة توريد جديدة</a>
        </div>
      </header>

      <section class="home-safes" aria-label="أرصدة الخزن">
        ${renderSafeCards({
      cashText: formatMoney(safes.cash),
      walletText: formatMoney(safes.wallet),
      totalText: formatMoney(safes.total)
    })}
      </section>

      <section class="home-metrics-row" aria-label="حركة اليوم والمركز المالي">
        <div class="metric-group is-today">
          <div class="metric-group-head">
            <span class="metric-group-title">حركة اليوم</span>
          </div>
          <div class="metric-group-cells cols-2">
            <a class="metric-cell" href="/sales">
              <span class="metric-label">مبيعات اليوم</span>
              <strong class="metric-value">${formatMoney(today.salesTotal)}</strong>
              <span class="metric-sub">${formatInvoiceCount(today.salesCount)}</span>
            </a>
            <a class="metric-cell" href="/safes?tab=expenses">
              <span class="metric-label">مصاريف اليوم</span>
              <strong class="metric-value${today.expensesTotal > 0 ? ' is-copper' : ''}">${formatMoney(today.expensesTotal)}</strong>
              <span class="metric-sub">المصروفات المسجلة اليوم</span>
            </a>
          </div>
        </div>

        <div class="metric-group is-position">
          <div class="metric-group-head">
            <span class="metric-group-title">المركز المالي</span>
          </div>
          <div class="metric-group-cells cols-3">
            <a class="metric-cell" href="/customers">
              <span class="metric-label">المتبقي على العملاء</span>
              <strong class="metric-value">${formatMoney(customerDebt)}</strong>
              <span class="metric-sub">كشوف حساب العملاء</span>
            </a>
            <a class="metric-cell" href="/suppliers">
              <span class="metric-label">المتبقي للموردين</span>
              <strong class="metric-value">${formatMoney(supplierDebt)}</strong>
              <span class="metric-sub">مستحقات الموردين</span>
            </a>
            <a class="metric-cell" href="/products">
              <span class="metric-label">قيمة المخزون بالتكلفة</span>
              <strong class="metric-value">${formatMoney(inventoryValue)}</strong>
              <span class="metric-sub">إجمالي البضاعة بالمخزن</span>
            </a>
          </div>
        </div>
      </section>

      <section class="home-workspace" aria-label="آخر العمليات والتنبيهات">
        ${recentSalesPanel}
        ${lowStockPanel}
      </section>
    `
  }));
});

router.post('/settings', (req, res) => {
  const body = req.body || {};

  saveSettings({
    shopName: String(body.shop_name || '').trim().slice(0, 120),
    shopAddress: String(body.shop_address || '').trim().slice(0, 200),
    shopPhone: String(body.shop_phone || '').trim().slice(0, 40)
  });

  res.redirect('/backup?settings=1');
});

module.exports = router;
