const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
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
});
