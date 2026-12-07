---
name: business-domain-engineering
description: >-
  Use this skill whenever designing, implementing, modifying, or auditing
  business logic for sales, purchasing, inventory/stock, invoicing, returns,
  customer or supplier balances, cashbox/expenses, or financial reporting.
  Ensures float-free money and quantity math, derived source-of-truth balances,
  atomic transaction safety, strict scope discipline, and full reconciliation.
---

# Business Domain Engineering

Follow this workflow whenever building or changing commercial, inventory, or financial features. Keep every rule project-agnostic and anchored to the current project's documented scope.

## Step 1: Lock Down Scope & Domain Rules

1. Read the project's product spec, requirements, and working rules before writing code.
2. Explicitly identify what is **out of scope** (e.g., taxes/VAT, multi-currency, credit limits, customer/supplier prepayments, discounts, multi-user roles, multi-warehouse, automatic unit conversion, payment methods).
3. Identify the documented **costing method** (last purchase cost, weighted average, or FIFO) and **settlement rules** (e.g., cash + credit, cash-only).
4. **Never invent accounting or ERP complexity** outside the spec. If an edge case is ambiguous and unaddressed in the spec, surface the options and ask before assuming.

## Step 2: Model Money & Quantities Without Floats

- **Money:** Store and compute all currency values as **integers in the smallest unit** (e.g., cents/piastres) or fixed-scale `DECIMAL`. Never store, compare, or accumulate floating-point numbers for money.
- **Quantities:**
  - Discrete items: store as integers.
  - Fractional items (e.g., length, weight): store as integers in the smallest unit (e.g., centimeters, grams) or fixed-scale integers.
- **Canonical Rounding:** Define one rounding helper (typically half-up / `Math.round` on integer division) and use it identically across UI previews, server calculations, and reports.
- **Server-Side Authority:** Never trust client-submitted line totals, invoice totals, or remaining balances. Recompute every line total and document total on the server from validated quantities and prices.

## Step 3: Preserve Source-of-Truth Equations

Prefer **deriving** balances and totals from immutable transaction records rather than maintaining mutable balance columns that can drift out of sync. Verify all five core equations hold across every feature you touch:

1. **Cashbox Balance:**
   `Opening/Owner Deposits + Paid Sales + Customer Debt Payments + Cash Refunds from Suppliers - Paid Purchases - Supplier Debt Payments - Cash Refunds to Customers - Expenses - Owner Withdrawals`
2. **Customer Receivable (Owed by Customer):**
   `Credit Sales (Total - Paid at Sale) - Customer Payments - Credit-Applied Sales Returns`
3. **Supplier Payable (Owed to Supplier):**
   `Credit Purchases (Total - Paid at Purchase) - Supplier Payments - Credit-Applied Purchase Returns`
4. **Stock On Hand (Per Product):**
   `Opening Stock + Purchases + Sales Returns - Sales - Purchase Returns ± Authorized Stock Adjustments`
5. **Profit (Verify Spec Definition):**
   - **Gross Profit:** `Net Sales Revenue - Cost of Goods Sold (COGS)` (adjusted for returns).
   - **Net Profit:** `Gross Profit - Operating Expenses` (owner withdrawals and capital deposits are cash movements, not profit/expense).

## Step 4: Enforce Atomic Transactions & Guards

Every mutation affecting stock, balances, or cash must execute inside a **single database transaction**:

1. **Validate Before & Re-Validate Inside:** Input validation catches user errors early, but stock, returnable quantities, and balances **must be re-checked inside the transaction** to prevent race conditions and stale-state corruption.
2. **Atomic Conditional Stock Decrement:** Never read stock in JS, check `>= qty`, and write `SET stock = new_val`. Use an atomic conditional update (`UPDATE ... SET stock_qty = stock_qty - ? WHERE id = ? AND stock_qty >= ?`) and abort the transaction if `changes === 0`.
3. **Strict Non-Negative Invariants:**
   - Prevent sales when available stock is insufficient (unless backorders are explicitly in scope).
   - Cap item returns at `sold_qty - already_returned_qty` (and likewise for purchase returns).
   - Cap debt payments at the current remaining balance (unless prepayments/advances are explicitly in scope).
4. **Unique Invoice Numbers:** Enforce uniqueness at the database level (`UNIQUE` constraint). When auto-generating serials, handle collisions safely inside the transaction.
5. **Double-Submit Protection:** Guard all financial/stock-mutating forms and endpoints against duplicate submissions.

## Step 5: Handle High-Risk Business Flows

Before implementing or reviewing returns, invoice editing/voiding, costing/profit reports, historical snapshots, or input edge cases, read:
- [Edge Cases & Reconciliation Checklist](./references/edge-cases-checklist.md)

Pay special attention to:
- How partial-payment returns split between reducing unpaid debt vs. cash refunds.
- Reversing and re-applying invoice edits atomically (or blocking edits once returns/payments exist, per spec).
- Snapshotting prices and product labels on historical lines so future price edits never rewrite past invoices.

## Step 6: Verify With a Reconciliation Audit

Before considering any business feature done, run or trace the concrete scenarios in the [End-to-End Reconciliation Matrix](./references/edge-cases-checklist.md#6-end-to-end-reconciliation-matrix) covering:

1. **Full cash sale / purchase** (stock, cashbox, profit update; party balance unchanged).
2. **Full credit (`paid = 0`) & partial-payment sale / purchase** (stock, cashbox, and party balance split accurately).
3. **Insufficient stock sale** (aborts cleanly with clear message; zero partial writes).
4. **Partial & full returns** on cash, credit, and partial-paid invoices (never over-returns or drives balances negative).
5. **Fractional quantities** (no floating-point drift between UI preview, saved total, and reports).
6. **Re-check all 5 equations in Step 3** after the test sequence to confirm zero drift.
