import { addMonths, isoDate, monthOf } from '@expanses/core';
import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { expectClearOfStrip } from './budget';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('by thumb: an uncapped sub-category sits under its parent with Set, and its sheet opens ready to type', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Ride home', paidWith: 'Bank Sample', category: 'Ride hailing', amount: '64000' });

  await page.goto('/budget');
  await expect(page.getByTestId('uncapped-Transportation')).toBeVisible();
  const child = page.getByTestId('uncapped-Ride hailing');
  await expect(child).toContainText('64.000 spent this month');
  await child.tap();
  await expect(page.getByRole('dialog', { name: 'Ride hailing' }).getByLabel('Amount', { exact: true })).toBeFocused();
});

test('by thumb: ＋ Add shows what a sub-category spent last month, and its sheet offers that figure', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '20000000' });
  await page.goto('/transactions');
  const lastMonth = `${addMonths(monthOf(isoDate()), -1)}-10`;
  await addTransaction(page, { description: 'Ride home', paidWith: 'Bank Sample', category: 'Ride hailing', amount: '64000', date: lastMonth });

  await page.goto('/budget');
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Plan' }).tap();
  await page.getByTestId('add-budget-open').tap();
  const add = page.getByRole('dialog', { name: 'Add a budget' });
  await expect(add.getByTestId('add-row-Ride hailing')).toContainText('64.000');
  await expect(add.getByTestId('add-row-Ride hailing').getByLabel('Last month')).toBeVisible();
  await add.getByTestId('add-row-Ride hailing').tap();
  const sheet = page.getByRole('dialog', { name: 'Ride hailing' });
  // The figures ride over the keyboard while the Cap field has it, and the Every row stands above them.
  await expectClearOfStrip(page, [sheet.getByLabel('Every')]);
  await page.getByRole('listbox', { name: 'Figures to use' }).getByRole('option', { name: 'Last month, 64.000' }).tap();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('64.000');
  await sheet.getByRole('button', { name: 'Save budget' }).tap();
  await expect(page.getByTestId('plan-budget-Ride hailing')).toContainText('64.000');
  await expect(page.getByTestId('plan-budget-Transportation')).toHaveCount(0);
});
