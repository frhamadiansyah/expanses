import { showBalance, walletCard } from './accounts';
import { openCashflowRow } from './receipt-peek';
import { pickView } from './wallet';
import { expect, test } from '@playwright/test';
import { editGoal, expectArchiveNote } from './goals';
import { addGoal, addMoneyAccount, addSetAsideRow, goalCard, jeniusWithTwoGoals, openAccountPage, openExpense, openGoalHistory, setAside, setAsideBar, transferOutBorrowingFromUmrah, typeAmount } from './set-aside';
import { macV2 } from './mac-detail';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('an expense within what is free says nothing; one rupiah more asks', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '5000000');
  await expect(form.getByText(/more than is free/)).toHaveCount(0);
  const input = form.getByLabel('Amount', { exact: true });
  await input.click();
  await input.press('End');
  await input.press('Backspace');
  await input.pressSequentially('1');
  await input.press('Tab');
  // 5.000.001: over by Rp 1. formatMinor puts a non-breaking space after "Rp", so match it as any one character.
  await expect(form.getByText(/Rp.1 more than is free/i)).toBeVisible();
});

test('the laptop: pick a goal, say it is borrowing, and the goal and the account both say so', async ({ page }) => {
  // Reads Wallet's Balance box, a v2 part of Mac Wallet.
  await macV2(page);
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '6800000');
  await expect(form.getByText(/1\.800\.000 more than is free/)).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'Take from Emergency fund' }).click();
  await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'No — borrowing from it' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').pressSequentially('Laptop');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);

  await page.goto('/goals');
  const ef = await goalCard(page, 'Emergency fund');
  // The borrow shares the shortfall onto the goal it was taken from: covered 28.200.000, short 1.800.000 — and
  // Umrah, ranked below it, untouched (a rank-order share-out would have put the shortfall on Umrah).
  // In the bar, the shortfall: red, its key line naming the account (owner, 28 Nov 2026: no "Short by" words).
  await expect(ef.getByTestId('goal-missing')).toContainText(/Not in Jenius yet\s*Rp.1\.800\.000/);
  await expect(ef.getByTestId('goal-card').getByText(/Short by/)).toHaveCount(0);
  await expect(ef.getByText(/28\.200\.000/).first()).toBeVisible();
  // The fund's target has grown past the 30.000.000 set aside (a holiday goal grows 3% a year), so it was never whole:
  // it must not claim it "stood whole" before the laptop. The next test borrows from a goal that was.
  await expect(ef.getByText(/Fully funded/)).toHaveCount(0);
  await expect(ef.getByText(/went to/)).toHaveCount(0);
  // The Funded-by row names the account and its figure, with no words about the shortfall.
  await expect(ef.getByTestId('goal-link').filter({ hasText: 'Jenius' })).not.toContainText(/short/i);
  // And the history keeps the borrow, signed, with what it was for.
  await openGoalHistory(page);
  const borrowed = page.getByTestId('goal-history').filter({ hasText: 'Borrowed' });
  await expect(borrowed).toHaveCount(1);
  await expect(borrowed).toContainText(/Laptop/);
  await expect(borrowed).toContainText(/-Rp.1\.800\.000/);

  const umrah = await goalCard(page, 'Umrah 2027');
  await expect(umrah.getByText(/short by/i)).toHaveCount(0);
  await expect(umrah.getByText(/7\.500\.000/).first()).toBeVisible();
  await expect(umrah.getByText(/went to/)).toHaveCount(0);

  await openAccountPage(page, 'Jenius');
  // The bank's figure leads, and is the bank's: 42.500.000 − 6.800.000.
  await showBalance(page);
  await expect(page.getByText(/35\.700\.000/).first()).toBeVisible();
  // Under it, the split: 37.500.000 still set aside, so free is 35.700.000 − 37.500.000 = −1.800.000, in alarm.
  await expect(page.getByText(/^Rp.37\.500\.000$/).first()).toBeVisible();
  const free = page.getByText(/^-Rp.1\.800\.000$/);
  await expect(free).toBeVisible();
  await expect(free.locator('..')).toHaveClass(/ph-alarm-tone/);
  // The shortfall sits on the goal that lent, not on Umrah below it.
  await expect(page.getByRole('link', { name: /^Emergency fund.*Short by Rp.1\.800\.000.*30\.000\.000/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Umrah 2027.*Covered.*7\.500\.000/ })).toBeVisible();
  // And the list now says so in the account's own terms: the tile is what is left to spend once the goals have had
  // their share, and the working under it names the goal money rather than dropping it silently.
  await page.goto('/wallet');
  // The card's face is what is free on it, as Spending money counts it (owner, 22 Nov 2026): 35.700.000 less the
  // 37.500.000 set aside, below nothing. The full balance and the split stay on its page.
  await expect(walletCard(page, 'Jenius')).toHaveAccessibleName(/^Jenius, -Rp.1\.800\.000$/);
  await pickView(page, 'Grid');
  await expect(page.getByTestId('wallet-balance')).toContainText('Balance');
  // The tile's first line is what the rows below already show: money that can be moved, less what goals claimed it.
  // Nothing under it says so in words any more — the account's own page takes a promise apart goal by goal — and the
  // line carries no caption either: an estimate says so with the kit's ≈ on the figure itself.
  await expect(page.getByText('Spending money', { exact: true })).toBeVisible();
  await expect(page.getByText('free of what goals claimed')).toHaveCount(0);
});

