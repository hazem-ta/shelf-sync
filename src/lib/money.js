// Money is always stored as integer piastres (1 EGP = 100 piastres).
function formatMoney(piastres) {
  const value = Math.trunc(piastres) / 100;
  return `${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} ج.م`;
}

function moneyInput(piastres) {
  return (Math.trunc(piastres) / 100).toFixed(2);
}

// Parses "1,250.5" or "١٢٥٠٫٥" into piastres. Returns null for invalid input.
function parseMoney(input) {
  const normalized = String(input ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Math.round(Number(normalized) * 100);
}

module.exports = { formatMoney, moneyInput, parseMoney };
