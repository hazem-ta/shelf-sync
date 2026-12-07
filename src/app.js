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
