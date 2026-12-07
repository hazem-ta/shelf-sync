const path = require('path');

// SHOP_DATA_DIR lets experiments run against a throwaway folder instead of the
// real data/ folder. The owner never sets it.
const dataDir = process.env.SHOP_DATA_DIR
  ? path.resolve(process.env.SHOP_DATA_DIR)
  : path.join(__dirname, '..', '..', 'data');

module.exports = { dataDir };
