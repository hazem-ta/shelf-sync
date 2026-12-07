const path = require('path');
const express = require('express');
const db = require('./db');
const productsRouter = require('./routes/products');
const purchasesRouter = require('./routes/purchases');
const salesRouter = require('./routes/sales');
const returnsRouter = require('./routes/returns');
const moneyRouter = require('./routes/money');
const reportsRouter = require('./routes/reports');
const backupRouter = require('./routes/backup');
const pagesRouter = require('./routes/pages');
const { renderPage, renderErrorPage } = require('./lib/layout');
const { getSettings } = require('./lib/settings');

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

// Lets start.vbs tell this app apart from anything else listening on the port.
app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store').type('text').send('shop-app-ok');
});
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((req, res, next) => {
  res.locals.settings = getSettings();
  next();
});

app.use('/products', productsRouter);
app.use('/purchases', purchasesRouter);
app.use('/sales', salesRouter);
app.use('/returns', returnsRouter);
app.use('/expenses', moneyRouter);
app.use('/reports', reportsRouter);
app.use('/backup', backupRouter);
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
    'حصل خطأ غير متوقع. جرّب تقفل البرنامج وتفتحه تاني. لو المشكلة فضلت، كلّم حازم.'
  ));
});

module.exports = app;
