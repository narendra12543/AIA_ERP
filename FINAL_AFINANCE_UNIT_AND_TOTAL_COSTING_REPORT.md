# Aven360 — aFinance Product Costing & Database Calculation Fix Report

**Project:** Aven360 ERP (`D:\Project\AIA_ERP`)
**Production URL:** `https://erp.avenautomation.in`
**Date:** `2026-12-02`
**Production DB Write Status:** **READ-ONLY INSPECTION ONLY (Zero Production DB Writes or Schema Migrations Executed)**

---

## 1. Existing Database Field Semantics (Read-Only Neon Inspection)

Inspection of the live Neon PostgreSQL schema (`finance_orders`, `finance_order_items`, `finance_customer_payments`, `finance_transactions`) confirmed:

- **`finance_order_items`:**
  - `qty` (`numeric`): Product quantity.
  - `selling_price` (`numeric`): Selling price **per unit**.
  - `sales_value` (`numeric`): Total selling price (`qty * selling_price`).
  - `manufacturing_cost` (`numeric`): **Total manufacturing cost** for the line item (previously entered as total cost in legacy imports and ERP orders).
  - `installation_cost` (`numeric`) + `other_cost` (`numeric`): Total installation and other direct costs for the line item (not multiplied by quantity).
  - `total_cost` (`numeric`): Total direct cost (`manufacturing_cost + installation_cost + other_cost`).
  - `gross_profit` (`numeric`): Product gross profit (`sales_value - total_cost`).
  - `profit_pct` (`numeric`): Gross profit margin percentage (`(gross_profit / sales_value) * 100`).
- **`finance_orders`:**
  - `basic_value`, `gst_rate`, `gst_amount`, `total_order_value`.
- **`finance_customer_payments`:**
  - Independent partial/progress payment rows linked via `order_id` (`status = 'Posted'`).

---

## 2. Updated Calculation Formulas

