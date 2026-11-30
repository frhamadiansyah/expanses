# Reimbursement + Business workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Money a Business or Work workspace pays back is recorded as a Reimbursement transfer (never income or spending), a new Work workspace type with a Paid back card, a new two-level Business category list with "Counts as" (COGS · OPEX · Tax · Pass-through), and a Business Cashflow chart (U) with Operating profit › Tax · Net profit.

**Architecture:** A Reimbursement source is a per-book system equity account (`system_key = 'reimbursement:<bookId>'`), made on first use; a reimbursement is a two-line transfer (equity −, money account +) filed into that book, so every existing "transfers are off Cashflow" rule already applies. "Counts as" is a new replicated table with defaults from the starter key. The Business chart is a pure model (`business-flow.ts`) plus a tree layout (`tree-sankey.ts`) rendered by a new component; Work books show only a Paid back card.

**Tech Stack:** TypeScript, React, SQLite (drizzle + raw SQL migrations), vitest, Playwright. npm workspaces (`npm test -w @expanses/db|core|web`).

**Spec:** `docs/mockups/2026-11-30-reimbursement-summary.html` on branch `feat/budget-mockups` (the Decided list is the spec; read it with `git show feat/budget-mockups:docs/mockups/2026-11-30-reimbursement-summary.html`). Office Paid back card = option 3h in `docs/mockups/2026-11-30-paid-back-b.html` on the same branch. Category groups and kinds: `docs/mockups/2026-11-30-mockup-src/build_summary.py` (`GALL`, `work2`, `PT_EXP`, `PT_INC`).

## Global Constraints

- App copy: no "you"/"your"; category names at most two words ("&" joins two words: "Fuel & tolls").
- Country-neutral names; no local presets.
- Invented figures only in tests/fixtures; never real personal data.
- Missing money shows in bars/chart nodes, never as "Short by" text. No text outside boxes.
- New gate: `REIMBURSEMENT_MIN_APP_VERSION = '0.5.16'` in `packages/db/src/sync/events/version.ts`; bump `apps/web/package.json` version to `0.5.16`.
- Migration number: `0143`.
- Starter categories keep today's rules: rename, move, add sub-categories, archive; never delete.

## Review Focus

