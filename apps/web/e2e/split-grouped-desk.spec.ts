import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm, choosePayment, fillAmount, openAmount, saveButton } from './add-transaction';
import { openCashflowRow, receiptPeek } from './receipt-peek';
import { addPart, donePart, fillPart, openPart, openSplit, pickPartCategory, splitSheet } from './split-row';

/*
 * Split amounts grouped on the Mac (owner, 3 Dec 2026), as phone-split-grouped checks the phone: the part carried over
 * from the card, a typed one, the worked-out Rest, and each again once the purchase is saved and opened from Cashflow's
 * peek. Invented figures: Rp 1.250.000 at Toko Rimba on a bank account.
 *
 * SPLIT_GROUPED_SHOT / SPLIT_REOPENED_SHOT=<file.png> save the Split sheet as typed and as reopened.
 */

/** Part `part`'s Amount field on its own sheet: its value, the sheet shut again. */
async function partField(page: Page, part: number): Promise<string> {
  const sheet = await openPart(page, part);
  const value = await sheet.getByLabel('Amount', { exact: true }).inputValue();
  await donePart(page);
  return value;
}

test('the Mac: split amounts are grouped — the first part, a typed part, the Rest, and all of them reopened', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Teduh Harian' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Bank Teduh Harian');
  await openAmount(form);
  await fillAmount(page, form, '1250000');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Toko Rimba');
  const more = form.getByRole('button', { name: 'Add more details' });
  if ((await more.count()) > 0) await more.click();

  await openSplit(page);
  const split = splitSheet(page);
  const parts = split.getByTestId('split-row');
  await addPart(page);
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toContainText('1.250.000');
  expect(await partField(page, 1)).toBe('1.250.000');

  await fillPart(page, 1, '400000');
  expect(await partField(page, 1)).toBe('400.000');
  await expect(parts.nth(1)).toContainText('850.000');
  expect(await partField(page, 2)).toBe('850.000');
  await pickPartCategory(page, 2, 'Household');
  if (process.env.SPLIT_GROUPED_SHOT) await page.screenshot({ path: process.env.SPLIT_GROUPED_SHOT });
  await split.getByRole('button', { name: 'Close' }).click();

  await expect(form.getByTestId('split-part-amount').nth(0)).toHaveText('400.000');
  await expect(form.getByTestId('split-part-amount').nth(1)).toHaveText('850.000');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // The Mac opens a row as its side peek, and the peek's Edit the edit screen.
  await page.goto('/transactions');
  await openCashflowRow(page.getByTestId('transaction-row').filter({ hasText: 'Toko Rimba' }).first());
  const peek = receiptPeek(page);
  await expect(peek.getByTestId('peek-title')).toBeVisible();
  await peek.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+\/edit/);
  const edit = page.getByRole('form', { name: 'Edit a transaction' }).or(page.getByRole('dialog', { name: 'Edit transaction' }));
  await expect(edit.getByTestId('split-part-amount')).toHaveText(['850.000', '400.000']);
  await openSplit(page);
  await expect(parts.filter({ hasText: 'Groceries' })).toContainText('400.000');
  await expect(parts.filter({ hasText: 'Household' })).toContainText('850.000');
  const order = (await parts.allTextContents()).map((text) => (text.includes('Groceries') ? '400.000' : '850.000'));
  for (const [i, figure] of order.entries()) expect(await partField(page, i + 1)).toBe(figure);
  if (process.env.SPLIT_REOPENED_SHOT) await page.screenshot({ path: process.env.SPLIT_REOPENED_SHOT });
});
