# Keypad K5b: build report (2 Dec 2026)

Branch `feat/keypad-k5b` (worktree `.worktrees/keypad-k5b`), from main 3a63e7dd. Not merged, not pushed.
Mockup: `.worktrees/budget-mockups/docs/mockups/2026-12-02-amount-keypad-k5b.html` (K5b, P1, S3, T1c).

## Status: DONE_WITH_CONCERNS

Everything in the brief is built and tested. The concerns are listed at the end: the space left on a real iPhone,
the bigger face change, and the e2e failures that also fail on main.

## Commits

- 3ad27927 `%` in the sum evaluator, the iPhone calculator's way: 200.000 − 10% is 180.000
- a5a2914e Keypad K5b: the iPhone calculator's keys, order and colours, on the page's background
- cfac22e2 Phone specs for K5b: `=` in place of DONE, C in place of the row's ✕, a new keypad spec
- cac38adf Phone specs retype a figure through the keypad's C (`retypeAmount`); the row's face keeps the thousands of text that came in grouped
- (this commit) the report and the built screenshots

## What was built

1. **Layout** (`Keypad.tsx`): `⌫ C % ÷ / 7 8 9 × / 4 5 6 − / 1 2 3 + / [bottom-left] 0 , =`.
   - Keys are bars 62px tall with fully rounded ends.
   - The grid is `repeat(4, minmax(0, 82px))`, with gaps of 10px across and 9px down, centred. It shrinks on a narrower phone.
   - The dock has 8px of padding on top and `max(8px, safe-area)` at the bottom. The ⌫ glyph is lucide `Delete`.
2. **No header**: the label, the currency text and the ✕ close button are gone, and so is the `label` prop.
   - The ways out are `=`, Escape, tapping the page behind, and tapping the row again.
   - Where a row has two figures, the field being typed is already marked in the form itself: it has the cursor, and the other figure fades to 45%. This was checked, and the specs now assert the cursor sits inside the right button.
