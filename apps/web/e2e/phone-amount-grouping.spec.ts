import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard, showBalance, walletCard } from './accounts';
import { addTransaction, choosePayment, fillAmount, openAmount, saveButton } from './add-transaction';
import { cardPage, saveCardTerms, setUpRewardsByHand } from './card-section';
import { at, automate, openDeposit, setUp, typeInto } from './deposit-maturity';
import { openDrawers } from './drawers';
import { currencyRow, setCurrency } from './currency-field';
import { mockRates } from './pockets';
import { corner, newEvent, openTrip, sharedCard, spendingRow } from './shared-events';

/*
 * A figure typed on a phone reads grouped as it goes — "5000000" is 5.000.000 — wherever it is typed into a field
 * rather than the keypad, and the figure saved is exactly the one typed (owner, 1 Dec 2026). A sample of the fields:
 * an amount, a debt, a deposit's figure, a share of a split, a count of points and an exchange rate. Invented names.
 */

const SHOTS = process.env.E2E_SHOTS;

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** Types into a field one key at a time, as a thumb does, and expects the grouped face. */
async function typeGrouped(field: ReturnType<Page['getByLabel']>, keys: string, face: string) {
  await field.click();
  await field.pressSequentially(keys, { delay: 20 });
  await expect(field).toHaveValue(face);
}

test('Adjust balance: Actual groups as it is typed, and the balance is the figure typed', async ({ page }) => {
  await openAccount(page, { subtype: 'cash', name: 'Dompet kecil', balance: '932500' });
  await walletCard(page, 'Dompet kecil').tap();
  await page.getByRole('button', { name: 'Adjust', exact: true }).tap();
  const sheet = page.getByRole('dialog', { name: 'Adjust balance' });
  await typeGrouped(sheet.getByLabel('Actual'), '5000000', '5.000.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/grouping-phone-adjust-actual.png` });
  await expect(sheet.getByTestId('adjust-difference')).toContainText('4.067.500');
  await sheet.getByRole('radio', { name: /Just a correction/ }).check();
  await sheet.getByRole('button', { name: 'Save' }).tap();
  await expect(sheet).toHaveCount(0);
  await showBalance(page);
  await expect(page.getByTestId('balance-card')).toContainText('5.000.000');
});

test('Add debt: Owed now groups as it is typed, and the debt opens at that figure', async ({ page }) => {
  await page.goto('/debts/new');
  await page.getByRole('button', { name: 'Multi-purpose loan' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Pinjaman renovasi');
  await typeGrouped(page.getByLabel('Owed now'), '5000000', '5.000.000');
  await page.getByLabel('Lender').fill('Bank Teduh');
  await page.getByRole('button', { name: 'Add debt' }).click();
  await openDrawers(page);
  await expect(page.getByText('Pinjaman renovasi', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('main')).toContainText('5.000.000');
});

test('a deposit proposal: Interest before tax groups as it is typed, and what lands is worked from it', async ({ page }) => {
  const s = await setUp(page, 'IDR');
  await openDeposit(page, s.depositName);
  await automate(page, { choice: 'principal', paid: 'at_maturity', exempt: false });
  await page.clock.setSystemTime(at(s.matures));
  await page.reload();
  const card = page.getByTestId('deposit-proposal');
  await card.getByRole('button', { name: 'Edit figures' }).click();
  await typeInto(page, 'Interest before tax', '5000000');
  await expect(card.getByLabel('Interest before tax', { exact: true })).toHaveValue('5.000.000');
  await typeInto(page, 'Tax withheld', '1000000');
  await expect(card.getByLabel('Tax withheld', { exact: true })).toHaveValue('1.000.000');
  // What lands: 5.000.000 − 1.000.000, read from the grouped figures exactly.
  await expect(card).toContainText('4.000.000');
});

test('a shared split by amount: a share groups as it is typed, and the split keeps it', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'Rina Bank', balance: '90000000' });
  await newEvent(page, 'Coast week');
  await corner(page, 'Share this event');
  const share = page.getByRole('form', { name: 'Share this event' });
  await share.getByLabel('Name', { exact: true }).fill('Rina');
  await share.getByLabel('Without the app').fill('Budi');
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByTestId('invite-link')).toBeVisible({ timeout: 60_000 });
  await openTrip(page);
  await corner(page, 'Add spending');
  const card = sharedCard(page);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Rina Bank', 'Payment method');
  await openAmount(card);
  await fillAmount(page, card, '8000000');
  await card.getByLabel('Remarks', { exact: true }).fill('Villa');
  await card.getByRole('button', { name: /^Split/ }).click();
  const split = page.getByRole('dialog', { name: 'Split' });
  await split.getByRole('radio', { name: 'By amount' }).or(split.getByRole('button', { name: 'By amount' })).first().click();
  await typeGrouped(split.getByLabel("Rina's share"), '5000000', '5.000.000');
  await typeGrouped(split.getByLabel("Budi's share"), '3000000', '3.000.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/grouping-phone-split-share.png` });
  await expect(split.getByTestId('split-left')).toContainText(/Rp\s?0/);
  await page.keyboard.press('Escape');
  await saveButton(card).click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });
  await expect(spendingRow(page, 'Villa')).toContainText(/share Rp\s?5\.000\.000/);
});

