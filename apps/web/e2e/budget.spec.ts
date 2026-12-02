import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addRow, budgetTab, monthSoFar, openAddBudget, openCapFromAdd, openCapOf, setBudget } from './budget';
import { openGoalForm } from './goals';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spendOnDinner(page: Page, amount: string) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Checking', balance: '20000000' });

  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Steak', paidWith: 'BCA Checking', category: 'Restaurants', amount: amount });
  await expect(page.getByText('Warung Steak')).toBeVisible();
}

test('a cap on a parent counts what its children spent, and an over cap is listed as over', async ({ page }) => {
  await spendOnDinner(page, '500000');

  await page.goto('/budget');
  await setBudget(page, 'Food & beverage', '300000');

  // 500.000 spent under Restaurants against a 300.000 cap on the parent: its row says so, in the Budgeted group.
  const line = page.getByTestId('line-Food & beverage');
  // The figure alone, "−" when over (tree B, owner 27 Nov 2026); the label still says it in words.
  await expect(line.getByTestId('budget-figure')).toHaveText('\u2212200.000');
  // Its box (owner, 28 Nov 2026, C6e): the share in the grey line once over.
  await expect(line.getByTestId('box-of')).toHaveText('167% of 300.000');
  await expect(line).toHaveAttribute('aria-label', 'Food & beverage, 200.000 over, 500.000 of 300.000');
  // The gauge says the month is over, and by how much: a "−" in plain ink (O1).
  await expect(page.getByTestId('left-to-spend').getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Over budget by Rp\s?200\.000$/);
  await expect(page.getByTestId('left-to-spend').getByTestId('gauge-figure')).toHaveText(/^\u2212Rp\s?200\.000$/);

  // The row opens its cap: what was spent against it is a figure to use.
  await line.click();
  const sheet = page.getByRole('dialog', { name: 'Food & beverage' });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('300.000');
  await expect(sheet.getByRole('button', { name: 'Spent so far, 500.000' })).toBeVisible();
});

test('every spending category can be budgeted from Plan › ＋ Add, capped or not', async ({ page }) => {
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, 'Personal care');
  const field = sheet.getByLabel('Amount', { exact: true });
  await expect(field).toHaveValue('');
  await field.fill('400000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByTestId('plan-budget-Personal care')).toContainText('400.000');
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('line-Personal care').getByTestId('box-of')).toHaveText('of 400.000');
});

test('an override changes one month and leaves the next alone', async ({ page }) => {
  await page.goto('/budget');
  await setBudget(page, 'Food & beverage', '1000000');
  await expect(page.getByTestId('line-Food & beverage')).toContainText('1.000.000');

  await setBudget(page, 'Food & beverage', '9000000', true);
  await expect(page.getByTestId('line-Food & beverage')).toContainText('9.000.000');
  let sheet = await openCapOf(page, 'Food & beverage');
  await expect(sheet.getByLabel('Just this month')).toBeChecked();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByTestId('line-Food & beverage').getByTestId('box-of')).toHaveText('of 1.000.000');
  sheet = await openCapOf(page, 'Food & beverage');
  await expect(sheet.getByLabel('Just this month')).not.toBeChecked();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('1.000.000');
});

test('Remove budget takes the cap off, and the category is uncapped again', async ({ page }) => {
  await page.goto('/budget');
  await setBudget(page, 'Transportation', '900000');
  await expect(page.getByTestId('line-Transportation')).toBeVisible();

  await page.getByTestId('line-Transportation').click();
  await page.getByRole('dialog', { name: 'Transportation' }).getByRole('button', { name: 'Remove budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('line-Transportation')).toHaveCount(0);
  // Nothing was spent on it, so it waits in ＋ Add with a dash, its sheet empty, rather than under No budget yet.
  const add = await openAddBudget(page);
  await expect(addRow(add, 'Transportation')).toContainText('—');
  await addRow(add, 'Transportation').click();
  await expect(page.getByRole('dialog', { name: 'Transportation' }).getByLabel('Amount', { exact: true })).toHaveValue('');
});

test('the plan divides a typed take-home, and a bonus month is that month alone', async ({ page }) => {
  await page.goto('/budget');
  await setBudget(page, 'Food & beverage', '5000000');
  await budgetTab(page, 'Plan');

  await page.getByTestId('income-line').click();
  let sheet = page.getByRole('dialog', { name: 'Take-home' });
  await sheet.getByLabel('Take-home', { exact: true }).fill('25000000');
  await sheet.getByRole('button', { name: 'Save take-home' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect(page.getByTestId('income-line')).toContainText('25.000.000');
  await expect(page.getByTestId('caps-total')).toContainText('5.000.000');
  // Nothing owed and no goals, so 20 juta is left unplanned.
  await expect(page.getByTestId('left-over-plan')).toContainText('20.000.000');
  await expect(page.getByTestId('plan-legend')).toContainText('Unplanned');

  // A bonus month: just this month, and the next is the usual figure again.
  await page.getByTestId('income-line').click();
  sheet = page.getByRole('dialog', { name: 'Take-home' });
  await sheet.getByLabel('Take-home', { exact: true }).fill('40000000');
  await sheet.getByLabel('Just this month').check();
  await sheet.getByRole('button', { name: 'Save take-home' }).click();
  await expect(page.getByTestId('income-line')).toContainText('40.000.000');
  await expect(page.getByTestId('income-line')).toContainText('Just this month');

  // The Plan tab has no month: the usual figure is a tap away, and comes back as it was.
  await page.getByTestId('income-line').click();
  await page.getByRole('dialog', { name: 'Take-home' }).getByRole('button', { name: 'Use the usual take-home' }).click();
  await expect(page.getByTestId('income-line')).toContainText('25.000.000');
  await expect(page.getByTestId('income-line')).not.toContainText('Just this month');
});

test('what the month has left so far opens inside the Left to spend card', async ({ page }) => {
  await page.goto('/budget');
  await monthSoFar(page);
  await expect(page.getByTestId('left-over-actual')).toContainText('0');
});

test('a goal is listed on the plan with what it needs a month', async ({ page }) => {
  await page.goto('/goals');
  await openGoalForm(page, 'Education');
  await page.getByLabel('Name', { exact: true }).fill('School fees');
  await page.getByLabel(/Cost today/).first().fill('120000000');
  await page.getByLabel('Due by').first().fill('2030-06-30');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(page.getByTestId('goal-row').filter({ hasText: 'School fees' }).first()).toBeVisible();

  await page.goto('/budget');
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('savings-School fees')).toHaveAttribute('aria-label', /^School fees, [\d.]+ a month$/);
});
