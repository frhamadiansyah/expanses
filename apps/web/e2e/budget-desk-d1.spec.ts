import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction, addTransfer } from './add-transaction';
import { typeBudget } from './budget';
import { macV2 } from './mac-detail';

/*
 * The Mac Budget reads the same split as the phone (owner, 1 Dec 2026): Debts & savings what was put away or paid on
 * debts (D1), a fourth tile Not spent yet, and over budget never red or orange — the tile's tag plain, its bar the tile's
 * own colour up to the plan and darker, striped past it (O1). The split box (v2) is the shared split too.
 * Invented month (the mockup's): Rp 15.000.000 pay; groceries Rp 1.750.000 (Essential); a cafe Rp 280.000 (Lifestyle);
 * Rp 1.000.000 moved into savings; a Rp 500.000 loan instalment in Interest (Debts & savings).
 */

const SHOTS = process.env.MAC_SHOTS;
/** The whole top of the page in view: the tiles, the split box and the table's head. */
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.getByTestId('budget-tiles').scrollIntoViewIfNeeded();
  await page.getByTestId('budget-tiles').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/${name}` });
}
const money = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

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

test('the Mac Budget in the D1 month: Debts & savings Rp 1,5 jt of Rp 6,5 jt, Not spent yet Rp 11,47 jt', async ({ page }) => {
  test.setTimeout(240_000);
  await month(page, '1750000');
  const tiles = page.getByTestId('budget-tiles');
  await expect(page.getByTestId('tile-debtsSavings-used')).toHaveText(money('1,5 jt'));
  await expect(page.getByTestId('tile-debtsSavings')).toContainText(/of Rp\s?6,5 jt/);
  await expect(page.getByTestId('tile-debtsSavings')).toContainText(/Rp\s?5 jt to go/);
  await expect(page.getByTestId('tile-not-spent-value')).toHaveText(money('11,47 jt'));
  await expect(page.getByTestId('tile-not-spent')).toContainText('Not spent yet');
  await expect(tiles.getByTestId('use-bar-past')).toHaveCount(0);
  // The split box: the shared split's shares of the take-home.
  const split = page.getByTestId('split-box');
  await expect(split.getByTestId('debts-savings-spent')).toContainText('10%');
  await expect(split.getByTestId('debts-savings-spent')).toContainText(money('1.500.000'));
  await expect(split.getByTestId('not-spent-yet')).toContainText('76%');
  await expect(split.getByTestId('not-spent-yet')).toContainText(money('11.470.000'));
  await expect(page.getByTestId('budget-page')).not.toContainText(/\byou(r)?\b/i);
  await shot(page, 'mac-d1-budget.png');
});

test('the Mac Budget over budget: the tile says so in plain ink, its bar striped darker past the plan, never red', async ({ page }) => {
  test.setTimeout(240_000);
  await month(page, '7400000');
  const essential = page.getByTestId('tile-essential');
  await expect(essential).toContainText(/Rp\s?600\.000 over/);
  const tag = essential.getByText(/600\.000 over/);
  const ink = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--mk-ink').trim());
  expect(await tag.evaluate((el) => getComputedStyle(el).color)).not.toMatch(/rgb\(255, (59|69), (48|58)\)|rgb\(255, 149, 0\)/);
  expect(ink.length).toBeGreaterThan(0);
  await expect(essential.getByTestId('use-bar-limit')).toHaveCount(1);
  expect(await essential.getByTestId('use-bar-past').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('repeating-linear-gradient');
  // Not spent yet: 15 − 7,4 − 0,28 − 1,5 = Rp 5,82 jt.
  await expect(page.getByTestId('tile-not-spent-value')).toHaveText(money('5,82 jt'));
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
