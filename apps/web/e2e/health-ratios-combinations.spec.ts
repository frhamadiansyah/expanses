import { expect, type Locator, type Page, test } from '@playwright/test';
import { currencyRow, setCurrency } from './currency-field';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addCap, budgetCells, budgetTab, capField, openCapOf, openDrawer, openEditBudgets } from './budget';
import { openIncomeSplit } from './essential-split';
import { editGoal, openGoalForm, openWorking } from './goals';
import { goalCard, goalRow } from './set-aside';
import { countsAs, expectNeed, markNeed, openCategory } from './categories';
import { macV2 } from './mac-detail';

// Mac Budget's Categories typing table (and its gauge and split box) is v2's since option B (owner 2026-11-23): this
// file reads them, so the wide screen draws them. The phone is not affected.
test.beforeEach(async ({ page }) => {
  await macV2(page);
});

/**
 * The health-ratio combinations (spec §15, Part 1 rows), one test a row, at desktop width.
 *
 * Every figure is typed a key at a time, as a person types it, and every assertion is a figure. The set-up is a
 * bank at Rp 20.000.000, Groceries Rp 2.000.000 and Home catering Rp 1.000.000: Rp 17.000.000 is left and
 * Rp 3.000.000 went out, Rp 1.000.000 of it under Food & beverage.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function type(field: Locator, figure: string) {
  await field.click();
  await field.clear();
  await field.pressSequentially(figure, { delay: 30 });
}

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '2000000', keyByKey: true });
  // Home catering: under Food & beverage and essential built in, so nothing marked reads as before the built-in marks.
  await addTransaction(page, { description: 'Katering rumah', paidWith: 'BCA Tahapan', category: 'Home catering', amount: '1000000', keyByKey: true });
}

/** Row 2's marks: Food & beverage lifestyle, so Home catering inherits it over its built-in Essential. */
async function markFoodLifestyle(page: Page) {
  await markNeed(page, 'Food & beverage', 'Lifestyle');
  await openCategory(page, 'Home catering');
  await expectNeed(page, 'Home catering', 'Lifestyle', 'Follows Food & beverage');
}

function emergencyCard(page: Page) {
  return page.locator('section', { has: page.getByRole('heading', { name: 'Liquidity ratio', exact: true }) }).last();
}

/** Switches what the emergency fund counts — on the Settings page behind the ⚙ — and comes back to the tiles. */
async function countEmergency(page: Page, base: 'Essential spending' | 'All spending') {
  await page.locator('header').getByRole('link', { name: 'Settings' }).click();
  const group = page.getByRole('radiogroup', { name: 'Liquidity ratio counts' });
  await group.getByRole('radio', { name: base }).click();
  await expect(group.getByRole('radio', { name: base })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Financial health' }).click();
  await expect(page).toHaveURL(/\/net-worth\/health$/);
}

/** Adds a goal from a template and leaves the browser on the goal's own page, where its working is read. */
async function addFromTemplate(page: Page, template: string, amount?: string) {
  await page.goto('/goals');
  await openGoalForm(page, template);
  if (amount) await type(page.getByLabel(/Cost today/).first(), amount);
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  // The save lands as a row on the list; the goal's own page is opened from it, where the working is opened next.
  await expect(goalRow(page, template)).toBeVisible();
  await goalCard(page, template);
}

/** Caps a category in a unit, the amount typed a key at a time, and waits for the sheet to close on it. */
async function cap(page: Page, option: string, every: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly', figure: string) {
  await addCap(page, { option, every, amount: figure, typed: true });
}

test('row 1 — nothing marked: essential and all read the same months', async ({ page }) => {
  await setUp(page);
  await page.goto('/net-worth/health');
  const card = emergencyCard(page);
  await expect(card).toContainText('5,7 months');
  // No goal, so the flat guide: 5,7 is inside it.
  await expect(card).toContainText('3–6 months');
  await expect(card).toContainText('On track');
  await countEmergency(page, 'All spending');
  await expect(card).toContainText('5,7 months');
});

test('row 2 — Food & beverage lifestyle: essential counts groceries only', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  await page.goto('/net-worth/health');
  // Rp 17 jt against Rp 2 jt of essential spending.
  await expect(emergencyCard(page)).toContainText('8,5 months');
});

test('row 3 — the same marks, counting all spending', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  await page.goto('/net-worth/health');
  await expect(emergencyCard(page)).toContainText('8,5 months');
  await countEmergency(page, 'All spending');
  await expect(emergencyCard(page)).toContainText('5,7 months');
});

test('row 4 — Home catering keeps its own essential mark under a lifestyle parent', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  await countsAs(page, 'Home catering').selectOption('essential');
  await expectNeed(page, 'Home catering', 'Essential', 'Custom');
  await page.goto('/net-worth/health');
  await expect(emergencyCard(page)).toContainText('5,7 months');
});