3. **Background**: `--ph-ground` (#f2f2f7 by day, #000 at night), with no top border.
4. **Colours**: new tokens in `tokens.css`, in both the light and the dark block: `--ph-key[-ink]`, `--ph-key-fn[-ink]`, `--ph-key-op[-ink]`, with the brief's values.
   - A pressed key gets `brightness(0.85)`.
   - A disabled key gets `opacity: .35`.
   - The colours are asserted in e2e by day and by night.
5. **`=`** calls `keypadAction('=')`, which calls `amountAfterDone`. It was not re-implemented. There is still no Save key.
6. **`%` (P1)** in core `combine` (`packages/core/src/money/keypad.ts`), so the Mac/desktop field gets it too.
   - The rules: `a ± b%` is a ± (everything before)·b/100; `a × b%` is a·b/100; `a ÷ b%` is a ÷ (b/100); a lone `b%` is b/100 of one unit.
   - The whole expression is now worked out exactly, in BigInt ratios, and rounded once, half away from zero. Before, ÷ used floats.
   - The figure before `%` is read as a rate: `,` or `.` is its decimal mark.
   - The desktop field (`grouped-field.ts`, core `groupTypedSum`) now keeps a `%` typed at the end of a figure, so a `%` typed on the Mac works the same way.
7. **Bottom-left key**: the caller says which key it is, through `bottom: KeypadBottom` (`'sign' | 'sign-off' | 'zeros'`), decided by the tested `keypadBottom(mode, refund)`.
   - On Expense it is +/−. It toggles the refund minus (`−` in front, or off again), and only when `refund` allows it. Otherwise it is drawn disabled and does nothing.
   - On Income, Transfer and trades it is `000` when `currencyInfo(c).exponent === 0`, and `00` otherwise.
   - It is passed explicitly by every caller:
     - AmountRow passes `keypadBottom(draft.mode, fieldRefund)`.
     - FeeRow and FigureRow pass `'zeros'`.
     - One line passes `keypadBottom('expense', false)`, which gives +/− disabled.
8. **`,`** always sits in its slot. It is disabled where the old dock offered no comma, and `keypadAction` also ignores it there.
9. **The ✕ on the Amount row is removed on the phone only** (`!phone &&`). The desktop field keeps its ✕.
10. **`keypadAction` / `keypadPress`** remain the one tested decision for every key. They now cover `%`, `±`, `000`/`00` and `=`.
    - `%` goes only after a digit, and only once.
    - After a `%`, digits and the comma are ignored until an operator is typed. ⌫ removes the `%`.
11. **Doc comments** are updated: `KEYPAD_LAYOUT` (7 8 9 on top, owner 2 Dec 2026), Keypad.tsx, and the DONE→= wording in tx-form and AmountRow.

API change: `KEYPAD_KEYS` is replaced by `KEYPAD_LAYOUT`. `keypadKeys(currency, bottom, fractional?)` now returns `{ key, label, off }[]`. `KeypadKey` has `=` and `±` in place of `DONE`. The key's accessible name is the text on the key (`+/−` for `±`).

## Rulings I made

- **The face groups a sum as it is typed.** The mockup and the brief both show "200.000 − 10%" and "100.000 + 25.000", so the phone's Amount row now draws an unsettled figure or sum with each figure grouped and spaces around the operators. It is still never worked out before `=`.
  - Before this, it showed the raw `120000+35000`. The unit test and the e2e expectation for that were updated.
  - A refund typed with +/− now reads "−450.000" before `=`, as in the mockup.
  - Text that arrives already grouped ("500.000") keeps its thousands. A figure that `=` wrote back ("12.50") shows as "12,50".
- **The ✕ also goes on FigureRow (trade forms) on the phone.** That row is documented as "drawn exactly as Expense's amount row", and its keypad has C. The desktop keeps the ✕. Say if it should stay on trades.
- **Charged-in field**: its +/− uses the refund rule the field already had (`!second && refund`). It is live only once the amount itself is a refund, and toggles the charged figure's minus.
- **One line** types an expense and allows no refund, so its +/− is drawn disabled, and the comma is disabled for rupiah. The old 00 key is gone there.
- **Rounding of `%`**: it follows the existing rules exactly.
  - With no cents typed, the result is rounded to the nearest unit, half away from zero, like `100÷3`. For example, 12.345 − 10% gives 11.111, and 1.006 − 10% gives 905, even on an expense.
  - When a typed figure has cents on the one field that takes cents, the result is exact to the hundredth and rounded up or down by direction. For example, 12.500,30 + 10% gives 13.751 up and 13.750 down.
- **The `−` key typed first still makes a refund**, as before, so the older specs that type `−` first still pass.
- **Escape replaces the dock's ✕** in specs that used "Close keypad".

## Tests

- **Unit**: web 375 files / 3992 tests pass; core 167 / 2371 pass. Core typecheck shows only the 2 known errors in test files; web typecheck is clean.
  - New tests in core cover each `%` case, IDR and USD, a fraction to round, the cents rule, a refund, and percentages that cannot be read.
  - New web tests cover the key order, `keypadBottom`, the disabled comma, `%` typing, the +/− toggle, `=` with `%`, the face grouping, and a desktop typed `%`.
- **E2E (phone, 1 worker, ports 5293/8893)**: 33 keypad-related specs, 123 tests.
  - 107 passed first time, and 3 more passed on retry (flaky).
  - Then 5 failed because of this change, and were fixed: specs that clicked the phone's "Clear amount" (now `retypeAmount`), and phone-monthly-plans ("500.000" was drawn as "500,000"). The rerun of those plus the K5b, past-card and card-pay specs gave 18 passed.
  - **9 still fail, and all 9 fail identically on main 3a63e7dd.** I checked them in a temporary detached checkout of main, now removed:
    - phone-add-transaction "New account … pocket's currencies" and "Add credit card … last 4 digits" (Billing date)
    - phone-cashflow-in-out
    - phone-duplicate
    - phone-review-foreign:40
    - phone-rupiah-decimals "a split takes whole rupiah only" (expects 5.000.050; main gives 50.000,50)
    - phone-statement-paid-look ("3 of 5 paid"; gives 3 of 6)
    - phone-transaction-gestures:163
    - phone-transfer-fee:29 (Tabungan B Rp 0)
- **New spec** `apps/web/e2e/phone-keypad-k5b.spec.ts` (6 tests) passes. It covers:
  - the key order;
  - no ✕ on the dock or the row;
  - the Date row clear of the dock at 390×844;
  - `=` closing on a sum;
  - 200.000 − 10% saved as 180.000;
  - +/− making a refund ("Into") and toggling back;
  - Income showing 000 for IDR, then 00 and a live comma for USD;
  - the colours by day and by night.

## Screenshots (looked at; they match the mockup)

`docs/mockups/2026-12-02-amount-keypad-k5b-built/`:

- `k5b-light-open.png`
- `k5b-light-mid-sum.png`
- `k5b-light-percent.png`
- `k5b-light-refund.png`
- `k5b-light-income-000.png`
- `k5b-dark-open.png`
- `k5b-dark-mid-sum.png`

To take them again: `E2E_K5B_SHOTS=1` with the new spec.

## Concerns

1. **Fit on a real iPhone is tight.** In the 390×844 test, which has no safe areas, the Date row ends about 75px above the dock (408 against 483). On a device, the top inset (about 47–59px) and the bottom inset (34px instead of 8px) together take most of that margin. The estimate is that it still fits, by only a few px on taller-notch models. Check on TestFlight.
   - The browser's own "Install Expanses" / "Not backed up" notices push the form under the dock, but they don't appear in the iOS app. The spec dismisses them.
2. **The face now groups sums.** This was a reading of the mockup and the brief; if the owner wanted the raw text, revert `sumFace` in tx-form.ts.
3. **Desktop `%` typing in a rupiah field**: a dot typed there is still dropped, as with any rupiah figure, so a decimal percentage needs a comma there ("2,5%").
4. **No migration or data change.** The desktop field's behaviour is unchanged apart from accepting `%`.
5. **Not done**: the chromium (desktop) e2e was not run. The desktop change is covered by unit tests only (`grouped-field.test.ts`, the core evaluator).
6. **Review**: no separate code review was run on this branch.
