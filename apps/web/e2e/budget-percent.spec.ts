import { expect, type Page, test } from '@playwright/test';
import { addCap, addShare, budgetTab, openCapFromAdd, openCapOf } from './budget';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function setTakeHome(page: Page, figure: string) {
  await budgetTab(page, 'Plan');
  await page.getByTestId('income-line').click();
  const sheet = page.getByRole('dialog', { name: 'Take-home' });
  await sheet.getByLabel('Take-home', { exact: true }).fill(figure);
  await sheet.getByRole('button', { name: 'Save take-home' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await budgetTab(page, 'Spending');
}

test('a budget set as 30% of take-home follows the take-home when it changes', async ({ page }) => {
  await page.goto('/budget');
  await setTakeHome(page, '10000000');

  const sheet = await openCapFromAdd(page, 'Food & beverage');
  await sheet.getByRole('radio', { name: '%' }).click();
  await sheet.getByRole('textbox', { name: /^Share(,|$)/ }).fill('30');
  // What the share comes to sits on the Share row, grey, and the screen reader hears all of it.
  await expect(sheet.getByTestId('share-figure')).toHaveText('· 3.000.000');
  await expect(sheet.getByRole('textbox', { name: 'Share, 30% of take-home, 3.000.000' })).toBeVisible();
  await expect(sheet.getByText(/of take-home/)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  // One line on Plan: the month it comes to; the share is in the row's label.
  await expect(page.getByTestId('plan-budget-Food & beverage')).toContainText('3.000.000');
  await expect(page.getByTestId('plan-budget-Food & beverage')).toHaveAttribute('aria-label', /30% of take-home/);
  await expect(page.getByTestId('caps-total')).toContainText('3.000.000');
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('line-Food & beverage')).toHaveAttribute('aria-label', /of 3\.000\.000$/);

  await setTakeHome(page, '12000000');
  await expect(page.getByTestId('line-Food & beverage')).toHaveAttribute('aria-label', /of 3\.600\.000$/);
});

test('the sheet turns a figure into its % and back, and keeps the budget a % after saving', async ({ page }) => {
  await page.goto('/budget');
  await setTakeHome(page, '12000000');
  await addCap(page, { option: 'Household', amount: '1860000' });

  const sheet = await openCapOf(page, 'Household');
  await sheet.getByRole('radio', { name: '%' }).click();
  await expect(sheet.getByRole('textbox', { name: /^Share(,|$)/ })).toHaveValue('15,5');
  await expect(sheet.getByTestId('share-figure')).toHaveText('· 1.860.000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const again = await openCapOf(page, 'Household');
  await expect(again.getByRole('radio', { name: '%' })).toHaveAttribute('aria-checked', 'true');
  await expect(again.getByRole('textbox', { name: /^Share(,|$)/ })).toHaveValue('15,5');
});

test('a % of a parent: removing the parent asks first, and the child keeps its figure as an amount', async ({ page }) => {
  await page.goto('/budget');
  await addCap(page, { option: 'Household', amount: '2000000' });
  await addShare(page, 'Groceries', '40');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveAttribute('aria-label', /40% of Household/);

  page.removeAllListeners('dialog');
  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.accept();
  });
  const sheet = await openCapOf(page, 'Household');
  await sheet.getByRole('button', { name: 'Remove budget' }).click();
  await expect.poll(() => asked).toMatch(/Groceries keeps Rp\s800\.000 a month/);

  const groceries = await openCapOf(page, 'Groceries');
  await expect(groceries.getByRole('radio', { name: 'Rp' })).toHaveAttribute('aria-checked', 'true');
  await expect(groceries.getByLabel('Amount', { exact: true })).toHaveValue('800.000');
});

test('the Plan tab lists a %-child as its share of the parent, and removing the parent there asks before it goes', async ({ page }) => {
  await page.goto('/budget');
  await addCap(page, { option: 'Household', amount: '2000000' });
  await addShare(page, 'Groceries', '40');
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('800.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveAttribute('aria-label', /40% of Household/);

  page.removeAllListeners('dialog');
  let asked = '';
  page.once('dialog', (dialog) => {
    asked = dialog.message();
    void dialog.accept();
  });
  await page.getByTestId('plan-budget-Household').click();
  await page.getByRole('dialog', { name: 'Household' }).getByRole('button', { name: 'Remove budget' }).click();
  await expect.poll(() => asked).toMatch(/^Groceries keeps Rp\s800\.000 a month\. Remove this budget\?$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Household')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('800.000');
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveAttribute('aria-label', 'Groceries, 800.000 a month');

  const groceries = await openCapOf(page, 'Groceries');
  await expect(groceries.getByRole('radio', { name: 'Rp' })).toHaveAttribute('aria-checked', 'true');
  await expect(groceries.getByLabel('Amount', { exact: true })).toHaveValue('800.000');
});