test('row 5 — an emergency goal typed by hand sizes itself on essential spending', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  await addFromTemplate(page, 'Emergency fund');
  // Six months of Rp 2 jt essential spending, under the figure on the goal's own page.
  await expect(page.getByTestId('goal-page')).toContainText('12.000.000');
});

test('row 6 — the same goal worked out counting all spending', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  await addFromTemplate(page, 'Emergency fund');
  await expect(page.getByTestId('goal-page')).toContainText('12.000.000');

  await openWorking(page);
  await type(page.getByLabel('Months of outgoings'), '6');
  await expect(page.getByText('Custom figure · the guide is 3')).toBeVisible();
  // What goes out a month is typed, not read from records: all spending, lifestyle included, is Rp 3 jt.
  await type(page.getByLabel('What goes out a month', { exact: true }), '3000000');
  await page.getByRole('button', { name: 'Save goal' }).click();
  // Six months of Rp 3 jt, lifestyle included.
  await expect(page.getByTestId('goal-page')).toContainText('18.000.000');
  await expect(page.getByTestId('goal-page')).not.toContainText('12.000.000');
});

test('row 7 — a weekly line overridden for one month keeps its unit, and next month is the week again', async ({ page }) => {
  // A week is counted by the month's Mondays (Budget C): five in November 2026, four in December.
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.goto('/budget');
  await cap(page, '— Groceries', 'weekly', '500000');
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('2.500.000');

  let sheet = await openCapOf(page, '— Groceries');
  await sheet.getByLabel('Just this month').check();
  // An override is a month's figure: no Every, and the amount is monthly.
  await expect(sheet.getByLabel('Every')).toHaveCount(0);
  await type(sheet.getByLabel('Amount', { exact: true }), '3000000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('3.000.000');

  // The month's own figure, and the week it was planned in still behind it.
  sheet = await openCapOf(page, '— Groceries');
  await expect(sheet.getByLabel('Just this month')).toBeChecked();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('3.000.000');
  await sheet.getByLabel('Just this month').uncheck();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('500.000');
  await expect(sheet.getByLabel('Every')).toHaveValue('weekly');
  await sheet.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Next month' }).click();
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('2.000.000');
  sheet = await openCapOf(page, '— Groceries');
  await expect(sheet.getByLabel('Just this month')).not.toBeChecked();
});
test('row 8 — five units, and the total is the sum of the converted lines', async ({ page }) => {
  // A day and a week are counted in November 2026 (Budget C): 30 days, 5 Mondays.
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.goto('/budget');
  await cap(page, '— Groceries', 'daily', '50000');
  await cap(page, 'Utilities', 'weekly', '500000');
  await cap(page, 'Transportation', 'monthly', '900000');
  await cap(page, 'Education', 'quarterly', '15386000');
  await cap(page, 'Personal care', 'yearly', '2400000');
  // 1.500.000 + 2.500.000 + 900.000 + 5.128.667 + 200.000 — a day × 30, a week × 5 Mondays; a quarter and a year their
  // average month, never the typed figures.
  await openDrawer(page, 'Household');
  // Each as its month, how it was typed beside it: a day or a week by its own figure (Budget C), a quarter or a year by its unit.
  await expect(budgetCells(page, 'Groceries').budget).toHaveText('50.000 a day · 1.500.000');
  await expect(budgetCells(page, 'All Education').budget).toHaveText('quarterly · 5.128.667');
  await expect(budgetCells(page, 'All Personal care').budget).toHaveText('yearly · 200.000');
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('10.228.667');

  // Each cap keeps what was typed and the unit it was typed in.
  for (const [option, figure, every] of [['— Groceries', '50.000', 'daily'], ['Education', '15.386.000', 'months-3'], ['Personal care', '2.400.000', 'yearly']] as const) {
    const sheet = await openCapOf(page, option);
    await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue(figure);
    await expect(sheet.getByLabel('Every')).toHaveValue(every);
    await sheet.getByRole('button', { name: 'Close' }).click();
  }
});
test('row 9 — a workspace that reads in dollars types and converts in cents', async ({ page }) => {
  // A week is counted by the month's Mondays (Budget C): five in November 2026.
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.goto('/');
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Studio');
  await sheet.getByLabel('Starts with').selectOption({ label: 'Copy from Personal' });
  await setCurrency(currencyRow(sheet, 'Reads in'), 'USD');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Studio');

  await page.goto('/budget');
  const screen = await openEditBudgets(page);
  const { field, label } = await capField(screen, '— Groceries');
  await screen.getByLabel(`${label} every`).selectOption('weekly');
  await type(field, '10,00');
  // 1.000 cents × 5 Mondays = 5.000 cents.
  await expect(screen.getByTestId('edit-budgeted')).toContainText('50,00');
  await page.getByRole('button', { name: 'Save budgets' }).click();
  await expect(page.getByTestId('edit-budgets')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).toBeVisible();
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('50,00');
  const again = await openCapOf(page, '— Groceries');
  await expect(again.getByLabel('Amount', { exact: true })).toHaveValue('10,00');
  await expect(again.getByLabel('Every')).toHaveValue('weekly');
});
test('row 10 — the month split into essential and lifestyle, on Cashflow and not on the Budget page', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  // The box left Budget › Spending (owner, 2 Dec 2026): the split is Cashflow › Income page 2's.
  await page.goto('/budget');
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  await expect(page.getByTestId('needs-essential-figure')).toHaveCount(0);
  // Income page 2 reads a month with income in it.
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary & wages', amount: '10000000', keyByKey: true });
  const split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-row-essential')).toContainText(/Rp\s?2\.000\.000/);
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(/Rp\s?1\.000\.000/);
});

