import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm, addTransaction } from './add-transaction';

/*
 * Settings › Categories, reorder by press and hold (owner's B4, 1 Dec 2026). A hold on any row starts reorder mode — the
 * rows wiggle, each shows a grip in place of ›, the corner's ＋ and search give way to one ✓ — and the held row is
 * lifted at once, so hold and drag is one motion. Other rows move by their grips. A group moves with its
 * sub-categories; a sub-category moves inside its own group. Expense / Income still switch. ✓ keeps the order, and
 * every list of categories follows it: Select category, and the Overview's income column. Invented data.
 *
 * With SHOTS set it writes the screens to that folder (reorder-built-*.png).
 */

const SHOTS = process.env.SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/reorder-built-${name}.png` });
};

const tree = (page: Page) => page.getByTestId('category-tree');
/** A line of the tree by its name alone. */
const anyLine = (page: Page, name: string) => page.getByTestId('category-line').filter({ hasText: new RegExp(`^${name}›?$`) });
const line = (page: Page, name: string) => tree(page).locator(anyLine(page, name));
/** The top-level categories, top to bottom. */
const groupNames = async (page: Page) =>
  (await tree(page).getByTestId('category-group').evaluateAll((groups) => groups.map((g) => g.querySelector('[data-testid="category-line"]')?.textContent ?? ''))).map((t) => t.replace('›', '').trim());
const group = (page: Page, name: string) => tree(page).getByTestId('category-group').filter({ has: anyLine(page, name) });
/** The sub-categories of the group named, top to bottom. */
const childNames = async (page: Page, name: string) => {
  const lines = await group(page, name).first().getByTestId('category-line').allTextContents();
  return lines.slice(1).map((t) => t.replace('›', '').trim());
};

async function settled(target: Locator) {
  let box = (await target.boundingBox())!;
  await expect(async () => {
    await target.page().waitForTimeout(120);
    const again = (await target.boundingBox())!;
    const still = Math.abs(again.y - box.y) < 3 && Math.abs(again.height - box.height) < 3;
    box = again;
    expect(still).toBe(true);
  }).toPass({ timeout: 5_000 });
  return box;
}

/**
 * Pointer down on `from`, held (a hold starts reorder mode; a grip lifts at once), moved in steps up to `toY`, and,
 * unless `keepDown`, released. Returns once the pointer is where it was sent.
 */
async function drag(page: Page, from: Locator, toY: number, opts: { hold: boolean; keepDown?: boolean; beforeUp?: () => Promise<void> }) {
  const start = await settled(from);
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (opts.hold) await page.waitForTimeout(650);
  for (let step = 1; step <= 14; step += 1) await page.mouse.move(x, y + ((toY - y) * step) / 14);
  await opts.beforeUp?.();
  await page.mouse.up();
}

const done = (page: Page) => page.getByRole('button', { name: 'Done', exact: true });
const add = (page: Page) => page.getByRole('button', { name: 'Add category', exact: true });

test('by thumb: hold to wiggle, drag a group and a sub-category, switch to Income, ✓ keeps it, and every list follows', async ({ page }) => {
  test.setTimeout(180_000);
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '20000000' });
  await addTransaction(page, { mode: 'Income', description: 'Shop takings', paidWith: 'Bank Satu', category: 'Business earnings', amount: '4000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '900000' });

  // Today's Overview: Salary & wages first, Business earnings after it.
  const flow = page.getByTestId('overview-flow');
  const sources = flow.locator('[data-testid^="flow-source-"]');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toHaveAttribute('aria-label', /^Salary & wages:/);

  await page.goto('/categories');
  // The install and backup banners off the top, so the shots show the list.
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
  await expect(add(page)).toBeVisible();
  await expect(done(page)).toHaveCount(0);
  await expect(line(page, 'Food & beverage')).toBeVisible();
  const before = await groupNames(page);
  expect(before.indexOf('Household')).toBeLessThan(before.indexOf('Food & beverage'));
  await shot(page, '1-normal');

  // Hold Food & beverage: the list wiggles, the corner is one ✓, and the held group follows the finger above Household.
  const household = await settled(group(page, 'Household').first());
  await drag(page, line(page, 'Food & beverage').first(), household.y + 4, {
    hold: true,
    beforeUp: async () => {
      await expect(done(page)).toBeVisible();
      await expect(add(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
      await expect(tree(page).locator('[data-reorder-lifted]')).toHaveCount(1);
      await expect(tree(page).getByTestId('reorder-handle').first()).toBeVisible();
      await expect(tree(page).locator('.ph-wiggle').first()).toBeVisible();
      await shot(page, '2-wiggle-lifted');
    },
  });
  await expect.poll(() => groupNames(page)).toEqual(['Food & beverage', ...before.filter((name) => name !== 'Food & beverage')]);
  // Still wiggling after the drop, its sub-categories still under it.
  await expect(done(page)).toBeVisible();
  const kids = await childNames(page, 'Food & beverage');
  expect(kids.slice(0, 3)).toEqual(['Takeaways', 'Restaurants', 'Cafe & dessert']);

  // A tap while wiggling opens nothing.
  await line(page, 'Groceries').first().click({ force: true });
  await expect(page).toHaveURL(/\/categories$/);

  // A sub-category by its grip, inside its own group: Cafe & dessert above Takeaways.
  const takeaways = await settled(line(page, 'Takeaways').first());
  await drag(page, line(page, 'Cafe & dessert').first().getByTestId('reorder-handle'), takeaways.y + 4, { hold: false });
  await expect.poll(() => childNames(page, 'Food & beverage')).toEqual(['Cafe & dessert', ...kids.filter((name) => name !== 'Cafe & dessert')]);

  // Income still switches while wiggling; Business earnings by its grip to the top.
  await page.getByRole('radio', { name: 'Income', exact: true }).click();
  await expect(page).toHaveURL(/kind=income/);
  await expect(done(page)).toBeVisible();
  const incomeBefore = await groupNames(page);
  expect(incomeBefore[0]).toBe('Salary & wages');
  const first = await settled(tree(page).getByTestId('category-group').first());
  await drag(page, line(page, 'Business earnings').first().getByTestId('reorder-handle'), first.y + 4, { hold: false });
  await expect.poll(() => groupNames(page)).toEqual(['Business earnings', ...incomeBefore.filter((name) => name !== 'Business earnings')]);

  // ✓: the wiggle stops, ＋ and search come back, the order stays.
  await done(page).click();
  await expect(add(page)).toBeVisible();
  await expect(done(page)).toHaveCount(0);
  await expect(tree(page).getByTestId('reorder-handle')).toHaveCount(0);
  await expect(tree(page).locator('.ph-wiggle')).toHaveCount(0);
  await shot(page, '3-after-done');

  // Kept: after a reload, both tabs.
  await page.reload();
  await expect.poll(() => groupNames(page)).toEqual(['Business earnings', ...incomeBefore.filter((name) => name !== 'Business earnings')]);
  await page.goto('/categories');
  await expect.poll(() => groupNames(page)).toEqual(['Food & beverage', ...before.filter((name) => name !== 'Food & beverage')]);
  await expect.poll(() => childNames(page, 'Food & beverage')).toEqual(['Cafe & dessert', ...kids.filter((name) => name !== 'Cafe & dessert')]);
  // Normal again: a tap opens the category.
  await line(page, 'Restaurants').first().click();
  await expect(page.getByTestId('category-hero')).toContainText('Restaurants');

  // Select category in Add draws the same order.
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  await addForm(page).getByRole('button', { name: /^Category/ }).click();
  const picker = page.getByRole('dialog', { name: 'Select category' });
  await expect(picker.getByRole('button', { name: 'Food & beverage', exact: true })).toBeVisible();
  const offered = (await picker.getByRole('button').allTextContents()).map((t) => t.trim());
  const at = (name: string) => offered.indexOf(name);
  expect(at('Food & beverage')).toBeGreaterThan(-1);
  expect(at('Food & beverage')).toBeLessThan(at('Household'));
  expect(at('Cafe & dessert')).toBeLessThan(at('Takeaways'));
  await page.keyboard.press('Escape');

  // The Overview's income column follows the list: Business earnings first now, though Salary & wages is bigger.
  await page.goto('/transactions');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toHaveAttribute('aria-label', /^Business earnings:/);
  await expect(sources.nth(1)).toHaveAttribute('aria-label', /^Salary & wages:/);
  await flow.scrollIntoViewIfNeeded();
  await shot(page, '4-overview');
});