test('Umrah tickets from the Umrah fund: the goal is done, not short', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '7500000');
  await form.getByRole('button', { name: 'Take from Umrah 2027' }).click();
  await form.getByRole('button', { name: 'Yes — this is what I saved for' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').pressSequentially('Umrah tickets');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  // Saved, not merely pressed: navigating before the card closes loses the save.
  await expect(form).toHaveCount(0);

  await page.goto('/goals');
  const umrah = await goalCard(page, 'Umrah 2027');
  // Spent, not broken: the whole promise came out, its stage is paid, and nothing reads short.
  // One payment, so no Stages group: its paid mark is behind the ⋯, offered back as Mark not paid.
  await umrah.getByRole('button', { name: 'More', exact: true }).first().click();
  await expect(umrah.getByRole('menuitem', { name: 'Mark not paid' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(umrah.getByText(/Nothing yet/)).toBeVisible();
  await expect(umrah.getByText(/short by/i)).toHaveCount(0);
  // Done — and Archive's line says what archiving now does.
  await expect(umrah.getByText('Done', { exact: true })).toBeVisible();
  await expectArchiveNote(umrah, true);
  await openGoalHistory(page);
  const spent = page.getByTestId('goal-history').filter({ hasText: 'Spent' });
  await expect(spent).toContainText(/Umrah tickets/);
  await expect(spent).toContainText(/-Rp.7\.500\.000/);
  // The Emergency fund was not asked for a rupiah: 5.000.000 free + 2.500.000 of Umrah's = 7.500.000 — and it was
  // spent from nothing, so it stays open.
  const ef = await goalCard(page, 'Emergency fund');
  await expect(ef.getByText(/30\.000\.000/).first()).toBeVisible();
  await expect(ef.getByText(/short by/i)).toHaveCount(0);
  await expect(ef.getByText('Done', { exact: true })).toHaveCount(0);
  await expectArchiveNote(ef, false);
});

test('deleting the purchase gives the promise back', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '7500000');
  await form.getByRole('button', { name: 'Take from Umrah 2027' }).click();
  await form.getByRole('button', { name: 'Yes — this is what I saved for' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  await page.goto('/transactions');
  // Rows are <li data-testid="transaction-row">, not ARIA rows; the two taps are TwoTapDelete's own names
  // (the armed one has a lower-case "d"), the pattern card-statements.spec.ts already uses.
  // On a wide screen a row opens from its open icon (owner 2026-12-04); a phone's row is a tap.
  const bought = page.locator('li', { hasText: /7\.500\.000/ }).first();
  if ((page.viewportSize()?.width ?? 0) >= 768) await openCashflowRow(bought);
  else await bought.click();
  await page.getByRole('button', { name: 'Delete this transaction' }).click();
  await page.getByRole('button', { name: 'Click again to delete' }).click();
  await expect(page.getByRole('button', { name: 'Click again to delete' })).toHaveCount(0);
  await page.goto('/goals');
  const umrah = await goalCard(page, 'Umrah 2027');
  await expect(umrah.getByText('Done', { exact: true })).toHaveCount(0);
  await expectArchiveNote(umrah, false);
  // The promise came back whole: the figure, not only the missing label.
  await expect(umrah.getByText(/7\.500\.000/).first()).toBeVisible();
});

test('an account that promised more than it holds shows it on its page, and Net worth names it once', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  await transferOutBorrowingFromUmrah(page);

  await openAccountPage(page, 'Jenius');
  // No words outside the boxes (owner, 27 Nov 2026): the missing money is the share bar's red Short part.
  await expect(page.getByText('More is promised than this account holds.', { exact: false })).toHaveCount(0);
  await expect(page.getByText(/^Short \d+%$/)).toBeVisible();
  // 21.000.000 held − 37.500.000 promised, signed and in alarm.
  const free = page.getByText(/^-Rp.16\.500\.000$/);
  await expect(free).toBeVisible();
  await expect(free.locator('..')).toHaveClass(/ph-alarm-tone/);
  // Umrah borrowed 16.500.000 but can be short no more than its own 7.500.000; the other 9.000.000 is the fund's.
  // (Capping each goal at the balance on its own would leave Umrah's 7.500.000 covered.)
  await expect(page.getByRole('link', { name: /^Umrah 2027.*Short by Rp.7\.500\.000/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Emergency fund.*Short by Rp.9\.000\.000/ })).toBeVisible();

  /*
   * What waits is a screen of its own since the net-worth pages were merged: the sheet's own rows are lines to be
   * read, not doors, so the account that is short is named on the screen that says what to deal with — and its
   * action is the way back to the account itself.
   */
  await page.goto('/net-worth/attention');
  const jeniusRows = page.getByRole('link', { name: /Jenius/ });
  await expect(jeniusRows).toHaveCount(1);
  await expect(jeniusRows).toHaveAccessibleName(/^Jenius: Rp.37\.500\.000 reserved, Rp.21\.000\.000 here/);
  await jeniusRows.click();
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/]+$/);
  await expect(page.getByText(/^Short \d+%$/)).toBeVisible();

  // Already short, so a small expense asks nothing: the account's own state says it, not every transaction.
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '100000');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await expect(form.getByText(/more than is free/)).toHaveCount(0);
  await expect(form.getByRole('button', { name: /^Take from/ })).toHaveCount(0);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);

  // The extra 100.000 is not a borrow, so it lands by rank, lowest priority first — but Umrah is already short all
  // it promised, so it can only go to the Emergency fund: 9.100.000, and free now −16.600.000.
  await openAccountPage(page, 'Jenius');
  await expect(page.getByText(/^-Rp.16\.600\.000$/)).toBeVisible();
  await expect(page.getByRole('link', { name: /^Umrah 2027.*Short by Rp.7\.500\.000/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Emergency fund.*Short by Rp.9\.100\.000/ })).toBeVisible();
});

