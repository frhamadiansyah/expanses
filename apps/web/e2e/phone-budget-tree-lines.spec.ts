import { addMonths, isoDate, monthOf } from '@expanses/core';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { budgetTab, setBudget } from './budget';

/*
 * Budget tree lines (owner, 28 Nov 2026; mockup 2026-11-28-goals-batch.html section 20, then subcategory-icons 2b):
 * the Assets page's thin line drops from under an open parent's icon and turns into each budgeted sub-category,
 * stopping at the last child's turn. A folded parent draws no stem. Sub-categories show their own icons (owner, 28 Nov
 * 2026, 2b), laid out as the Assets page's tree children: icon on the parent name's edge, centred on the row (a
 * two-line Spending row too), the line turning in at its centre.
 *
 * With MOCK_SHOTS set it also writes the screenshots in docs/mockups/2026-11-28-budget-tree-lines-built/. Invented
 * figures.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-28-budget-tree-lines-built/', import.meta.url));

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string, date?: string) {
  await addTransaction(page, { description: what, paidWith: 'Bank Sample', category, amount, date });
}

type Box = { x: number; y: number; width: number; height: number };
const box = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const middle = (b: Box) => b.y + b.height / 2;
/** A row's tree lines: the vertical one (and rails), the elbow, and an open parent's stem — all 1 px spans. */
const verticals = (row: Locator) => row.locator('span.absolute.w-px');
const elbow = (row: Locator) => row.locator('span.absolute.h-px');

/**
 * A sub-category under an open parent (owner, 28 Nov 2026: sub-categories show their icons): its own 24 px icon on the
 * parent's name edge, centred on the row, its name 34 px past it; the line down from the parent icon's centre, turning
 * in at the child icon's centre and ending 6 px before it, stopping there on the last child; the hairline above the
 * first child from the parent's name, above the others from their own.
 */
async function expectChild(row: Locator, name: Locator, parentIconX: number, parentNameX: number, place: { first: boolean; last: boolean }) {
  const rowBox = await box(row);
  const icon = await box(row.locator('.rounded-full').first());
  const nameBox = await box(name);
  const turn = await box(elbow(row));
  const down = await box(verticals(row).first());
  expect(icon.width).toBeCloseTo(24, 0);
  expect(Math.abs(icon.x - parentNameX)).toBeLessThanOrEqual(1);
  expect(nameBox.x - icon.x).toBeCloseTo(34, 0);
  expect(Math.abs(middle(icon) - middle(rowBox))).toBeLessThanOrEqual(1);
  expect(Math.abs(turn.y + turn.height / 2 - middle(icon))).toBeLessThanOrEqual(1);
  expect(icon.x - (turn.x + turn.width)).toBeCloseTo(6, 0);
  expect(Math.abs(down.x + 0.5 - parentIconX)).toBeLessThanOrEqual(1);
  expect(Math.abs(turn.x + 0.5 - parentIconX)).toBeLessThanOrEqual(1);
  expect(Math.abs(down.y - rowBox.y)).toBeLessThanOrEqual(0.5);
  if (place.last) expect(Math.abs(down.y + down.height - turn.y)).toBeLessThanOrEqual(1);
  else expect(Math.abs(down.y + down.height - (rowBox.y + rowBox.height))).toBeLessThanOrEqual(0.5);
  const hairline = row.locator('span.absolute.top-0[class*="ph-hair"]');
  if ((await hairline.count()) > 0) expect(Math.abs((await box(hairline.first())).x - (place.first ? parentNameX : nameBox.x))).toBeLessThanOrEqual(1);
}

async function iconCentreX(row: Locator) {
  // The row's tinted circle: the first rounded-full child.
  const icon = await box(row.locator('.rounded-full').first());
  return icon.x + icon.width / 2;
}

