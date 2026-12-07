const db = require('../db');

function getCustomerBalance(customerId) {
  const row = db.prepare(`
    SELECT
      COALESCE((SELECT SUM(total - paid) FROM sales WHERE customer_id = ?), 0)
      - COALESCE((
          SELECT SUM(sr.credit)
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = ?
        ), 0)
      - COALESCE((SELECT SUM(amount) FROM customer_payments WHERE customer_id = ? AND cancelled_at IS NULL), 0) AS balance
  `).get(customerId, customerId, customerId);

  return row ? row.balance : 0;
}

function getSupplierBalance(supplierId) {
  const row = db.prepare(`
    SELECT
      COALESCE((SELECT SUM(total - paid) FROM purchases WHERE supplier_id = ?), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE supplier_id = ? AND cancelled_at IS NULL), 0)
      - COALESCE((
          SELECT SUM(pr.credit)
          FROM purchase_returns pr
          JOIN purchases p ON p.id = pr.purchase_id
          WHERE p.supplier_id = ?
        ), 0) AS balance
  `).get(supplierId, supplierId, supplierId);

  return row ? row.balance : 0;
}

module.exports = { getCustomerBalance, getSupplierBalance };