test('the goal form offers the most a row can hold, and a bigger figure turns warn and holds Save until the bar puts in the most', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  await page.goto('/goals');
  const umrah = await goalCard(page, 'Umrah 2027');
  await editGoal(umrah);
  await addSetAsideRow(page, 'Jenius');
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  const box = sheet.getByLabel('Jenius', { exact: true });
  // Jenius is in the goal: its 7.500.000 reads in ink. 5.000.000 free on Jenius plus Umrah's own 7.500.000 there,
  // which the save replaces: 12.500.000 the most possible, and Rp 0 takes it back.
  await expect(box).toHaveValue('7.500.000');
  const bar = setAsideBar(page);
  await expect(bar.getByRole('option', { name: /^Most possible, Rp.12\.500\.000$/ })).toBeVisible();
  await expect(bar.getByRole('option', { name: 'Take back' })).toBeVisible();
  await box.clear();
  await box.pressSequentially('12500001');
  await expect(box).toHaveValue('12.500.001');
  await expect(sheet.getByTestId('set-aside-row').filter({ hasText: 'Jenius' })).toHaveAttribute('data-over', 'true');
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeDisabled();
  await expect(bar.getByRole('option')).toHaveCount(1);
  await bar.getByRole('option', { name: /^Use the Rp.12\.500\.000 free$/ }).click();
  await expect(box).toHaveValue('12.500.000');
  await expect(box).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeEnabled();
});

