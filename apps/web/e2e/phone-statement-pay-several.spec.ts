import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { addTransaction, retypeAmount, saveButton } from './add-transaction';
import { cardPage, chooseCardPayFrom, openStatementPay, paidTick } from './card-section';

/*
 * Pay several purchases, own amount (owner, 7 Dec 2026, option A): three purchases ticked on the statement, Pay lets the
 * amount be typed. Less pays them top down: the first paid, the second paid in part, the third not paid — each row says
 * so under its date, and a line under the list says what is left to pay. The statement afterwards: ✓, the half ring
 * with what is left, and an open one. The mockup's invented shops and figures.
 * With PAY_SEVERAL_SHOTS set to a folder, the Pay screen and the statement after are saved there.
 */
const SHOTS = process.env.PAY_SEVERAL_SHOTS;
const line = (page: Page, what: string) => page.getByTestId('statement-line').filter({ hasText: what });
const SHOPS = ['Toko Sepatu Contoh', 'Kedai Kopi Contoh', 'Apotek Contoh'] as const;

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '20000000' });
  // The 31st is each month's last day: today is always on the open statement.
  await openCard(page, { name: 'Kartu Contoh', last4: '4417', statementDay: '31', dueDay: '15' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Toko Sepatu Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '450000' });
  await addTransaction(page, { description: 'Kedai Kopi Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '85000' });
  await addTransaction(page, { description: 'Apotek Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '215000' });
  await page.goto('/wallet');
  await page.getByRole('link', { name: /^Kartu Contoh/ }).first().click();
  await cardPage(page, 'Statement');
}

test('several purchases paid with less: top down, the one where the money runs out paid in part', async ({ page }) => {
  test.slow();
  await setUp(page);
  for (const shop of SHOPS) await page.getByLabel(`Pay ${shop}`, { exact: true }).check();
  const form = await openStatementPay(page);
  const paying = page.getByTestId('paying-purchases');
  await expect(paying).toContainText('Paying 3 purchases');
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await expect(amount).toHaveText(/^750\.000$/);
  await expect(amount).toBeEnabled();
  await expect(page.getByTestId('paying-note')).toHaveCount(0);

  // The rows are in the statement's order; which one each id is follows from their words.
  await retypeAmount(page, form, '500000');
  const row = (shop: string) => paying.getByText(shop, { exact: true }).locator('xpath=..');
  await expect(row('Toko Sepatu Contoh')).toContainText(/· paid$/);
  await expect(row('Kedai Kopi Contoh')).toContainText(/· Rp\s35\.000 left$/);
  await expect(row('Apotek Contoh')).toContainText(/· not paid$/);
  await expect(page.getByTestId('paying-note')).toHaveText(/^Rp\s250\.000 left to pay$/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pay-several-less.png` });

  await chooseCardPayFrom(form, 'Bank Contoh');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/\/cards\/[^/]+\/statement$/);

  await expect(page.getByRole('button', { name: /^Toko Sepatu Contoh, Paid \d+ \w+$/ })).toBeVisible();
  const kopi = line(page, 'Kedai Kopi Contoh');
  await expect(kopi).toContainText(/Rp\s35\.000 left/);
  await expect(kopi.getByTestId('statement-part-paid')).toBeVisible();
  await expect(paidTick(kopi)).toHaveCount(0);
  const apotek = line(page, 'Apotek Contoh');
  await expect(apotek).not.toContainText(' left');
  await expect(paidTick(apotek)).toHaveCount(0);
  await expect(page.getByTestId('statement-group')).toContainText(/1 of 3 paid/i);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/statement-after-several.png` });
});

test('several purchases paid with more: all paid, the line says where the extra goes', async ({ page }) => {
  test.slow();
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '20000000' });
  await openCard(page, { name: 'Kartu Contoh', last4: '4417', statementDay: '31', dueDay: '15' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '100000' });
  await addTransaction(page, { description: 'Toko Sepatu Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '450000' });
  await addTransaction(page, { description: 'Kedai Kopi Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '85000' });
  await page.goto('/wallet');
  await page.getByRole('link', { name: /^Kartu Contoh/ }).first().click();
  await cardPage(page, 'Statement');

  await page.getByLabel('Pay Toko Sepatu Contoh', { exact: true }).check();
  await page.getByLabel('Pay Kedai Kopi Contoh', { exact: true }).check();
  const form = await openStatementPay(page);
  await retypeAmount(page, form, '585000');
  await expect(page.getByTestId('paying-note')).toHaveText(/^Rp\s50\.000 extra goes to the card’s other purchases$/);
  // More than the total: no row says anything but its date.
  await expect(page.getByTestId('paying-purchases')).not.toContainText('paid');
  await chooseCardPayFrom(form, 'Bank Contoh');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  await expect(page.getByRole('button', { name: /^Toko Sepatu Contoh, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Kedai Kopi Contoh, Paid \d+ \w+$/ })).toBeVisible();
  await expect(line(page, 'Warung Contoh')).toContainText(/Rp\s50\.000 left/);
});
