import { macV2 } from './mac-detail';
import { expect, test } from '@playwright/test';
import { budgetCells, budgetTab, capField, openCapOf, openDrawer, openEditBudgets } from './budget';

// Mac Budget's Categories typing table (and its gauge and split box) is v2's since option B (owner 2026-11-23): this
// file reads them, so the wide screen draws them. The phone is not affected.
test.beforeEach(async ({ page }) => {
  await macV2(page);
});

// Budget C (2026-11-25): a week is counted by the month's Mondays. November 2026 holds five.
test.beforeEach(async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
});

test('a weekly line is shown and counted by the Mondays of the month', async ({ page }) => {
  await page.goto('/budget');
  const screen = await openEditBudgets(page);
  const { field, label } = await capField(screen, '— Groceries');
  await screen.getByLabel(`${label} every`).selectOption('weekly');
  await field.click();
  await field.pressSequentially('500000', { delay: 30 });
  await expect(screen.getByTestId('edit-budgeted')).toContainText('2.500.000');
  await page.getByRole('button', { name: 'Save budgets' }).click();
  await expect(page.getByTestId('edit-budgets')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).toBeVisible();

  // Folded under its parent, and read a month at a time.
  await openDrawer(page, 'Household');
  await expect(budgetCells(page, 'Groceries').budget).toHaveText('500.000 a week · 2.500.000');
  await expect(budgetCells(page, 'Groceries').left).toHaveText('2.500.000');
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('caps-total')).toContainText('2.500.000');

  // The cap keeps the unit it was typed in.
  const again = await openCapOf(page, '— Groceries');
  await expect(again.getByLabel('Amount', { exact: true })).toHaveValue('500.000');
  await expect(again.getByLabel('Every')).toHaveValue('weekly');
});
