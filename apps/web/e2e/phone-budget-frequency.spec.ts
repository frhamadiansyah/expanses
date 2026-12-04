import { expect, test } from '@playwright/test';

/*
 * A Year is an amount due once a year, in the month it starts in (budget amounts, owner 27 Nov 2026). With no sinking
 * fund it is the Yearly budget's (owner, 3 Dec 2026): typed from the monthly Plan, it goes to the Yearly budget page,
 * never the monthly one. Invented figures; the clock stands on 25 Nov 2026.
 */
test('a yearly line is typed at phone width and goes to the Yearly budget, not the monthly page', async ({ page }) => {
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
  await expect(page.getByTestId('caps-total')).toContainText('0');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveCount(0);

  // On the Yearly budget: 2.400.000 a year, in November, and its sheet as it was typed.
  await page.getByTestId('budget-page-switch').tap();
  const row = page.getByTestId('yearly-plan-row-Groceries');
  await expect(row).toContainText('2.400.000');
  await expect(row).toContainText('Nov');
  await row.tap();
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Amount', { exact: true })).toHaveValue('2.400.000');
  await expect(page.getByRole('dialog', { name: 'Groceries' }).getByLabel('Every')).toHaveValue('yearly');
  await page.keyboard.press('Escape');

  // The monthly Spending has no Groceries line in its month either.
  await page.getByTestId('budget-page-switch').tap();
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Spending' }).tap();
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  await expect(page.getByTestId('line-Groceries')).toHaveCount(0);
});
