# Edge Cases & Reconciliation Checklist

Reference guide for high-risk commercial, inventory, and accounting edge cases. Apply only the rules compatible with the active project's documented scope.

---

## 1. Return Settlement Rules (Cash vs. Credit vs. Partial)

When a customer returns items from an invoice (or the shop returns items to a supplier), settle the return value (`return_total`) carefully so balances never go negative or misstate cashbox totals:

- **Full Credit Invoice (`paid == 0`):**
  - Reduce the party's unpaid balance by `return_total`.
  - Cashbox impact: `0`.
- **Full Cash Invoice (`paid == invoice_total`):**
  - Refund `return_total` from the cashbox (sales return) or receive into the cashbox (purchase return).
  - Unpaid balance impact: `0`.
- **Partial-Payment Invoice (`0 < paid < invoice_total`):**
  - Let `outstanding` be the remaining unpaid balance attributable to that invoice (or party, per spec).
  - **Standard safe rule (reduce debt first, refund excess):**
    1. `credit_reduction = min(return_total, outstanding)`
    2. `cash_refund = return_total - credit_reduction`
  - Verify inside the transaction that `cash_refund` does not exceed available cashbox balance if negative cashbox is disallowed, or handle per spec.
- **Line-Level Cap:**
  - Always check `return_qty <= line_qty - already_returned_qty` inside the transaction.
  - Reject zero-quantity returns and returns of items not on the original invoice.

---

## 2. Invoice Editing & Voiding

If the project allows editing or voiding invoices:

1. **Block or Guard Linked Records:** Decide and document what happens if the invoice already has returns or subsequent payments. Never silently orphan a return or leave a customer balance negative after reducing an invoice total.
2. **Atomic Reverse-and-Reapply:** Inside **one** transaction:
   - Reverse the old invoice's stock impact (restore sold stock / deduct purchased stock — checking `WHERE stock_qty >= ?` when reversing a purchase!).
   - Replace/update invoice header and line items.
   - Apply the new invoice's stock impact (checking `WHERE stock_qty >= ?` for sales).
   - Recompute totals and update audit fields (`updated_at`).
3. **Never Edit In-Place Without Reversal:** Computing "deltas" per line is error-prone when items are added, removed, or reordered; full reversal + re-application in one transaction is safer and simpler.

---

## 3. Costing & Profit Calculation

- **Pick One Costing Method & Document It:**
  - *Last Purchase Cost:* Simplest for small shops; COGS uses the product's latest recorded purchase unit cost. Document clearly in the profit report that historical profit reflects current/latest cost unless snapshotted at sale time.
  - *Cost Snapshot at Sale Time:* Stores `unit_cost` on each sale line at the moment of sale (using latest purchase cost or weighted average at that moment) so later supplier price changes do not retroactively alter past profit reports.
  - *Weighted Average Cost (WAC):* Recomputes `(old_qty * old_avg + new_qty * new_cost) / (old_qty + new_qty)` on every purchase using integer-safe arithmetic.
- **Opening Stock / Zero-Cost Items:** Ensure profit reports clearly handle products entered without a purchase cost (either requiring a cost on opening stock or flagging zero-cost items so profit is not silently inflated).
- **Gross vs. Net Profit:**
  - Keep **Expenses** separate from **COGS**.
  - Never treat **Owner Withdrawals** or **Owner Capital Deposits** as expenses or revenue in profit calculations.

---

## 4. Historical Data Integrity

- **Snapshot Line Context:** Store `unit_price` (and ideally product name/unit snapshot or immutable unit) on invoice lines so updating a product's selling price or renaming it never mutates historical invoices or printed receipts.
- **Prevent Destructive Deletes:** Never hard-delete a product, customer, or supplier that has existing invoice, return, or payment rows. Either block deletion with a clear message or use soft-archive/deactivate flags.
- **Immutable Audit Trail:** Record both the business `date` (user-selectable, non-future) and system `created_at` timestamp.

---

## 5. Daily Operational & Input Traps

- **Name Deduplication:** Normalize names (trim, collapse whitespace, case-fold, and normalize locale-specific character variants such as Arabic alef/teh marbuta/diacritics where applicable) before checking uniqueness on customers, suppliers, and products (`name + unit`).
- **Date Validation:** Reject future dates on invoices, returns, expenses, and debt payments unless post-dated entries are explicitly supported.
- **Empty vs. Zero `paid`:** On the server, treat an empty `paid` input as `0` (or validate explicitly), while keeping any UI auto-fill convenient until manually edited. Reject negative `paid` or `paid > total` (unless prepayments are in scope).
- **Empty Lines & Zero Quantities:** Reject invoices with zero valid line items, zero/negative quantities, or negative unit prices.
- **Opening Stock Idempotency:** If opening stock is a one-time setup flow, enforce a persisted lock/flag so it cannot be submitted twice and accidentally double inventory.
- **Clear Error Messaging:** Surface domain errors (insufficient stock, duplicate name, over-return, overpayment) in plain, non-technical language matching the user's locale—never raw SQL constraint errors.

---

## 6. End-to-End Reconciliation Matrix

Use this matrix to verify every business change before completion:

| Scenario | Stock | Cashbox | Party Balance (AR/AP) | Profit Impact |
|---|---|---|---|---|
| **Opening Stock** (`qty = 10`, `cost = 50`) | `+10` | `0` | `0` | `0` |
| **Cash Purchase** (`qty = 5`, `cost = 60`, `paid = 300`) | `+5` | `-300` | Supplier `0` | `0` |
| **Credit Purchase** (`qty = 5`, `cost = 60`, `paid = 100`) | `+5` | `-100` | Supplier `+200` | `0` |
| **Supplier Debt Payment** (`150`) | `0` | `-150` | Supplier `-150` | `0` |
| **Cash Sale** (`qty = 2`, `price = 100`, `paid = 200`) | `-2` | `+200` | Customer `0` | `+(200 - COGS)` |
| **Partial Sale** (`qty = 3`, `price = 100`, `paid = 100`) | `-3` | `+100` | Customer `+200` | `+(300 - COGS)` |
| **Customer Debt Payment** (`120`) | `0` | `+120` | Customer `-120` | `0` |
| **Return on Partial Sale** (`qty = 1`, `price = 100`, `outstanding = 80`) | `+1` | `-20` | Customer `-80` | `-(100 - COGS)` |
| **Return on Credit Purchase** (`qty = 2`, `cost = 60`, `outstanding = 200`) | `-2` | `0` | Supplier `-120` | `0` |
| **Insufficient Stock Sale** (`qty > stock`) | Unchanged | Unchanged | Unchanged | Unchanged |
| **Operating Expense** (`50`) | `0` | `-50` | `0` | Net Profit `-50` |
| **Owner Withdrawal** (`500`) | `0` | `-500` | `0` | `0` (equity draw) |
| **Owner Deposit** (`1000`) | `0` | `+1000` | `0` | `0` (capital in) |
