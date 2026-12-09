const { escapeHtml } = require('./html');

const ASSET_VERSION = String(Date.now());

const NAV_ICONS = {
  '/': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/></svg>',
  '/sales': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6"/><path d="M9 12h6"/><path d="M9 16h4"/></svg>',
  '/purchases': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h11v10H3z"/><path d="M14 10h4l3 3v4h-7z"/><circle cx="7.5" cy="18.5" r="1.5"/><circle cx="17.5" cy="18.5" r="1.5"/></svg>',
  '/returns': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  '/products': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5"/><path d="M12 12v9"/><path d="M12 12L4 7.5"/></svg>',
  '/customers': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4.5 1.5 4.5 4"/></svg>',
  '/suppliers': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20V8l6 4V8l6 4V4h6v16H3z"/></svg>',
  '/safes': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 9v6"/><path d="M17 9v6"/></svg>',
  '/reports': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16"/><path d="M7 16v-5"/><path d="M12 16V7"/><path d="M17 16v-8"/></svg>',
  '/backup': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 3v2m0 14v2m9-9h-2M5 12H3m15.4-6.4l-1.4 1.4M7 17l-1.4 1.4m12.8 0L17 17M7 7L5.6 5.6"/></svg>'
};

const BRAND_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>';
const PLUS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
const SIDEBAR_TOGGLE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="M10 9l3 3-3 3"/></svg>';

const NAV_GROUPS = [
  {
    label: 'العمليات',
    items: [
      { href: '/', label: 'الرئيسية' },
      { href: '/sales', label: 'فواتير البيع' },
      { href: '/purchases', label: 'فواتير التوريد' },
      { href: '/returns', label: 'المرتجعات' }
    ]
  },
  {
    label: 'الدفاتر والمخزون',
    items: [
      { href: '/products', label: 'المنتجات', badgeKey: 'lowStock' },
      { href: '/customers', label: 'العملاء' },
      { href: '/suppliers', label: 'الموردين' }
    ]
  },
  {
    label: 'الإدارة',
    items: [
      { href: '/safes', label: 'الخزن والمصاريف' },
      { href: '/reports', label: 'التقارير' },
      { href: '/backup', label: 'الإعدادات', badgeKey: 'backup' }
    ]
  }
];

const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

function renderNavBadge(badgeKey, navBadges) {
  if (!badgeKey || !navBadges) return '';
  if (badgeKey === 'lowStock' && navBadges.lowStockCount > 0) {
    const countText = navBadges.lowStockCount > 99 ? '99+' : String(navBadges.lowStockCount);
    return `<span class="nav-badge" title="${navBadges.lowStockCount} صنف وصل لحد التنبيه">${countText}</span>`;
  }
  if (badgeKey === 'backup' && navBadges.backupWarning) {
    return '<span class="nav-dot" title="تنبيه: محتاج تعمل نسخة احتياطية" aria-label="تنبيه نسخة احتياطية"></span>';
  }
  return '';
}

function renderPage({ title, active, content, settings = {}, navBadges = null, focus = false, focusBack = '/' }) {
  const shopName = settings.shop_name || 'إدارة المحل';
  const badges = navBadges || settings._navBadges || {};

  const sidebarInitScript = focus
    ? ''
    : `\n  <script>try{if(localStorage.getItem('shop_sidebar_collapsed')==='1')document.documentElement.classList.add('is-sidebar-collapsed')}catch(e){}</script>`;

  const head = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} - ${escapeHtml(shopName)}</title>
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}">${sidebarInitScript}
</head>`;

  if (focus) {
    return `${head}
<body class="is-focus">
  <header class="focus-bar">
    <span class="focus-brand">${escapeHtml(shopName)}</span>
    <a class="btn btn-secondary btn-small" href="${escapeHtml(focusBack)}">رجوع</a>
  </header>
  <main class="main focus-main">
    ${content}
  </main>
  <script src="/js/toast.js?v=${ASSET_VERSION}"></script>
  <script src="/js/form-guard.js?v=${ASSET_VERSION}"></script>
  <script src="/js/searchable-select.js?v=${ASSET_VERSION}"></script>
</body>
</html>`;
  }

  const nav = NAV_GROUPS.map((group) => {
    const links = group.items.map((item) => {
      const activeClass = item.href === active ? ' is-active' : '';
      const current = item.href === active ? ' aria-current="page"' : '';
      const icon = NAV_ICONS[item.href] || '';
      const badge = renderNavBadge(item.badgeKey, badges);
      return `<a class="nav-link${activeClass}" href="${item.href}"${current} data-tooltip="${escapeHtml(item.label)}">
        <span class="nav-icon" aria-hidden="true">${icon}</span>
        <span class="nav-label">${item.label}</span>
        ${badge}
      </a>`;
    }).join('');

    return `<div class="nav-group">
      <div class="nav-group-title">${group.label}</div>
      ${links}
    </div>`;
  }).join('');

  return `${head}
