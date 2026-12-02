import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';

/*
 * Settings › Categories › Colours (owner, 28 Nov 2026): four palettes, Default the default. Picking one draws
 * every category in it at once, it is kept on the device across a reload, and Default brings the default back.
 * Invented figures: Rp 64.000 at Warung Nasi Pelangi.
 */
const IPHONE_RED = 'rgb(255, 59, 48)';
const NUSANTARA_NAVY = 'rgb(40, 63, 122)';

const markOf = (page: Page) => page.getByTestId('transaction-row').filter({ hasText: 'Warung Nasi Pelangi' }).getByTestId('category-mark').first();
const colourOf = async (page: Page) => {
  await expect(markOf(page)).toBeVisible();
  return markOf(page).evaluate((el) => getComputedStyle(el).color);
};

test('by thumb: pick Nusantara in Categories › Colours, every mark follows, kept after a reload, then back to Default', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '3000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Nasi Pelangi', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '64000' });
  expect(await colourOf(page)).toBe(IPHONE_RED);

  // Categories shows the palette in use; its row opens the Colours page.
  await page.goto('/categories');
  const row = page.getByTestId('categories-colours');
  await expect(row).toContainText('Colours');
  await expect(row).toContainText('Default');
  await row.click();
  await expect(page).toHaveURL(/\/categories\/colours$/);
  await expect(page.getByRole('heading', { name: 'Colours' })).toBeVisible();
  for (const name of ['Default', 'Balanced', 'Soft', 'Nusantara']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(page.getByTestId('palette-iphone').getByTestId('palette-ticked')).toBeVisible();
  await expect(page.getByTestId('palette-preview')).toHaveCount(0);
  await expect(page.getByTestId('chart-shape')).toContainText('Chart shape');

  // Nusantara: the ✓ moves.
  await page.getByRole('button', { name: 'Nusantara', exact: true }).click();
  await expect(page.getByTestId('palette-nusantara').getByTestId('palette-ticked')).toBeVisible();
  await expect(page.getByTestId('palette-iphone').getByTestId('palette-ticked')).toHaveCount(0);

  // Back on Categories the row names it; on Cashflow the category's mark is navy, and stays so after a reload.
  await page.getByRole('link', { name: 'Categories' }).first().click();
  await expect(page.getByTestId('categories-colours')).toContainText('Nusantara');
  await page.goto('/transactions');
  expect(await colourOf(page)).toBe(NUSANTARA_NAVY);
  await page.reload();
  expect(await colourOf(page)).toBe(NUSANTARA_NAVY);

  // Default again: the default's red is back.
  await page.goto('/categories/colours');
  await page.getByRole('button', { name: 'Default', exact: true }).click();
  await expect(page.getByTestId('palette-iphone').getByTestId('palette-ticked')).toBeVisible();
  await page.goto('/transactions');
  expect(await colourOf(page)).toBe(IPHONE_RED);
});
