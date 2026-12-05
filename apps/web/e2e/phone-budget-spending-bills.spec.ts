import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addCap } from './budget';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';

/*
 * Bills and set-asides in Budget › Spending (owner, 5 Dec 2026, Option 1, D5, T4; mockups 2026-12-05-option1-existing-
 * budgets.html and 2026-12-05-set-aside-s2.html). Every bill of the month shows by itself: inside its budget when one
 * covers its category, else as a line of its own in its category's box. Invented banks, bills and figures.
 * SHOTS_DIR saves the screens.
 */

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const notice of ['Install Expanses', 'Not backed up']) {
    const dismiss = page.getByRole('status').filter({ hasText: notice }).getByRole('button', { name: 'Dismiss' });
    if (await dismiss.isVisible()) await dismiss.tap();
  }
  await page.setViewportSize({ width: 390, height: 1500 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, o: { name: string; amount: string; category: string; day: string; yearlyIn?: string; fund?: string }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, o.category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  if (o.yearlyIn) {
    await page.getByLabel('Repeats').selectOption('yearly');
    await page.getByLabel('Month', { exact: true }).selectOption(o.yearlyIn);
    await page.getByLabel('Due by').selectOption(o.day);
  } else await page.getByLabel('Bill date').selectOption(o.day);
  if (o.fund) await pickSinkingFund(page, o.fund);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('bills show by themselves: inside a budget, or a line of their own; a set-aside is striped; T4 opens the bill’s values', async ({ page }) => {
  test.setTimeout(300_000);
  await page.clock.setSystemTime(new Date('2026-12-05T10:00:00'));
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Tagihan', balance: '2000000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000', opened: '2026-11-01' });
  // Case 6: Electricity has no budget. Case 4: Internet's budget is smaller than its bill. Case 7: Car tax saves up, no budget.
  await addBill(page, { name: 'PLN', amount: '600000', category: 'Electricity', day: '22' });
  await addBill(page, { name: 'Indihome', amount: '400000', category: 'Internet provider', day: '20' });
  await addBill(page, { name: 'Car tax', amount: '2400000', category: 'Motor vehicle tax', day: '10', yearlyIn: '9', fund: 'Tabungan Tagihan' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Full tank', paidWith: 'BCA Tahapan', category: 'Fuel cost', amount: '360000' });
  await page.goto('/budget');
  await addCap(page, { option: 'Internet provider', amount: '300000' });
  await addCap(page, { option: 'Fuel cost', amount: '1000000' });
  await page.goto('/budget');
  await expect(page.getByTestId('left-to-spend')).toBeVisible();

  // Utilities: Internet's budget holds its bill (300.000 left, the bill 100.000 above it), PLN is a line of its own.
  const utilities = page.getByTestId('budget-box-Utilities');
  await expect(utilities.getByTestId('budget-figure').first()).toHaveText('900.000');
  await expect(utilities.getByTestId('box-of')).toHaveText('of 900.000 · bill due 20 Dec');
  await expect(page.getByTestId('line-Internet provider').getByTestId('budget-figure')).toHaveText('300.000');
  await expect(page.getByTestId('line-Internet provider').getByTestId('line-note')).toHaveText('Bill 400.000 · 100.000 above budget');
  await expect(page.getByTestId('bill-line-PLN').getByTestId('budget-figure')).toHaveText('600.000');

  // Government & taxes: Car tax's set-aside alone, what is left to reserve this month (2.400.000 over Dec–Aug).
  const taxes = page.getByTestId('budget-box-Government & taxes');
  await expect(taxes.getByTestId('budget-figure').first()).toHaveText('266.667');
  await expect(taxes.getByTestId('box-of')).toHaveText('to reserve');
  await expect(page.getByTestId('aside-line-Car tax').getByTestId('use-bar-reserved')).toHaveCount(0);

  // Left to spend as before: 1.300.000 budgeted − 360.000 spent − Internet's 400.000 still to pay = 540.000.
  await expect(page.getByTestId('gauge-figure')).toHaveText('Rp 540.000');
  // No budget yet keeps only what is not a bill's: the fuel is budgeted, nothing else was spent.
  await expect(page.getByTestId('no-budget-total')).toHaveCount(0);
  await shot(page, '1-spending');

  // T4: Car tax's sheet — the bill's own Amount, Every and Paid in, where its money goes, then This month.
  await page.getByTestId('aside-line-Car tax').tap();
  const sheet = page.getByRole('dialog', { name: 'Car tax' });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('2.400.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await expect(sheet.getByLabel('Paid in', { exact: true })).toHaveValue('9');
  await expect(sheet.getByTestId('aside-line')).toHaveText('266.667 a month until September · into Tabungan Tagihan');
  await expect(sheet.getByTestId('month-used')).toContainText('Reserved');
  await expect(sheet.getByTestId('month-left')).toContainText('266.667');
  await expect(sheet.getByText('Remove budget')).toHaveCount(0);
  await shot(page, '2-car-tax-sheet');
  // A new amount saves on the bill: 2.700.000 over nine months is 300.000 a month.
  await sheet.getByLabel('Amount', { exact: true }).fill('2700000');
  await sheet.getByRole('button', { name: 'Save bill' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('aside-line-Car tax').getByTestId('budget-figure')).toHaveText('300.000');

  // PLN's sheet: Paid / Left.
  await page.getByTestId('bill-line-PLN').tap();
  const pln = page.getByRole('dialog', { name: 'PLN' });
  await expect(pln.getByTestId('month-used')).toContainText('Paid');
  await expect(pln.getByTestId('month-left')).toContainText('600.000');
  await page.keyboard.press('Escape');

  // Every budget sheet: This month · December, Spent and Left.
  await page.getByTestId('line-Fuel cost').tap();
  const fuel = page.getByRole('dialog', { name: 'Fuel cost' });
  await expect(fuel.getByTestId('month-spent')).toContainText('360.000');
  await expect(fuel.getByTestId('month-left')).toContainText('640.000');
  await shot(page, '3-fuel-sheet');
});
