# Fix A report: old flat Business list deleted, Delete on old keys, Counts as None

Branch feat/reimbursement-business (unreleased). Owner decisions binding: "the real new list and the old deleted", then extended: every old flat starter goes, used ones too.

## What changed

### 1. Old flat starters deleted on open (packages/db/src/repos/business-groups.ts)
- `isOldFlatBusinessKey(key)` exported: OLD_FLAT_STARTERS minus KEPT_AS_GROUPS (Marketing, Taxes, Other) and REUSED (Sales, Interest, Other income).
- `ensureBusinessGroups` now runs **two db transactions per own Business book**:
  1. `moveOffOldFlatStartersTx`: for every old flat row (renamed, archived or untouched), everything naming it moves off:
     - ledger lines, card spend category, excluded-line rows → book's Uncategorised (expense; made via `ensureUncategorisedRowTx`, captured) or, for `income.biz_services`, the open top-level Other income (`income.biz_other`), else income Uncategorised. Done by new `recategoriseInPlaceTx` in ledger.ts (in place, same ids on every device; touches each shared purchase's lineage so it goes out again).
     - drafts, bills (captured `bill`), personal event plans, plan_spreads (captured), card_installments → same target.
     - subcategories lifted to top level (captured).
     - budget removed with amounts/frequency/share/overrides (new `removeBudgetOfCategoryTx` in budgets.ts, wraps the private `deleteBudget`).
     - card earn rules / cycle bonuses naming it archived; fee-waiver category lists and event earn category drop it.
  2. `ensureBusinessGroupsTx`: `removeUnusedCategoryTx` on each old row, then (only if no Product/Service cost yet) `addStarterGroupsTx(..., captureEach=true)`.
  Two transactions so a joined phone meets the purchase's new category before the delete. Old rows are deleted before the groups are added, so none is taken as a group of the same name.
- Return shape `{ archived, created }` → `{ deleted, created }` (ids deleted).
- A book already given the groups still loses any old flat row left (covers dev devices that ran the earlier archive build).
- `addStarterGroupsTx` got `captureEach`: one capture per row, so a shared book sends each group before its children. Before, one capture over the whole book sent rows in id order and the joined phone skipped children with "its parent is gone here" (a bug already on the branch, found by the new sync test).

### 2. deleteCategory (category-delete.ts)
- Only built in when a system key is present **and** not `isOldFlatBusinessKey`. `categoryUsage.builtIn`/`canDelete` follow. IN_USE is unchanged. `matchNames` is exported as `matchNamesCategory`.
- `removeCategorySettingsTx` now also deletes `category_counts` (it would have failed the FK otherwise).

### 3. Counts as None
- 0143 CHECK edited in place to allow `'none'`; drizzle enum updated.
- `StoredCountsAs = CountsAs | 'none'` (db only; core `CountsAs` unchanged). `saveCountsAs` accepts `'none'` for income only (refuses on an expense). `countsAsOf` returns null for a saved 'none', whether the category's own or its parent's.
- Web: `CountsAsRow.onChoose` hands `StoredCountsAs`; CategoryPage always saves (None → 'none', no clear); NewCategorySheet keeps 'none' and saves it for an income (so a Pass-through parent is not followed).

## Tests
- category-start.test.ts: renamed Supplies ("Bahan"), archived Equipment and untouched ones deleted; Marketing id kept with 6 children; Taxes kept; second run changes nothing. Used Software (2 expenses + budget) → lines in Uncategorised, budget gone, row gone; used Services income → Other income. Two databases: same rows and same entry lines. Bare Business book left alone. deleteCategory: unused old Software deletes (canDelete true), used old Rent → IN_USE, biz.product_cost → BUILT_IN.
- category-counts.test.ts: Client payments → 'none' → null, reload stays null, back to pass_through; 'none' on an expense refused.
- New test/sync/business-old-flat.test.ts: shared Business book, owner's purchase under Software moves to Uncategorised on both phones; groups arrive with children on the joined phone.
- `npm test -w @expanses/db`: only the 7 known failures (database ×3, income-categories ×2, self/link ×2). Web `CountsAs categories`: 57/57. Typecheck db + web clean.

## Concerns
- Joined (household) phone keeps an empty Software row: the purchase reaches it as a correction, and the voided first version still names Software, so its apply keeps the category ("kept here: used by a transaction") and records a skip. It holds no posted lines. This is how the existing category-delete apply already behaves.
- A subcategory's budget whose share is "% of parent" is left as saved when its old flat parent goes (the parent is gone, so its share has no base). Rare: old flat starters were childless.
- In-place re-pointing does not call `markForeignDirtyTx`. No amounts change, so this should be fine.
- No component test was written for CountsAsRow (there is none yet); only typecheck covers it.
- Review skipped (fast track).