/** A card earning 1 point per Rp 2.500, one purchase of Rp 250.000 on it, then its programme's page. */
async function openProgramme(page: Page) {
  await openCard(page, { name: 'Kartu Bintang' });
  await page.goto('/wallet');
  await walletCard(page, 'Kartu Bintang').click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('25');
  await page.getByLabel('Due date').fill('12');
  await saveCardTerms(page);
  await setUpRewardsByHand(page);
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Rule name').fill('Base');
  await page.getByLabel('Points', { exact: true }).fill('1');
  await page.getByLabel('Per spend').fill('2500');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByText('1 per Rp')).toBeVisible();
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar pagi', paidWith: 'Kartu Bintang', category: 'Groceries', amount: '250000' });
  await page.goto('/wallet');
  await walletCard(page, 'Kartu Bintang').click();
  await cardPage(page, 'Points');
  await page.getByTestId('statement-points-programme').click();
  await expect(page.getByTestId('programme-balance')).toBeVisible();
}

test('a programme’s Adjust balance: the count of points groups as it is typed, and the balance is that count', async ({ page }) => {
  test.setTimeout(180_000);
  await openProgramme(page);
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Adjust' }).click();
  const sheet = page.getByRole('dialog', { name: 'Adjust balance' });
  await typeGrouped(sheet.getByLabel('Actual balance'), '5000000', '5.000.000');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('programme-balance')).toHaveText('5.000.000 points');
});

test('an exchange rate groups as it is typed, decimals and all, and the account is worth the figure typed', async ({ page }) => {
  await mockRates(page, { SGD: 12_680 });
  await page.goto('/accounts/new');
  await page.getByRole('button', { name: 'Saving account' }).click();
  await page.getByLabel('Name', { exact: true }).pressSequentially('Valas Teduh');
  await page.getByLabel('Multi-currency', { exact: true }).check();
  await setCurrency(currencyRow(page, 'Pocket 1'), 'USD');
  await page.getByLabel('Opening USD', { exact: true }).pressSequentially('2400.00');
  await expect(page.getByLabel('Opening USD', { exact: true })).toHaveValue('2.400,00');
  const rate = page.getByLabel(/^Rate: \w+ per 1 USD$/);
  await typeGrouped(rate, '16250,5', '16.250,5');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/grouping-phone-exchange-rate.png` });
  // A dot typed in a rate is the field's own (its quote is the rupiah), so "16.250,5" typed by habit is the same rate.
  await rate.fill('');
  await typeGrouped(rate, '16.250,5', '16.250,5');
  await setCurrency(currencyRow(page, 'Pocket 2'), 'SGD');
  await page.getByLabel('Opening SGD', { exact: true }).pressSequentially('1150.00');
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await page.goto('/net-worth/assets');
  await openDrawers(page);
  // 2.400 × 16.250,5 + 1.150 × 12.680 = 39.001.200 + 14.582.000.
  await expect(page.getByRole('link', { name: /^Valas Teduh/ })).toContainText('53.583.200');
});
