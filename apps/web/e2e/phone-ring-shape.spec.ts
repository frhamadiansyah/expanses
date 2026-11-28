import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';

/*
 * Settings › Categories › Colours › Ring (owner, 28 Nov 2026, R2): two small pictures of the ring, Pills and Thin, the
 * one in use edged in ink with ✓. Thin draws every Expense ring as one thinner continuous ring with butt ends; it is kept
 * on the device across a reload, and Pills brings today's look back. Invented figures: Rp 72.000 at Warung Sate Mbok Yem.
 */
const sliceOf = (holder: Locator) => holder.locator('svg[role="img"] path[stroke]').first();
const looksOf = async (holder: Locator) => {
  const slice = sliceOf(holder);
  await expect(slice).toBeVisible();
  return slice.evaluate((el) => ({ shape: el.getAttribute('data-shape'), cap: getComputedStyle(el).strokeLinecap, width: Number.parseFloat(el.getAttribute('stroke-width') ?? '0') }));
};
const kept = (page: Page) => page.evaluate(() => localStorage.getItem('expanses.ring-shape'));

test('by thumb: pick Thin under Ring, the preview and Cashflow redraw, kept after a reload, then back to Pills', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '3000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Sate Mbok Yem', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '72000' });

  await page.goto('/categories/colours');
  const group = page.getByTestId('ring-shape');
  const preview = page.getByTestId('palette-preview');
  await expect(group).toContainText('Ring');
  // Pills is the default: ticked, and the preview draws round-ended pills.
  await expect(page.getByTestId('ring-shape-pills')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('ring-shape-pills').getByTestId('ring-shape-ticked')).toBeVisible();
  await expect(page.getByTestId('ring-shape-thin').getByTestId('ring-shape-ticked')).toHaveCount(0);
  await expect(page.getByTestId('ring-picture-pills')).toBeVisible();
  await expect(page.getByTestId('ring-picture-thin')).toBeVisible();
  const pills = await looksOf(preview);
  expect(pills).toMatchObject({ shape: 'pills', cap: 'round' });
  // The two tiles are the same size, side by side.
  const left = (await page.getByTestId('ring-shape-pills').boundingBox())!;
  const right = (await page.getByTestId('ring-shape-thin').boundingBox())!;
  expect(Math.abs(left.width - right.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);

  // Thin: the ✓ moves and the preview under it is one thinner ring at once.
  await page.getByTestId('ring-shape-thin').click();
  await expect(page.getByTestId('ring-shape-thin')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('ring-shape-thin').getByTestId('ring-shape-ticked')).toBeVisible();
  await expect(page.getByTestId('ring-shape-pills').getByTestId('ring-shape-ticked')).toHaveCount(0);
  const thin = await looksOf(preview);
  expect(thin).toMatchObject({ shape: 'thin', cap: 'butt' });
  expect(thin.width).toBeLessThan(pills.width);
  expect(await kept(page)).toBe('thin');

  // Cashflow's Expense ring follows, and stays so after a reload.
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  expect(await looksOf(page.getByTestId('spending-report'))).toMatchObject({ shape: 'thin', cap: 'butt' });
  await page.reload();
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  expect(await looksOf(page.getByTestId('spending-report'))).toMatchObject({ shape: 'thin', cap: 'butt' });

  // Pills again: today's look is back and nothing is left remembered.
  await page.goto('/categories/colours');
  await expect(page.getByTestId('ring-shape-thin')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('ring-shape-pills').click();
  await expect(page.getByTestId('ring-shape-pills').getByTestId('ring-shape-ticked')).toBeVisible();
  expect(await looksOf(preview)).toMatchObject({ shape: 'pills', cap: 'round' });
  expect(await kept(page)).toBeNull();
});
