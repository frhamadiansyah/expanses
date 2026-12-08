import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { fillDay, notRecorded, openNewAsset } from './add-asset';
import { openDrawers } from './drawers';
import { todayIn } from './today';

/*
 * A bond's two sheets on the phone (owner, 8 Dec 2026, docs/mockups/2026-12-08-reinvested-paid-into): Auto-record
 * coupons opens a grouped sheet as Deposit method does, Off first and the accounts under their kind; a coupon's
 * Reinvested is native rows — the coupon before tax, the amount typed in its row, Into opening the holdings under their
 * kind with None first — and ✓ keeps it. Invented bond and accounts. SHOTS_OUT, when set, is where screenshots go.
 */
const SHOTS = process.env.SHOTS_OUT;

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** The install and backup banners off the top, before a sheet opens over them. */
async function quiet(page: Page) {
  for (const notice of ['Install Expanses', 'Not backed up']) {
    const dismiss = page.getByRole('status').filter({ hasText: notice }).getByRole('button', { name: 'Dismiss' });
    if (await dismiss.isVisible()) await dismiss.tap();
  }
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('by thumb: Auto-record coupons picks from a grouped sheet, and Reinvested is native rows with an Into list', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Kenari', balance: '4000000' });
  await openAccount(page, { subtype: 'ewallet', name: 'Dompet Hijau', balance: '350000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('SR021');
  await notRecorded(page);
  await fillDay(page, 'Date', await todayIn(page, 200));
  await page.getByLabel('Par value', { exact: true }).fill('15000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('15000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await openDrawers(page);
  await page.getByRole('link', { name: /SR021/ }).click();
  const bondPage = page.url();

  // Rp 15.000.000 at 6,4% a year, monthly: Rp 80.000 a coupon before the 10% withheld.
  await page.getByRole('main').getByRole('link', { name: 'Settings', exact: true }).click();
  await page.getByRole('textbox', { name: 'Rate per year' }).fill('6,4');
  await page.getByRole('textbox', { name: 'Rate per year' }).blur();
  await fillDay(page, 'First coupon', await todayIn(page, 40));
  await expect(page.getByText(/Kept once the rate and the first coupon are in/)).toHaveCount(0);

  const auto = page.getByTestId('auto-record-coupons');
  await expect(auto).toContainText('Off');
  await quiet(page);
  await auto.getByRole('button').first().tap();
  const accounts = page.getByRole('dialog', { name: 'Auto-record coupons' });
  await expect(accounts.locator('ul button').first()).toHaveAccessibleName('Off');
  await expect(accounts.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(accounts.getByRole('region', { name: 'Bank accounts' })).toContainText('Bank Kenari');
  await expect(accounts.getByRole('region', { name: 'Digital wallets & e-money' })).toContainText('Dompet Hijau');
  await expect(accounts.getByText('Each coupon is recorded into this account on its day.')).toBeVisible();
  await shot(page, 'auto-record-sheet');
  await accounts.getByRole('button', { name: 'Bank Kenari', exact: true }).tap();
  await expect(accounts).toHaveCount(0);
  await expect(auto).toContainText('Bank Kenari');
  // Kept: open again, the account in use is the one ticked.
  await page.reload();
  await expect(page.getByTestId('auto-record-coupons')).toContainText('Bank Kenari');
  await page.getByTestId('auto-record-coupons').getByRole('button').first().tap();
  await expect(accounts.getByRole('button', { name: 'Bank Kenari', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await accounts.getByRole('button', { name: 'Close' }).tap();

  // The coupons due were recorded into Bank Kenari; a coupon's ⋮ opens Reinvested.
  await page.goto(bondPage);
  await page.reload();
  await expect(page.getByTestId('asset-history-row').filter({ hasText: 'Coupon' }).first()).toBeVisible();
  await quiet(page);
  await page.getByRole('button', { name: /^More for Coupon/ }).first().tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Reinvested/ }).tap();
  const reinvested = page.getByRole('dialog', { name: 'Reinvested' });
  await expect(reinvested.getByTestId('reinvested-payment')).toContainText('Coupon before tax');
  await expect(reinvested.getByTestId('reinvested-payment')).toContainText('80.000');
  await expect(reinvested.getByTestId('reinvested-into')).toContainText('Not set');
  const keep = reinvested.getByRole('button', { name: 'Save reinvested' });
  await expect(keep).toBeDisabled();
  await shot(page, 'reinvested-empty');

  // More than the coupon was worth cannot be kept.
  await reinvested.getByLabel('Amount', { exact: true }).fill('90000');
  await expect(keep).toBeDisabled();
  await reinvested.getByLabel('Amount', { exact: true }).fill('72000');
  await expect(keep).toBeEnabled();

  await reinvested.getByTestId('reinvested-into').getByRole('button').tap();
  const into = page.getByRole('dialog', { name: 'Into' });
  await expect(into.locator('ul button').first()).toHaveAccessibleName('None');
  await expect(into.getByRole('region', { name: 'Bonds' })).toContainText('SR021');
  await shot(page, 'reinvested-into');
  await into.getByRole('button', { name: 'SR021', exact: true }).tap();
  await expect(into).toHaveCount(0);
  // Back on the sheet, what was typed is still there.
  await expect(reinvested.getByLabel('Amount', { exact: true })).toHaveValue('72.000');
  await expect(reinvested.getByTestId('reinvested-into')).toContainText('SR021');
  await shot(page, 'reinvested-filled');
  await keep.tap();
  await expect(page.getByText(/Recorded as reinvested/)).toBeVisible();

  // Opened again it reads back, and emptying the amount takes the marker off.
  await page.getByRole('button', { name: /^More for Coupon/ }).first().tap();
  await page.getByRole('dialog').getByRole('button', { name: /^Reinvested/ }).tap();
  await expect(reinvested.getByLabel('Amount', { exact: true })).toHaveValue('72.000');
  await expect(reinvested.getByTestId('reinvested-into')).toContainText('SR021');
  await expect(keep).toBeDisabled();
  await reinvested.getByLabel('Amount', { exact: true }).fill('');
  await keep.tap();
  await expect(page.getByText(/No longer marked as reinvested/)).toBeVisible();
});
