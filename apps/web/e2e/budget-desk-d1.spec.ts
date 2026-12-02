import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction, addTransfer } from './add-transaction';
import { typeBudget } from './budget';
import { macV2 } from './mac-detail';

/*
 * The Mac Budget over budget (owner, 1 Dec 2026, O1): never red or orange — a row's Left in plain ink, its bar the
 * category's own colour up to the budget and darker, striped past it. (The D1 tiles and split box left Budget on 2 Dec
 * 2026; the split is read on Cashflow › Income page 2 and Health.)
 * Invented month (the mockup's): Rp 15.000.000 pay; groceries over their budget; a cafe Rp 280.000 (Lifestyle);
 * Rp 1.000.000 moved into savings; a Rp 500.000 loan instalment in Interest (Debts & savings).
 */

const SHOTS = process.env.MAC_SHOTS;
/** The whole top of the page in view: the month's box and the table's head. */
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.getByTestId('left-to-spend').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/${name}` });
}

async function month(page: Page, groceries: string) {
  page.on('dialog', (dialog) => void dialog.accept());
  await macV2(page);
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Dua', balance: '0' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '15000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: groceries });
  await addTransaction(page, { description: 'Coffee', paidWith: 'Bank Satu', category: 'Restaurants', amount: '280000' });
  await addTransaction(page, { description: 'Loan instalment', paidWith: 'Bank Satu', category: 'Interest', amount: '500000' });
  await addTransfer(page, { from: 'Bank Satu', to: 'Tabungan Dua', amount: '1000000', note: 'Put away' });
  await page.goto('/budget');
  await typeBudget(page, 'Groceries', '6800000');
  await typeBudget(page, 'Restaurants', '1700000');
}

test('the Mac Budget over budget: a row says so in plain ink, its bar striped darker past the budget, never red', async ({ page }) => {
  test.setTimeout(240_000);
  await month(page, '7400000');
  // The Essential · Lifestyle · Debts & savings tiles left Budget (owner, 2 Dec 2026): the split is Cashflow's and Health's.
  await expect(page.getByTestId('budget-tiles')).toHaveCount(0);
  await shot(page, 'mac-o1-budget.png');
  // The Categories table (O1): Groceries and Household "600.000 over" in plain ink, their bars in Household's own colour
  // up to the budget, a tick, then darker and striped.
  const groceries = page.getByTestId('budget-row-Groceries');
  await expect(groceries.getByTestId('left-cell')).toHaveText('600.000 over');
  await expect(groceries.getByTestId('left-cell')).not.toHaveClass(/red|alarm|warn/);
  await expect(groceries.getByTestId('use-bar-past')).toHaveCount(1);
  if (SHOTS) {
    await page.getByText('Categories', { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: `${SHOTS}/mac-o1-table.png` });
  }
});
