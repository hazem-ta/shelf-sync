const db = require('../db');
const { getSafeBalances } = require('./safesService');
const { getInventoryValue, listLowStockProducts } = require('./productsService');
const { getCustomerDebtTotal } = require('./customersService');
const { getSupplierDebtTotal } = require('./suppliersService');

function sumBetween(sql, from, to) {
  const row = db.prepare(sql).get(from, to);
  return row ? row.value : 0;
}

function getGrossProfit(fromDate, toDate) {
  const saleStats = db.prepare(`
    SELECT
      COALESCE(SUM(si.line_total), 0) AS gross_revenue,
      COALESCE(SUM(si.qty * si.unit_cost), 0) AS cogs
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    WHERE s.sale_date BETWEEN ? AND ?
  `).get(fromDate, toDate);

  const salesDiscount = sumBetween(
    'SELECT COALESCE(SUM(discount), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );

  const returnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sale_returns WHERE return_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );

  const returnCostRow = db.prepare(`
    SELECT COALESCE(SUM(sri.qty * sri.unit_cost), 0) AS returned_cogs
    FROM sale_return_items sri
    JOIN sale_returns sr ON sr.id = sri.return_id
    WHERE sr.return_date BETWEEN ? AND ?
  `).get(fromDate, toDate);

  const netSalesProfit = (saleStats.gross_revenue - salesDiscount) - saleStats.cogs;
  const returnedProfit = returnsTotal - (returnCostRow ? returnCostRow.returned_cogs : 0);
  return netSalesProfit - returnedProfit;
}

function getReportSummary({ from = '', to = '' } = {}) {
  const fromDate = from || '0000-01-01';
  const toDate = to || '9999-12-31';

  const salesSubtotal = sumBetween(
    'SELECT COALESCE(SUM(subtotal), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const salesDiscount = sumBetween(
    'SELECT COALESCE(SUM(discount), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const salesTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sales WHERE sale_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const saleReturnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM sale_returns WHERE return_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );

  const purchasesSubtotal = sumBetween(
    'SELECT COALESCE(SUM(subtotal), 0) AS value FROM purchases WHERE purchase_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const purchasesDiscount = sumBetween(
    'SELECT COALESCE(SUM(discount), 0) AS value FROM purchases WHERE purchase_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const purchasesTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM purchases WHERE purchase_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const purchaseReturnsTotal = sumBetween(
    'SELECT COALESCE(SUM(total), 0) AS value FROM purchase_returns WHERE return_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );

  const expensesTotal = sumBetween(
    'SELECT COALESCE(SUM(amount), 0) AS value FROM expenses WHERE cancelled_at IS NULL AND expense_date BETWEEN ? AND ?',
    fromDate,
    toDate
  );
  const ownerOutTotal = sumBetween(
    "SELECT COALESCE(SUM(amount), 0) AS value FROM owner_cash WHERE kind = 'out' AND cancelled_at IS NULL AND moved_at BETWEEN ? AND ?",
    fromDate,
    toDate
  );
  const ownerInTotal = sumBetween(
    "SELECT COALESCE(SUM(amount), 0) AS value FROM owner_cash WHERE kind = 'in' AND cancelled_at IS NULL AND moved_at BETWEEN ? AND ?",
    fromDate,
    toDate
  );

  const grossProfit = getGrossProfit(fromDate, toDate);
  const netProfit = grossProfit - expensesTotal;

  return {
    salesSubtotal,
    salesDiscount,
    salesTotal,
    saleReturnsTotal,
    netSales: salesTotal - saleReturnsTotal,
    purchasesSubtotal,
    purchasesDiscount,
    purchasesTotal,
    purchaseReturnsTotal,
    netPurchases: purchasesTotal - purchaseReturnsTotal,
    expensesTotal,
    ownerOutTotal,
    ownerInTotal,
    grossProfit,
    netProfit,
    safeBalances: getSafeBalances(),
    inventoryValue: getInventoryValue(),
    customerDebtTotal: getCustomerDebtTotal(),
    supplierDebtTotal: getSupplierDebtTotal(),
    lowStockProducts: listLowStockProducts()
  };
}

function getTodayActivity(dateStr) {
  const salesRow = db.prepare(`
    SELECT
      COUNT(*) AS sales_count,
      COALESCE(SUM(total), 0) AS sales_total
    FROM sales
    WHERE sale_date = ?
  `).get(dateStr);

  const expensesRow = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS expenses_total
    FROM expenses
    WHERE cancelled_at IS NULL AND expense_date = ?
  `).get(dateStr);

  return {
    salesCount: salesRow ? salesRow.sales_count : 0,
    salesTotal: salesRow ? salesRow.sales_total : 0,
    expensesTotal: expensesRow ? expensesRow.expenses_total : 0
  };
}

module.exports = { getGrossProfit, getReportSummary, getTodayActivity };
