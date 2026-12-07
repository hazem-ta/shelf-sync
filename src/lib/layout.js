const { escapeHtml } = require('./html');

const NAV_ITEMS = [
  { href: '/', label: 'الرئيسية' },
  { href: '/products', label: 'المنتجات' },
  { href: '/sales', label: 'المبيعات والعملاء' },
  { href: '/purchases', label: 'المشتريات والموردين' },
  { href: '/returns', label: 'المرتجعات' },
  { href: '/expenses', label: 'المصروفات والفلوس' },
  { href: '/reports', label: 'التقارير' },
  { href: '/backup', label: 'الإعدادات' }
];

function renderPage({ title, active, content, settings = {}, focus = false, focusBack = '/' }) {
  const shopName = settings.shop_name || 'محل الأدوات الكهربائية';

  const head = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} - ${escapeHtml(shopName)}</title>
  <link rel="stylesheet" href="/css/app.css">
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
  <script src="/js/form-guard.js"></script>
</body>
</html>`;
  }

  const nav = NAV_ITEMS.map((item) => {
    const activeClass = item.href === active ? ' is-active' : '';
    const current = item.href === active ? ' aria-current="page"' : '';
    return `<a class="nav-link${activeClass}" href="${item.href}"${current}>${item.label}</a>`;
  }).join('');

  return `${head}
<body>
  <aside class="sidebar">
    <div class="brand">
      <span class="brand-name">${escapeHtml(shopName)}</span>
      <span class="brand-sub">إدارة المحل</span>
    </div>
    <nav class="nav" aria-label="شاشات البرنامج">${nav}</nav>
  </aside>
  <main class="main">
    ${content}
  </main>
  <script src="/js/form-guard.js"></script>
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
  <link rel="stylesheet" href="/css/app.css">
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

  return `<div class="alert-error" role="alert">
    <ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul>
  </div>`;
}

module.exports = { NAV_ITEMS, renderPage, renderErrorPage, renderErrors };