test('a goal that was whole says when it stood whole and where the money went', async ({ page }) => {
  // 9.000.000 set aside against a 7.500.000 goal (a little more with growth): whole. Jenius holds 42.500.000, so
  // 33.500.000 is free and a 38.000.000 laptop is 4.500.000 over.
  await addMoneyAccount(page, 'Jenius', 'savings', '42500000');
  await addGoal(page, 'Umrah 2027', '7500000');
  await setAside(page, 'Umrah 2027', 'Jenius (IDR)', '9000000');
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '38000000');
  await expect(form.getByText(/4\.500\.000 more than is free/)).toBeVisible();
  await form.getByRole('button', { name: 'Take from Umrah 2027' }).click();
  await form.getByRole('button', { name: 'No — borrowing from it' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').pressSequentially('Laptop');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);

  await page.goto('/goals');
  const umrah = await goalCard(page, 'Umrah 2027');
  await expect(umrah.getByTestId('goal-missing')).toContainText(/Rp.4\.500\.000/);
  // Its start is the day it became whole when the records say so, else "until" (ruling Q4); either way it ends today.
  await expect(umrah.getByText(/^Fully funded (on \d+ \w+|until \d+ \w+|\d+ \w+ – \d+ \w+)$/)).toBeVisible();
  // The borrow is the part over what was free, 4.500.000 — not the whole 38.000.000 payment.
  await expect(umrah.getByText(/^Rp.4\.500\.000 went to Laptop\. Put it back and the fund is complete again\.$/)).toBeVisible();
  // The Funded-by row has no words about it (owner, 28 Nov 2026): the red key line above names the account.
  await expect(umrah.getByTestId('goal-missing')).toContainText('Not in Jenius yet');
  // A borrow is not a spend: still open.
  await expect(umrah.getByText('Done', { exact: true })).toHaveCount(0);
});

test('the goal form\'s free figure reads today\'s balance, as the question does: money dated next month is not free yet', async ({ page }) => {
  // Nothing is promised on BCA, so the hint falls back to the balance — today's, not one counting a future entry.
  await addMoneyAccount(page, 'BCA', 'savings', '10000000');
  await addGoal(page, 'Umrah 2027', '7500000');
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = page.getByRole('dialog', { name: 'Add a transaction' });
  await form.getByRole('radio', { name: 'Income' }).click();
  await typeAmount(page, form, '5000000');
  await form.getByRole('button', { name: /^Deposit method/ }).click();
  await page.getByRole('dialog', { name: 'Deposit method' }).getByRole('button', { name: 'BCA', exact: true }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Salary & wages', exact: true }).click();
  await form.getByLabel('Remarks').pressSequentially('Bonus');
  const next = new Date();
  next.setMonth(next.getMonth() + 1);
  await form.getByLabel('Date').fill(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-15`);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);

  await page.goto('/goals');
  const umrah = await goalCard(page, 'Umrah 2027');
  await editGoal(umrah);
  await page.getByRole('button', { name: /^Funding/ }).click();
  await page.getByRole('dialog', { name: 'Funding' }).getByTestId('funding-reserve-row').click();
  // BCA holds nothing for the goal, so its line shows what it has free in grey: today's balance, as the question reads it.
  const bca = page.getByRole('dialog', { name: 'Reserve', exact: true }).getByLabel('BCA', { exact: true });
  await expect(bca).toHaveAttribute('placeholder', /^Rp.10\.000\.000$/);
  await expect(bca).toHaveValue('');
});
