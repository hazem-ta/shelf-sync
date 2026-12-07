const {
  getSafeBalance,
  getSafeBalances,
  insufficientSafeMessage,
  insufficientSafeCancelMessage
} = require('../services/safesService');
const { getInventoryValue } = require('../services/productsService');
const { getCustomerDebtTotal } = require('../services/customersService');
const { getSupplierDebtTotal } = require('../services/suppliersService');

function getCashBalance() {
  return getSafeBalances().total;
}

module.exports = {
  getCashBalance,
  getSafeBalance,
  getSafeBalances,
  getInventoryValue,
  getCustomerDebtTotal,
  getSupplierDebtTotal,
  insufficientSafeMessage,
  insufficientSafeCancelMessage
};
