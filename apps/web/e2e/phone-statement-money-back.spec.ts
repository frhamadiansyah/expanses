import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { addForm, addTransaction, choosePayment, openAmount, saveButton } from './add-transaction';
import { cardPage, chooseCardPayFrom, openStatementPay } from './card-section';
import { localIsoDate } from './today';

/*
 * Money back ticked with purchases (owner, 5 Dec 2026): cashback still standing on the statement is ticked beside the
 * purchases, and Pay pays what is left of them less it. Saved, the purchases show paid and the cashback used. Invented
 * names and figures: last month's bill still owed, so this month's cashback is not spent on this statement's purchases.
 */
const now = new Date();
/** The 15th of last month: with a statement on the last day, always on the previous statement. */
const LAST_MONTH = localIsoDate(new Date(now.getFullYear(), now.getMonth() - 1, 15));
const line = (page: Page, what: string) => page.getByTestId('statement-line').filter({ hasText: what });

async function addCashback(page: Page, card: string, description: string, amount: string) {
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await openAmount(form);
  const keypad = page.getByTestId('keypad');
  for (const key of ['−', ...amount]) await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: /^Into/ }).click();
  await choosePayment(page, card, 'Into');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByTestId('category-card-cashback').click();
  await form.getByLabel('Remarks').fill(description);
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
}

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '5000000' });
  await openCard(page, { name: 'Kartu Contoh', last4: '4417', statementDay: '31', dueDay: '15' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Toko Lama Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '100000', date: LAST_MONTH, paidOff: false });
  await addTransaction(page, { description: 'Toko Satu Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '50000' });
  await addTransaction(page, { description: 'Toko Dua Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '30000' });
  await addCashback(page, 'Kartu Contoh', 'Cashback Contoh', '20000');
  await page.goto('/wallet');
  await page.getByRole('link', { name: /^Kartu Contoh/ }).first().click();
  await cardPage(page, 'Statement');
}

test('cashback ticked with two purchases pays their total less it, and shows used afterwards', async ({ page }) => {
  test.slow();
  await setUp(page);

  // Money back alone: nothing to pay, so no Pay.
  await page.getByLabel('Use Cashback Contoh', { exact: true }).check();
  const bar = page.getByTestId('statement-select-bar');
  await expect(bar).toContainText(/−Rp\s20\.000/);
  await expect(bar.getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);
  // Nor Paid off: money back is ticked to pay with, never marked settled from the bar.
  await expect(bar.getByRole('button', { name: 'Paid off', exact: true })).toHaveCount(0);

  await page.getByLabel('Pay Toko Satu Contoh', { exact: true }).check();
  await page.getByLabel('Pay Toko Dua Contoh', { exact: true }).check();
  await expect(bar).toContainText(/Rp\s60\.000/);
  const form = await openStatementPay(page);
  const paying = page.getByTestId('paying-purchases');
  await expect(paying).toContainText('Paying 2 purchases');
  // Its date under its words (owner, 7 Dec 2026), then the minus figure.
  await expect(paying).toContainText(/Cashback Contoh\s*(\d{1,2} \w{3})?\s*−Rp\s20\.000/);
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await expect(amount).toHaveText(/^60\.000$/);
  // It can be typed over (owner, 7 Dec 2026): the money back is taken off first (pay-several-amount spec).
  await expect(amount).toBeEnabled();
  await chooseCardPayFrom(form, 'Bank Contoh');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/\/cards\/[^/]+\/statement$/);

  await expect(page.getByRole('button', { name: /^Toko Satu Contoh, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Toko Dua Contoh, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Cashback Contoh, Used with the \d+ \w+ payment$/ })).toBeVisible();
  // Used, it cannot be ticked again.
  await expect(page.getByLabel('Use Cashback Contoh', { exact: true })).toHaveCount(0);
  await expect(line(page, 'Toko Satu Contoh')).not.toContainText(' left');
});
