const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { setupTestEnv } = require('./helpers/testEnv');

const env = setupTestEnv();
const unitsService = require('../src/services/unitsService');
const productsService = require('../src/services/productsService');
const customersService = require('../src/services/customersService');
const suppliersService = require('../src/services/suppliersService');
const safesService = require('../src/services/safesService');
const purchasesService = require('../src/services/purchasesService');
const salesService = require('../src/services/salesService');
const returnsService = require('../src/services/returnsService');
const reportsService = require('../src/services/reportsService');

after(() => env.cleanup());

describe('End-to-end commercial flows, return settlement rules, and 5-equation reconciliation', () => {
  it('reconciles purchases, dual-unit sales, split payments, returns, expenses, and owner cash to the exact piastre', () => {
    const units = unitsService.listUnits();
    const meter = units.find((u) => u.name === 'متر');
    const roll = units.find((u) => u.name === 'لفة');
    const piece = units.find((u) => u.name === 'قطعة');

    // Opening safes: Cash 1000.00 EGP, Wallet 500.00 EGP
    safesService.updateOpeningSafeBalances({ cashBalance: 100000, walletBalance: 50000 });

    // Supplier & Customer with opening debt 2000.00 EGP on customer
    const supplier = suppliersService.createSupplier({
      name: 'المهندس كريم',
      phone: '01200001111',
      company: 'شركة النيل للكابلات'
    });
    const customer = customersService.createCustomer({
      name: 'الأسطى حسن',
      phone: '01099998888',
      address: 'الهرم',
      openingBalance: 200000
    });

    const wire = productsService.createProduct({
      name: 'سلك 3 مم',
      company: 'السويدي',
      mainSupplierId: supplier.id,
      minorUnitId: meter.id,
      minorPurchasePrice: 1000, // 10 EGP
      minorSalePrice: 1500,     // 15 EGP
      majorUnitId: roll.id,
      majorFactor: 100,
      majorPurchasePrice: 100000, // 1000 EGP
      majorSalePrice: 140000      // 1400 EGP
    });

    const socket = productsService.createProduct({
      name: 'بريزة',
      company: 'بتشينو',
      mainSupplierId: supplier.id,
      minorUnitId: piece.id,
      minorPurchasePrice: 5000, // 50 EGP
      minorSalePrice: 7000      // 70 EGP
    });

    // 1. Purchase 2 rolls of wire (200m) + 10 sockets at higher cost (triggers price warning on socket!)
    // Subtotal: 2*1000 + 10*75 = 2750 EGP, Discount 50 EGP -> Total 2700 EGP
    // Paid: 700 EGP cash + 300 EGP wallet = 1000 EGP; Remaining to supplier = 1700 EGP
    const purchaseRes = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'SUP-101',
      purchaseDate: '2026-12-01',
      lines: [
        { productId: wire.id, unitType: 'major', qty: 2, unitPrice: 100000 },
        { productId: socket.id, unitType: 'minor', qty: 10, unitPrice: 7500 } // >= 7000 sale price!
      ],
      discount: 5000,
      paidCash: 70000,
      paidWallet: 30000
    });

    assert.equal(typeof purchaseRes.purchaseId, 'number');
    assert.equal(productsService.getProduct(wire.id).minor_purchase_price, 1000);
    assert.equal(productsService.getProduct(socket.id).minor_purchase_price, 7500);
    assert.equal(productsService.getProduct(wire.id).stock_qty, 200);
    assert.equal(productsService.getProduct(socket.id).stock_qty, 10);
    assert.equal(suppliersService.getSupplierBalance(supplier.id), 170000);
    assert.deepEqual(safesService.getSafeBalances(), { cash: 30000, wallet: 20000, total: 50000 });

    // Raise socket sale price to 100 EGP after seeing the warning
    productsService.updateProduct(socket.id, {
      name: 'بريزة',
      company: 'بتشينو',
      mainSupplierId: supplier.id,
      minorPurchasePrice: 7500,
      minorSalePrice: 10000,
      lowStockThreshold: 5
    });

    // 2. Walk-in sale MUST reject credit (unpaid)
    assert.throws(() => {
      salesService.createSale({
        customerId: null,
        saleDate: '2026-12-02',
        lines: [{ productId: socket.id, unitType: 'minor', qty: 2 }],
        paidCash: 10000,
        paidWallet: 0
      });
    }, (err) => Boolean(err.userMessage));

    // 3. Sale by customer with OLD debt (2000 EGP), buying 3 sockets fully paid via WALLET (300 EGP)
    const cashSale = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-02',
      lines: [{ productId: socket.id, unitType: 'minor', qty: 3 }],
      paidCash: 0,
      paidWallet: 30000
    });
    assert.equal(safesService.getSafeBalance('wallet'), 50000);
    assert.equal(customersService.getCustomerBalance(customer.id), 200000); // unchanged

    // 4. Customer returns 1 socket (100 EGP) from that cash/wallet sale using default settlement ('invoice'):
    // Even though customer owes 2000 EGP from earlier, this sale was fully paid -> refunds 100 EGP!
    // Owner chooses to refund from CASH safe instead of wallet!
    const retCashSale = returnsService.createSaleReturn({
      saleId: cashSale.saleId,
      returnDate: '2026-12-02',
      lines: [{ saleItemId: salesService.getSaleItems(cashSale.saleId)[0].id, qty: 1 }],
      settlementMode: 'invoice',
      refundSafe: 'cash'
    });
    assert.equal(retCashSale.credit, 0);
    assert.equal(retCashSale.refund, 10000);
    assert.equal(retCashSale.refundSafe, 'cash');
    assert.equal(safesService.getSafeBalance('cash'), 20000); // 300 - 100
    assert.equal(customersService.getCustomerBalance(customer.id), 200000); // old debt untouched

    // 5. Return another socket from same sale with settlementMode = 'account' -> reduces old debt!
    const retToAccount = returnsService.createSaleReturn({
      saleId: cashSale.saleId,
      returnDate: '2026-12-02',
      lines: [{ saleItemId: salesService.getSaleItems(cashSale.saleId)[0].id, qty: 1 }],
      settlementMode: 'account'
    });
    assert.equal(retToAccount.credit, 10000);
    assert.equal(retToAccount.refund, 0);
    assert.equal(customersService.getCustomerBalance(customer.id), 190000);

    // 6. Dual-unit + discounted sale to customer:
    // 1 roll of wire (1400 EGP) + 20 meters of wire (20 * 15 = 300 EGP) = 1700 EGP subtotal, 170 EGP discount => 1530 EGP net
    // Paid: 530 EGP cash + 0 wallet => 1000 EGP credit on this invoice
    const mixedSale = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-03',
      lines: [
        { productId: wire.id, unitType: 'major', qty: 1 },
        { productId: wire.id, unitType: 'minor', qty: 20 }
      ],
      discount: 17000,
      paidCash: 53000,
      paidWallet: 0
    });
    assert.equal(productsService.getProduct(wire.id).stock_qty, 80); // 200 - 100 - 20 = 80
    assert.equal(safesService.getSafeBalance('cash'), 73000); // 200 + 530
    assert.equal(customersService.getCustomerBalance(customer.id), 290000); // 1900 + 1000

    // Insufficient stock must abort atomically
    assert.throws(() => {
      salesService.createSale({
        customerId: customer.id,
        saleDate: '2026-12-03',
        lines: [{ productId: wire.id, unitType: 'major', qty: 1 }] // needs 100m, only 80m left
      });
    }, (err) => Boolean(err.userMessage));
    assert.equal(productsService.getProduct(wire.id).stock_qty, 80);

    // 7. Return 10 meters on the discounted mixedSale:
    // gross = 150 EGP, proportional net = round(15000 * 153000 / 170000) = 13500 (135 EGP)
    // mixedSale open debt = 1000 EGP >= 135 EGP => credit = 13500, refund = 0
    const mixedItems = salesService.getSaleItems(mixedSale.saleId);
    const retDiscounted = returnsService.createSaleReturn({
      saleId: mixedSale.saleId,
      returnDate: '2026-12-03',
      lines: [{ saleItemId: mixedItems[1].id, qty: 10 }]
    });
    assert.equal(retDiscounted.total, 13500);
    assert.equal(retDiscounted.credit, 13500);
    assert.equal(productsService.getProduct(wire.id).stock_qty, 90);
    assert.equal(customersService.getCustomerBalance(customer.id), 276500);

    // 8. Purchase return of 2 sockets on discounted purchase (subtotal 2750, total 2700):
    // gross = 2 * 75 = 150 EGP, proportional net = round(15000 * 270000 / 275000) = 14727
    // Supplier balance = 1700 EGP, purchase open debt = 1700 EGP => reduces supplier debt by 147.27 EGP!
    const pItems = purchasesService.getPurchaseItems(purchaseRes.purchaseId);
    const retPurchase = returnsService.createPurchaseReturn({
      purchaseId: purchaseRes.purchaseId,
      returnDate: '2026-12-03',
      lines: [{ purchaseItemId: pItems[1].id, qty: 2 }]
    });
    assert.equal(retPurchase.credit, 14727);
    assert.equal(productsService.getProduct(socket.id).stock_qty, 7); // 10 - 3 + 2 - 2 = 7
    assert.equal(suppliersService.getSupplierBalance(supplier.id), 155273);

    // 9. Expense (80 EGP cash), Owner Withdraw (100 EGP wallet), Owner Deposit (200 EGP cash)
    safesService.createExpense({
      expenseDate: '2026-12-03',
      description: 'نقل بضاعة',
      amount: 8000,
      safe: 'cash'
    });
    safesService.createOwnerCash({
      kind: 'out',
      safe: 'wallet',
      movedAt: '2026-12-03',
      amount: 10000
    });
    safesService.createOwnerCash({
      kind: 'in',
      safe: 'cash',
      movedAt: '2026-12-03',
      amount: 20000
    });

    // 10. Verify all 5 core accounting equations via reportsService:
    const summary = reportsService.getReportSummary();

    // Cash safe: 1000 - 700 - 100 + 530 - 80 + 200 = 850 EGP (85000)
    // Wallet safe: 500 - 300 + 300 - 100 = 400 EGP (40000)
    assert.equal(summary.safeBalances.cash, 85000);
    assert.equal(summary.safeBalances.wallet, 40000);
    assert.equal(summary.safeBalances.total, 125000);

    // Receivables & Payables
    assert.equal(summary.customerDebtTotal, 276500);
    assert.equal(summary.supplierDebtTotal, 155273);

    // Inventory value: wire 90 * 1000 + socket 7 * 7500 = 90000 + 52500 = 142500
    assert.equal(summary.inventoryValue, 142500);

    // Gross Profit:
    // cashSale: revenue 30000, cost 3*7500 = 22500 -> +7500
    // cashSale returns: 2*10000 = 20000, cost 2*7500 = 15000 -> -5000 (net socket profit = +2500)
    // mixedSale: subtotal 170000 - discount 17000 = 153000, cost (1*100000 + 20*1000) = 120000 -> +33000
    // mixedSale return: 13500 revenue, cost 10*1000 = 10000 -> -3500 (net wire profit = +29500)
    // Total Gross Profit = 2500 + 29500 = 32000 (320.00 EGP)
    // Total Expenses = 8000 (80.00 EGP)
    // Net Profit = 32000 - 8000 = 24000 (240.00 EGP) -- owner cash moves excluded!
    assert.equal(summary.grossProfit, 32000);
    assert.equal(summary.expensesTotal, 8000);
    assert.equal(summary.netProfit, 24000);
  });

  it('tracks returned_credit in open filters and invoice details for sales and purchases', () => {
    const piece = unitsService.listUnits().find((u) => u.name === 'قطعة');
    const supplier = suppliersService.createSupplier({
      name: 'مورد المرتجعات',
      company: 'شركة النور',
      phone: '01099887766',
      openingBalance: 0
    });
    const customer = customersService.createCustomer({
      name: 'عميل المرتجعات',
      phone: '01199887766',
      openingBalance: 0
    });
    const product = productsService.createProduct({
      name: 'مفتاح كهرباء',
      company: 'سانشي',
      mainSupplierId: supplier.id,
      minorUnitId: piece.id,
      minorPurchasePrice: 1000,
      minorSalePrice: 2000
    });
    // Stock 20 pieces via paid-later purchase (or paid later in same test)
    const stockPurchase = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'INIT-RET-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 20, unitPrice: 1000 }],
      paidCash: 0,
      paidWallet: 0
    });

    // Unpaid sale of 10 pieces = 200.00 EGP (20000 piastres)
    const sale = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 10 }],
      paidCash: 0,
      paidWallet: 0
    });
    const saleItems = salesService.getSaleItems(sale.saleId);

    // Partial return of 3 pieces = 60.00 EGP (6000 piastres)
    returnsService.createSaleReturn({
      saleId: sale.saleId,
      returnDate: '2026-12-05',
      lines: [{ saleItemId: saleItems[0].id, qty: 3 }],
      settlementMode: 'invoice'
    });

    let openSales = salesService.listSales({ status: 'open' });
    let openSaleRow = openSales.find((s) => s.id === sale.saleId);
    assert.ok(openSaleRow);
    assert.equal(openSaleRow.returned_credit, 6000);
    assert.equal(openSaleRow.total - openSaleRow.paid_cash - openSaleRow.paid_wallet - openSaleRow.returned_credit, 14000);
    assert.equal(salesService.getSale(sale.saleId).returned_credit, 6000);

    // Return remaining 7 pieces = 140.00 EGP (14000 piastres)
    returnsService.createSaleReturn({
      saleId: sale.saleId,
      returnDate: '2026-12-05',
      lines: [{ saleItemId: saleItems[0].id, qty: 7 }],
      settlementMode: 'invoice'
    });

    openSales = salesService.listSales({ status: 'open' });
    assert.equal(openSales.some((s) => s.id === sale.saleId), false);
    assert.equal(salesService.getSale(sale.saleId).returned_credit, 20000);
    assert.equal(customersService.getCustomerBalance(customer.id), 0);

    // Unpaid purchase of 10 pieces = 100.00 EGP (10000 piastres)
    const purchase = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'RET-P-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 10, unitPrice: 1000 }],
      paidCash: 0,
      paidWallet: 0
    });
    const purchaseItems = purchasesService.getPurchaseItems(purchase.purchaseId);

    returnsService.createPurchaseReturn({
      purchaseId: purchase.purchaseId,
      returnDate: '2026-12-05',
      lines: [{ purchaseItemId: purchaseItems[0].id, qty: 4 }],
      settlementMode: 'invoice'
    });

    let openPurchases = purchasesService.listPurchases({ status: 'open' });
    let openPurchaseRow = openPurchases.find((p) => p.id === purchase.purchaseId);
    assert.ok(openPurchaseRow);
    assert.equal(openPurchaseRow.returned_credit, 4000);
    assert.equal(purchasesService.getPurchase(purchase.purchaseId).returned_credit, 4000);

    returnsService.createPurchaseReturn({
      purchaseId: purchase.purchaseId,
      returnDate: '2026-12-05',
      lines: [{ purchaseItemId: purchaseItems[0].id, qty: 6 }],
      settlementMode: 'invoice'
    });

    openPurchases = purchasesService.listPurchases({ status: 'open' });
    assert.equal(openPurchases.some((p) => p.id === purchase.purchaseId), false);
    assert.equal(purchasesService.getPurchase(purchase.purchaseId).returned_credit, 10000);
    assert.equal(suppliersService.getSupplierBalance(supplier.id), 20000);
  });

  it('aggregates duplicate return lines and rejects combined quantities exceeding remaining', () => {
    const piece = unitsService.listUnits().find((u) => u.name === 'قطعة');
    const supplier = suppliersService.createSupplier({
      name: 'مورد التكرار',
      company: 'شركة التكرار',
      phone: '01011223344',
      openingBalance: 0
    });
    const customer = customersService.createCustomer({
      name: 'عميل التكرار',
      phone: '01111223344',
      openingBalance: 0
    });
    const product = productsService.createProduct({
      name: 'لمبة ليد',
      company: 'فيليبس',
      mainSupplierId: supplier.id,
      minorUnitId: piece.id,
      minorPurchasePrice: 1500,
      minorSalePrice: 2500
    });
    purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'INIT-DUP-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 100, unitPrice: 1500 }],
      paidCash: 0,
      paidWallet: 0
    });

    const sale = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 10 }],
      paidCash: 0,
      paidWallet: 0
    });
    const saleItems = salesService.getSaleItems(sale.saleId);
    assert.equal(productsService.getProduct(product.id).stock_qty, 90);

    // Duplicate lines whose combined qty (10 + 10 = 20) exceeds remaining (10) MUST throw & write nothing
    assert.throws(() => {
      returnsService.createSaleReturn({
        saleId: sale.saleId,
        returnDate: '2026-12-05',
        lines: [
          { saleItemId: saleItems[0].id, qty: 10 },
          { saleItemId: saleItems[0].id, qty: 10 }
        ],
        settlementMode: 'invoice'
      });
    }, (err) => Boolean(err.userMessage));
    assert.equal(productsService.getProduct(product.id).stock_qty, 90);

    // Duplicate lines whose combined qty (3 + 4 = 7) fits remaining (10) succeed as aggregated qty 7
    returnsService.createSaleReturn({
      saleId: sale.saleId,
      returnDate: '2026-12-05',
      lines: [
        { saleItemId: saleItems[0].id, qty: 3 },
        { saleItemId: saleItems[0].id, qty: 4 }
      ],
      settlementMode: 'invoice'
    });
    assert.equal(productsService.getProduct(product.id).stock_qty, 97);
    assert.equal(salesService.getSaleItems(sale.saleId)[0].returned_qty, 7);

    // Purchase return duplicate-line guard
    const purchase = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'DUP-P-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 5, unitPrice: 1500 }],
      paidCash: 0,
      paidWallet: 0
    });
    const purchaseItems = purchasesService.getPurchaseItems(purchase.purchaseId);
    assert.equal(productsService.getProduct(product.id).stock_qty, 102);

    assert.throws(() => {
      returnsService.createPurchaseReturn({
        purchaseId: purchase.purchaseId,
        returnDate: '2026-12-05',
        lines: [
          { purchaseItemId: purchaseItems[0].id, qty: 4 },
          { purchaseItemId: purchaseItems[0].id, qty: 4 }
        ],
        settlementMode: 'invoice'
      });
    }, (err) => Boolean(err.userMessage));
    assert.equal(productsService.getProduct(product.id).stock_qty, 102);

    returnsService.createPurchaseReturn({
      purchaseId: purchase.purchaseId,
      returnDate: '2026-12-05',
      lines: [
        { purchaseItemId: purchaseItems[0].id, qty: 2 },
        { purchaseItemId: purchaseItems[0].id, qty: 3 }
      ],
      settlementMode: 'invoice'
    });
    assert.equal(productsService.getProduct(product.id).stock_qty, 97);
    assert.equal(purchasesService.getPurchaseItems(purchase.purchaseId)[0].returned_qty, 5);
  });

  it('links customer and supplier payments to specific invoices, updates open filters, cancellation, and return settlement', () => {
    const piece = unitsService.listUnits().find((u) => u.name === 'قطعة');
    const supplier = suppliersService.createSupplier({
      name: 'مورد الدفعات المرتبطة',
      company: 'شركة الدفعات',
      phone: '01055667788',
      openingBalance: 0
    });
    const customer = customersService.createCustomer({
      name: 'عميل الدفعات المرتبطة',
      phone: '01155667788',
      openingBalance: 0
    });
    const product = productsService.createProduct({
      name: 'قاطع أوتوماتيك',
      company: 'شنايدر',
      mainSupplierId: supplier.id,
      minorUnitId: piece.id,
      minorPurchasePrice: 5000,
      minorSalePrice: 9000
    });

    // Stock 20 pieces via credit purchase (1000.00 EGP)
    const stockPurchase = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'INIT-LINK-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 20, unitPrice: 5000 }],
      paidCash: 0,
      paidWallet: 0
    });
    assert.ok(stockPurchase.purchaseId);

    // Create credit sale1 (180.00 EGP = 18000) and credit sale2 (100.00 EGP = 10000)
    const sale1 = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 2, unitPrice: 9000 }],
      paidCash: 0,
      paidWallet: 0
    });
    const sale2 = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 1, unitPrice: 10000 }],
      paidCash: 0,
      paidWallet: 0
    });

    const custTargets = customersService.getCustomerPaymentTargets(customer.id);
    assert.equal(custTargets.openSales.length, 2);
    assert.equal(custTargets.openSales.find((s) => s.id === sale1.saleId).remaining, 18000);
    assert.equal(custTargets.openSales.find((s) => s.id === sale2.saleId).remaining, 10000);

    // Overpaying sale1 (20000 > 18000) must throw even though total customer balance is 28000
    assert.throws(() => {
      customersService.recordCustomerPayment({
        customerId: customer.id,
        saleId: sale1.saleId,
        amount: 20000,
        safe: 'cash',
        paidAt: '2026-12-05'
      });
    }, (err) => Boolean(err.userMessage));

    // Pay sale1 in full (18000 cash)
    customersService.recordCustomerPayment({
      customerId: customer.id,
      saleId: sale1.saleId,
      amount: 18000,
      safe: 'cash',
      paidAt: '2026-12-05',
      note: 'تحصيل فاتورة 1'
    });

    assert.equal(salesService.getSale(sale1.saleId).later_paid, 18000);
    const openSalesAfterPay = salesService.listSales({ status: 'open' });
    assert.equal(openSalesAfterPay.some((s) => s.id === sale1.saleId), false);
    assert.equal(openSalesAfterPay.some((s) => s.id === sale2.saleId), true);

    const recentSale1 = salesService.listRecentSales(10).find((s) => s.id === sale1.saleId);
    assert.ok(recentSale1);
    assert.equal(recentSale1.later_paid, 18000);

    assert.equal(salesService.listSalePayments(sale1.saleId).length, 1);

    const custStmt = customersService.getCustomerStatement(customer.id);
    assert.ok(
      custStmt.rows.some((r) => r.type === 'دفعة سداد' && r.href === `/sales/${sale1.saleId}` && r.credit === 18000)
    );

    // Return context on paid sale1 has invoiceOpenDebt === 0, so returning 1 item refunds cash instead of crediting
    const sale1Ctx = returnsService.getSaleReturnContext(sale1.saleId);
    assert.equal(sale1Ctx.invoiceOpenDebt, 0);
    const sale1Items = salesService.getSaleItems(sale1.saleId);
    const sale1Ret = returnsService.createSaleReturn({
      saleId: sale1.saleId,
      returnDate: '2026-12-05',
      lines: [{ saleItemId: sale1Items[0].id, qty: 1 }],
      settlementMode: 'invoice',
      refundSafe: 'cash'
    });
    assert.equal(sale1Ret.credit, 0);
    assert.equal(sale1Ret.refund, 9000);
    assert.equal(customersService.getCustomerBalance(customer.id), 10000);

    // Partial + full payment and cancellation on sale3 restores later_paid and open status
    const sale3 = salesService.createSale({
      customerId: customer.id,
      saleDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 1, unitPrice: 9000 }],
      paidCash: 0,
      paidWallet: 0
    });
    const pay3Part = customersService.recordCustomerPayment({
      customerId: customer.id,
      saleId: sale3.saleId,
      amount: 5000,
      safe: 'cash',
      paidAt: '2026-12-05'
    });
    assert.equal(salesService.getSale(sale3.saleId).later_paid, 5000);
    const pay3Rest = customersService.recordCustomerPayment({
      customerId: customer.id,
      saleId: sale3.saleId,
      amount: 4000,
      safe: 'cash',
      paidAt: '2026-12-05'
    });
    assert.equal(salesService.getSale(sale3.saleId).later_paid, 9000);
    assert.equal(salesService.listSales({ status: 'open' }).some((s) => s.id === sale3.saleId), false);

    customersService.cancelCustomerPayment({ customerId: customer.id, paymentId: pay3Rest });
    assert.equal(salesService.getSale(sale3.saleId).later_paid, 5000);
    assert.equal(salesService.listSales({ status: 'open' }).some((s) => s.id === sale3.saleId), true);

    customersService.cancelCustomerPayment({ customerId: customer.id, paymentId: pay3Part });
    assert.equal(salesService.getSale(sale3.saleId).later_paid, 0);
    assert.equal(salesService.listSales({ status: 'open' }).some((s) => s.id === sale3.saleId), true);

    // Mirror for supplier / purchase payments
    const p1 = purchasesService.createPurchase({
      supplierId: supplier.id,
      invoiceNo: 'LINK-P-1',
      purchaseDate: '2026-12-05',
      lines: [{ productId: product.id, unitType: 'minor', qty: 4, unitPrice: 5000 }],
      paidCash: 0,
      paidWallet: 0
    });

    const supTargets = suppliersService.getSupplierPaymentTargets(supplier.id);
    const p1Target = supTargets.openPurchases.find((p) => p.id === p1.purchaseId);
    assert.ok(p1Target);
    assert.equal(p1Target.remaining, 20000);

    // Overpaying p1 (25000 > 20000) must throw even though supplier total balance is larger
    assert.throws(() => {
      suppliersService.recordSupplierPayment({
        supplierId: supplier.id,
        purchaseId: p1.purchaseId,
        amount: 25000,
        safe: 'cash',
        paidAt: '2026-12-05'
      });
    }, (err) => Boolean(err.userMessage));

    const supPayId = suppliersService.recordSupplierPayment({
      supplierId: supplier.id,
      purchaseId: p1.purchaseId,
      amount: 20000,
      safe: 'cash',
      paidAt: '2026-12-05',
      note: 'سداد فاتورة توريد'
    });

    assert.equal(purchasesService.getPurchase(p1.purchaseId).later_paid, 20000);
    assert.equal(purchasesService.listPurchases({ status: 'open' }).some((p) => p.id === p1.purchaseId), false);
    assert.equal(purchasesService.listPurchasePayments(p1.purchaseId).length, 1);
    assert.equal(returnsService.getPurchaseReturnContext(p1.purchaseId).invoiceOpenDebt, 0);

    const supStmt = suppliersService.getSupplierStatement(supplier.id);
    assert.ok(
      supStmt.rows.some((r) => r.type === 'دفعة سداد' && r.href === `/purchases/${p1.purchaseId}` && r.credit === 20000)
    );

    suppliersService.cancelSupplierPayment({ supplierId: supplier.id, paymentId: supPayId });
    assert.equal(purchasesService.getPurchase(p1.purchaseId).later_paid, 0);
    assert.equal(purchasesService.listPurchases({ status: 'open' }).some((p) => p.id === p1.purchaseId), true);
    assert.equal(returnsService.getPurchaseReturnContext(p1.purchaseId).invoiceOpenDebt, 20000);
  });
});
