import { expect, test } from '@playwright/test';
import { openDrawer } from './budget';

test('a yearly line is typed at phone width and counted as a twelfth of the year', async ({ page }) => {
  await page.goto('/budget');
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Plan' }).tap();
  await page.getByTestId('add-budget-open').tap();
  await page.getByTestId('add-row-Groceries').tap();
  const sheet = page.getByRole('dialog', { name: 'Groceries' });
  const field = sheet.getByLabel('Cap', { exact: true });
  await sheet.getByLabel('Every', { exact: true }).selectOption('yearly');
  await field.tap();
  await field.pressSequentially('2400000', { delay: 30 });
  await expect(sheet).toContainText('200.000');
  await sheet.getByRole('button', { name: 'Save budget' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('caps-total')).toContainText('200.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('2.400.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('a year');

  await openDrawer(page, 'Household');
  await expect(page.getByTestId('line-Groceries')).toContainText(' of 200.000');
  await page.getByTestId('line-Groceries').tap();
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Cap', { exact: true })).toHaveValue('2.400.000');
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Every')).toHaveValue('yearly');
});
