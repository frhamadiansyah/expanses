import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addCap, addRow, openAddBudget, openCapFromAdd, openPlan } from './budget';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('a category that spent is a Set away from its cap, and the sheet opens ready to type', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Corner shop', paidWith: 'Bank Sample', category: 'Personal care', amount: '85000' });

  await page.goto('/budget');
  await page.getByTestId('uncapped-Personal care').click();
  const sheet = page.getByRole('dialog', { name: 'Personal care' });
  const cap = sheet.getByLabel('Amount', { exact: true });
  await expect(cap).toBeFocused();
  // Spent so far is offered; taking it fills the Cap row, monthly.
  await sheet.getByRole('button', { name: 'Spent so far, 85.000' }).click();
  await expect(cap).toHaveValue('85.000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByTestId('line-Personal care')).toHaveAttribute('aria-label', /of 85\.000$/);
  await expect(page.getByTestId('uncapped-Personal care')).toHaveCount(0);

  // Opened again, the figure is selected: typing replaces it.
  await page.getByTestId('line-Personal care').click();
  const again = page.getByRole('dialog', { name: 'Personal care' }).getByLabel('Amount', { exact: true });
  await expect(again).toBeFocused();
  await page.keyboard.type('120000');
  await expect(again).toHaveValue('120.000');
});

test('Plan › ＋ Add sets caps one by one; a yearly one goes to the Yearly budget, never the monthly page', async ({ page }) => {
  await page.goto('/budget');
  await addCap(page, { option: 'Personal care', amount: '300000' });
  await addCap(page, { option: 'Transportation', amount: '1200000', every: 'yearly' });
  await expect(page.getByTestId('line-Personal care')).toHaveAttribute('aria-label', /of 300\.000$/);
  // A year with no sinking fund is the Yearly budget's (owner, 3 Dec 2026): not on the monthly page at all.
  await expect(page.getByTestId('line-Transportation')).toHaveCount(0);
  await openPlan(page);
  await expect(page.getByTestId('caps-total')).toContainText('300.000');
  await expect(page.getByTestId('plan-budget-Transportation')).toHaveCount(0);
  await page.getByTestId('budget-page-switch').click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  await expect(page.getByTestId('yearly-plan-row-Transportation')).toContainText('1.200.000');
});

test('a cap of nothing keeps the budget sheet open with the refusal, and saves nothing', async ({ page }) => {
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, 'Transportation');
  await sheet.getByLabel('Amount', { exact: true }).fill('0');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(sheet.getByRole('alert')).toContainText('A budget must be above zero');
  await expect(sheet).toBeVisible();

  await page.goto('/budget');
  await expect(page.getByTestId('line-Transportation')).toHaveCount(0);
});

test('＋ Add finds a category by its name, and closing it changes nothing', async ({ page }) => {
  await page.goto('/budget');
  const sheet = await openAddBudget(page);
  await sheet.getByRole('searchbox', { name: 'Search categories' }).or(sheet.getByLabel('Search categories')).first().fill('personal');
  await expect(addRow(sheet, 'Personal care')).toBeVisible();
  await expect(addRow(sheet, 'Transportation')).toHaveCount(0);
  await sheet.getByRole('button', { name: /Close/ }).first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('caps-total')).toContainText('0');
});
