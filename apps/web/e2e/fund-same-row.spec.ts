import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { fillDay, openNewAsset, notRecorded } from './add-asset';
import { openAssets, openDrawers } from './drawers';
import { setInstitution } from './fund-trade';

const HOLDING = /\/net-worth\/assets\/([^/]+)$/;
const ACROSS = /\/net-worth\/investments\/fund\/[^/]+$/;

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  void page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

/**
 * A fund tracked by money, bought through Add asset and then valued as its app shows it, held at an institution typed
 * by name. Its page is left open, and its id is handed back. Invented figures and names throughout.
 */
async function fundAt(page: Page, o: { name: string; amount: string; value: string; place: string }): Promise<string> {
  await openNewAsset(page, 'Mutual fund');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await notRecorded(page);
  await fillDay(page, 'Date', '2026-01-15');
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
  // The newest fund is the one still without a place: Assets may already fold it with another of its name.
  await page.goto('/net-worth/assets');
  await openDrawers(page);
  const own = page.getByRole('link', { name: new RegExp(`^${o.name}`) });
  if ((await page.getByTestId('assets-fund-row').count()) > 0) {
    await page.getByTestId('assets-fund-row').click();
    await page.getByTestId('held-at-row').filter({ hasNotText: /Fund App|Northbank/ }).click();
  } else {
    await own.last().click();
  }
  await expect(page.getByText('Value now')).toBeVisible();
  await page.getByRole('button', { name: 'Value', exact: true }).click();
  await page.getByLabel('Value', { exact: true }).fill(o.value);
  await page.getByRole('button', { name: 'Save value' }).click();
  await expect(page.getByTestId('asset-card')).toContainText(o.value.replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
  await setInstitution(page, { other: o.place });
  return HOLDING.exec(new URL(page.url()).pathname)![1]!;
}

async function rename(page: Page, accountId: string, name: string) {
  await page.goto(`/net-worth/assets/${accountId}/settings`);
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Name', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: name.trim(), exact: true })).toBeVisible();
}

test('funds named exactly alike are one row on Assets, opening the fund across its places; a rename joins or splits them', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Daybank', balance: '10000000' });
  const app = await fundAt(page, { name: 'Harbour Money Market', amount: '1000000', value: '1052000', place: 'Fund App' });
  const bank = await fundAt(page, { name: 'Harbour MM at bank', amount: '2000000', value: '1950000', place: 'Northbank' });

  // Two names: each place is its own row. Settings has no "Same fund as" any more.
  await openAssets(page);
  await expect(page.getByTestId('assets-fund-row')).toHaveCount(0);
  await expect(page.getByTestId('assets-kind-total-fund')).toContainText('3.002.000');
  await page.goto(`/net-worth/assets/${bank}/settings`);
  await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(page.getByText('Same fund as')).toHaveCount(0);
  await expect(page.getByText('Assets shows them as one row, with their total.')).toHaveCount(0);

  // Renamed to the other's name — other capitals and a stray space — and the two are one fund.
  await rename(page, bank, 'harbour money market ');

  // One row for the fund, at both places together; the drawer's total is the same two values, counted once.
  await openAssets(page);
  const row = page.getByTestId('assets-fund-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Harbour Money Market');
  await expect(row).toContainText('3.002.000'); // 1.052.000 + 1.950.000
  await expect(page.getByRole('link', { name: /^harbour money market/ })).toHaveCount(0);
  await expect(page.getByTestId('assets-kind-total-fund')).toContainText('3.002.000');

  await row.click();
  await expect(page).toHaveURL(ACROSS);
  await expect(page.getByRole('heading', { name: 'Harbour Money Market', exact: true })).toBeVisible();
  const card = page.getByTestId('security-card');
  await expect(card).toContainText('Value now · all places');
  await expect(card).toContainText('3.002.000');
  await expect(card).toContainText('2 places');
  // Tracked by money, so what is in both places — never units added up.
  await expect(card.getByTestId('asset-grid')).toContainText('Money in');
  await expect(card.getByTestId('asset-grid')).toContainText('3.000.000');
  await expect(card).not.toContainText('units');
  // A buy or a sell is at one place, so this page has no round buttons.
  await expect(page.getByRole('button', { name: 'Buy', exact: true })).toHaveCount(0);

  const rows = page.getByTestId('held-at-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Fund App' })).toContainText('1.052.000');
  await expect(rows.filter({ hasText: 'Northbank' })).toContainText('1.950.000');
  // Each place by its institution's name only: never the bank account in the app.
  await expect(rows.filter({ hasText: 'Daybank' })).toHaveCount(0);
  await expect(page.getByTestId('recent-row')).toHaveCount(2);

  // A place's own page says where it is, as both now carry one name.
  await rows.filter({ hasText: 'Northbank' }).click();
  await expect(page).toHaveURL(new RegExp(`/net-worth/assets/${bank}$`));
  await expect(page.getByTestId('asset-card')).toContainText('Mutual fund · Northbank');
  await page.goto(`/net-worth/assets/${app}`);
  await expect(page.getByTestId('asset-card')).toContainText('Mutual fund · Fund App');

  // All trades names each place, so the two buys of one name are told apart.
  await page.goto('/net-worth/investments/trades');
  await expect(page.getByTestId('trade-row').filter({ hasText: 'Fund App' })).toHaveCount(1);
  await expect(page.getByTestId('trade-row').filter({ hasText: 'Northbank' })).toHaveCount(1);

  // A third buy typed with the name already there: Add asset is unchanged, and it folds into the same row.
  await fundAt(page, { name: 'Harbour Money Market', amount: '500000', value: '500000', place: 'Third App' });
  await openAssets(page);
  await expect(page.getByTestId('assets-fund-row')).toHaveCount(1);
  await expect(page.getByTestId('assets-fund-row')).toContainText('3.502.000');
  await expect(page.getByTestId('assets-kind-total-fund')).toContainText('3.502.000');

  // Renamed apart, the place is its own row again; the other two stay one.
  await rename(page, bank, 'Harbour MM at bank');
  await openAssets(page);
  await expect(page.getByTestId('assets-fund-row')).toHaveCount(1);
  await expect(page.getByTestId('assets-fund-row')).toContainText('1.552.000');
  await expect(page.getByRole('link', { name: /^Harbour MM at bank/ })).toHaveCount(1);
  await expect(page.getByTestId('assets-kind-total-fund')).toContainText('3.502.000');
});
