const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestEnv } = require('./helpers/testEnv');

const env = setupTestEnv();
const db = require('../src/db');
const unitsService = require('../src/services/unitsService');
const productsService = require('../src/services/productsService');
const safesService = require('../src/services/safesService');
const salesService = require('../src/services/salesService');

after(() => env.cleanup());

describe('Products, dual units, one-shot opening stock, and historical invoice immutability', () => {
  it('starts every product at 0 stock, supports custom units, dual units, and one-shot opening stock', () => {
    const units = unitsService.listUnits();
    const meter = units.find((u) => u.name === 'متر');
    const roll = units.find((u) => u.name === 'لفة');
    const piece = units.find((u) => u.name === 'قطعة');

    const customUnit = unitsService.createUnit('شنطة');
    assert.equal(customUnit.existing, false);
    const duplicateUnit = unitsService.createUnit('شنطه');
    assert.equal(duplicateUnit.existing, true);
    assert.equal(duplicateUnit.id, customUnit.id);

    const cable = productsService.createProduct({
      name: 'سلك سويدي 2 مم',
      company: 'السويدي',
      minorUnitId: meter.id,
      minorPurchasePrice: 1000,
      minorSalePrice: 1200,
      majorUnitId: roll.id,
      majorFactor: 100,
      majorPurchasePrice: 100000,
      majorSalePrice: 110000,
      lowStockThreshold: 50
    });
    assert.equal(cable.stock_qty, 0);
    assert.equal(cable.low_stock_threshold, 50);
    assert.equal(cable.is_low_stock, true);

    const breaker = productsService.createProduct({
      name: 'مفتاح أوتوماتيك 16 أمبير',
      company: 'شنايدر',
      minorUnitId: piece.id,
      minorPurchasePrice: 8000,
      minorSalePrice: 10000
    });
    assert.equal(breaker.stock_qty, 0);
    assert.equal(breaker.low_stock_threshold, 5);

    // Define major unit later on an existing single-unit product (e.g. from inside an invoice)
    const box = units.find((u) => u.name === 'علبة');
    const updatedBreaker = productsService.defineMajorUnit(breaker.id, {
      majorUnitId: box.id,
      majorFactor: 12,
      majorPurchasePrice: 96000,
      majorSalePrice: 115000
    });
    assert.equal(updatedBreaker.major_unit_id, box.id);
    assert.equal(updatedBreaker.major_factor, 12);

    // One-shot opening stock (combining major + minor quantities)
    productsService.applyOpeningStock([
      { productId: cable.id, majorQty: 2, minorQty: 35 }, // 2*100 + 35 = 235 meters
      { productId: breaker.id, majorQty: 1, minorQty: 3 }  // 1*12 + 3 = 15 pieces
    ]);

    const cableAfter = productsService.getProduct(cable.id);
    const breakerAfter = productsService.getProduct(breaker.id);
    assert.equal(cableAfter.stock_qty, 235);
    assert.equal(cableAfter.is_low_stock, false);
    assert.equal(breakerAfter.stock_qty, 15);

    // Second opening stock submission is strictly blocked
    assert.throws(() => {
      productsService.applyOpeningStock([{ productId: cable.id, majorQty: 1, minorQty: 0 }]);
    }, (err) => Boolean(err.userMessage));

    // Create a sale and verify future product edits never mutate the historical invoice
    const { saleId } = salesService.createSale({
      saleDate: '2026-12-01',
      lines: [{ productId: cable.id, unitType: 'minor', qty: 10 }],
      paidCash: 12000,
      paidWallet: 0
    });

    productsService.updateProduct(cable.id, {
      name: 'سلك سويدي 2 مم مطور',
      company: 'السويدي الجديدة',
      minorPurchasePrice: 1500,
      minorSalePrice: 1800,
      majorPurchasePrice: 150000,
      majorSalePrice: 170000,
      lowStockThreshold: 40
    });

    const edited = productsService.getProduct(cable.id);
    assert.equal(edited.stock_qty, 225); // stock untouched by updateProduct
    assert.equal(edited.minor_sale_price, 1800);

    const oldItems = salesService.getSaleItems(saleId);
    assert.equal(oldItems[0].product_name, 'سلك سويدي 2 مم');
    assert.equal(oldItems[0].unit_price, 1200);
    assert.equal(oldItems[0].unit_cost, 1000);
    assert.equal(oldItems[0].line_total, 12000);

    // Verify cash safe updated accurately
    assert.equal(safesService.getSafeBalance('cash'), 12000);
    assert.equal(db.prepare('SELECT opening_stock_done FROM settings WHERE id=1').get().opening_stock_done, 1);
  });
});
