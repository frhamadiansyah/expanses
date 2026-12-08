import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { dayLabel, fillDay, openNewAsset, notRecorded } from './add-asset';
import { openDrawers } from './drawers';
import { todayIn } from './today';

test('a bond’s coupon terms record each coupon due when the app opens, and Coupon opens on the next one', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '1000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond');
  await notRecorded(page);
  await fillDay(page, 'Date', await todayIn(page, 200));
  await page.getByLabel('Par value', { exact: true }).fill('10000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('10000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await openDrawers(page);
  await page.getByRole('link', { name: /Retail bond/ }).click();
  const bondPage = page.url();

  // Rp10.000.000 at 6,3% a year, monthly: Rp52.500 a month, Rp47.250 after the 10% withheld. Two already due.
  await page.getByRole('main').getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Rate per year' }).fill('6,3');
  await page.getByRole('textbox', { name: 'Rate per year' }).blur();
  // The rate and the tax read as percentages, and a bond has no Prices group (its page has Price).
  await expect(page.getByRole('main').getByText('%').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Update prices' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Units changed/ })).toHaveCount(0);
  const first = await todayIn(page, 40);
  // Wheels — day, month, year — rather than a calendar (owner, 8 Dec 2026).
  await fillDay(page, 'First coupon', first);
  // Kept once the rate and the first coupon are in: the footer that asked for them goes.
  await expect(page.getByText(/Kept once the rate and the first coupon are in/)).toHaveCount(0);
  // Auto-record coupons: Off first, then the money accounts; the account picked records each coupon on its day.
  // A grouped sheet, as Deposit method is (owner, 8 Dec 2026): Off ticked first, then the accounts under their kind.
  const auto = page.getByTestId('auto-record-coupons');
  await expect(auto).toContainText('Off');
  await auto.getByRole('button').first().click();
  const sheet = page.getByRole('dialog', { name: 'Auto-record coupons' });
  await expect(sheet.locator('ul button').first()).toHaveAccessibleName('Off');
  await expect(sheet.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sheet.getByRole('region', { name: 'Bank accounts' }).getByRole('button', { name: 'BCA Tahapan', exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'BCA Tahapan', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(auto).toContainText('BCA Tahapan');
  // The first coupon stays the date it was set to, however many are recorded after it.
  await page.reload();
  await expect(page.getByRole('button', { name: `First coupon, ${dayLabel(first)}` })).toBeVisible();

  // Opened again: the two coupons due are recorded, once each.
  await page.goto(bondPage);
  await page.reload();
  // Each listed as what reached the bank: Rp52.500 less the Rp5.250 withheld.
  await expect(page.getByTestId('asset-history-row').filter({ hasText: 'Coupon' })).toHaveCount(2);
  await expect(page.getByTestId('asset-history-row').filter({ hasText: 'Coupon' }).first()).toContainText('+Rp 47.250');
  await expect(page.getByRole('link', { name: /^Next coupon/ })).toContainText('47.250');
  await page.reload();
  await expect(page.getByRole('main').getByText(/Coupon|Income/).first()).toBeVisible();

  // Coupon opens on the next one, figures filled in.
  await page.getByRole('button', { name: 'Coupon', exact: true }).click();
  await expect(page.getByLabel('Amount before tax (IDR)')).toHaveValue(/52\.?500/);
  await expect(page.getByLabel('Tax withheld (IDR)')).toHaveValue(/5\.?250/);

  // And the coupons count on the Income page: Rp10.000.000 at 6,3% is Rp630.000 a year, paid by the bond.
  await page.keyboard.press('Escape');
  await page.goto('/net-worth/investments/dividends');
  await expect(page.getByTestId('dividends-year')).toContainText('630.000');
  await expect(page.getByTestId('dividend-payer')).toContainText('Retail bond');
});
