const express = require('express');
const { saveSettings } = require('../lib/settings');
const { renderPage } = require('../lib/layout');
const { escapeHtml } = require('../lib/html');
const { formatDate } = require('../lib/date');
const { formatMoney } = require('../lib/money');
const { getCashBalance, getInventoryValue, getCustomerDebtTotal, getSupplierDebtTotal } = require('../lib/totals');
const { getBackupReminder } = require('../lib/backup');

const router = express.Router();

function renderBackupReminder(reminder) {
  if (!reminder) return '';

  const text = reminder.kind === 'old'
    ? `آخر نسخة احتياطية من ${reminder.days <= 10 ? `${reminder.days} أيام` : `${reminder.days} يوم`}.`
    : 'لسه ما عملتش نسخة احتياطية.';

  return `
      <div class="alert-warning" role="status">
        ${text} <a class="link" href="/backup">اعمل نسخة على الفلاشة دلوقتي</a>.
      </div>`;
}

const ICONS = {
  sales: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 0 1 1-1Z"/><path d="M9 8h6"/><path d="M9 12h6"/></svg>',
  purchases: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h11v9H3z"/><path d="M14 9h3.5l3.5 3.5V15h-7z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  products: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/></svg>',
  returns: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h9a7 7 0 1 1 0 14h-2"/></svg>',
  expenses: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M16 12h4"/><path d="M3 9h18"/></svg>',
  reports: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M2 20h20"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/></svg>'
};

const HOME_CARDS = [
  { href: '/sales', icon: 'sales', title: 'المبيعات والعملاء', description: 'فواتير البيع وحسابات العملاء' },
  { href: '/purchases', icon: 'purchases', title: 'المشتريات والموردين', description: 'فواتير الشراء وحسابات الموردين' },
  { href: '/products', icon: 'products', title: 'المنتجات', description: 'إضافة المنتجات والمخزون الافتتاحي' },
  { href: '/returns', icon: 'returns', title: 'المرتجعات', description: 'مرتجع بيع ومرتجع شراء' },
  { href: '/expenses', icon: 'expenses', title: 'المصروفات والفلوس', description: 'المصاريف وسحب وإيداع صاحب المحل' },
  { href: '/reports', icon: 'reports', title: 'التقارير', description: 'أرقام المحل ببساطة' },
  { href: '/backup', icon: 'settings', title: 'الإعدادات', description: 'بيانات المحل والنسخ الاحتياطي' }
];

router.get('/', (req, res) => {
  const settings = res.locals.settings;
  const greeting = settings.shop_name
    ? `أهلاً بيك في ${escapeHtml(settings.shop_name)}`
    : 'أهلاً بيك';
  const cashBalance = getCashBalance();
  const backupReminder = renderBackupReminder(getBackupReminder());

  const cards = HOME_CARDS.map((card) => `
    <a class="home-card" href="${card.href}">
      <span class="home-card-icon">${ICONS[card.icon]}</span>
      <span class="home-card-body">
        <span class="home-card-title">${card.title}</span>
        <span class="home-card-description">${card.description}</span>
      </span>
      <span class="home-card-arrow" aria-hidden="true">←</span>
    </a>`).join('');

  res.send(renderPage({
    title: 'الرئيسية',
    active: '/',
    settings,
    content: `${backupReminder}
      <section class="home-hero" aria-labelledby="home-greeting">
        <div class="home-hero-copy">
          <span class="home-hero-eyebrow">لوحة التحكم</span>
          <h1 id="home-greeting">${greeting}</h1>
          <p class="home-hero-date">${formatDate()}</p>
          <div class="home-hero-actions">
            <a class="btn home-hero-primary" href="/sales/new">فاتورة بيع جديدة</a>
            <a class="btn home-hero-secondary" href="/purchases/new">فاتورة شراء جديدة</a>
          </div>
        </div>
        <a class="home-cash" href="/reports">
          <span class="home-cash-label">رصيد الخزنة</span>
          <strong class="home-cash-value${cashBalance < 0 ? ' is-negative' : ''}">${formatMoney(cashBalance)}</strong>
          <span class="home-cash-note">اعرض التقارير والتفاصيل ←</span>
        </a>
      </section>

      <section class="summary-grid home-summary" aria-label="نظرة سريعة">
        <div class="summary-tile">
          <span class="summary-label">المتبقي على العملاء</span>
          <strong class="summary-value">${formatMoney(getCustomerDebtTotal())}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">المتبقي للموردين</span>
          <strong class="summary-value">${formatMoney(getSupplierDebtTotal())}</strong>
        </div>
        <div class="summary-tile">
          <span class="summary-label">قيمة المخزون</span>
          <strong class="summary-value">${formatMoney(getInventoryValue())}</strong>
        </div>
      </section>

      <section aria-labelledby="home-sections-title">
        <div class="section-head">
          <h2 class="section-title" id="home-sections-title">اختار اللي عايز تعمله</h2>
          <span class="muted-small">${HOME_CARDS.length} شاشات</span>
        </div>
        <div class="home-grid">${cards}</div>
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