<body>
  <aside class="sidebar" aria-label="القائمة الجانبية">
    <div class="brand">
      <a class="brand-main" href="/" title="${escapeHtml(shopName)}">
        <span class="brand-mark" aria-hidden="true">${BRAND_ICON}</span>
        <span class="brand-copy">
          <span class="brand-name">${escapeHtml(shopName)}</span>
          <span class="brand-sub">إدارة المحل</span>
        </span>
      </a>
      <button type="button" class="sidebar-toggle" data-sidebar-toggle aria-expanded="true" aria-label="طي القائمة" title="طي القائمة">
        ${SIDEBAR_TOGGLE_ICON}
      </button>
    </div>
    <div class="sidebar-cta-wrap">
      <a class="sidebar-cta" href="/sales/new" data-tooltip="فاتورة بيع جديدة">
        <span class="sidebar-cta-icon" aria-hidden="true">${PLUS_ICON}</span>
        <span class="sidebar-cta-label">فاتورة بيع جديدة</span>
      </a>
    </div>
    <div class="sidebar-search-wrap">
      <button type="button" class="sidebar-search-btn" data-open-palette data-tooltip="بحث سريع (Ctrl+K)">
        <span class="sidebar-search-label">بحث سريع...</span>
        <kbd class="sidebar-search-kbd" dir="ltr">Ctrl+K</kbd>
      </button>
    </div>
    <nav class="nav" aria-label="شاشات البرنامج">${nav}</nav>
  </aside>
  <main class="main">
    ${content}
  </main>
  <dialog id="command-palette" class="shop-modal command-palette" aria-labelledby="cp-title">
    <div class="cp-head"><h2 id="cp-title" class="sr-only">البحث السريع</h2><input type="search" id="cp-input" class="cp-input" placeholder="ابحث عن فاتورة، عميل، صنف، مورد…" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="cp-list" aria-autocomplete="list"><button type="button" class="btn btn-small btn-secondary" data-close-palette>Esc</button></div>
    <div id="cp-list" class="cp-list" role="listbox" aria-label="نتائج البحث"></div>
    <div id="cp-status" class="sr-only" aria-live="polite"></div>
  </dialog>
  <dialog id="shortcuts-modal" class="shop-modal shortcuts-modal" aria-labelledby="shortcuts-title">
    <div class="modal-head"><h3 id="shortcuts-title">اختصارات الكيبورد</h3><button type="button" class="btn btn-small btn-secondary" data-close-shortcuts>إغلاق</button></div>
    <div class="shortcuts-list">
      <div class="shortcut-row"><span class="shortcut-desc">فتح البحث السريع</span><span class="shortcut-keys"><kbd dir="ltr">Ctrl + K</kbd> <span class="muted-small">(أو <kbd dir="ltr">Cmd + K</kbd>)</span></span></div>
      <div class="shortcut-row"><span class="shortcut-desc">فاتورة بيع جديدة</span><span class="shortcut-keys"><kbd dir="ltr">F2</kbd></span></div>
      <div class="shortcut-row"><span class="shortcut-desc">فاتورة توريد جديدة</span><span class="shortcut-keys"><kbd dir="ltr">Shift + F2</kbd></span></div>
      <div class="shortcut-row"><span class="shortcut-desc">التركيز على البحث في الصفحة (أو فتح البحث السريع)</span><span class="shortcut-keys"><kbd dir="ltr">/</kbd></span></div>
      <div class="shortcut-row"><span class="shortcut-desc">إغلاق النافذة المفتوحة</span><span class="shortcut-keys"><kbd dir="ltr">Esc</kbd></span></div>
      <div class="shortcut-row"><span class="shortcut-desc">عرض اختصارات الكيبورد</span><span class="shortcut-keys"><kbd dir="ltr">?</kbd></span></div>
    </div>
  </dialog>
  <script src="/js/toast.js?v=${ASSET_VERSION}"></script>
  <script src="/js/sidebar.js?v=${ASSET_VERSION}"></script>
  <script src="/js/form-guard.js?v=${ASSET_VERSION}"></script>
  <script src="/js/searchable-select.js?v=${ASSET_VERSION}"></script>
  <script src="/js/command-palette.js?v=${ASSET_VERSION}"></script>
  <script src="/js/shortcuts.js?v=${ASSET_VERSION}"></script>
  <script src="/js/table-sort.js?v=${ASSET_VERSION}"></script>
</body>
</html>`;
}

function renderErrorPage(title, message) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/css/app.css?v=${ASSET_VERSION}">
</head>
<body class="message-page">
  <div class="card message-card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
    <a class="btn" href="/">رجوع للرئيسية</a>
  </div>
</body>
</html>`;
}

function renderErrors(errors) {
  if (!errors || !errors.length) return '';

  return `<div id="form-errors" tabindex="-1" data-error-summary class="alert-error" role="alert">
    <ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul>
  </div>`;
}

