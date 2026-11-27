import { addMonths, isoDate, monthOf } from '@expanses/core';
import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addCap, expectClearOfStrip } from './budget';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('by thumb: No budget yet is the budgeted list\'s tree, folded until tapped, and a row opens its sheet ready to type', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sample', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Ride home', paidWith: 'Bank Sample', category: 'Ride hailing', amount: '64000' });
  await addTransaction(page, { description: 'Parking', paidWith: 'Bank Sample', category: 'Transportation', amount: '10000' });
  await addTransaction(page, { description: 'Barber', paidWith: 'Bank Sample', category: 'Personal care', amount: '30000' });

  await page.goto('/budget');
  // A budget on Groceries above, so both lists show as they do in use.
  await addCap(page, { option: 'Groceries', amount: '5000000' });
  // Folded by default; the heading adds Transportation's own spending to Ride hailing's: 74.000, counted once.
  const transport = page.getByTestId('no-budget-group-Transportation');
  await expect(transport).toHaveAttribute('aria-expanded', 'false');
  await expect(transport.getByTestId('budget-figure')).toHaveText('74.000');
  await expect(page.getByTestId('uncapped-Ride hailing')).toHaveCount(0);
  // Personal care spent only on itself: one plain row. The header adds the list: 104.000 spent, no Rp.
  await expect(page.getByTestId('uncapped-Personal care').getByTestId('budget-figure')).toHaveText('30.000');
  await expect(page.getByTestId('no-budget-total')).toHaveText('104.000 spent');
  // The category list's order: Transportation before Personal care, as the Categories page draws them.
  const order = await page.locator('button[data-testid^="no-budget-group-"], button[data-testid^="uncapped-"]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid')));
  expect(order).toEqual(['no-budget-group-Transportation', 'uncapped-Personal care']);
  const shot = process.env.SHOTS_DIR;
  const centre = () => page.getByTestId('no-budget-total').evaluate((node) => node.scrollIntoView({ block: 'center' }));
  if (shot) {
    await centre();
    await page.screenshot({ path: `${shot}/8b-no-budget-folded.png` });
  }
  // A tap opens it: Ride hailing, and no row for Transportation's own spending ("(general)").
  await transport.tap();
  await expect(transport).toHaveAttribute('aria-expanded', 'true');
  const child = page.getByTestId('uncapped-Ride hailing');
  await expect(child.getByTestId('budget-figure')).toHaveText('64.000');
  await expect(page.getByTestId('uncapped-Transportation')).toHaveCount(0);
  await expect(page.getByText('(general)')).toHaveCount(0);
  if (shot) {
    await centre();
    await page.screenshot({ path: `${shot}/8a-no-budget-open.png` });
  }
  // Its own fold, kept on the device: still open after a reload.
  await page.reload();
  await expect(page.getByTestId('no-budget-group-Transportation')).toHaveAttribute('aria-expanded', 'true');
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