async function shot(page: Page, name: string, tall = 1100) {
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

test('budget tree lines turn into each sub-category at its own icon, on Spending, Plan, No budget yet and Add a budget', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.MOCK_SHOTS) mkdirSync(out, { recursive: true });
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '30000000' });

  await page.goto('/transactions');
  await spend(page, 'Weekly shop', 'Groceries', '1250000');
  await spend(page, 'Cleaning things', 'Supplies', '300000');
  await spend(page, 'Dinner out', 'Restaurants', '650000');
  await spend(page, 'Coffee', 'Cafe & dessert', '350000');
  await spend(page, 'Barber', 'Personal care', '120000');
  // No budget on Transportation: its sub-categories wait under No budget yet.
  await spend(page, 'Ride home', 'Ride hailing', '64000');
  await spend(page, 'Full tank', 'Fuel cost', '480000');
  // Last month only: ＋ Add a budget shows it lighter after its mark.
  await spend(page, 'Noodle place', 'Restaurants', '420000', `${addMonths(monthOf(isoDate()), -1)}-10`);

  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Supplies', '1750000');
  await setBudget(page, 'Food & beverage', '2000000');
  await setBudget(page, 'Cafe & dessert', '300000');
  await setBudget(page, 'Personal care', '400000');
  await page.reload();
  await budgetTab(page, 'Spending');

  // Spending, all open.
  const household = page.getByTestId('budget-group-Household');
  await expect(household).toHaveAttribute('aria-expanded', 'true');
  const iconX = await iconCentreX(household);
  const headingName = page.getByTestId('budget-group-Household-name');
  const headingNameX = (await box(headingName)).x;
  const groceries = page.getByTestId('line-Groceries');
  const supplies = page.getByTestId('line-Supplies');
  // Two-line rows as on Assets: the icon centred on the row, the line turning in at its centre.
  await expectChild(groceries, page.getByTestId('line-Groceries-name'), iconX, headingNameX, { first: true, last: false });
  await expectChild(supplies, page.getByTestId('line-Supplies-name'), iconX, headingNameX, { first: false, last: true });
  // The open heading's stem starts under its icon and runs to its foot.
  const stem = await box(verticals(household));
  const headingBox = await box(household);
  const icon = await box(household.locator('.rounded-full').first());
  expect(Math.abs(stem.x + 0.5 - iconX)).toBeLessThanOrEqual(1);
  expect(stem.y).toBeGreaterThan(icon.y + icon.height);
  expect(Math.abs(stem.y + stem.height - (headingBox.y + headingBox.height))).toBeLessThanOrEqual(0.5);
  // A parent with its own budget (two lines): the stem under its icon, its child laid out the same.
  const food = page.getByTestId('line-Food & beverage');
  await expect(verticals(food)).toHaveCount(1);
  await expect(elbow(food)).toHaveCount(0);
  await expectChild(page.getByTestId('line-Cafe & dessert'), page.getByTestId('line-Cafe & dessert-name'), await iconCentreX(food), (await box(page.getByTestId('line-Food & beverage-name'))).x, { first: true, last: true });
  // A row with nothing under it draws no line.
  await expect(page.getByTestId('line-Personal care').locator('span.absolute.w-px, span.absolute.h-px')).toHaveCount(0);

  // No budget yet: opened, its sub-categories one line, laid out the same.
  const transport = page.getByTestId('no-budget-group-Transportation');
  await expect(verticals(transport)).toHaveCount(0);
  await transport.tap();
  await expect(transport).toHaveAttribute('aria-expanded', 'true');
  await expect(verticals(transport)).toHaveCount(1);
  const ride = page.getByTestId('uncapped-Ride hailing');
  const fuel = page.getByTestId('uncapped-Fuel cost');
  const [first, second] = (await ride.boundingBox())!.y < (await fuel.boundingBox())!.y ? [ride, fuel] : [fuel, ride];
  const transportName = (await box(page.getByTestId('no-budget-group-Transportation-name'))).x;
  await expectChild(first, first.getByTestId(/-name$/), await iconCentreX(transport), transportName, { first: true, last: false });
  await expectChild(second, second.getByTestId(/-name$/), await iconCentreX(transport), transportName, { first: false, last: true });
  await shot(page, '1-spending-all-open', 1300);

  // Folding: no stem, and the rows below keep their names' edge; the heading keeps its place.
  const before = { box: await box(household), name: await box(headingName) };
  await household.click();
  await expect(household).toHaveAttribute('aria-expanded', 'false');
  await expect(verticals(household)).toHaveCount(0);
  const after = { box: await box(household), name: await box(headingName) };
  expect(Math.abs(after.box.height - before.box.height)).toBeLessThan(1);
  expect(Math.abs(after.name.x - before.name.x)).toBeLessThan(1);
  await shot(page, '2-spending-household-folded', 1300);
  await household.click();
  await expect(household).toHaveAttribute('aria-expanded', 'true');

  // Plan: one-line rows, laid out the same; ＋ Add budget has no line.
  await budgetTab(page, 'Plan');
  const planGroceries = page.getByTestId('plan-budget-Groceries');
  await expect(planGroceries).toBeVisible();
  const planHousehold = page.getByTestId('budget-group-Household');
  const planIconX = await iconCentreX(planHousehold);
  const planHouseholdName = (await box(page.getByTestId('budget-group-Household-name'))).x;
  await expectChild(planGroceries, page.getByTestId('plan-budget-Groceries-name'), planIconX, planHouseholdName, { first: true, last: false });
  await expectChild(page.getByTestId('plan-budget-Supplies'), page.getByTestId('plan-budget-Supplies-name'), planIconX, planHouseholdName, { first: false, last: true });
  await expectChild(
    page.getByTestId('plan-budget-Cafe & dessert'),
    page.getByTestId('plan-budget-Cafe & dessert-name'),
    await iconCentreX(page.getByTestId('plan-budget-Food & beverage')),
    (await box(page.getByTestId('plan-budget-Food & beverage-name'))).x,
    { first: true, last: true },
  );
  await expect(verticals(page.getByTestId('plan-budget-Food & beverage'))).toHaveCount(1);
  await expect(page.getByTestId('add-budget-open').locator('span.absolute.w-px, span.absolute.h-px')).toHaveCount(0);
  // ＋ Add budget (owner, 28 Nov 2026): the ＋ in a 28 px circle where a category's icon stands, the words on the names' edge.
  const addRow = page.getByTestId('add-budget-open');
  const plus = await box(addRow.locator('.rounded-full').first());
  const householdIcon = await box(planHousehold.locator('.rounded-full').first());
  expect(Math.abs(plus.x - householdIcon.x)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(plus.width - householdIcon.width)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((await box(addRow.getByText('Add budget', { exact: true }))).x - (await box(page.getByTestId('budget-group-Household-name'))).x)).toBeLessThanOrEqual(1);
  await shot(page, '3-plan-all-open', 1500);

  // ＋ Add a budget's tree, drawn as Plan's (owner, 28 Nov 2026): parent with its icon and the stem under it, its
  // sub-categories with their own smaller icons, laid out the same.
  await addRow.click();
  const sheet = page.getByRole('dialog', { name: 'Add a budget' });
  await expect(sheet).toBeVisible();
  const sheetHousehold = sheet.getByTestId('add-row-Household');
  await expect(verticals(sheetHousehold)).toHaveCount(1);
  await expect(elbow(sheetHousehold)).toHaveCount(0);
  const sheetIconX = await iconCentreX(sheetHousehold);
  const sheetGroceries = sheet.getByTestId('add-row-Groceries');
  const sheetHouseholdName = (await box(sheet.getByTestId('add-row-Household-name'))).x;
  await expectChild(sheetGroceries, sheet.getByTestId('add-row-Groceries-name'), sheetIconX, sheetHouseholdName, { first: true, last: false });
  // The same type as Plan's rows: name 14 px medium; the right end as before (budget in ink, last month with its mark).
  const font = (locator: Locator) => locator.evaluate((node) => `${getComputedStyle(node).fontSize} ${getComputedStyle(node).fontWeight}`);
  expect(await font(sheet.getByTestId('add-row-Household-name'))).toBe(await font(page.getByTestId('budget-group-Household-name')));
  expect(await font(sheet.getByTestId('add-row-Groceries-name'))).toBe(await font(page.getByTestId('plan-budget-Groceries-name')));
  await expect(sheetGroceries).toContainText('5.000.000');
  await expect(sheet.getByTestId('add-row-Restaurants').getByLabel('Last month')).toBeVisible();
  // A search keeps the parent's card with only the rows that match, in the same look.
  await sheet.getByRole('searchbox', { name: 'Search categories' }).or(sheet.getByLabel('Search categories')).first().fill('Groc');
  await expect(sheet.getByTestId('add-row-Supplies')).toHaveCount(0);
  await expectChild(sheetGroceries, sheet.getByTestId('add-row-Groceries-name'), sheetIconX, sheetHouseholdName, { first: true, last: true });
  await sheet.getByRole('searchbox', { name: 'Search categories' }).or(sheet.getByLabel('Search categories')).first().fill('');
  await expect(sheet.getByTestId('add-row-Supplies')).toBeVisible();
  if (process.env.MOCK_SHOTS) {
    await page.setViewportSize({ width: 390, height: 1300 });
    await sheet.getByTestId('add-row-Food & beverage').evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}4-add-budget-sheet.png` });
    await page.setViewportSize({ width: 390, height: 844 });
  }
});
