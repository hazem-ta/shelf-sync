CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('piece', 'roll', 'meter')),
  sale_price INTEGER NOT NULL CHECK (sale_price >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  last_purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (last_purchase_price >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

ALTER TABLE settings ADD COLUMN opening_stock_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN opening_stock_at TEXT;
