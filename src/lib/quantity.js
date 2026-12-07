function normalizeDigits(input) {
  return String(input ?? '')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/,/g, '')
    .trim();
}

// Parses strictly whole integer quantities (no decimals, no values below `min`).
function parseWholeQty(input, { min = 1 } = {}) {
  const value = normalizeDigits(input);
  if (!/^\d+$/.test(value)) return null;
  const qty = Number(value);
  if (!Number.isSafeInteger(qty) || qty < min) return null;
  return qty;
}

// Formats stock in dual units when a major unit is defined, e.g. "2 لفة و 35 متر (235 متر)".
function formatStockDisplay({ stockQty, minorUnitLabel, majorUnitLabel = '', majorFactor = null }) {
  const qty = Number.isFinite(stockQty) ? Math.trunc(stockQty) : 0;
  const minor = minorUnitLabel || '';

  if (majorUnitLabel && Number.isInteger(majorFactor) && majorFactor >= 2 && qty >= majorFactor) {
    const majors = Math.floor(qty / majorFactor);
    const minors = qty % majorFactor;
    if (minors === 0) {
      return `${majors} ${majorUnitLabel} (${qty} ${minor})`;
    }
    return `${majors} ${majorUnitLabel} و ${minors} ${minor} (${qty} ${minor})`;
  }

  return `${qty} ${minor}`.trim();
}

module.exports = { normalizeDigits, parseWholeQty, formatStockDisplay };
