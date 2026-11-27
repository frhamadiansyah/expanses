import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { budgetTab, setBudget } from './budget';

/*
 * Budget tree B (owner, 27 Nov 2026; docs/mockups/2026-11-27-budget-tree-order-b.html): the budgets on Spending and
 * Plan are one list in the category list's order, parents as small headings, sub-category names on the heading name's
 * edge. A heading folds its budgets into their sum, on both tabs at once, and the fold is kept on the device. Each row
 * shows the figure alone, "−" before it when over, in the same ink; its accessible label still says left or over.
 *
 * With MOCK_SHOTS set it also writes the screenshots in docs/mockups/2026-11-27-budget-tree-b-built/. Invented figures.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-27-budget-tree-b-built/', import.meta.url));
const MINUS = '−';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string) {
  await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
}

const budgeted = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Budgeted', exact: true }) });
const plan = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: /^Budgets/ }) });

/** The rows of a tree, in the order drawn, each by its name: headings and budget rows alike. */
async function treeNames(group: Locator, prefix: string): Promise<string[]> {
  const ids = await group.locator(`button[data-testid^="${prefix}"], button[data-testid^="budget-group-"]`).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid') ?? ''));
  const names = ids.map((id) => id.replace(/^budget-group-/, '').replace(prefix, ''));
  // A parent with a budget of its own leads its group with a row of the same name: one name in the order.
  return names.filter((name, index) => name !== names[index - 1]);
}

async function left(locator: Locator) {
  return (await locator.boundingBox())!.x;
}
async function right(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return box.x + box.width;
}