test('row 1b — built-in marks: Restaurants is lifestyle, Life insurance is essential', async ({ page }) => {
  // The month's split box (essential-spent…) is a v2 part of Mac Budget.
  await macV2(page);
  await setUp(page);
  await addTransaction(page, { description: 'Warung Steak', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '1000000', keyByKey: true });
  await addTransaction(page, { description: 'Premi jiwa', paidWith: 'BCA Tahapan', category: 'Life insurance', amount: '2000000', keyByKey: true });
  await page.goto('/net-worth/health');
  // Rp 14 jt left against Rp 5 jt of essential spending (groceries, home catering and the premium): 2,8 months.
  await expect(emergencyCard(page)).toContainText('2,8 months');
  await countEmergency(page, 'All spending');
  // Against all Rp 6 jt: 2,3 months.
  await expect(emergencyCard(page)).toContainText('2,3 months');

  // Insurance starts as Essential (owner, 28 Nov 2026): Cashflow › Income page 2 counts the premium there (the box left
  // Budget › Spending, 2 Dec 2026). It reads a month with income in it.
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary & wages', amount: '10000000', keyByKey: true });
  const split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-row-essential')).toContainText(/Rp\s?5\.000\.000/);
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(/Rp\s?1\.000\.000/);
});
test('row 11 — the sections hold: a holiday never lists under compulsory', async ({ page }) => {
  await addFromTemplate(page, 'Holiday', '15000000');
  await addFromTemplate(page, 'Emergency fund');
  // The sections are the ranking: whatever order the goals were added in, each lists in its own.
  await page.goto('/goals');
  const compulsory = page.getByTestId('goals-compulsory');
  await expect(compulsory).toContainText('Emergency fund');
  await expect(compulsory).not.toContainText('Holiday');
  await expect(page.getByTestId('goals-additional')).toContainText('Holiday');
  // The 15 jt is the goal's cost in today's money: the list and the card read it grown to its date, so it is read
  // where it was typed, in the goal's own form.
  await editGoal(await goalCard(page, 'Holiday'));
  await expect(page.getByLabel(/Cost today/).first()).toHaveValue('15.000.000');
});

test('row 12 — a working reopens on the answers and base it was saved with', async ({ page }) => {
  await setUp(page);
  await addFromTemplate(page, 'Emergency fund');
  await openWorking(page);
  await page.getByLabel('Household').selectOption('children');
  await page.getByLabel('Income').selectOption('irregular');
  await type(page.getByLabel('What goes out a month', { exact: true }), '3000000');
  await expect(page.getByLabel('Months of outgoings')).toHaveValue('24');
  await page.getByRole('button', { name: 'Save goal' }).click();
  // 24 months of Rp 3 jt, all spending — the target under the figure on the goal's own page.
  await expect(page.getByTestId('goal-page')).toContainText('72.000.000');

  await page.goto('/wallet');
  await page.goto('/goals');
  await goalCard(page, 'Emergency fund');
  await openWorking(page);
  await expect(page.getByLabel('Household')).toHaveValue('children');
  await expect(page.getByLabel('Income')).toHaveValue('irregular');
  await expect(page.getByLabel('What goes out a month', { exact: true })).toHaveValue('3.000.000');
  await expect(page.getByLabel('Months of outgoings')).toHaveValue('24');
  // The answers are the two rows above; the months row does not repeat them back.
  await expect(page.getByText(/with children, freelance/)).toHaveCount(0);
});

test('row 13 — the card grades against the household’s own months', async ({ page }) => {
  await setUp(page);
  await addFromTemplate(page, 'Emergency fund');
  await openWorking(page);
  await page.getByLabel('Household').selectOption('children');
  await expect(page.getByLabel('Months of outgoings')).toHaveValue('12');
  await page.getByRole('button', { name: 'Save goal' }).click();
  // 12 months of Rp 3 jt, under the figure on the goal's own page.
  await expect(page.getByTestId('goal-page')).toContainText('36.000.000');

  await page.goto('/net-worth/health');
  const card = emergencyCard(page);
  await expect(card).toContainText('5,7 months');
  await expect(card).toContainText('12 months · this household');
  // Below 12 ÷ 1,2 = 10 months: act, where the flat guide of row 1 called the same 5,7 months on track.
  await expect(card).toContainText('Act now');
});
