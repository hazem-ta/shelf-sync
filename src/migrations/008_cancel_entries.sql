ALTER TABLE expenses ADD COLUMN cancelled_at TEXT;
ALTER TABLE owner_cash ADD COLUMN cancelled_at TEXT;
ALTER TABLE customer_payments ADD COLUMN cancelled_at TEXT;
ALTER TABLE supplier_payments ADD COLUMN cancelled_at TEXT;
