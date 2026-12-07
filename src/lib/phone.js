const { normalizeDigits } = require('./quantity');

// Normalizes phone numbers (Arabic digits, spaces, dashes, +20/0020) for deduplication.
function normalizePhone(input) {
  let digits = normalizeDigits(input).replace(/[\s\-()+]/g, '');
  if (!digits) return '';

  if (digits.startsWith('0020') && digits.length >= 13) {
    digits = `0${digits.slice(4)}`;
  } else if (digits.startsWith('20') && digits.length === 12) {
    digits = `0${digits.slice(2)}`;
  }

  return digits;
}

function isValidPhone(input) {
  const clean = normalizeDigits(input).replace(/[\s\-()+]/g, '');
  if (!/^\d{7,15}$/.test(clean)) return false;
  return true;
}

module.exports = { normalizePhone, isValidPhone };
