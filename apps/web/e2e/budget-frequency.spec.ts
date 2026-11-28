import { expect, test } from '@playwright/test';
import { addCap, budgetTab, openCapOf, openDrawer } from './budget';

// Budget C (2026-11-25): a week is counted by the month's Mondays. November 2026 holds five.
test.beforeEach(async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
});

test('a weekly line is shown and counted by the Mondays of the month', async ({ page }) => {
  await page.goto('/budget');
  await addCap(page, { option: '— Groceries', amount: '500000', every: 'weekly', typed: true });

  // Folded under its parent, and read a month at a time.
  await openDrawer(page, 'Household');
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', /of 2\.500\.000$/);
  // How it repeats is said on Plan, not on Spending (owner, 27 Nov 2026).
  await expect(page.getByTestId('line-Groceries').getByTestId('budget-repeat')).toHaveCount(0);
  await budgetTab(page, 'Plan');
  // Plan reads its average month, rounded: 500.000 × 52 ÷ 12 = 2.166.667, shown as ≈ 2.167.000.
  await expect(page.getByTestId('caps-total')).toContainText('2.167.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveAttribute('aria-label', 'Groceries, 500.000 a week, about 2.167.000 a month');

  // The cap keeps the unit it was typed in.
  const again = await openCapOf(page, '— Groceries');
  await expect(again.getByLabel('Amount', { exact: true })).toHaveValue('500.000');
  await expect(again.getByLabel('Every')).toHaveValue('weekly');
});