Implemented in shared helper [`lib/finance-costing.ts`](file:///D:/Project/AIA_ERP/lib/finance-costing.ts) and enforced on both frontend preview and backend API (`POST` / `PUT /api/finance/orders`):

- `Total Selling Price = round2(Quantity × Selling Price / Unit)`
- `Total Manufacturing Cost = round2(Quantity × Manufacturing Cost / Unit)`
- `Total Direct Cost = round2(Total Manufacturing Cost + Installation & Other Cost)`
- `Product Gross Profit = round2(Total Selling Price − Total Direct Cost)` (allows negative profit)
- `Order Basic Value = Sum(Total Selling Price)`
- `Order Direct Cost = Sum(Total Direct Cost)`
- `Order Gross Profit = round2(Order Basic Value − Order Direct Cost)`
- `Gross Profit Margin = Order Basic Value > 0 ? round2((Order Gross Profit / Order Basic Value) × 100) : 0`
- `GST Amount = round2((Order Basic Value × Applicable GST Rate) / 100)`
- `Total Order Value = round2(Order Basic Value + GST Amount)`

---

## 3. Database Integration & Migration Status

- **Migration Required:** **None.** Existing `finance_order_items` columns (`qty`, `selling_price`, `sales_value`, `manufacturing_cost`, `installation_cost`, `other_cost`, `total_cost`, `gross_profit`, `profit_pct`) and `finance_orders` columns are reused without redundant columns.
- **API Enrichment:** `GET /api/finance/orders` derives `manufacturing_cost_unit = round2(manufacturing_cost / qty)` for every item.
- **Transactional Integrity:** `POST` and `PUT` in [`app/api/finance/orders/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/orders/route.ts) validate all inputs (`qty > 0`, finite non-negative unit prices/costs) and persist `finance_orders` + `finance_order_items` atomically inside `BEGIN ... COMMIT` (`ROLLBACK` on error) without touching `finance_customer_payments` or `finance_transactions`.
- **Dashboard & Reports Sync:** [`app/api/finance/dashboard/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/dashboard/route.ts) and [`app/api/finance/reports/route.ts`](file:///D:/Project/AIA_ERP/app/api/finance/reports/route.ts) (`client_history`, `receivables`, `profitability`) both exclude `Cancelled` orders when aggregating `finance_orders` and `finance_order_items`, ensuring 100% consistency across aFinance Dashboard, aDash, and Financial Reports.

---

## 4. Historical Data Compatibility

- Existing Neon records (`5` historical orders `ford_hist_2627-AIA-001`..`005` and `1` ERP order `ford_1796189165955_wyyd`) remain **100% untouched**.
- When opening an existing order in **Edit Confirmed Order & Project Costs**, `Manufacturing / Purchase / Unit` is initialized as `round2(manufacturing_cost / qty)` with `preserve_total_manufacturing_cost: true`.
- Untouched historical total manufacturing costs (including values not evenly divisible by `qty`) are preserved byte-for-byte without double multiplication. Updating `Quantity` or `Manufacturing / Purchase / Unit` switches that row to per-unit recalculation (`qty × unitCost`).

---

## 5. Before-and-After Financial Calculation Comparison

**Test Scenario:** `Quantity = 3`, `Selling Price / Unit = ₹135,000`, `Manufacturing Cost / Unit = ₹90,000`, `Installation + Other Cost = ₹0`, `GST = 18%`.

| Metric | Before (Unit Mfg Entered in Total Field) | After (Per-Unit Mfg Costing) |
|---|---|---|
| Total Selling Price | ₹4,05,000.00 | **₹4,05,000.00** |
| Total Manufacturing Cost | ₹90,000.00 *(understated)* | **₹2,70,000.00** (`3 × ₹90,000`) |
| Total Direct Cost | ₹90,000.00 | **₹2,70,000.00** |
| Gross Profit | ₹3,15,000.00 *(overstated)* | **₹1,35,000.00** |
| Gross Profit Margin | 77.78% | **33.33%** |
| Total Order Value (Incl. 18% GST) | ₹4,77,900.00 | **₹4,77,900.00** |

---

## 6. Verification Results

- **Excel-Seeded Isolated Finance Regression (`test-finance-e2e.mjs`):** **44/44 PASS** (`basicTurnover=960820`, `gstInclusiveValue=1111267.6`, `customerReceived=1052667.6`, `outstanding=58600`, `grossProfit=337830`, RBAC, expense approvals, reimbursements, notifications, and CSV formula-injection neutralization).
- **10-Point Final Verification (`verify-afinance-10point-final.mjs`):** **ALL PASS** (historical Excel baseline unchanged, open-and-save rounding-sensitive historical order `3 × ₹33,333.33 -> ₹1,00,000.00` preserved via UI, selling/install-only edit preserves historical mfg cost, unit/qty recalculation, 4 partial payments `₹3,50,000` preserved with `₹1,27,900` outstanding & `Partially Paid` status after cost edit, same-connection `BEGIN`/`COMMIT`/`ROLLBACK` transaction rollback on invalid row, and `Cancelled` order exclusion consistency across Dashboard & Reports).
- **Unit & Isolated PGlite Costing Suite (`verify-afinance-unit-costing.mjs`):** **8/8 PASS** (mandatory `3 × ₹135k / ₹90k` case, quantity change, multiple rows, non-multiplied installation cost, decimal mfg cost `₹1,234.56`, zero profit, negative profit, historical total-cost preservation, invalid numeric rejection, and PGlite multi-payment integrity).
- **Live Isolated API & Browser UI Suite (`verify-afinance-e2e-browser.mjs`):** **PASS** (`POST /api/finance/orders` mandatory case, `400` validation rejection, `2` partial payments preserved after `PUT` mfg cost edit, `dashboard` + `reports` sync, and Puppeteer DOM assertions).
- **`npm run verify:protected`:** **PASS** (`11/11` locked files match baseline SHA-256).
- **`npx tsc --noEmit` & `npm run build` & `git diff --check`:** **PASS**.

---

## 7. Screenshots

- Desktop (`1440×900`): [afinance_costing_desktop_1440.png](file:///C:/Users/user/.gemini/antigravity/brain/1e04822f-1daf-42d2-a597-54b342b78751/afinance_costing_desktop_1440.png)
- Mobile (`390×844`): [afinance_costing_mobile_390.png](file:///C:/Users/user/.gemini/antigravity/brain/1e04822f-1daf-42d2-a597-54b342b78751/afinance_costing_mobile_390.png)

---

## 8. Modified / Created Files & Manual Git Bash Commands

**Files:**
- `lib/finance-costing.ts` *(new)*
- `app/api/finance/orders/route.ts` *(modified)*
- `app/api/finance/dashboard/route.ts` *(modified)*
- `app/api/finance/reports/route.ts` *(modified)*
- `components/FinanceOperationsView.tsx` *(modified)*
- `FINAL_AFINANCE_UNIT_AND_TOTAL_COSTING_REPORT.md` *(new)*

```bash
cd /d/Project/AIA_ERP

git add \
  lib/finance-costing.ts \
  app/api/finance/orders/route.ts \
  app/api/finance/dashboard/route.ts \
  app/api/finance/reports/route.ts \
  components/FinanceOperationsView.tsx \
  FINAL_AFINANCE_UNIT_AND_TOTAL_COSTING_REPORT.md

git status --short

git commit -m "fix(aFinance): add per-unit manufacturing costing, backend transactional validation, and historical cost protection"

git push origin main
```
