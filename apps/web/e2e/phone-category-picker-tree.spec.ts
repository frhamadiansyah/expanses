import { expect, type Locator, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { addForm } from './add-transaction';

/*
 * The Add transaction category picker in the tree look (owner, 28 Nov 2026): a parent's 28 px icon at the row's padding
 * with the tree line starting under it; its sub-categories as the Assets page's tree children — their own 24 px icon on
 * the parent's name edge, the line turning into each at its middle and ending before the icon; the hairline under the
 * parent from the parent's name, those between sub-categories from theirs. Picking is as before.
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
  const restaurants = picker.getByRole('button', { name: 'Restaurants', exact: true });
  await expect(parent).toBeVisible();

  const parentIcon = await box(parent.locator('.rounded-full').first());
  const parentName = await box(parent.getByText('Food & beverage', { exact: true }));
  const parentBox = await box(parent);
  // The icon at the row's padding, 28 px; the name past it; 14 px medium as the Budget tree's.
  expect(parentIcon.x - parentBox.x).toBeCloseTo(13, 0);
  expect(parentIcon.width).toBeCloseTo(28, 0);
  expect(parentName.x - parentBox.x).toBeCloseTo(51, 0);
  await expect(parent.getByText('Food & beverage', { exact: true })).toHaveCSS('font-size', '15px');
  await expect(parent.getByText('Food & beverage', { exact: true })).toHaveCSS('font-weight', '500');
  // The stem under the parent's icon.
  await expect(parent.locator('span.absolute.w-px')).toHaveCount(1);
  // Sub-categories as the Assets page's tree children (owner, 28 Nov 2026): a 24 px icon of their own on the parent's
  // name edge, the name past it, the line turning in at the row's middle and ending before the icon.
  const card = parent.locator('xpath=..');
  const children = card.locator(':scope > button');
  const count = await children.count();
  expect(count).toBeGreaterThan(2);
  const rows = [];
  for (let index = 1; index < count; index += 1) {
    const child = children.nth(index);
    const icon = await box(child.locator('.rounded-full').first());
    const name = await box(child.locator('span.truncate'));
    const turn = await box(child.locator('span.absolute.h-px'));
    const row = await box(child);
    expect(icon.width).toBeCloseTo(24, 0);
    expect(Math.abs(icon.x - parentName.x)).toBeLessThanOrEqual(1);
    expect(name.x - icon.x).toBeCloseTo(34, 0);
    expect(Math.abs(turn.y + turn.height / 2 - (row.y + row.height / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(turn.x + 0.5 - (parentIcon.x + parentIcon.width / 2))).toBeLessThanOrEqual(1);
    expect(icon.x - (turn.x + turn.width)).toBeCloseTo(6, 0);
    rows.push({ child, name });
  }
  // The line under the parent starts at the parent's name; the lines between sub-categories at their own names.
  const hairline = (row: Locator) => row.locator('span.absolute.top-0[class*="ph-hair"]');
  await expect(hairline(parent)).toHaveCount(0);
  expect(Math.abs((await box(hairline(rows[0]!.child))).x - parentName.x)).toBeLessThanOrEqual(1);
  for (const { child, name } of rows.slice(1)) expect(Math.abs((await box(hairline(child))).x - name.x)).toBeLessThanOrEqual(1);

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
