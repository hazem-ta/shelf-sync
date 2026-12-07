const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseWholeQty, formatStockDisplay } = require('../src/lib/quantity');
const { parseMoney, formatMoney } = require('../src/lib/money');
const { normalizePhone, isValidPhone } = require('../src/lib/phone');

describe('Whole-integer quantities, money piastres, and phone normalization', () => {
  it('rejects fractions, decimals, negatives, and values below min', () => {
    assert.equal(parseWholeQty('0.5'), null);
    assert.equal(parseWholeQty('2.5'), null);
    assert.equal(parseWholeQty('1.00'), null);
    assert.equal(parseWholeQty('0'), null);
    assert.equal(parseWholeQty('-3'), null);
    assert.equal(parseWholeQty('abc'), null);
    assert.equal(parseWholeQty('0', { min: 0 }), 0);
    assert.equal(parseWholeQty('١٥'), 15);
    assert.equal(parseWholeQty('1,200'), 1200);
  });

  it('formats dual-unit stock clearly', () => {
    assert.equal(
      formatStockDisplay({ stockQty: 235, minorUnitLabel: 'متر', majorUnitLabel: 'لفة', majorFactor: 100 }),
      '2 لفة و 35 متر (235 متر)'
    );
    assert.equal(
      formatStockDisplay({ stockQty: 200, minorUnitLabel: 'متر', majorUnitLabel: 'لفة', majorFactor: 100 }),
      '2 لفة (200 متر)'
    );
    assert.equal(
      formatStockDisplay({ stockQty: 45, minorUnitLabel: 'متر', majorUnitLabel: 'لفة', majorFactor: 100 }),
      '45 متر'
    );
    assert.equal(
      formatStockDisplay({ stockQty: 8, minorUnitLabel: 'قطعة' }),
      '8 قطعة'
    );
  });

  it('parses and formats money as integer piastres without float drift', () => {
    assert.equal(parseMoney('12.50'), 1250);
    assert.equal(parseMoney('١٢٥٠٫٢٥'), 125025);
    assert.equal(parseMoney('0'), 0);
    assert.equal(parseMoney('-5'), null);
    assert.equal(formatMoney(1250), '12.50 ج.م');
  });

  it('normalizes Egyptian phone numbers consistently', () => {
    assert.equal(normalizePhone('010-1234-5678'), '01012345678');
    assert.equal(normalizePhone('+20 101 234 5678'), '01012345678');
    assert.equal(normalizePhone('٠١٠١٢٣٤٥٦٧٨'), '01012345678');
    assert.equal(isValidPhone('01012345678'), true);
    assert.equal(isValidPhone('123'), false);
  });
});
