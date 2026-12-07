const UNITS = {
  piece: { label: 'قطعة', step: '1' },
  roll: { label: 'رول', step: '1' },
  meter: { label: 'متر', step: '0.01' }
};

function normalize(input) {
  return String(input ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();
}

function unitLabel(unit) {
  return UNITS[unit] ? UNITS[unit].label : '';
}

function unitStep(unit) {
  return UNITS[unit] ? UNITS[unit].step : '1';
}

// Returns the quantity in the smallest unit: pieces/rolls, or centimeters for meters.
function parseQuantity(unit, input) {
  const value = normalize(input);

  if (unit === 'meter') {
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
    const centimeters = Math.round(Number(value) * 100);
    return Number.isSafeInteger(centimeters) ? centimeters : null;
  }

  if (!/^\d+$/.test(value)) return null;
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) ? quantity : null;
}

function formatQuantity(unit, quantity) {
  if (unit === 'meter') {
    const meters = quantity / 100;
    return `${Number(meters.toFixed(2))} متر`;
  }

  return `${quantity} ${unitLabel(unit)}`;
}

module.exports = { UNITS, unitLabel, unitStep, parseQuantity, formatQuantity };