1. A Business/Work book **shared with a household**: Reimbursement must not be offered for it (the partner's device has no such system account). Test in Task 3.
2. **Another own device on 0.5.15** (Mac): saving a Reimbursement, creating a Work workspace, or saving a Counts as is refused with the device names, like `KeptInDevicesBehindError`. Test in Tasks 2 and 3.
3. **No sales and more paid back than spent** in a month: chart middle still says Spent; the extra is a grey "Paid back extra" node in the 4th column; nothing called profit. Test in Task 5.
4. **Money account in another currency** (USD account): Reimbursement From/To only pairs with accounts in the workspace base currency. Test in Task 3.
5. **Editing an existing reimbursement** opens as a transfer with the Reimbursement source selected, and deleting it updates Paid back. Test in Task 8 (e2e).

---

### Task 1: Core lists and Counts as defaults

**Files:**
- Modify: `packages/core/src/categories/business.ts` (replace the flat list)
- Create: `packages/core/src/categories/work.ts`
- Modify: `packages/core/src/index.ts` (exports)
- Test: `packages/core/test/business-categories.test.ts`, create `packages/core/test/work-categories.test.ts`

**Interfaces:**
- Produces:
  - `type CountsAs = 'cogs' | 'opex' | 'tax' | 'pass_through'`
  - `type BusinessKind = 'products' | 'services' | 'both'`
  - `interface StarterGroup { key: string; name: string; icon: string; kind: 'expense' | 'income'; countsAs: CountsAs | null; for: 'products' | 'services' | 'all'; children: { key: string; name: string; countsAs?: CountsAs }[] }`
  - `BUSINESS_GROUPS: readonly StarterGroup[]` (expense groups + income categories as childless groups), `WORK_GROUPS: readonly StarterGroup[]`
  - `businessGroupsFor(kind: BusinessKind): StarterGroup[]` (products: `for` products|all; services: services|all; both: all)
  - `defaultCountsAs(systemKey: string | null): CountsAs | null` (child key → own `countsAs` else its group's; income keys → `'pass_through'` only for Client payments, else null; unknown → null)
  - `BUSINESS_CATEGORIES` kept as a derived flat export only if something still imports it (grep; prefer removing and updating callers).

Exact lists (names verbatim, keys `biz.<group>` / `biz.<group>.<child>`, income `income.biz_<name>`):
- Product cost (COGS, products): Goods bought, Raw materials, Inbound shipping, Import duties, Outsourced production, Stock write-offs
- Client purchases (Pass-through, products): Client items, Client duties, Client alterations, Cancelled orders (OPEX)
- Service cost (COGS, services): Parts & materials, Helpers & subcontractors, Client travel, Delivery & pickup, Rental upkeep, Venue hire, Equipment hire
- Selling & delivery (OPEX, products): Packaging, Customer shipping, Marketplace fees, Vouchers & discounts, Returns & damages
- Marketing (OPEX, all): Online ads, Influencers & affiliates, Photos & content, Promotions & samples, Client hospitality, Printing
- Place & running (OPEX, all): Rent, Storage space, Utilities, Internet & phone, Software & subscriptions, Tools & equipment, Office supplies, Repairs & maintenance
- People (OPEX, all): Salaries, Freelancers, Bonuses & allowances, Staff insurance, Training & courses
- Fees & admin (OPEX, all): Payment fees, Bank charges, Currency fees, Professional fees, Licences & permits, Business insurance
- Business travel (OPEX, all): Local transport, Fuel & parking, Flights & trains, Lodging, Meals, Extra baggage
- Taxes (Tax, all): Income tax, Other taxes
- Other (OPEX, all): no children
- Income (all unless noted): Sales (products), Service fees (services), Rental income (services), Client payments (Pass-through, products), Commissions & affiliate, Shipping charges (products), Interest, Other income
- Work (`WORK_GROUPS`, countsAs null): Transport (Flights, Train & bus, Taxi & ride-hailing, Fuel & tolls) · Stay & meals (Lodging, Meals, Laundry) · Work tools (Phone & internet, Office supplies, Printing) · Client costs (Client entertainment, Client gifts) · Fees & other (Visa & permits, Extra baggage, Other). No income.

- [ ] **Step 1: Write failing tests**: every name ≤ 2 words when "&" and the word after it count as one (`/^\S+( & \S+)?( \S+)?$/` style check that allows "Helpers & subcontractors", "Software & subscriptions"); keys unique; `businessGroupsFor('services')` has no `biz.product_cost`, `biz.selling_delivery`, `biz.client_purchases`; `businessGroupsFor('products')` has no `biz.service_cost`; `defaultCountsAs('biz.client_purchases.cancelled_orders') === 'opex'`; `defaultCountsAs('biz.taxes.income_tax') === 'tax'`; `defaultCountsAs('income.biz_client_payments') === 'pass_through'`; `defaultCountsAs('income.biz_sales') === null`; Work: 5 groups, each with ≥ 2 children.
- [ ] **Step 2:** `npm test -w @expanses/core` → FAIL.
- [ ] **Step 3:** Implement; update callers of `BUSINESS_CATEGORIES` (`category-start.ts`, tests).
- [ ] **Step 4:** `npm test -w @expanses/core` → PASS.
- [ ] **Step 5:** Commit `Business list in groups with Counts as, Products/Services/Both, and the Work list`.

### Task 2: Book kind Work, category start, Counts as table, gate

**Files:**
- Create: `packages/db/migrations/0143_category_counts.sql` (`category_counts(category_account_id TEXT PRIMARY KEY REFERENCES accounts(id), counts_as TEXT NOT NULL CHECK (counts_as IN ('cogs','opex','tax','pass_through')), updated_at TEXT NOT NULL)`)
- Modify: `packages/db/src/schema-books.ts:7` (add `'work'`), `packages/db/src/repos/books.ts:29,52` (`BookKind`, `KINDS`), `packages/db/src/schema-health.ts` or a new `schema-counts.ts`, `packages/db/src/self/tables.ts` (`category_counts` → replicate), `packages/db/src/sync/events/version.ts`, `packages/db/src/index.ts`
- Modify: `packages/db/src/repos/category-start.ts` (`CategoryStart = 'business' | 'personal' | 'empty' | 'work'`; input gains `businessKind?: BusinessKind`, default `'both'`; inserts groups then children with `parentId`)
- Create: `packages/db/src/repos/category-counts.ts`
- Test: `packages/db/test/category-start.test.ts`, `packages/db/test/books-kind.test.ts`, create `packages/db/test/category-counts.test.ts`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `REIMBURSEMENT_MIN_APP_VERSION = '0.5.16'`
  - `devicesBehindReimbursement(db: Db): Promise<string[]>` (same shape as `keptInDevicesBehind`, `goal-monthly.ts:149`); `class ReimbursementDevicesBehindError` code `REIMBURSEMENT_DEVICES_BEHIND` with `.devices: string[]`
  - `countsAsOf(database, ws, categoryIds: string[]): Promise<Map<string, CountsAs | null>>` — own row, else parent's row, else `defaultCountsAs(own systemKey)`, else `defaultCountsAs(parent systemKey)`, else `'opex'` for expense in a business book / `null` for income
  - `saveCountsAs(database, ws, input: { categoryId: string; countsAs: CountsAs }): Promise<void>` (refused with `ReimbursementDevicesBehindError` when devices behind)
  - `applyCategoryStart(database, ws, { bookId, start, businessKind? })` — inserted rows use deterministic ids `defaultCategoryIdOf(bookId, key)` (`repos/categories.ts`), so two devices make the same rows
  - **Existing Business workspaces get the new list automatically (owner, 2026-11-30: "existing get new list, not old flat")**: `ensureBusinessGroups(database, ws)` called from `ensureCategoryKeys` (`repos/categories.ts:29`) after `ensureAddedChildren`, one transaction per book, same shape and capture handling as `ensureAddedChildren`: for every book of kind `business` that has no row keyed `biz.product_cost` or `biz.service_cost`, add the `'both'` list (missing keys only, deterministic ids; existing `income.biz_sales` / `income.biz_interest` / `income.biz_other` rows are reused), then archive the old flat expense starters (`biz.supplies`, `biz.equipment`, `biz.software`, `biz.marketing` (old flat), `biz.rent`, `biz.utilities`, `biz.salaries`, `biz.contractors`, `biz.travel`, `biz.professional_fees`, `biz.insurance`, `biz.taxes` (old flat), `biz.bank_charges`, `biz.other` (old flat), `income.biz_services`) that nothing uses (`categoryUsesTx`) and whose name is unchanged. Where an old flat key equals a new group key (`biz.marketing`, `biz.taxes`, `biz.other`), keep the row and give it the new children instead of archiving. Idempotent; `test/self/upkeep-twice.test.ts` must still pass.

- [ ] **Step 1: Failing tests:** a book made with the old flat list gets the grouped list on `ensureCategoryKeys` (Product cost with 6 children present, old `Supplies` archived, a used old `Software` kept open, `Marketing` row id unchanged and now has 6 children); running it twice changes nothing; two databases running it make the same ids.
- [ ] **Step 1b: Failing tests:** `createBook(kind:'work')` works and `setBookKind(...,'work')` works; both refused with `REIMBURSEMENT_DEVICES_BEHIND` when a linked device reports `0.5.15` (copy the device fixture from `goal-monthly.test.ts:306`); `applyCategoryStart(start:'business', businessKind:'services')` adds Service cost with its 7 children under it and no Product cost; `'work'` adds the 5 Work groups; idempotent on second run; `countsAsOf` returns `'tax'` for Income tax, `'opex'` for Cancelled orders, a saved override wins over the default, a child without a row follows its parent's saved row.
- [ ] **Step 2:** `npm test -w @expanses/db` → new tests FAIL.
- [ ] **Step 3:** Implement. `self/tables.test.ts` must pass with the new table classed.
- [ ] **Step 4:** `npm test -w @expanses/db` → PASS.
- [ ] **Step 5:** Commit `Work workspaces, the grouped Business start, and Counts as (0143)`.

### Task 3: Reimbursement source and records

**Files:**
- Create: `packages/db/src/repos/reimbursement.ts`
- Modify: `packages/db/src/index.ts`, `packages/db/src/repos/books.ts` (book delete/erase also archive its reimbursement account), `apps/web/src/features/transactions/classify.ts` (an equity line keyed `reimbursement:*` + one money line = `'transfer'`)
- Test: create `packages/db/test/reimbursement.test.ts`, `apps/web/src/features/transactions/classify.test.ts` (add case)

**Interfaces:**
- Produces:
  - `REIMBURSEMENT_KEY_PREFIX = 'reimbursement:'`, `isReimbursementKey(key: string | null): boolean` (in core `ledger/`)
  - `interface ReimbursementSource { bookId: string; bookName: string; kind: 'business' | 'work'; accountId: string | null }`
  - `reimbursementSources(database, ws): Promise<ReimbursementSource[]>` — open books of kind business/work, not shared with a household, ordered by book sort order
  - `recordReimbursement(database, ws, input: { bookId: string; intoAccountId: string; amountMinor: number; date: string; note?: string; transactionId?: string /* edit */ }): Promise<string>` — makes the equity account on first use (`ensureSystemAccountTx` pattern, name `Reimbursement`), posts equity −amount / account +amount in base currency, files into `bookId`; refused: devices behind, book shared, account currency ≠ base, account not `canTransferWith`
  - `paidBack(database, ws, bookId, range?: { from: string; to: string }): Promise<{ paidBackMinor: number; spentMinor: number }>` — no range = all months; spent = expense lines filed in the book (refunds net), paid back = reimbursement lines into the book

- [ ] **Step 1: Failing tests:** sources list Business and Work only, hides a shared one; record → Cashflow `countsInOrOut` false for the row, Net worth unchanged by the equity line (equity excluded), money account +amount; second record reuses the same account id; USD account refused; devices behind refused; `paidBack` all months: spend 4.200.000 in Work book, reimburse 3.000.000 → `{3_000_000, 4_200_000}`; edit with `transactionId` replaces lines.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test -w @expanses/db && npm test -w @expanses/web -- classify` → PASS.
- [ ] **Step 5:** Commit `Reimbursement: a transfer from the workspace that pays back`.

### Task 4: Business month data

**Files:**
- Create: `packages/db/src/repos/business-month.ts`
- Test: create `packages/db/test/business-month.test.ts`

**Interfaces:**
- Produces: `businessMonth(database, ws, bookId, month: string /* 'YYYY-MM' */): Promise<BusinessMonth>` with
  `interface BusinessMonth { income: { categoryId: string; name: string; colourKey: string | null; minor: number; countsAs: CountsAs | null }[]; reimbursedMinor: number; expenses: { categoryId: string; groupId: string; groupName: string; name: string; minor: number; countsAs: CountsAs }[]; clientMoney: { inMinor: number; outMinor: number } /* all months, pass-through only */ }`
  Expenses are grouped to their top-level parent; pass-through expense and income are left out of `income`/`expenses` and only counted in `clientMoney`.

- [ ] **Step 1: Failing test:** fixture month = mockup T2 (Sales 4.000.000, Service fees 1.000.000, Product cost 2.000.000, Marketing 900.000, Place & running 600.000, Income tax 25.000) → sums and countsAs match; a Client items expense 5.000.000 + Client payments 4.800.000 → `clientMoney {4_800_000, 5_000_000}` and absent from income/expenses.
- [ ] **Step 2–4:** fail → implement → `npm test -w @expanses/db` pass.
- [ ] **Step 5:** Commit `Business month: income, reimbursed, costs by Counts as, client money`.

### Task 5: Business flow model and tree layout (pure, web)

**Files:**
- Create: `apps/web/src/features/transactions/business-flow.ts`, `apps/web/src/features/transactions/tree-sankey.ts`
- Test: `business-flow.test.ts`, `tree-sankey.test.ts` beside them

**Interfaces:**
- Consumes: `BusinessMonth` (Task 4).
- Produces:
  - `buildBusinessFlow(m: BusinessMonth): BusinessFlow` with `interface BusinessFlow { middle: 'Revenue' | 'Spent'; columns: FlowNodeSpec[][]; links: { from: string; to: string; minor: number }[]; lines: { label: string; value: string; tone: 'plain' | 'good' | 'bad' | 'grey' }[] }`, `FlowNodeSpec { id; label; minor; tone: 'source'|'reimbursement'|'loss'|'not_paid'|'middle'|'cogs'|'opex'|'tax'|'profit'|'net'|'extra'|'category'; categoryId?: string; share?: number }`
  - `layoutTreeSankey(columns, links, { height, gap = 3, labelGap = 24 }): { nodes: { id; x; y; h; labelY }[] }` — port of `docs/mockups/2026-11-30-mockup-src/sankey_tree.py` (feat/budget-mockups): one scale for all columns, each child starts at `max(column cursor, parent's next child cursor)`, labels pushed down to `labelGap` apart.

Rules (spec, verbatim from the Decided list and Q4):
- Column 1: income categories (pass-through excluded), then Reimbursement (blue), then the gap if spent > in: **Loss** (red) when any sales (non-pass-through income) that month, else **Not paid back yet** (grey).
- Column 2 middle: no sales → always **Spent**; sales → **Revenue** if in ≥ spent, else **Spent**. Value = max(in, spent).
- Column 3: COGS, OPEX (each with % of middle), then **Operating profit** (green) when in > spent and there are sales. Tax: when Operating profit exists, Tax is **not** in column 3; otherwise a **Tax** node sits with the costs.
- Column 4: categories of each group; under Operating profit: **Tax** then **Net profit**; no sales and in > spent: grey **Paid back extra** (no profit nodes).
- Lines under the chart: with sales → `Gross profit`/`Gross loss` (Revenue − COGS, % of revenue), `Operating profit`/`Operating loss`, `Net profit`/`Net loss` (green / red); when reimbursed or no sales → `Paid back` `X of Y`; when clientMoney differs → `Client money` `still owed X` (grey) or `held X`.

- [ ] **Step 1: Failing tests** with the mockup numbers: T1 (Service fees 750.000; OPEX 420.000; Tax 3.750) → middle Revenue, Operating profit 330.000, Net profit 326.250, lines `750.000 · 100%`, `330.000 · 44%`, `326.250 · 44%`; T2 → Gross 3.000.000 · 60%, Net 1.475.000 · 30%; T3 (Sales 1.500.000, COGS 1.000.000, OPEX 1.000.000, Tax 7.500) → middle Spent, Loss 507.500, Tax in column 3, Operating loss 500.000, Net loss 507.500; R1 (Reimbursement 1.000.000, spent 2.000.000) → Spent, Not paid back yet 1.000.000, only `Paid back 1.000.000 of 2.000.000`; R2 → Spent, no gap; R3 (Sales 1.000.000 + Reimbursement 800.000, spent 2.000.000) → Loss 200.000; over-reimbursed (Reimbursement 2.500.000, spent 2.000.000) → Spent, Paid back extra 500.000. Layout: every column's node heights sum to `height` (± gaps), each child's y ≥ its parent's y, no two labels in a column closer than `labelGap`.
- [ ] **Step 2–4:** fail → implement → `npm test -w @expanses/web -- business-flow tree-sankey` pass.
- [ ] **Step 5:** Commit `Business chart model: Revenue or Spent, Operating profit › Tax · Net profit, one height per column`.

### Task 6: Business chart and Paid back card on Cashflow

**Files:**
- Create: `apps/web/src/features/transactions/BusinessFlow.tsx`, `apps/web/src/features/transactions/PaidBackCard.tsx`
- Modify: `apps/web/src/features/transactions/SpendingReport.tsx` (Overview tab: when `useOpenBook().kind === 'business'` render `BusinessFlow` instead of the personal flow), `apps/web/src/features/transactions/TransactionsPage.tsx:1605-1645` (kind `'work'`: no `SpendingReport`, render `PaidBackCard` before the list)
- Test: e2e `apps/web/e2e/phone-business-chart.spec.ts`

**Interfaces:** Consumes Tasks 3–5. Colours: category bars via `useCategoryMarkColour`; COGS `#8e5a2b`, OPEX `#30b0c7`, Tax `#5856d6`, profit/net `var(--mean-good)`, Loss `var(--mean-bad)`, grey `#aeaeb2`, Reimbursement `#007aff` — put them as tokens in the stylesheet that already defines `--chart-*`.

PaidBackCard (3h, verbatim): small grey "Still owed", big amount, bar (paid-back share filled), left "Paid back X", right "of Y spent". All months.

- [ ] **Step 1:** e2e: create Business workspace (Products), add Sales 4.000.000 + Product cost 2.000.000 + Income tax 25.000 → Overview shows Revenue, Operating profit, Tax, Net profit and the three lines; create Work workspace, add Transport 800.000, reimburse 600.000 → no Overview tabs, card shows `Still owed` `200.000`, `Paid back 600.000`, `of 800.000 spent`.
- [ ] **Step 2–4:** fail → implement → `E2E_PORT=4517 E2E_RELAY_PORT=8917 npx playwright test phone-business-chart` pass. Render a screenshot and look at it.
- [ ] **Step 5:** Commit.

### Task 7: Workspaces and categories UI

**Files:**
- Modify: `apps/web/src/features/workspaces/NewWorkspaceSheet.tsx` (Work tile; for Business with the Business list a "Kind of business" row: Products · Services · Both, a native select row like `NeedRow`; Work starts with the Work list), `apps/web/src/features/workspaces/WorkspacePage.tsx:21,158-172,320` (`CHOOSABLE` + work, "Use the Work list"), `apps/web/src/features/categories/CountsAsRow.tsx` (create, copy of `NeedRow.tsx` shape: ⓘ + overlaid `<select>` COGS / OPEX / Tax / Pass-through; income categories only None / Pass-through), `CategoryPage.tsx:234`, `NewCategorySheet.tsx:146` (show `CountsAsRow` only in a business book; show `NeedRow` not in business/work books)
- Test: e2e `apps/web/e2e/workspaces.spec.ts` (extend)

- [ ] **Step 1:** e2e: New workspace › Business › Services → Select category Expense shows Service cost, not Product cost; category page of Income tax shows Counts as Tax; change to OPEX persists after reload; New workspace › Work → 5 Work groups.
- [ ] **Step 2–4:** fail → implement → pass; screenshot and look.
- [ ] **Step 5:** Commit.

### Task 8: Reimbursement on the forms

**Files:**
- Modify: `apps/web/src/features/transactions/CategoryPicker.tsx:386-427` (Income tab: one **Reimbursement** row first, only when `reimbursementSources` is non-empty, drawn like the `CARD_CASHBACK_CHOICE` row with the grey ⇆ icon), `apps/web/src/features/transactions/TransactionCard.tsx:2049-2067` (tap → `mode: 'transfer'`, From = the Reimbursement source; one source → filled, several → open the From sheet at its Reimbursement group), `:653-668` and `PaymentSheet.tsx:246` (From list: a "Reimbursement" section of one row per source, after the accounts), `apps/web/src/features/cards/card-pay.ts:47` (card › Pay From includes the sources), `tx-form.ts:1155` (`formToPost` returns `{ kind: 'reimbursement', input }` when From is a source; Save calls `recordReimbursement`); edit path opens an existing reimbursement as this transfer.
- Test: e2e `apps/web/e2e/phone-reimbursement.spec.ts`

Copy: row and section title "Reimbursement"; a source row "Reimbursement · <workspace name>". No Workspace row and no Fees row on this form.

- [ ] **Step 1:** e2e: with one Business workspace, Income › Reimbursement → form is Transfer with From "Reimbursement · Business", To picks a bank, Save → Personal Cashflow list has no row; Business Overview shows Reimbursement node; card › Pay › From shows the Reimbursement section; edit reopens it; delete removes Paid back.
- [ ] **Step 2–4:** fail → implement → pass; screenshot and look.
- [ ] **Step 5:** Commit.

### Task 9: Financial health leaves out Business and Work

**Files:**
- Modify: `packages/db/src/repos/flows.ts:99-124` (`periodFlows` option `leaveOutBookKinds?: BookKind[]`, rejecting categories of those books via `categoryIdsOfBook` `books.ts:670`), `apps/web/src/features/networth/queries.ts:209-216` (pass `['business','work']`)
- Test: `packages/db/test/flows.test.ts`

- [ ] **Step 1:** Failing test: Personal salary 10.000.000 + Business expense 2.000.000 → health flows show no 2.000.000 spending.
- [ ] **Step 2–4:** fail → implement → pass.
- [ ] **Step 5:** Commit.

### Task 10: Version, full checks, builds

- [ ] Bump `apps/web/package.json` to `0.5.16`; `npm run typecheck`; `npm test -w @expanses/core && npm test -w @expanses/db && npm test -w @expanses/web`; e2e for touched specs plus `workspaces`, `phone-cashflow-overview`, `phone-cashflow-in-out`, `phone-transfer-fee` with `E2E_PORT=4517 E2E_RELAY_PORT=8917`. Revert e2e-rewritten mockup PNGs with `git checkout -- docs/mockups`.
- [ ] Whole-branch review, merge into main, push.
- [ ] iOS 228: `BRANCH=<sha> zsh ~/.appstoreconnect/scripts/build-ios-template.sh 228 0.5.16`.
- [ ] Mac 184: merge main into `feat/mac-catalyst` (brings 226, 227 and this), build and upload — the 0.5.16 gate needs the Mac on 0.5.16.

### Task 11: Personal / Family Overview gets an Earned · Passive column (owner "build", 2026-11-30; runs before Task 10)

**Spec:** `docs/mockups/2026-11-30-personal-flow-ideas.html` on `feat/budget-mockups`, option **P1** picked; **no** column names under the chart; **no** P3 (Family keeps one Salary). Names only, as today (no amounts, no %).

**Files:**
- Modify: `apps/web/src/features/transactions/money-flow.ts` (`overviewFlow` returns 4 columns: sources › income type › parts (+ Not spent / Savings / Investments / Rollover / Over / events as today) › categories), `apps/web/src/features/transactions/MoneyFlow.tsx` (`FlowChart` places bars with `layoutTreeSankey` from `tree-sankey.ts`: one scale, every column the same height, each bar level with where it comes from; names only)
- Test: `money-flow.test.ts` (extend), e2e `apps/web/e2e/phone-cashflow-overview.spec.ts` (update)

**Interfaces:**
- Produces: `FlowNodeKind` gains `'type'`; type nodes keyed `type:earned`, `type:passive`, `type:other`.

Rules:
- **Passive** = top-level income keys `income.investment`, `income.realized_gains`. **Earned** = `income.salary`, `income.bonus`, `income.freelance`, `income.affiliate`, `income.side_business`. **Other** = everything else (`income.cashback`, `income.gifts`, `income.other`, owner-made income categories). A type node appears only when its income > 0. Order: Earned, Passive, Other.
- Business and Work books keep their own Overview (Task 6); this task is for Personal, Family and shared books only.
- A column-1 node that does not come from income (Over / rollover, money from before) links straight from column 1 to column 3 beside the types, as today's chart joins it.

- [ ] **Step 1:** failing unit tests: Salary 20.000.000 + Freelance 3.000.000 + Investment income 600.000 + Gifts 200.000 → type nodes Earned 23.000.000, Passive 600.000, Other 200.000, in that order; no income of a type → no node; tree layout: a part's y ≥ the first y of the type feeding it.
- [ ] **Step 2–4:** fail → implement → `npm test -w @expanses/web -- money-flow` pass; e2e `phone-cashflow-overview` updated and passing; screenshot and look (labels apart, columns equal height).
- [ ] **Step 5:** Commit `Overview: Earned · Passive column, every column one height`.

### Task 12: Event page title never doubled (owner bug, 2026-11-30; runs before Task 10)

Owner screenshot: on an event page the CompactBar (small pinned bar) and the big PushedTitle row both show at once, page slightly pulled down (iOS bounce). Happens sometimes. Hypothesis: `useScrolledPast` (apps/web/src/ui/native/CompactBar.tsx:19) keeps a stale `past = true` when WebKit misses an IntersectionObserver callback during momentum/bounce back to the top.

**Files:** Modify `apps/web/src/ui/native/CompactBar.tsx` (`useScrolledPast`), `apps/web/src/ui/native/NavTitle.tsx` (`PushedTitle`, and any other title that renders `CompactBar` beside its own big row — grep `useScrolledPast`).
- [ ] 1. Re-check on scroll rest: on `scrollend` (with a `scroll` + 120 ms debounce fallback where `scrollend` is missing), measure the element with `getBoundingClientRect()` against the same line (`inset + BAR`, or the pinned rule) and set `past` from it.
- [ ] 2. Never both: while `past` is true, the big row is `visibility: hidden` (space kept, so nothing jumps); the CompactBar shows. Applies to every user of `useScrolledPast`.
- [ ] 3. e2e (phone project): event page with enough rows to scroll; scroll to 600, then jump to 0 and dispatch `scrollend`; assert exactly one visible title text and one visible ⚙ button. Unit test for the measuring helper (past / not past for given rects and inset).
- [ ] 4. Screenshot top and scrolled states; look. Commit `A page's title shows once: the pinned bar re-checks when scrolling stops, and the big row hides under it`.

### Task 13: Category remembered by note + card (owner "ok build", 2026-11-30; runs before Task 10)

Owner: bank SMS only says "GRAB* <code>"; Grab Car is paid with CC 1002, Grab Food with CC 1239 (points). Rule (one plain rule): **the newest past transaction with the same merchant key paid with the same account decides; if that account never had this key, today's note-only rule.**

**Files:** `packages/db/src/repos/entry.ts` (`guessCategoryFromHistory` :60-110, `capturedCategoryFromHistory` :122-163 — add optional `accountId?: string | null`), `packages/core/src/entry/quick-entry.ts` (`capturedCategory` :193-205 if the agreeing rule needs the account pass), callers that know the account: `packages/db/src/capture/ingest.ts` `remembered()` :178-184 / :299 (draft's chosen account), `packages/db/src/capture/reread.ts` :236-238, `apps/web/src/features/transactions/TransactionCard.tsx` :1313 (form's Paid with), `TransactionsTable.tsx` :108, `PasteListPage.tsx` :121, `use-one-line.tsx` :148/:156, review `features/review/queries.ts` :42.
- Same-account step: among matches (same key, same kind, same skips as today) whose money line is on `accountId`, the newest wins outright (no 3-agree rule for this step). No same-account match → the existing rule unchanged.
- [ ] Tests (db): history Grab→Transport on card A (older) and Grab→Food & beverage on card B (newer): capture on card A → Transport; on card B → Food & beverage; on card C (no Grab) → Food & beverage (newest overall, existing rule); Add-form guess with Paid with A → Transport. Existing entry/capture tests stay green.
- [ ] Commit `A remembered category looks at the card first: the same note on the same card decides`.

### Task 14: New Personal income names (owner "build", 2026-11-30; runs before Task 10)

**Spec:** `docs/mockups/2026-11-30-income-names.html` on `feat/budget-mockups` (all picked: 5c, 3a, 4b with Gifts & grants). Personal and Family (non-business) books only; the Business/Work income lists are untouched.

Final list, in this order: Salary & wages · Bonus & benefits · Investment income · Realized gains · Cashback & rewards · Gifts & grants · Freelance & consulting · Affiliate commission · Business earnings · Profit payout · Personal sales · Other income.

- Renames (keys unchanged, transactions stay): `income.salary` "Salary, wage, or pay" → **"Salary & wages"**; `income.gifts` "Gifts, awards, or grants" → **"Gifts & grants"**; `income.side_business` "Side business & selling" → **"Business earnings"**. Follow the existing rename pattern exactly: `FORMER_DEFAULT_NAMES` in `packages/core/src/categories/defaults.ts` gains the old names, and a new migration **`0144_income_names.sql`** renames a row still holding a former default name (a row the owner renamed keeps its own), like 0132/0133/0134/0139.
- New keyed defaults: `income.profit_payout` **"Profit payout"** (icon: shopping bag), `income.personal_sales` **"Personal sales"** (icon: tag). Added to existing books exactly the way d60fb905 added Freelance & consulting / Affiliate commission (`packages/db/src/repos/categories.ts`: own open books holding an open top-level Salary get them once under the book-derived id; same-name top-level income category gets keyed instead; placed after Business earnings, Other income stays last). Visuals/icon sections/palettes like d60fb905.
- Task 11 income types: `income.profit_payout` → **Earned**; `income.personal_sales` → **Other**.
- Grep the repo for the three old names (tests, e2e, tax report mapping, Mac code, seeds) and update.
- Tests: core defaults order; db: rename migration (untouched row renamed, owner-renamed row kept), new defaults added once on open, no duplicate on a second open, same-name keyed, shared-book sync like `test/sync/income-categories.test.ts`; money-flow type test for the two new keys.
- Commit `Income names: Salary & wages, Gifts & grants, Business earnings, plus Profit payout and Personal sales`.