const SAFE_ICONS = {
  cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4"/><path d="M18 10v4"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><circle cx="16.5" cy="13" r="1"/></svg>',
  total: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L3 7v10l9 5 9-5V7l-9-5z"/><path d="M12 12l9-5"/><path d="M12 12v10"/><path d="M12 12L3 7"/></svg>'
};

function renderSafeSelector({ name = 'safe', selected = 'cash', balances = null, label = 'الخزنة' } = {}) {
  const cashBalanceHtml = balances
    ? `<span class="safe-opt-balance">${escapeHtml(balances.cashText)}</span>`
    : '';
  const walletBalanceHtml = balances
    ? `<span class="safe-opt-balance">${escapeHtml(balances.walletText)}</span>`
    : '';

  return `
    <div class="safe-field">
      <span class="field-label">${escapeHtml(label)}</span>
      <div class="safe-switch" role="radiogroup" aria-label="${escapeHtml(label)}">
        <label class="safe-option is-cash">
          <input type="radio" name="${escapeHtml(name)}" value="cash"${selected !== 'wallet' ? ' checked' : ''}>
          <span class="safe-opt-main">
            <span class="safe-opt-icon" aria-hidden="true">${SAFE_ICONS.cash}</span>
            <span class="safe-opt-name">خزنة الكاش</span>
          </span>
          ${cashBalanceHtml}
        </label>
        <label class="safe-option is-wallet">
          <input type="radio" name="${escapeHtml(name)}" value="wallet"${selected === 'wallet' ? ' checked' : ''}>
          <span class="safe-opt-main">
            <span class="safe-opt-icon" aria-hidden="true">${SAFE_ICONS.wallet}</span>
            <span class="safe-opt-name">المحفظة</span>
          </span>
          ${walletBalanceHtml}
        </label>
      </div>
    </div>`;
}

function renderSafeBadge(safe, { text = '' } = {}) {
  const isWallet = safe === 'wallet';
  const displayText = text || (isWallet ? 'المحفظة' : 'خزنة الكاش');
  const icon = isWallet ? SAFE_ICONS.wallet : SAFE_ICONS.cash;
  return `<span class="safe-badge ${isWallet ? 'is-wallet' : 'is-cash'}"><span class="safe-badge-icon" aria-hidden="true">${icon}</span><span>${escapeHtml(displayText)}</span></span>`;
}

function renderSafeCards({
  cashText,
  walletText,
  totalText,
  cashHref = '/safes?tab=ledger&safe=cash',
  walletHref = '/safes?tab=ledger&safe=wallet',
  totalHref = '/safes?tab=ledger',
  activeFilter = '',
  showTotalCta = true
} = {}) {
  return `
    <div class="home-safes-grid">
      <a class="home-safe-card is-cash is-clickable${activeFilter === 'cash' ? ' is-selected' : ''}" href="${escapeHtml(cashHref)}">
        <div class="home-safe-top">
          <span class="home-safe-icon" aria-hidden="true">${SAFE_ICONS.cash}</span>
          <span class="home-safe-label">خزنة الكاش</span>
        </div>
        <strong class="home-safe-value">${escapeHtml(cashText)}</strong>
        <div class="home-safe-foot">
          <span class="home-safe-note">النقدية المتاحة بالدرج</span>
          ${showTotalCta ? '<span class="home-safe-link">حركة الكاش</span>' : ''}
        </div>
      </a>
      <a class="home-safe-card is-wallet is-clickable${activeFilter === 'wallet' ? ' is-selected' : ''}" href="${escapeHtml(walletHref)}">
        <div class="home-safe-top">
          <span class="home-safe-icon" aria-hidden="true">${SAFE_ICONS.wallet}</span>
          <span class="home-safe-label">المحفظة الإلكترونية</span>
        </div>
        <strong class="home-safe-value">${escapeHtml(walletText)}</strong>
        <div class="home-safe-foot">
          <span class="home-safe-note">فودافون كاش / إنستاباي</span>
          ${showTotalCta ? '<span class="home-safe-link">حركة المحفظة</span>' : ''}
        </div>
      </a>
      <a class="home-safe-card is-total is-clickable${activeFilter === 'all' ? ' is-selected' : ''}" href="${escapeHtml(totalHref)}">
        <div class="home-safe-top">
          <span class="home-safe-icon" aria-hidden="true">${SAFE_ICONS.total}</span>
          <span class="home-safe-label">إجمالي السيولة</span>
        </div>
        <strong class="home-safe-value">${escapeHtml(totalText)}</strong>
        <div class="home-safe-foot">
          <span class="home-safe-note">الكاش + المحفظة معًا</span>
          ${showTotalCta ? '<span class="home-safe-cta">إدارة الخزن</span>' : ''}
        </div>
      </a>
    </div>`;
}

module.exports = {
  ASSET_VERSION,
  NAV_ITEMS,
  NAV_ICONS,
  SAFE_ICONS,
  renderPage,
  renderErrorPage,
  renderErrors,
  renderSafeSelector,
  renderSafeBadge,
  renderSafeCards
};
