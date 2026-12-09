ALTER TABLE customer_payments ADD COLUMN sale_id INTEGER REFERENCES sales(id);
ALTER TABLE supplier_payments ADD COLUMN purchase_id INTEGER REFERENCES purchases(id);

CREATE INDEX idx_customer_payments_sale ON customer_payments(sale_id);
CREATE INDEX idx_supplier_payments_purchase ON supplier_payments(purchase_id);
