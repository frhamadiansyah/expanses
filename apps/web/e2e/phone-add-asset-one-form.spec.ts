import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { dayLabel, fillDay, notRecorded, openNewAsset } from './add-asset';
import { choosePayment } from './add-transaction';
import { expectBalance } from './deposit-maturity';
import { openDrawers } from './drawers';
import { todayIn } from './today';

/*
 * Item 13 of the assets batch (owner, 27 Nov 2026; docs/mockups/2026-11-27-assets-batch.html): one Add asset form, no
 * New / Past purchase tabs. Each purchase is a group — Date, Paid with, how much, what it cost, Fee — and Paid with
 * decides: an account pays; dated before that account was added, its icon wears the ✓ and its balance stays; "Not
 * recorded", no account pays. With MOCK_SHOTS set it writes the screenshots in docs/mockups/2026-11-27-add-asset-built/.
 * Invented figures.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-27-add-asset-built/', import.meta.url));

async function shot(page: Page, name: string, tall = 844) {
  if (!process.env.MOCK_SHOTS) return;
  mkdirSync(out, { recursive: true });
  for (const notice of ['Install Expanses', 'Not backed up']) {
    const dismiss = page.getByRole('status').filter({ hasText: notice }).getByRole('button', { name: 'Dismiss' });
    if (await dismiss.isVisible()) await dismiss.tap();
  }
  await page.setViewportSize({ width: 390, height: tall });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}${name}.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

const save = (page: Page) => page.getByRole('button', { name: 'Add asset' }).last().click();
const paidWith = (page: Page, nth = 0) => page.getByTestId(`paid-with-${nth}`);
const badge = (page: Page) => page.getByTestId('past-purchase-badge');

test.beforeEach(async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

test('phone: a bond bought today is one Purchase group, and the bank it is paid from pays', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '200000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('FR0091');
  // No tabs, no "Bought earlier" footer: Date, Paid with, the figures, and Add another purchase below.
  await expect(page.getByRole('radio', { name: /purchase$/ })).toHaveCount(0);
  await expect(page.getByText('Purchase', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Date/ })).toContainText(dayLabel(await todayIn(page)));
  await expect(page.getByRole('button', { name: 'Add another purchase' })).toBeVisible();

  // Saving before Paid with says anything asks for it.
  await page.getByLabel('Par value', { exact: true }).fill('100000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('100000000');
  await save(page);
  await expect(page.getByText('Choose what paid for it')).toBeVisible();
  // Answered, the message goes.

  await paidWith(page).getByRole('button').click();
  await choosePayment(page, 'Bank Satu', 'Paid with');
  await expect(paidWith(page)).toContainText('Bank Satu');
  await expect(page.getByText('Choose what paid for it')).toHaveCount(0);
  await expect(badge(page)).toHaveCount(0);
  await expect(page.getByText("Bought earlier, so no account's balance moves.")).toHaveCount(0);
  await shot(page, '13-bought-today');
  await save(page);
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
  await expectBalance(page, 'Bank Satu', '100.000.000');
});

test('phone: dated before the bank was added, its icon wears the ✓ and its balance stays', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '200000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('FR0082');
  await paidWith(page).getByRole('button').click();
  await choosePayment(page, 'Bank Satu', 'Paid with');
  // Today the bank pays; dated 2019, before it was added, it does not.
  await expect(badge(page)).toHaveCount(0);
  await fillDay(page, 'Date', '2019-03-12');
  await expect(badge(page)).toHaveCount(1);
  await page.getByLabel('Par value', { exact: true }).fill('50000000');
  // Par value is money: grouped as typed.
  await expect(page.getByLabel('Par value', { exact: true })).toHaveValue('50.000.000');
  await page.getByLabel('Purchase value', { exact: true }).fill('49250000');
  await shot(page, '13-before-the-account');
  await save(page);
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
  await openDrawers(page);
  await expect(page.getByRole('link', { name: /^FR0082/ })).toBeVisible();
  await expectBalance(page, 'Bank Satu', '200.000.000');
});

test('phone: Not recorded moves no account, and a purchase added below starts the same way', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '200000000' });
  await openNewAsset(page, 'Gold bullion');
  await page.getByLabel('Name', { exact: true }).fill('Antam heirloom');
  await fillDay(page, 'Date', '2015');
  await notRecorded(page);
  await page.getByLabel('How much', { exact: true }).fill('10');
  await page.getByLabel('Cost', { exact: true }).fill('5000000');
  await page.getByRole('button', { name: 'Add another purchase' }).click();
  await expect(page.getByText('Purchase 2', { exact: true })).toBeVisible();
  await expect(paidWith(page, 1)).toContainText('Not recorded');
  await fillDay(page, 'Date', '2018-06', 1);
  await expect(page.getByRole('button', { name: /^Date/ }).nth(1)).toContainText('Jun 2018');
  await expect(page.getByRole('button', { name: /^Date/ }).nth(1)).not.toContainText('27');
  await page.getByLabel('How much', { exact: true }).nth(1).fill('5');
  await page.getByLabel('Cost', { exact: true }).nth(1).fill('3000000');
  await shot(page, '13-not-recorded', 1100);
  await save(page);
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
  await openDrawers(page);
  await expect(page.getByRole('link', { name: /^Antam heirloom/ })).toContainText('8.000.000'); // both purchases: 5.000.000 + 3.000.000
  await expectBalance(page, 'Bank Satu', '200.000.000');
});