async function shot(page: Page, name: string, tall = 844) {
  if (!process.env.MOCK_SHOTS) return;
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

test('budgets read as the category tree on both tabs, fold together, and show the figure alone', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.MOCK_SHOTS) mkdirSync(out, { recursive: true });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });

  await page.goto('/transactions');
  await spend(page, 'Weekly shop', 'Groceries', '1250000');
  await spend(page, 'Dinner out', 'Restaurants', '650000');
  await spend(page, 'Coffee', 'Cafe & dessert', '350000');
  await spend(page, 'Full tank', 'Fuel cost', '1700000');
  // Household has no budget of its own: Supplies is covered by none.
  await spend(page, 'Cleaning things', 'Supplies', '300000');

  // The order the Categories page draws, read before any budget exists.
  await page.goto('/categories');
  await expect(page.getByTestId('category-tree').locator('a', { hasText: 'Personal care' })).toBeVisible();
  const listed = (await page.getByTestId('category-tree').locator('a').allTextContents()).map((name) => name.replace('›', '').trim());

  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  // Food & beverage has a budget of its own and one under it: its own row leads, and only it is summed when folded.
  await setBudget(page, 'Food & beverage', '2000000');
  await setBudget(page, 'Cafe & dessert', '300000');
  await setBudget(page, 'Fuel cost', '1500000');
  // A parent whose only budget is its own: one row, nothing to fold.
  await setBudget(page, 'Personal care', '400000');
  await page.reload();
  await budgetTab(page, 'Spending');

  // Tree order: the Categories page's, on Spending and on Plan.
  const wanted = ['Household', 'Groceries', 'Food & beverage', 'Cafe & dessert', 'Transportation', 'Fuel cost', 'Personal care'];
  const expected = listed.filter((name) => wanted.includes(name));
  expect(expected).toHaveLength(wanted.length);
  await expect(page.getByTestId('line-Groceries')).toBeVisible();
  expect(await treeNames(budgeted(page), 'line-')).toEqual(expected);

  // Alignment 1b: a sub-category's name starts where the heading's name does; a lone parent's too.
  const headingName = page.getByTestId('budget-group-Household-name');
  // Since 28 Nov 2026 (sub-categories show their icons) a sub-category's 24 px icon stands on that edge, its name 34 px past.
  expect(Math.abs((await left(page.getByTestId('line-Groceries-name'))) - (await left(headingName)) - 34)).toBeLessThanOrEqual(1);
  expect(Math.abs((await left(page.getByTestId('line-Personal care-name'))) - (await left(headingName)))).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('line-Personal care')).not.toHaveAttribute('aria-expanded');
  await expect(page.getByTestId('budget-group-Household')).toHaveAttribute('aria-expanded', 'true');
  // A Spending heading is one line, open or folded (owner, 27 Nov 2026): the name and the sum left.
  await expect(page.getByTestId('budget-group-Household').getByTestId('budget-figure')).toHaveText('3.750.000');

  // The figure alone: no word, no Rp, "−" when over, the same ink; spent and its share under it.
  const groceries = page.getByTestId('line-Groceries');
  await expect(groceries.getByTestId('budget-figure')).toHaveText('3.750.000');
  await expect(groceries.getByTestId('budget-under')).toHaveText(/^Spent 1\.250\.000\s*25% of 5\.000\.000$/);
  await expect(groceries).toHaveAttribute('aria-label', 'Groceries, 3.750.000 left, 1.250.000 of 5.000.000');
  const fuel = page.getByTestId('line-Fuel cost');
  await expect(fuel.getByTestId('budget-figure')).toHaveText(`${MINUS}200.000`);
  await expect(fuel.getByTestId('budget-under')).toHaveText(/^Spent 1\.700\.000\s*113% of 1\.500\.000$/);
  await expect(fuel).toHaveAttribute('aria-label', 'Fuel cost, 200.000 over, 1.700.000 of 1.500.000');
  await expect(page.getByTestId('line-Cafe & dessert').getByTestId('budget-figure')).toHaveText(`${MINUS}50.000`);
  const colour = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).color);
  expect(await colour(fuel.getByTestId('budget-figure'))).toBe(await colour(groceries.getByTestId('budget-figure')));
  const rows = await budgeted(page).textContent();
  expect(rows).not.toMatch(/\d left|\d over|Rp/);
  // Food & beverage's own budget covers Restaurants and Cafe & dessert: 1.000.000 of 2.000.000.
  await expect(page.getByTestId('line-Food & beverage').getByTestId('budget-figure')).toHaveText('1.000.000');
  await expect(page.getByTestId('line-Food & beverage').getByTestId('budget-under')).toHaveText(/^Spent 1\.000\.000\s*50% of 2\.000\.000$/);
  // 3b (owner, 27 Nov 2026): a parent with its own budget has no grey heading — its own row is the head, its name once.
  await expect(budgeted(page).getByText('Food & beverage', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId('budget-group-Food & beverage-name')).toHaveCount(0);
  const foodFold = page.getByTestId('budget-group-Food & beverage');
  await expect(foodFold).toHaveAttribute('aria-expanded', 'true');
  await expect(foodFold).toHaveAttribute('aria-label', 'Fold Food & beverage');
  expect((await foodFold.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  // Cafe & dessert sits under it on the same edge.
  expect(Math.abs((await left(page.getByTestId('line-Cafe & dessert-name'))) - (await left(headingName)) - 34)).toBeLessThanOrEqual(1);
  // A tap on the name opens the budget sheet, not the fold.
  await page.getByTestId('line-Food & beverage-name').click();
  await expect(page.getByRole('dialog', { name: 'Food & beverage' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(foodFold).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('line-Cafe & dessert')).toBeVisible();
  // Personal care's only budget is its own: nothing to fold, its › opens the sheet.
  await expect(page.getByTestId('budget-group-Personal care')).toHaveCount(0);
  await shot(page, '1-spending-all-open', 1300);

  // Folding: a heading folds into its sum, and the figure keeps the rows' right edge.
  const groceriesEdge = await right(groceries.getByTestId('budget-figure'));
  const transport = page.getByTestId('budget-group-Transportation');
  // Nothing moves on a fold: the heading, its icon, its name and the line under it keep their place (read against the
  // heading above, as the tap may scroll the page).
  const top = async () => (await page.getByTestId('budget-group-Household').boundingBox())!.y;
  const before = { box: (await transport.boundingBox())!, name: (await page.getByTestId('budget-group-Transportation-name').boundingBox())!, top: await top() };
  await transport.click();
  const after = { box: (await transport.boundingBox())!, name: (await page.getByTestId('budget-group-Transportation-name').boundingBox())!, top: await top() };
  expect(Math.abs(after.box.y - after.top - (before.box.y - before.top))).toBeLessThan(1);
  expect(Math.abs(after.box.height - before.box.height)).toBeLessThan(1);
  expect(Math.abs(after.name.y - after.top - (before.name.y - before.top))).toBeLessThan(1);
  expect(Math.abs(after.name.x - before.name.x)).toBeLessThan(1);
  await expect(transport).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('line-Fuel cost')).toHaveCount(0);
  await expect(transport.getByTestId('budget-figure')).toHaveText(`${MINUS}200.000`);
  // One line: no Spent / share under a Spending heading.
  await expect(transport.getByTestId('budget-under')).toHaveCount(0);
  expect(Math.abs((await right(transport.getByTestId('budget-figure'))) - groceriesEdge)).toBeLessThanOrEqual(1);
  // The fold column folds Cafe & dessert away; the row keeps its own figure, never added to Cafe & dessert's inside it.
  await foodFold.click();
  await expect(foodFold).toHaveAttribute('aria-expanded', 'false');
  await expect(foodFold).toHaveAttribute('aria-label', 'Open Food & beverage');
  await expect(page.getByTestId('line-Cafe & dessert')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const food = page.getByTestId('line-Food & beverage');
  await expect(food.getByTestId('budget-figure')).toHaveText('1.000.000');
  await expect(food.getByTestId('budget-under')).toHaveText(/^Spent 1\.000\.000\s*50% of 2\.000\.000$/);
  await expect(food).toHaveAttribute('aria-label', 'Food & beverage, 1.000.000 left, 1.000.000 of 2.000.000');
  expect(Math.abs((await right(food.getByTestId('budget-figure'))) - groceriesEdge)).toBeLessThanOrEqual(1);
  await shot(page, '2-spending-folded', 1300);

  // Plan: the same tree, order and fold.
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('plan-budget-Groceries')).toBeVisible();
  await expect(page.getByTestId('budget-group-Transportation')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('plan-budget-Fuel cost')).toHaveCount(0);
  await expect(page.getByTestId('budget-group-Transportation').getByTestId('budget-figure')).toHaveText('1.500.000');
  // One line, open or folded (owner, 27 Nov 2026, 5.2iii): no count, no unit.
  await expect(page.getByTestId('budget-group-Transportation').getByTestId('budget-under')).toHaveCount(0);
  // 3e: Food & beverage is its own row with the fold column, folded here as on Spending.
  await expect(page.getByTestId('budget-group-Food & beverage')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('plan-budget-Cafe & dessert')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Food & beverage').getByTestId('budget-figure')).toHaveText('2.000.000');
  await expect(page.getByTestId('plan-budget-Food & beverage').getByTestId('budget-under')).toHaveCount(0);
  await expect(plan(page).getByText('Food & beverage', { exact: true })).toHaveCount(1);
  await expect(page.getByTestId('plan-budget-Groceries').getByTestId('budget-figure')).toHaveText('5.000.000');
  await expect(page.getByTestId('plan-budget-Groceries').getByTestId('budget-under')).toHaveCount(0);
  expect(Math.abs((await left(page.getByTestId('plan-budget-Groceries-name'))) - (await left(page.getByTestId('budget-group-Household-name'))) - 34)).toBeLessThanOrEqual(1);
  await shot(page, '3-plan-folded', 1400);
  // Opened on Plan, open on Spending; the plan's own order.
  await page.getByTestId('budget-group-Food & beverage').click();
  await page.getByTestId('budget-group-Transportation').click();
  await expect(page.getByTestId('plan-budget-Fuel cost')).toBeVisible();
  await expect(page.getByTestId('plan-budget-Cafe & dessert')).toBeVisible();
  expect(await treeNames(plan(page), 'plan-budget-')).toEqual(expected);
  await shot(page, '4-plan-all-open', 1400);

  // Kept on the device: folded again, still folded after a reload, on both tabs.
  await page.getByTestId('budget-group-Household').click();
  await page.reload();
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('budget-group-Household')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveCount(0);
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('budget-group-Household')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('line-Groceries')).toHaveCount(0);
  await expect(page.getByTestId('budget-group-Household').getByTestId('budget-figure')).toHaveText('3.750.000');
  await expect(page.getByTestId('budget-group-Food & beverage')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('line-Cafe & dessert')).toBeVisible();
});
