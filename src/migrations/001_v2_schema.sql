CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  shop_name TEXT NOT NULL DEFAULT '',
  shop_address TEXT NOT NULL DEFAULT '',
  shop_phone TEXT NOT NULL DEFAULT '',
  opening_stock_done INTEGER NOT NULL DEFAULT 0 CHECK (opening_stock_done IN (0, 1)),
  opening_stock_at TEXT,
  opening_cash_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_cash_balance >= 0),
  opening_wallet_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_wallet_balance >= 0),
  next_invoice_serial INTEGER NOT NULL DEFAULT 1 CHECK (next_invoice_serial >= 1)
);

INSERT INTO settings (id) VALUES (1);

CREATE TABLE units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

INSERT INTO units (name, normalized_name) VALUES
  ('قطعة', 'قطعه'),
  ('متر', 'متر'),
  ('لفة', 'لفه'),
  ('علبة', 'علبه'),
  ('كرتونة', 'كرتونه'),
  ('دستة', 'دسته'),
  ('باكتة', 'باكته');

CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  normalized_phone TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL,
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  note TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL,
  normalized_phone TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '',
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  note TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  main_supplier_id INTEGER REFERENCES suppliers(id),
  minor_unit_id INTEGER NOT NULL REFERENCES units(id),
  major_unit_id INTEGER REFERENCES units(id),
  major_factor INTEGER,
  minor_purchase_price INTEGER NOT NULL CHECK (minor_purchase_price > 0),
  minor_sale_price INTEGER NOT NULL CHECK (minor_sale_price > 0),
  major_purchase_price INTEGER,
  major_sale_price INTEGER,
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  opening_qty INTEGER NOT NULL DEFAULT 0 CHECK (opening_qty >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (
    (major_unit_id IS NULL AND major_factor IS NULL AND major_purchase_price IS NULL AND major_sale_price IS NULL)
    OR (
      major_unit_id IS NOT NULL
      AND major_unit_id != minor_unit_id
      AND major_factor >= 2
      AND major_purchase_price > 0
      AND major_sale_price > 0
    )
  )
);

CREATE TABLE purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  invoice_no TEXT NOT NULL DEFAULT '',
  purchase_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal > 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount < subtotal),
  total INTEGER NOT NULL CHECK (total > 0 AND total = subtotal - discount),
  paid_cash INTEGER NOT NULL DEFAULT 0 CHECK (paid_cash >= 0),
  paid_wallet INTEGER NOT NULL DEFAULT 0 CHECK (paid_wallet >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (paid_cash + paid_wallet <= total)
);

CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  unit_type TEXT NOT NULL CHECK (unit_type IN ('minor', 'major')),
  unit_label TEXT NOT NULL,
  unit_factor INTEGER NOT NULL CHECK (unit_factor >= 1),
  qty INTEGER NOT NULL CHECK (qty >= 1),
  base_qty INTEGER NOT NULL CHECK (base_qty = qty * unit_factor),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  line_total INTEGER NOT NULL CHECK (line_total = qty * unit_price)
);

CREATE TABLE sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customers(id),
  invoice_no TEXT NOT NULL COLLATE NOCASE UNIQUE,
  sale_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL CHECK (subtotal > 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount < subtotal),
  total INTEGER NOT NULL CHECK (total > 0 AND total = subtotal - discount),
  paid_cash INTEGER NOT NULL DEFAULT 0 CHECK (paid_cash >= 0),
  paid_wallet INTEGER NOT NULL DEFAULT 0 CHECK (paid_wallet >= 0),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (paid_cash + paid_wallet <= total),
  CHECK (customer_id IS NOT NULL OR paid_cash + paid_wallet = total)
);

CREATE TABLE sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  unit_type TEXT NOT NULL CHECK (unit_type IN ('minor', 'major')),
  unit_label TEXT NOT NULL,
  unit_factor INTEGER NOT NULL CHECK (unit_factor >= 1),
  qty INTEGER NOT NULL CHECK (qty >= 1),
  base_qty INTEGER NOT NULL CHECK (base_qty = qty * unit_factor),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL CHECK (line_total = qty * unit_price)
);

