import { expect, type Locator, type Page, test } from '@playwright/test';
import { currencyRow, setCurrency } from './currency-field';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addCap, budgetTab, openCapOf, openDrawer } from './budget';
import { editGoal, openGoalForm, openWorking } from './goals';
import { goalCard, goalRow } from './set-aside';
import { expectNeed, markNeed, openCategory } from './categories';

/**
 * The health-ratio combinations (spec §15, Part 1 rows), rows 2, 7, 9, 11 and 13 at phone width.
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
async function cap(page: Page, option: string, every: 'daily' | 'weekly' | 'monthly' | 'months-3' | 'yearly', figure: string) {
  await addCap(page, { option, every, amount: figure, typed: true });
}

test('row 2 — Food & beverage lifestyle: essential counts groceries only', async ({ page }) => {
  await setUp(page);
  await markFoodLifestyle(page);
  // The ratios left the Overview for a screen of their own behind the gauge in the corner.
  await page.goto('/net-worth/health');
  // Rp 17 jt against Rp 2 jt of essential spending.
  await expect(emergencyCard(page)).toContainText('8,5 months');
});

test('row 7 — a weekly line overridden for one month keeps its unit, and next month is the week again', async ({ page }) => {
  // A week is counted by the month's Mondays (Budget C), as the desktop row 7 reads it: five in November 2026.
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.goto('/budget');
  await cap(page, '— Groceries', 'weekly', '500000');
  await budgetTab(page, 'Plan');
  // Plan reads the week's average month, rounded: 500.000 × 52 ÷ 12 → 2.167.000 (owner, 27 Nov 2026).
  await expect(page.getByTestId('caps-total')).toContainText('2.167.000');

  let sheet = await openCapOf(page, '— Groceries');
  await sheet.getByLabel('Just this month').check();
  // An override is a month's figure: no Every, and the amount is monthly.
  await expect(sheet.getByLabel('Every')).toHaveCount(0);
  await type(sheet.getByLabel('Amount', { exact: true }), '3000000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await budgetTab(page, 'Plan');
  // The month's own figure is Spending's: the Plan plans every month alike.
  await expect(page.getByTestId('caps-total')).toContainText('2.167.000');

  // The month's own figure, and the week it was planned in still behind it.
  sheet = await openCapOf(page, '— Groceries');
  await expect(sheet.getByLabel('Just this month')).toBeChecked();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('3.000.000');
  await sheet.getByLabel('Just this month').uncheck();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('500.000');
  await expect(sheet.getByLabel('Every')).toHaveValue('weekly');
  // Closed with the switch turned off and not saved: the sheet asks, and Discard changes leaves the month's figure.
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('discard-changes').click();

  // Next month on Spending (the Plan tab has no month): the week again, not this month's own figure.
  await page.getByRole('button', { name: 'Next month' }).click();
  await openDrawer(page, 'Household');
  // December holds four Mondays; Spending rows are two lines always, the repeat said only on Plan and in the sheet.
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', /of 2\.000\.000$/);
  await expect(page.getByTestId('line-Groceries')).not.toHaveAttribute('aria-label', /3\.000\.000/);
  sheet = await openCapOf(page, '— Groceries');
  await expect(sheet.getByLabel('Just this month')).not.toBeChecked();
});
test('row 9 — a workspace that reads in dollars types and converts in cents', async ({ page }) => {
  // A week is counted by the month's Mondays (Budget C): five in November 2026.
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  // A phone reaches the workspaces from Cashflow's ⋯.
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Studio');
  await sheet.getByLabel('Starts with').selectOption({ label: 'Copy from Personal' });
  await setCurrency(currencyRow(sheet, 'Reads in'), 'USD');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
  await page.goto('/transactions');

  await page.goto('/budget');
  await addCap(page, { option: '— Groceries', amount: '10,00', every: 'weekly', typed: true });
  await budgetTab(page, 'Plan');
  // Its average month, 43,33, to the whole dollar on Plan.
  await expect(page.getByTestId('caps-total')).toContainText('43,00');
  const again = await openCapOf(page, '— Groceries');
  await expect(again.getByLabel('Amount', { exact: true })).toHaveValue('10,00');
  await expect(again.getByLabel('Every')).toHaveValue('weekly');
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
