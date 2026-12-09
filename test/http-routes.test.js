const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setupTestEnv } = require('./helpers/testEnv');

const env = setupTestEnv();
const app = require('../src/app');

let server;
let baseUrl;

function request(method, path, { body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const req = http.request(url, {
      method,
      headers: {
        ...(body !== null ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } : {}),
        ...headers
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function postForm(path, params) {
  return request('POST', path, {
    body: new URLSearchParams(params).toString(),
    headers: { Origin: baseUrl }
  });
}

before(() => new Promise((resolve) => {
  server = app.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    resolve();
  });
}));

after(() => new Promise((resolve) => {
  server.close(() => {
    env.cleanup();
    resolve();
  });
}));

describe('HTTP routes, security checks, and full web workflow', () => {
  it('enforces local Host and same-origin POST security', async () => {
    const badHost = await request('GET', '/health', { headers: { Host: 'evil.example:3000' } });
    assert.equal(badHost.status, 403);

    const badOrigin = await request('POST', '/settings', {
      body: 'shop_name=evil',
      headers: { Origin: 'http://evil.example' }
    });
    assert.equal(badOrigin.status, 403);

    const health = await request('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.body, 'shop-app-ok');
  });

  it('serves all 10 routes and executes end-to-end POST workflows', async () => {
    // 1. Opening safe balance & expense via /safes
    let res = await postForm('/safes/opening', {
      opening_cash_balance: '1000',
      opening_wallet_balance: '500'
    });
    assert.equal(res.status, 302);

    // 2. Supplier via /suppliers
    res = await postForm('/suppliers', {
      name: 'مورد السويدي',
      phone: '01011112222',
      company: 'السويدي للكابلات'
    });
    assert.equal(res.status, 302);

    // 3. Customer via /customers
    res = await postForm('/customers', {
      name: 'عميل التجربة',
      phone: '01133334444',
      address: 'مدينة نصر'
    });
    assert.equal(res.status, 302);

    // 4. Product via /products (starts at 0 stock)
    res = await postForm('/products', {
      name: 'سلك 4 مم',
      company: 'السويدي',
      main_supplier_id: '1',
      low_stock_threshold: '5',
      minor_unit_id: '2', // متر
      minor_purchase_price: '20',
      minor_sale_price: '25',
      major_unit_id: '3', // لفة
      major_factor: '100',
      major_purchase_price: '2000',
      major_sale_price: '2400'
    });
    assert.equal(res.status, 302);

    // 5. One-shot opening stock
    res = await postForm('/products/opening-stock', {
      major_1: '1',
      minor_1: '20'
    });
    assert.equal(res.status, 302);

    // 6. Purchase via /purchases
    res = await postForm('/purchases', {
      supplier_id: '1',
      purchase_date: '2026-12-05',
      product_id: '1',
      unit_type: 'major',
      qty: '1',
      unit_price: '2000',
      paid_cash: '500',
      paid_wallet: '500'
    });
    assert.equal(res.status, 302);
    assert.match(res.headers.location, /^\/purchases\/\d+\?saved=1$/);

    // 7. Sale via /sales
    res = await postForm('/sales', {
      customer_id: '1',
      sale_date: '2026-12-06',
      product_id: '1',
      unit_type: 'minor',
      qty: '10',
      unit_price: '25',
      paid_cash: '250',
      paid_wallet: '0'
    });
    assert.equal(res.status, 302);
    assert.match(res.headers.location, /^\/sales\/\d+\?saved=1$/);

    // 8. Verify all GET pages + print views return 200 without runtime errors
    const pages = [
      '/',
      '/products',
      '/products/1/edit',
      '/products/opening-stock',
      '/suppliers',
      '/suppliers/1',
      '/suppliers/1/edit',
      '/suppliers/1/print',
      '/customers',
      '/customers/1',
      '/customers/1/edit',
      '/customers/1/print',
      '/safes',
      '/safes?tab=expenses',
      '/safes?tab=transfer',
      '/safes?tab=withdraw',
      '/safes?tab=deposit',
      '/purchases',
      '/purchases/new',
      '/purchases/1',
      '/sales',
      '/sales/new',
      '/sales/1',
      '/sales/1/print',
      '/returns',
      '/returns/purchases',
      '/returns/sales/new?sale_id=1',
      '/returns/purchases/new?purchase_id=1',
      '/reports',
      '/backup'
    ];

    for (const p of pages) {
      const pageRes = await request('GET', p);
      assert.equal(pageRes.status, 200, `Expected 200 for ${p}, got ${pageRes.status}`);
      assert.ok(pageRes.body.includes('<!doctype html>'), `Expected HTML for ${p}`);
    }

    // 9. Verify /expenses redirects cleanly to /safes?tab=expenses
    const redir = await request('GET', '/expenses');
    assert.equal(redir.status, 302);
    assert.equal(redir.headers.location, '/safes?tab=expenses');
  });

  it('records invoice-linked customer & supplier payments via HTTP POST and updates invoice detail/list pages', async () => {
    // Credit purchase: supplier 1, product 1, qty 10, price 100 -> total 1000, paid 0
    const purchaseRes = await postForm('/purchases', {
      supplier_id: '1',
      purchase_date: '2026-12-09',
      product_id: '1',
      unit_type: 'minor',
      qty: '10',
      unit_price: '100',
      paid_cash: '0',
      paid_wallet: '0'
    });
    assert.equal(purchaseRes.status, 302);
    const purchaseMatch = purchaseRes.headers.location.match(/^\/purchases\/(\d+)\?saved=1$/);
    assert.ok(purchaseMatch);
    const purchaseId = purchaseMatch[1];

    // Credit sale: customer 1, product 1, qty 2, price 90 -> total 180, paid 0
    const saleRes = await postForm('/sales', {
      customer_id: '1',
      sale_date: '2026-12-09',
      product_id: '1',
      unit_type: 'minor',
      qty: '2',
      unit_price: '90',
      paid_cash: '0',
      paid_wallet: '0'
    });
    assert.equal(saleRes.status, 302);
    const saleMatch = saleRes.headers.location.match(/^\/sales\/(\d+)\?saved=1$/);
    assert.ok(saleMatch);
    const saleId = saleMatch[1];

    const saleDetailBefore = await request('GET', `/sales/${saleId}`);
    assert.equal(saleDetailBefore.status, 200);
    const invMatch = saleDetailBefore.body.match(/<h1>فاتورة بيع رقم ([^<]+)<\/h1>/);
    assert.ok(invMatch);
    const saleInvoiceNo = invMatch[1].trim();

    // Missing payment_target stays 200 with validation error and records nothing
    const badCustPay = await postForm('/customers/1/payments', {
      amount: '180',
      safe: 'cash',
      paid_at: '2026-12-09'
    });
    assert.equal(badCustPay.status, 200);
    assert.ok(badCustPay.body.includes('class="alert-error"'));
    assert.ok(badCustPay.body.includes('مفيش دفعات مسجلة للعميل ده.'));

    // Linked customer payment redirects to /customers/1?paid=1
    const goodCustPay = await postForm('/customers/1/payments', {
      payment_target: `sale:${saleId}`,
      amount: '180',
      safe: 'cash',
      paid_at: '2026-12-09'
    });
    assert.equal(goodCustPay.status, 302);
    assert.equal(goodCustPay.headers.location, '/customers/1?paid=1');

    // Sale detail reflects payment and hides pay button
    const saleDetailAfter = await request('GET', `/sales/${saleId}`);
    assert.equal(saleDetailAfter.status, 200);
    assert.ok(saleDetailAfter.body.includes('دفعات سداد لاحقة'));
    assert.ok(saleDetailAfter.body.includes('دفعات السداد على الفاتورة'));
    assert.ok(saleDetailAfter.body.includes('180.00 ج.م'));
    assert.ok(saleDetailAfter.body.includes('0.00 ج.م'));
    assert.equal(saleDetailAfter.body.includes('تسجيل دفعة'), false);

    // Open sales filter excludes paid sale
    const openSalesRes = await request('GET', '/sales?status=open');
    assert.equal(openSalesRes.status, 200);
    assert.equal(openSalesRes.body.includes(saleInvoiceNo), false);

    // Linked supplier payment redirects to /suppliers/1?paid=1 and updates purchase detail
    const goodSupPay = await postForm('/suppliers/1/payments', {
      payment_target: `purchase:${purchaseId}`,
      amount: '500',
      safe: 'cash',
      paid_at: '2026-12-09'
    });
    assert.equal(goodSupPay.status, 302);
    assert.equal(goodSupPay.headers.location, '/suppliers/1?paid=1');

    const purchaseDetailAfter = await request('GET', `/purchases/${purchaseId}`);
    assert.equal(purchaseDetailAfter.status, 200);
    assert.ok(purchaseDetailAfter.body.includes('دفعات السداد على الفاتورة'));
    assert.ok(purchaseDetailAfter.body.includes('500.00 ج.م'));
  });

  it('serves GET /search.json with grouped results, 5-item limits, and empty query handling', async () => {
    const badHost = await request('GET', '/search.json?q=test', { headers: { Host: 'evil.example:3000' } });
    assert.equal(badHost.status, 403);

    for (const emptyPath of ['/search.json', '/search.json?q=%20%20']) {
      const emptyRes = await request('GET', emptyPath);
      assert.equal(emptyRes.status, 200);
      assert.equal(emptyRes.headers['cache-control'], 'no-store');
      assert.deepEqual(JSON.parse(emptyRes.body), { query: '', groups: [] });
    }

    for (let i = 1; i <= 6; i += 1) {
      const createRes = await postForm('/products', {
        name: `قلم اختبار ${i}`,
        company: 'شركة الاختبار',
        low_stock_threshold: '5',
        minor_unit_id: '2',
        minor_purchase_price: '10',
        minor_sale_price: '15'
      });
      assert.equal(createRes.status, 302);
    }

    const cappedRes = await request('GET', `/search.json?q=${encodeURIComponent('قلم اختبار')}`);
    assert.equal(cappedRes.status, 200);
    assert.equal(cappedRes.headers['cache-control'], 'no-store');
    const cappedJson = JSON.parse(cappedRes.body);
    assert.equal(cappedJson.query, 'قلم اختبار');
    const productsGroup = cappedJson.groups.find((g) => g.key === 'products');
    assert.ok(productsGroup);
    assert.equal(productsGroup.items.length, 5);

    const multiRes = await request('GET', `/search.json?q=${encodeURIComponent('السويدي')}`);
    assert.equal(multiRes.status, 200);
    assert.equal(multiRes.headers['cache-control'], 'no-store');
    const multiJson = JSON.parse(multiRes.body);
    assert.equal(multiJson.query, 'السويدي');
    assert.deepEqual(
      multiJson.groups.map((g) => g.key),
      ['purchases', 'products', 'suppliers']
    );

    for (const group of multiJson.groups) {
      assert.ok(group.items.length > 0 && group.items.length <= 5);
      for (const item of group.items) {
        assert.deepEqual(Object.keys(item).sort(), ['href', 'label', 'meta']);
        assert.equal(typeof item.label, 'string');
        assert.equal(typeof item.meta, 'string');
        assert.equal(typeof item.href, 'string');
        assert.ok(!/[<>]/.test(item.label), `Unexpected HTML in label: ${item.label}`);
        assert.ok(!/[<>]/.test(item.meta), `Unexpected HTML in meta: ${item.meta}`);
      }
    }
  });

  it('creates, lists without size column, imports .db files, and deletes backups safely', async () => {
    const createRes = await postForm('/backup', {});
    assert.equal(createRes.status, 302);
    assert.equal(createRes.headers.location, '/backup');

    const files = fs.readdirSync(env.backupDir).filter((f) => f.endsWith('.db'));
    assert.equal(files.length, 1);
    const backupFile = files[0];

    const listRes = await request('GET', '/backup');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.includes('<th>الحجم</th>'), false);
    assert.equal(listRes.body.includes('اتعملت النسخة الاحتياطية.'), false);
    assert.ok(listRes.body.includes('استعادة'));
    assert.ok(listRes.body.includes('action="/backup/delete"'));
    assert.ok(listRes.body.includes('id="import-backup-btn"'));
    assert.ok(listRes.body.includes('id="open-folder-picker"'));
    assert.ok(listRes.body.includes('id="import-dropzone"'));

    // Reject invalid bytes on /backup/import
    const badImport = await request('POST', '/backup/import', {
      body: Buffer.from('not-a-sqlite-db'),
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/octet-stream',
        'X-Backup-Filename': 'bad.db'
      }
    });
    assert.equal(badImport.status, 400);
    assert.ok(JSON.parse(badImport.body).error);
    assert.equal(fs.readdirSync(env.backupDir).filter((f) => f.endsWith('.db')).length, 1);

    // Import valid SQLite backup buffer and verify redirect to restore confirmation
    const backupBytes = fs.readFileSync(path.join(env.backupDir, backupFile));
    const goodImport = await request('POST', '/backup/import', {
      body: backupBytes,
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/octet-stream',
        'X-Backup-Filename': encodeURIComponent(backupFile)
      }
    });
    assert.equal(goodImport.status, 200);
    const importJson = JSON.parse(goodImport.body);
    assert.match(importJson.redirect, /^\/backup\/restore\?dir=.+&file=.+$/);

    const restoreConfirm = await request('GET', importJson.redirect);
    assert.equal(restoreConfirm.status, 200);
    assert.ok(restoreConfirm.body.includes('استعادة نسخة احتياطية'));

    // Reject non-backup filenames safely
    const badDelete = await postForm('/backup/delete', {
      dir: env.dataDir,
      file: 'shop.db'
    });
    assert.equal(badDelete.status, 200);
    assert.ok(badDelete.body.includes('النسخة مش موجودة.'));
    assert.ok(fs.existsSync(path.join(env.dataDir, 'shop.db')));

    const goodDelete = await postForm('/backup/delete', {
      dir: env.backupDir,
      file: backupFile
    });
    assert.equal(goodDelete.status, 302);
    assert.equal(goodDelete.headers.location, '/backup');
    assert.equal(fs.existsSync(path.join(env.backupDir, backupFile)), false);

    const afterDeleteRes = await request('GET', '/backup');
    assert.equal(afterDeleteRes.status, 200);
    assert.equal(afterDeleteRes.body.includes('اتحذفت النسخة الاحتياطية.'), false);

    // Browse folders inside backup directory
    const browseRes = await request('GET', `/backup/browse?dir=${encodeURIComponent(env.backupDir)}`);
    assert.equal(browseRes.status, 200);
    assert.equal(browseRes.headers['cache-control'], 'no-store');
    const browseJson = JSON.parse(browseRes.body);
    assert.equal(browseJson.current, path.resolve(env.backupDir));
    assert.ok(Array.isArray(browseJson.breadcrumbs));
    assert.ok(Array.isArray(browseJson.quickPlaces));
    assert.ok(Array.isArray(browseJson.folders));

    // Reject invalid folder names and create valid subfolder
    const badMkdir = await postForm('/backup/mkdir', {
      parent: env.backupDir,
      name: '../bad'
    });
    assert.equal(badMkdir.status, 400);
    assert.ok(JSON.parse(badMkdir.body).error);

    const goodMkdir = await postForm('/backup/mkdir', {
      parent: env.backupDir,
      name: 'SubFolder1'
    });
    assert.equal(goodMkdir.status, 200);
    const mkdirJson = JSON.parse(goodMkdir.body);
    assert.ok(mkdirJson.path);
    assert.equal(path.resolve(mkdirJson.path), path.resolve(env.backupDir, 'SubFolder1'));
    assert.ok(fs.statSync(mkdirJson.path).isDirectory());

    const browseAfterMkdir = await request('GET', `/backup/browse?dir=${encodeURIComponent(env.backupDir)}`);
    assert.equal(browseAfterMkdir.status, 200);
    const browseAfterJson = JSON.parse(browseAfterMkdir.body);
    assert.ok(
      browseAfterJson.folders.some((entry) => (typeof entry === 'string' ? entry === 'SubFolder1' : entry && entry.name === 'SubFolder1'))
    );

    // Update backup folder and restore back to env.backupDir
    const setFolderRes = await postForm('/backup/folder', { dir: mkdirJson.path });
    assert.equal(setFolderRes.status, 302);
    assert.equal(setFolderRes.headers.location, '/backup?folder=1');

    const restoreFolderRes = await postForm('/backup/folder', { dir: env.backupDir });
    assert.equal(restoreFolderRes.status, 302);
    assert.equal(restoreFolderRes.headers.location, '/backup?folder=1');
  });
});
