import { expect, type Locator, type Page, test } from '@playwright/test';

/*
 * Settings › Categories on a wide screen (the Mac app's): a mouse press and hold on a row starts reorder mode as a
 * finger's does, the held group follows the mouse, ✓ keeps the order. Invented data: the default categories.
 */

const tree = (page: Page) => page.getByTestId('category-tree');
const anyLine = (page: Page, name: string) => page.getByTestId('category-line').filter({ hasText: new RegExp(`^${name}›?$`) });
const line = (page: Page, name: string) => tree(page).locator(anyLine(page, name));
const groupNames = async (page: Page) =>
  (await tree(page).getByTestId('category-group').evaluateAll((groups) => groups.map((g) => g.querySelector('[data-testid="category-line"]')?.textContent ?? ''))).map((t) => t.replace('›', '').trim());

async function centre(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, top: box.y };
}

test('a mouse press and hold starts reorder mode; the held group is dragged above Household and ✓ keeps it', async ({ page }) => {
  await page.goto('/categories');
  // A new database runs every migration on its first open.
  await expect(line(page, 'Food & beverage')).toBeVisible({ timeout: 60_000 });
  const before = await groupNames(page);
  expect(before.indexOf('Household')).toBeLessThan(before.indexOf('Food & beverage'));

  const from = await centre(line(page, 'Food & beverage'));
  const household = await centre(tree(page).getByTestId('category-group').filter({ has: anyLine(page, 'Household') }));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add category', exact: true })).toHaveCount(0);
  for (let step = 1; step <= 14; step += 1) await page.mouse.move(from.x, from.y + ((household.top + 4 - from.y) * step) / 14);
  await page.mouse.up();
  const wanted = ['Food & beverage', ...before.filter((name) => name !== 'Food & beverage')];
  await expect.poll(() => groupNames(page)).toEqual(wanted);
  // The release opened nothing.
  await expect(page).toHaveURL(/\/categories$/);

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add category', exact: true })).toBeVisible();
  await page.reload();
  await expect.poll(() => groupNames(page)).toEqual(wanted);
});
