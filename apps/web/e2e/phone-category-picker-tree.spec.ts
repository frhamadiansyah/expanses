import { expect, type Locator, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { addForm } from './add-transaction';

/*
 * The Add transaction category picker in the Budget tree's look (owner, 28 Nov 2026): a parent's 28 px icon at the
 * row's padding with the tree line starting under it, its sub-categories with no icon and their names on its name's
 * edge, the line turning into each at its middle, hairlines from the names' edge. Picking is as before.
 *
 * With MOCK_SHOTS set it writes docs/mockups/2026-11-28-budget-tree-lines-built/5-category-picker.png. Invented data.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-28-budget-tree-lines-built/', import.meta.url));

const box = async (locator: Locator) => (await locator.boundingBox())!;

test('by thumb: the category picker draws the Budget tree, and a tap still picks', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '5000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Category/ }).click();
  const picker = page.getByRole('dialog', { name: 'Select category' });
  const parent = picker.getByRole('button', { name: 'Food & beverage', exact: true });
  const first = picker.getByRole('button', { name: 'Cafe & dessert', exact: true });
  const restaurants = picker.getByRole('button', { name: 'Restaurants', exact: true });
  await expect(parent).toBeVisible();

  const parentIcon = await box(parent.locator('.rounded-full').first());
  const parentName = await box(parent.getByText('Food & beverage', { exact: true }));
  const parentBox = await box(parent);
  // The icon at the row's padding, 28 px; the name past it; 14 px medium as the Budget tree's.
  expect(parentIcon.x - parentBox.x).toBeCloseTo(13, 0);
  expect(parentIcon.width).toBeCloseTo(28, 0);
  expect(parentName.x - parentBox.x).toBeCloseTo(51, 0);
  await expect(parent.getByText('Food & beverage', { exact: true })).toHaveCSS('font-size', '14px');
  await expect(parent.getByText('Food & beverage', { exact: true })).toHaveCSS('font-weight', '500');
  // The stem under the parent's icon.
  await expect(parent.locator('span.absolute.w-px')).toHaveCount(1);
  // A sub-category: no icon, its name on the parent's name's edge, the line turning in at its middle.
  for (const child of [first, restaurants]) {
    await expect(child.locator('.rounded-full')).toHaveCount(0);
    const name = await box(child.locator('span.truncate'));
    expect(Math.abs(name.x - parentName.x)).toBeLessThanOrEqual(1);
    const turn = await box(child.locator('span.absolute.h-px'));
    const row = await box(child);
    expect(Math.abs(turn.y + turn.height / 2 - (row.y + row.height / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(turn.x + 0.5 - (parentIcon.x + parentIcon.width / 2))).toBeLessThanOrEqual(1);
  }
  // Hairlines from the names' edge, never under the first row of a card.
  const hairline = (row: Locator) => row.locator('span.absolute.top-0[class*="ph-hair"]');
  await expect(hairline(parent)).toHaveCount(0);
  expect(Math.abs((await box(hairline(first))).x - parentName.x)).toBeLessThanOrEqual(1);

  if (process.env.MOCK_SHOTS) {
    await page.setViewportSize({ width: 390, height: 1300 });
    await parent.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${out}5-category-picker.png` });
    await page.setViewportSize({ width: 390, height: 844 });
  }

  // A tap still picks, and the picked row wears its ✓ next time.
  await restaurants.click();
  await expect(picker).toHaveCount(0);
  await expect(form.getByRole('button', { name: /^Category/ })).toContainText('Restaurants');
  await form.getByRole('button', { name: /^Category/ }).click();
  await expect(restaurants).toHaveAttribute('aria-current', 'true');
});
