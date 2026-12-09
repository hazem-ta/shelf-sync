const path = require('path');
const express = require('express');
const db = require('./db');
const productsRouter = require('./routes/products');
const purchasesRouter = require('./routes/purchases');
const suppliersRouter = require('./routes/suppliers');
const salesRouter = require('./routes/sales');
const customersRouter = require('./routes/customers');
const returnsRouter = require('./routes/returns');
const safesRouter = require('./routes/safes');
const reportsRouter = require('./routes/reports');
const backupRouter = require('./routes/backup');
const searchRouter = require('./routes/search');
const pagesRouter = require('./routes/pages');
const { renderPage, renderErrorPage } = require('./lib/layout');
const { getSettings } = require('./lib/settings');
const { getBackupReminder } = require('./lib/backup');
const { getLowStockCount } = require('./services/productsService');

const app = express();

app.disable('x-powered-by');

// The app only ever serves this PC. Rejecting other Host names blocks DNS
// rebinding, and rejecting cross-site POSTs blocks other web pages from
// submitting forms (expenses, restore, ...) to the local server.
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

function hostnameOf(value) {
  try {
    return new URL(`http://${value}`).hostname;
  } catch (error) {
    return '';
  }
}

app.use((req, res, next) => {
  if (!LOCAL_HOSTS.has(hostnameOf(req.get('host')))) {
    return res.status(403).send('forbidden');
  }

  if (req.method === 'POST') {
    const origin = req.get('origin');
    const site = req.get('sec-fetch-site');
    let sameOrigin = true;

    if (origin) {
      try {
        sameOrigin = new URL(origin).host === req.get('host');
      } catch (error) {
        sameOrigin = false;
      }
    }

    if (!sameOrigin || (site && site !== 'same-origin' && site !== 'none')) {
      return res.status(403).send('forbidden');
    }
  }

  next();
});

// Lets launcher detect this app cleanly.
app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store').type('text').send('shop-app-ok');
});

app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((req, res, next) => {
  const settings = getSettings();
  const navBadges = {
    lowStockCount: getLowStockCount(),
    backupWarning: Boolean(getBackupReminder())
  };
  Object.defineProperty(settings, '_navBadges', {
    value: navBadges,
    enumerable: false,
    configurable: true
  });
  res.locals.settings = settings;
  res.locals.navBadges = navBadges;
  next();
});

app.use('/products', productsRouter);
app.use('/purchases', purchasesRouter);
app.use('/suppliers', suppliersRouter);
app.use('/sales', salesRouter);
app.use('/customers', customersRouter);
app.use('/returns', returnsRouter);
app.use('/safes', safesRouter);
app.get('/expenses', (req, res) => res.redirect('/safes?tab=expenses'));
app.use('/reports', reportsRouter);
app.use('/backup', backupRouter);
app.use(searchRouter);
app.use(pagesRouter);

app.post('/shutdown', (req, res) => {
  if (req.get('x-shutdown') !== 'shop') {
    return res.status(403).send('forbidden');
  }

  res.send('ok');

  setTimeout(() => {
    try {
      db.close();
    } catch (error) {
      // The process is exiting anyway.
    }
    process.exit(0);
  }, 500);
});

app.use((req, res) => {
  res.status(404).send(renderPage({
    title: 'الصفحة مش موجودة',
    active: '',
    settings: res.locals.settings || {},
    content: `
      <div class="card empty-state">
        <h1>الصفحة مش موجودة</h1>
        <p>الرابط اللي فتحته مش موجود في البرنامج.</p>
        <a class="btn" href="/">رجوع للرئيسية</a>
      </div>
    `
  }));
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  console.error(error);
  res.status(500).send(renderErrorPage(
    'حصل خطأ',
    'حصل خطأ غير متوقع. جرّب تقفل البرنامج وتفتحه تاني.'
  ));
});

module.exports = app;
