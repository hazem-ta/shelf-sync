# AGENTS.md

Offline, single-user shop-management app (v2) for one Windows PC. Arabic RTL UI, server-rendered HTML + lightweight Vanilla JS UX, Express 5 + better-sqlite3, CommonJS, no build step.

## Read first

- `PROJECT_DOCS.md` — v2 product decisions and scope.
- `README.md` — Egyptian-Arabic guide for the shop owner and distribution.
- `CLAUDE.md` — general working rules.

## Commands

- `npm install` (Node >= 22), then `npm start` or `node server.js` -> http://127.0.0.1:3000
- `npm test` — runs `node --test` against isolated temp `SHOP_DATA_DIR` directories.
- Launcher: `start.vbs` (UTF-16LE with BOM) checks `GET /health` (`shop-app-ok`), starts `start.bat` hidden if needed, and opens the app in standalone `--app` desktop window mode. `stop.vbs` calls `POST /shutdown` (`x-shutdown: shop`).
- Packaging: `packaging/build-release.ps1` + `packaging/installer.iss` stage a standalone Windows distribution with bundled `node.exe`.

## Architecture & Wiring

- `server.js` -> `src/app.js` -> `src/routes/*` -> `src/services/*` -> `src/db.js`.
- `src/db.js` opens `data/shop.db` (or `SHOP_DATA_DIR/shop.db`) and applies `src/migrations/*.sql` in filename order.
- Shared helpers live in `src/lib/` (`money.js`, `quantity.js`, `phone.js`, `names.js`, `date.js`, `html.js`, `layout.js`, `settings.js`, `backup.js`, `browser.js`, `paths.js`).
- Business rules and atomic `db.transaction` logic live in `src/services/*`.

## Invariants (v2)

- **Money:** integer piastres via `src/lib/money.js`. Never store or compare floats.
- **Quantities:** strictly **whole integers** (`parseWholeQty` in `src/lib/quantity.js`). Invoices and returns require `qty >= 1`; opening stock requires `>= 0`; dual-unit `major_factor >= 2`; `base_qty = qty * unit_factor`; `line_total = qty * unit_price`.
- **Two fixed safes:** `'cash'` and `'wallet'`. Never store mutable safe or party balances; derive them from confirmed records (`cancelled_at IS NULL`) via `src/services/safesService.js`, `customersService.js`, `suppliersService.js`.
- **Non-negative guarantees:** stock (`WHERE stock_qty >= ?`), both safes (checked before and inside `db.transaction`), and customer/supplier balances never go negative.
- **Historical snapshots:** `sale_items` and `purchase_items` snapshot `product_name`, `company_name`, `unit_type`, `unit_label`, `unit_factor`, `unit_price` (and `unit_cost` on sales). Future product edits never affect past invoices or profit.
- **Security & encoding:** `src/app.js` enforces local `Host` (`127.0.0.1` / `localhost`) and same-origin `POST`. Escape all user text with `escapeHtml`. Keep `.vbs` files with Arabic text encoded as UTF-16LE with BOM.
- **Test safety:** never point tests at `data/shop.db`. Always set `SHOP_DATA_DIR` and `SHOP_BACKUP_DIR` before requiring `src/db`.
