import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset } from './add-asset';
import { openTradeForm } from './trades';

/*
 * The Mac side of "each workspace's chart shows only what was recorded in it" (owner, 2 Dec 2026): a Business
 * workspace's own accounts are listed on a Business card on Net worth (still counted in the figure and the totals), its
 * Net worth switch sits in Settings › Workspaces & sharing with "Off for a separate company.", and the Buy panel leads
 * with the Workspace row. Invented names and figures. With PUT_AWAY_SHOTS set to a folder, the three are saved there.
 */
const SHOTS = process.env.PUT_AWAY_SHOTS;

test.use({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });

/** App settings › Workspaces & sharing › ＋ Add workspace: a Business workspace (the kind offered once Personal exists). */
async function newBusiness(page: Page, name: string) {
  await page.goto('/account?section=workspaces');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Business', exact: true }).click();
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

/** The sidebar's switcher, to the workspace named. */
async function switchTo(page: Page, name: string) {
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: name }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

test("Mac Net worth lists a Business's own accounts on a Business card; its switch in Settings leaves them out", async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '26000000' });
  await newBusiness(page, 'Studio Kayu');
  // Added while the Business workspace is open: the Business's own.
  await openAccount(page, { subtype: 'bank', name: 'Studio account', balance: '20000000' });
  await switchTo(page, 'Personal');

  await page.goto('/net-worth');
  const business = page.getByTestId('sheet-business');
  await expect(business).toBeVisible();
  await expect(business).toContainText('Business');
  await expect(business).toContainText('Studio account');
  await expect(business.getByTestId('business-card-total')).toHaveText('Rp 20 jt');
  // The figure and the two totals count it; the Assets card lists only the owner's own rows.
  await expect(page.getByTestId('net-worth-figure')).toHaveText('Rp 46.000.000');
  await expect(page.getByTestId('sheet-total-assets')).toHaveText('Rp 46.000.000');
  await expect(page.getByTestId('asset-card-total')).toHaveText('Rp 26 jt');
  await expect(page.getByTestId('assets-box')).not.toContainText('Studio account');
  // A click opens its peek, as on the cards beside it.
  await business.getByTestId(/^business-row-/).click();
  await expect(page.getByTestId('networth-peek')).toContainText('Studio account');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('networth-peek')).toHaveCount(0);
  if (SHOTS) {
    await page.mouse.move(700, 880);
    await page.screenshot({ path: `${SHOTS}/mac-net-worth-business-group.png`, fullPage: true });
  }

  // Settings › Workspaces & sharing: the Business's Net worth switch, on, with the phone's footer.
  await page.goto('/account?section=workspaces');
  const group = page.getByTestId('settings-business-net-worth');
  await expect(group).toBeVisible();
  await expect(group).toContainText('Off for a separate company.');
  const toggle = group.getByRole('switch', { name: 'Net worth, Studio Kayu' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  // Personal has no switch: only a Business workspace can be left out.
  await expect(group.getByRole('switch')).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-business-net-worth-switch.png`, fullPage: true });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(group).toContainText('left out of net worth');
  await page.goto('/net-worth');
  await expect(page.getByTestId('net-worth-figure')).toHaveText('Rp 26.000.000');
  await expect(page.getByTestId('sheet-business')).toHaveCount(0);
  await expect(page.getByText('Studio account')).toHaveCount(0);

  // On again, it is back.
  await page.goto('/account?section=workspaces');
  await page.getByTestId('settings-business-net-worth').getByRole('switch', { name: 'Net worth, Studio Kayu' }).click();
  await expect(page.getByTestId('settings-business-net-worth').getByRole('switch', { name: 'Net worth, Studio Kayu' })).toHaveAttribute('aria-checked', 'true');
  await page.goto('/net-worth');
  await expect(page.getByTestId('net-worth-figure')).toHaveText('Rp 46.000.000');
  await expect(page.getByTestId('sheet-business')).toBeVisible();
});

test('the Mac Buy panel leads with Workspace, on the open workspace, and another can be picked', async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await newBusiness(page, 'Studio Kayu');
  await switchTo(page, 'Personal');
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '30000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond 2029');
  await notRecorded(page);
  await page.getByLabel('Par value', { exact: true }).fill('1000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('1000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  const form = await openTradeForm(page, 'buy', 'Retail bond 2029');
  // The wide screen's right panel, not a phone sheet.
  await expect(page.getByTestId('sheet-panel')).toBeVisible();
  const row = form.getByRole('button', { name: 'Workspace for this trade' });
  await expect(form.getByRole('button').filter({ hasText: /Workspace|Payment method/ }).first()).toHaveAccessibleName('Workspace for this trade');
  await expect(row).toContainText('Personal');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mac-buy-workspace-row.png` });
  await row.click();
  const sheet = page.getByRole('dialog', { name: 'Workspace', exact: true });
  await sheet.getByRole('button', { name: /Studio Kayu/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(row).toContainText('Studio Kayu');
});
