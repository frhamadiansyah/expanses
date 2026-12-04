import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { budgetCells, budgetRow, capField, openCapOf, openEditBudgets, typeBudget } from './budget';
import { macV2 } from './mac-detail';

// Mac Budget's Categories typing table (and its gauge and split box) is v2's since option B (owner 2026-11-23): this
// file reads them, so the wide screen draws them. The phone is not affected.
test.beforeEach(async ({ page }) => {
  await macV2(page);
});

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('a category that spent is a Set… away from its budget, typed in its own cell, and its sheet opens ready to type', async ({ page }) => {
  // Reads Needs a look, a v2 part of Mac Budget.
  await macV2(page);
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Corner shop', paidWith: 'Bank Sample', category: 'Personal care', amount: '85000' });

  await page.goto('/budget');
  // Under No budget yet, with what it spent and a Set… where its budget goes.
  const row = budgetCells(page, 'Personal care');
  await expect(row.budget).toHaveText('Set…');
  await expect(row.spent).toHaveText('85.000');
  await expect(page.getByTestId('needs-a-look')).toContainText('1 category without a budget');
  await typeBudget(page, 'Personal care', '85000');
  await expect(row.budget).toHaveText('85.000');
  await expect(row.left).toHaveText('0');
  await expect(page.getByTestId('needs-a-look')).not.toContainText('without a budget');

  // Its sheet, from the side peek, opens on the figure selected: typing replaces it.
  const sheet = await openCapOf(page, 'Personal care');
  const again = sheet.getByLabel('Amount', { exact: true });
  await expect(again).toBeFocused();
  await page.keyboard.type('120000');
  await expect(again).toHaveValue('120.000');
});

test('Edit budgets sets several caps at once; a yearly one goes to the Yearly budget, never the month', async ({ page }) => {
  await page.goto('/budget');
  const screen = await openEditBudgets(page);
  const care = await capField(screen, 'Personal care');
  await care.field.fill('300000');
  await care.field.press('Enter');
  const transport = await capField(screen, 'Transportation');
  await transport.field.fill('1200000');
  await screen.getByLabel(`${transport.label} every`).selectOption('yearly');
  // A year with no sinking fund is the Yearly budget's (owner, 3 Dec 2026): the month plans only Personal care.
  await expect(screen.getByTestId('edit-budgeted')).toContainText('300.000');

  await page.getByRole('button', { name: 'Save budgets' }).click();
  await expect(page.getByTestId('edit-budgets')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).toBeVisible();
  await expect(budgetCells(page, 'Personal care').left).toHaveText('300.000');
  await expect(budgetRow(page, 'All Transportation')).toHaveCount(0);
  await expect(budgetRow(page, 'Transportation')).toHaveCount(0);
  // On the Yearly budget, 1.200.000 a year.
  await page.getByTestId('budget-page-switch').click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  await expect(page.getByTestId('yearly-plan-row-Transportation')).toContainText('1.200.000');
});

test('a cap of nothing keeps Edit budgets open, names its row, and saves none of the others', async ({ page }) => {
  await page.goto('/budget');
  const screen = await openEditBudgets(page);
  await (await capField(screen, 'Personal care')).field.fill('300000');
  const transport = await capField(screen, 'Transportation');
  await transport.field.fill('0');
  await page.getByRole('button', { name: 'Save budgets' }).click();
  await expect(screen.getByRole('alert')).toContainText(`${transport.label}: A budget must be above zero`);
  await expect(page.getByTestId('edit-budgets')).toBeVisible();
  // The refused row is where the reader is taken, however far down the list it sits: focused, and on screen.
  await expect(transport.field).toBeFocused();
  await expect(transport.field).toBeInViewport();

  await page.goto('/budget');
  await expect(budgetRow(page, 'Personal care')).toHaveCount(0);
});

test('back from Edit budgets with changes asks first; without them it simply goes back', async ({ page }) => {
  await page.goto('/budget');
  await openEditBudgets(page);
  await page.getByRole('button', { name: /Budget/ }).first().click();
  await expect(page.getByTestId('budget-page')).toBeVisible();

  const screen = await openEditBudgets(page);
  await (await capField(screen, 'Personal care')).field.fill('50000');
  page.removeAllListeners('dialog');
  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  await page.getByRole('button', { name: /Budget/ }).first().click();
  await expect.poll(() => asked).toBe('Discard changes?');
  await expect(page.getByTestId('edit-budgets')).toBeVisible();
});
