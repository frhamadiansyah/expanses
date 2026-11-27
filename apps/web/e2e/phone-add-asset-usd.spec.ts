import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { openNewAsset, pastPurchase, pickNewAsset } from './add-asset';
import { choosePayment, chooseTradeMoney } from './add-transaction';
import { expectBalance } from './deposit-maturity';
import { openDrawers } from './drawers';

/*
 * Item 12 of the assets batch (owner, 27 Nov 2026; docs/mockups/2026-11-27-assets-batch.html): the account Trade's
 * Paid with names goes into Add asset, and a new holding takes the paying account's currency, so a USD account buys a
 * USD bond typed in USD with no "Charged in" row. A currency set by hand stays, and then "Charged in" asks. With
 * MOCK_SHOTS set it writes the screenshots in docs/mockups/2026-11-27-add-asset-built/. Invented figures.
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

test.beforeEach(async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

test('phone: Trade’s USD account comes into Add asset, and the bond is bought in USD with nothing charged apart', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Dolar Satu', balance: '20000', currency: 'USD', rate: '16000' });
  await openAccount(page, { subtype: 'bank', name: 'Mitra Giro', balance: '20000000' });
  // Trade lists what is held: one holding first, so the Investment sheet opens.
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('SBR015');
  await pastPurchase(page);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  await page.goto('/net-worth');
  await page.getByRole('link', { name: 'Trade', exact: true }).first().click();
  const form = page.getByRole('form', { name: 'Trade' });
  await chooseTradeMoney(form, 'Dolar Satu');
  await form.getByRole('button', { name: /^Investment/ }).click();
  await page.getByRole('dialog', { name: 'Investment' }).getByRole('button', { name: 'New investment' }).click();

  // The account goes with it, and is already Paid with.
  await expect(page).toHaveURL(/\/net-worth\/assets\/new\?from=trade&pay=/);
  await pickNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('INDON 2034');
  await expect(page.getByRole('button', { name: /^Payment method/ })).toContainText('Dolar Satu');
  await page.getByLabel('Par value', { exact: true }).fill('10000');
  await page.getByLabel('Purchase value', { exact: true }).fill('9900');
  // In USD, one figure a row: no Charged in, no rate to type.
  await expect(page.getByRole('button', { name: 'Purchase value currency: USD' })).toBeVisible();
  await expect(page.getByLabel(/^Charged in/)).toHaveCount(0);
  await expect(page.getByLabel(/^Rate to/)).toHaveCount(0);
  await shot(page, '12-usd-account-pays');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/?]+$/);
  await expect(page.getByRole('heading', { name: 'INDON 2034' })).toBeVisible();
  // Its row says it in dollars, as any USD holding's does; Net worth counts it in rupiah at the day's rate:
  // 9.900 × 16.000 for the bond, 10.100 × 16.000 left in Dolar Satu, and Mitra Giro's 20.000.000.
  await page.goto('/net-worth/assets');
  await openDrawers(page);
  await expect(page.getByRole('link', { name: /^INDON 2034/ })).toContainText('US$9.900,00');
  await page.goto('/net-worth');
  await expect(page.getByRole('main')).toContainText('340.000.000');
  // The dollar account paid the dollars; the rupiah one never moved.
  await expectBalance(page, 'Dolar Satu', '10.100');
  await expectBalance(page, 'Mitra Giro', '20.000.000');
});

test('phone: a currency set by hand stays when a USD account pays, and Charged in asks what left the account', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Dolar Satu', balance: '20000', currency: 'USD', rate: '16000' });
  await openAccount(page, { subtype: 'bank', name: 'Mitra Giro', balance: '20000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('FR0091');
  await page.getByLabel('Purchase value', { exact: true }).fill('1');

  // Picked with nothing set by hand, the USD account turns the bond to USD; another account turns it back.
  await page.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Dolar Satu', 'Payment method');
  await expect(page.getByRole('button', { name: 'Purchase value currency: USD' })).toBeVisible();
  await page.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Mitra Giro', 'Payment method');
  await expect(page.getByRole('button', { name: 'Purchase value currency: IDR' })).toBeVisible();

  // Rupiah chosen by its symbol: the USD account no longer changes it, and Charged in USD is asked.
  await page.getByRole('button', { name: 'Purchase value currency: IDR' }).click();
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: /^IDR / }).first().click();
  await page.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Dolar Satu', 'Payment method');
  await expect(page.getByRole('button', { name: 'Purchase value currency: IDR' })).toBeVisible();
  await expect(page.getByLabel('Charged in USD', { exact: true })).toBeVisible();
});
