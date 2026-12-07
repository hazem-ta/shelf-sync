const db = require('../db');
const { formatMoney } = require('./money');
const { getCustomerBalance, getSupplierBalance } = require('./balances');

function insufficientCashMessage(cashBalance) {
  return `الخزنة فيها ${formatMoney(cashBalance)} بس. لو دفعت من جيبك سجّل «فلوس من صاحب المحل» الأول.`;
}

function insufficientCashCancelMessage(cashBalance, amount) {
  return `مينفعش الإلغاء لأن الخزنة فيها ${formatMoney(cashBalance)} بس، ومبلغ العملية ${formatMoney(amount)}.`;
}

function getCashBalance() {
  const row = db.prepare(`
    SELECT
      COALESCE((SELECT SUM(paid) FROM sales), 0)
      + COALESCE((SELECT SUM(amount) FROM customer_payments WHERE cancelled_at IS NULL), 0)
      + COALESCE((SELECT SUM(amount) FROM owner_cash WHERE kind = 'in' AND cancelled_at IS NULL), 0)
      + COALESCE((SELECT SUM(refund) FROM purchase_returns), 0)
      - COALESCE((SELECT SUM(paid) FROM purchases), 0)
      - COALESCE((SELECT SUM(amount) FROM supplier_payments WHERE cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(amount) FROM expenses WHERE cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(amount) FROM owner_cash WHERE kind = 'out' AND cancelled_at IS NULL), 0)
      - COALESCE((SELECT SUM(refund) FROM sale_returns), 0) AS balance
  `).get();

  return row ? row.balance : 0;
}

function getInventoryValue() {
  const products = db.prepare('SELECT unit, stock_qty, last_purchase_price FROM products').all();

  return products.reduce((sum, product) => {
    const value = product.unit === 'meter'
      ? Math.round((product.stock_qty * product.last_purchase_price) / 100)
      : product.stock_qty * product.last_purchase_price;

    return sum + value;
  }, 0);
}

function getCustomerDebtTotal() {
  return db.prepare('SELECT id FROM customers').all()
    .reduce((sum, customer) => sum + Math.max(getCustomerBalance(customer.id), 0), 0);
}

function getSupplierDebtTotal() {
  return db.prepare('SELECT id FROM suppliers').all()
    .reduce((sum, supplier) => sum + Math.max(getSupplierBalance(supplier.id), 0), 0);
}

module.exports = {
  getCashBalance,
  getInventoryValue,
  getCustomerDebtTotal,
  getSupplierDebtTotal,
  insufficientCashMessage,
  insufficientCashCancelMessage
};
