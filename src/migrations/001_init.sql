CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  shop_name TEXT NOT NULL DEFAULT '',
  shop_address TEXT NOT NULL DEFAULT '',
  shop_phone TEXT NOT NULL DEFAULT ''
);

INSERT INTO settings (id) VALUES (1);