CREATE TABLE sale_returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  return_date TEXT NOT NULL,
  gross_total INTEGER NOT NULL CHECK (gross_total > 0),
  total INTEGER NOT NULL CHECK (total > 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  refund INTEGER NOT NULL DEFAULT 0 CHECK (refund >= 0),
  refund_safe TEXT CHECK (
    (refund = 0 AND refund_safe IS NULL)
    OR (refund > 0 AND refund_safe IN ('cash', 'wallet'))
  ),
  settlement_mode TEXT NOT NULL DEFAULT 'invoice' CHECK (settlement_mode IN ('invoice', 'account')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (credit + refund = total)
);

CREATE TABLE sale_return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
  sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  unit_factor INTEGER NOT NULL CHECK (unit_factor >= 1),
  qty INTEGER NOT NULL CHECK (qty >= 1),
  base_qty INTEGER NOT NULL CHECK (base_qty = qty * unit_factor),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  unit_cost INTEGER NOT NULL CHECK (unit_cost >= 0),
  line_total INTEGER NOT NULL CHECK (line_total > 0)
);

CREATE TABLE purchase_returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id),
  return_date TEXT NOT NULL,
  gross_total INTEGER NOT NULL CHECK (gross_total > 0),
  total INTEGER NOT NULL CHECK (total > 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  refund INTEGER NOT NULL DEFAULT 0 CHECK (refund >= 0),
  refund_safe TEXT CHECK (
    (refund = 0 AND refund_safe IS NULL)
    OR (refund > 0 AND refund_safe IN ('cash', 'wallet'))
  ),
  settlement_mode TEXT NOT NULL DEFAULT 'invoice' CHECK (settlement_mode IN ('invoice', 'account')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (credit + refund = total)
);

CREATE TABLE purchase_return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
  purchase_item_id INTEGER NOT NULL REFERENCES purchase_items(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  unit_label TEXT NOT NULL,
  unit_factor INTEGER NOT NULL CHECK (unit_factor >= 1),
  qty INTEGER NOT NULL CHECK (qty >= 1),
  base_qty INTEGER NOT NULL CHECK (base_qty = qty * unit_factor),
  unit_price INTEGER NOT NULL CHECK (unit_price > 0),
  line_total INTEGER NOT NULL CHECK (line_total > 0)
);

CREATE TABLE customer_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  safe TEXT NOT NULL CHECK (safe IN ('cash', 'wallet')),
  paid_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE supplier_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  safe TEXT NOT NULL CHECK (safe IN ('cash', 'wallet')),
  paid_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  safe TEXT NOT NULL CHECK (safe IN ('cash', 'wallet')),
  note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE owner_cash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  safe TEXT NOT NULL CHECK (safe IN ('cash', 'wallet')),
  moved_at TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE safe_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_safe TEXT NOT NULL CHECK (from_safe IN ('cash', 'wallet')),
  to_safe TEXT NOT NULL CHECK (to_safe IN ('cash', 'wallet') AND to_safe != from_safe),
  amount INTEGER NOT NULL CHECK (amount > 0),
  moved_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX idx_products_supplier ON products(main_supplier_id);
CREATE INDEX idx_purchases_supplier ON purchases(supplier_id);
CREATE INDEX idx_purchases_date ON purchases(purchase_date);
CREATE INDEX idx_purchase_items_purchase ON purchase_items(purchase_id);
CREATE INDEX idx_purchase_items_product ON purchase_items(product_id);
CREATE INDEX idx_sales_customer ON sales(customer_id);
CREATE INDEX idx_sales_date ON sales(sale_date);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sale_items_product ON sale_items(product_id);
CREATE INDEX idx_sale_returns_sale ON sale_returns(sale_id);
CREATE INDEX idx_sale_return_items_return ON sale_return_items(return_id);
CREATE INDEX idx_sale_return_items_sale_item ON sale_return_items(sale_item_id);
CREATE INDEX idx_purchase_returns_purchase ON purchase_returns(purchase_id);
CREATE INDEX idx_purchase_return_items_return ON purchase_return_items(return_id);
CREATE INDEX idx_purchase_return_items_purchase_item ON purchase_return_items(purchase_item_id);
CREATE INDEX idx_customer_payments_customer ON customer_payments(customer_id);
CREATE INDEX idx_customer_payments_date ON customer_payments(paid_at);
CREATE INDEX idx_supplier_payments_supplier ON supplier_payments(supplier_id);
CREATE INDEX idx_supplier_payments_date ON supplier_payments(paid_at);
CREATE INDEX idx_expenses_date ON expenses(expense_date);
CREATE INDEX idx_owner_cash_date ON owner_cash(moved_at);
CREATE INDEX idx_safe_transfers_date ON safe_transfers(moved_at);
