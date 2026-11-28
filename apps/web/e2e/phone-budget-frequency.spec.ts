import { expect, test } from '@playwright/test';
import { openDrawer } from './budget';

/*
 * A Year is an amount due once a year, in the month it starts in (budget amounts, owner 27 Nov 2026): the whole of it
 * in that month, and a twelfth on the Plan tab, "a month on average". Invented figures; the clock stands on 25 Nov 2026.
 */
test('a yearly line is typed at phone width, counted whole in its month and as a twelfth on Plan', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
  await page.goto('/budget');
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Plan' }).tap();
  await page.getByTestId('add-budget-open').tap();
  await page.getByTestId('add-row-Groceries').tap();
  const sheet = page.getByRole('dialog', { name: 'Groceries' });
  const field = sheet.getByLabel('Amount', { exact: true });
  await sheet.getByLabel('Every', { exact: true }).selectOption('yearly');
  await field.tap();
  await field.pressSequentially('2400000', { delay: 30 });
  // A year starts in the month on screen unless another is chosen.
  await expect(sheet.getByLabel('Starts in')).toHaveValue('2026-11');
  // No due line under it: Every and Starts in already say it.
  await expect(sheet.getByText(/Due in/)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Save budget' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('caps-total')).toContainText('200.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('200.000');
  await expect(page.getByTestId('plan-budget-Groceries').getByTestId('budget-approx')).toBeVisible();

  await openDrawer(page, 'Household');
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', /of 2\.400\.000$/);
  await page.getByTestId('line-Groceries').tap();
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Amount', { exact: true })).toHaveValue('2.400.000');
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Every')).toHaveValue('yearly');
  await page.keyboard.press('Escape');

  // December: nothing of it is due.
  await page.getByRole('button', { name: 'Next month' }).tap();
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', /of 0$/);
});
