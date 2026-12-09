const express = require('express');
const { formatMoney } = require('../lib/money');
const { displayDate } = require('../lib/date');
const salesService = require('../services/salesService');
const purchasesService = require('../services/purchasesService');
const customersService = require('../services/customersService');
const productsService = require('../services/productsService');
const suppliersService = require('../services/suppliersService');

const router = express.Router();
const GROUP_LIMIT = 5;

function makeGroup(key, label, rows, mapItem) {
  return {
    key,
    label,
    items: rows.slice(0, GROUP_LIMIT).map(mapItem)
  };
}

router.get('/search.json', (req, res) => {
  res.set('Cache-Control', 'no-store');

  const q = String(req.query.q || '').trim();
  if (!q) {
    return res.json({ query: '', groups: [] });
  }

  const groups = [
    makeGroup('sales', 'فواتير البيع', salesService.listSales({ search: q }), (s) => ({
      label: `#${s.invoice_no} — ${s.customer_id ? s.customer_name : 'عميل نقدي'}`,
      meta: `${displayDate(s.sale_date)} • ${formatMoney(s.total)}`,
      href: `/sales/${s.id}`
    })),
    makeGroup('purchases', 'فواتير التوريد', purchasesService.listPurchases({ search: q }), (p) => ({
      label: `#${p.id}${p.invoice_no ? ` (${p.invoice_no})` : ''} — ${p.supplier_name}`,
      meta: `${displayDate(p.purchase_date)} • ${formatMoney(p.total)}`,
      href: `/purchases/${p.id}`
    })),
    makeGroup('customers', 'العملاء', customersService.listCustomers({ search: q }), (c) => ({
      label: `${c.name}`,
      meta: `${c.phone}${c.balance > 0 ? ` • عليه ${formatMoney(c.balance)}` : ''}`,
      href: `/customers/${c.id}`
    })),
    makeGroup('products', 'المنتجات', productsService.listProducts({ search: q }), (p) => ({
      label: `${p.name}${p.company ? ` (${p.company})` : ''}`,
      meta: `متاح ${p.stock_display} • ${formatMoney(p.minor_sale_price)}`,
      href: `/products/${p.id}/edit`
    })),
    makeGroup('suppliers', 'الموردين', suppliersService.listSuppliers({ search: q }), (s) => ({
      label: `${s.name} — ${s.company}`,
      meta: `${s.phone}${s.balance > 0 ? ` • له ${formatMoney(s.balance)}` : ''}`,
      href: `/suppliers/${s.id}`
    }))
  ].filter((group) => group.items.length > 0);

  return res.json({ query: q, groups });
});

module.exports = router;
