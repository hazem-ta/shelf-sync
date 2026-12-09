const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestEnv } = require('./helpers/testEnv');

const env = setupTestEnv();
const safesService = require('../src/services/safesService');
const customersService = require('../src/services/customersService');
const suppliersService = require('../src/services/suppliersService');

after(() => env.cleanup());

describe('Multi-safe non-negative invariants, transfers, and party statements', () => {
  it('enforces independent cash & wallet balances, safe transfers, and safe soft-cancel guards', () => {
    safesService.updateOpeningSafeBalances({ cashBalance: 100000, walletBalance: 50000 });
    assert.deepEqual(safesService.getSafeBalances(), { cash: 100000, wallet: 50000, total: 150000 });

    // Expense from wallet cannot exceed wallet even if cash has plenty
    assert.throws(() => {
      safesService.createExpense({
        expenseDate: '2026-12-01',
        description: 'إيجار',
        amount: 60000,
        safe: 'wallet'
      });
    }, (err) => err.domainCode === 'insufficient_safe');

    // Transfer 300 EGP from cash to wallet
    const transferId = safesService.createSafeTransfer({
      fromSafe: 'cash',
      toSafe: 'wallet',
      amount: 30000,
      movedAt: '2026-12-01',
      note: 'شحن المحفظة'
    });
    assert.deepEqual(safesService.getSafeBalances(), { cash: 70000, wallet: 80000, total: 150000 });

    // Spend 600 EGP from wallet
    const expId = safesService.createExpense({
      expenseDate: '2026-12-01',
      description: 'فاتورة نت',
      amount: 60000,
      safe: 'wallet'
    });
    assert.equal(safesService.getSafeBalance('wallet'), 20000);

    // Cannot cancel the transfer into wallet while wallet only has 200 EGP left!
    assert.throws(() => {
      safesService.cancelSafeTransfer(transferId);
    }, (err) => Boolean(err.userMessage));

    // Cancel the expense, then cancelling the transfer succeeds cleanly
    safesService.cancelExpense(expId);
    assert.equal(safesService.getSafeBalance('wallet'), 80000);
    safesService.cancelSafeTransfer(transferId);
    assert.deepEqual(safesService.getSafeBalances(), { cash: 100000, wallet: 50000, total: 150000 });

    // Ledger remains balanced
    const cashLedger = safesService.getSafeLedger({ safe: 'cash' });
    assert.equal(cashLedger.endingBalance, 100000);
  });

  it('rejects duplicate party phones/names and computes accurate statements with opening balances', () => {
    const c1 = customersService.createCustomer({
      name: 'أحمد علي',
      phone: '01012345678',
      address: 'ش فيصل',
      openingBalance: 50000
    });

    assert.throws(() => {
      customersService.createCustomer({ name: 'محمد', phone: '+20 101 234 5678' });
    }, (err) => Boolean(err.userMessage));

    const s1 = suppliersService.createSupplier({
      name: 'حاج محمود',
      phone: '01122334455',
      company: 'شركة النور للكابلات',
      openingBalance: 40000
    });

    assert.throws(() => {
      suppliersService.createSupplier({ name: 'تاجر', phone: '01122334455', company: 'أخرى' });
    }, (err) => Boolean(err.userMessage));

    assert.throws(() => {
      customersService.recordCustomerPayment({
        customerId: c1.id,
        amount: 20000,
        safe: 'wallet',
        paidAt: '2026-12-02',
        note: 'بدون تحديد فاتورة'
      });
    }, (err) => Boolean(err.userMessage));

    assert.throws(() => {
      suppliersService.recordSupplierPayment({
        supplierId: s1.id,
        amount: 15000,
        safe: 'cash',
        paidAt: '2026-12-02'
      });
    }, (err) => Boolean(err.userMessage));

    customersService.recordCustomerPayment({
      customerId: c1.id,
      forOpeningBalance: true,
      amount: 20000,
      safe: 'wallet',
      paidAt: '2026-12-02',
      note: 'فودافون كاش'
    });

    suppliersService.recordSupplierPayment({
      supplierId: s1.id,
      forOpeningBalance: true,
      amount: 15000,
      safe: 'cash',
      paidAt: '2026-12-02'
    });

    assert.throws(() => {
      customersService.recordCustomerPayment({
        customerId: c1.id,
        forOpeningBalance: true,
        amount: 35000,
        safe: 'wallet',
        paidAt: '2026-12-02'
      });
    }, (err) => Boolean(err.userMessage));

    assert.throws(() => {
      suppliersService.recordSupplierPayment({
        supplierId: s1.id,
        forOpeningBalance: true,
        amount: 30000,
        safe: 'cash',
        paidAt: '2026-12-02'
      });
    }, (err) => Boolean(err.userMessage));

    assert.equal(customersService.getCustomerBalance(c1.id), 30000);
    assert.equal(suppliersService.getSupplierBalance(s1.id), 25000);

    const custStmt = customersService.getCustomerStatement(c1.id);
    assert.equal(custStmt.rows.length, 2);
    assert.equal(custStmt.rows[1].balanceAfter, 30000);

    const supStmt = suppliersService.getSupplierStatement(s1.id);
    assert.equal(supStmt.rows.length, 2);
    assert.equal(supStmt.rows[1].balanceAfter, 25000);
  });
});
