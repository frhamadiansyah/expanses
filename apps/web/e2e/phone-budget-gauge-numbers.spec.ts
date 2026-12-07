import { expect, type Page, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Budget › Spending and Cashflow › Expense › Against budget read the same month, so they say the same numbers (owner,
 * 27 Nov 2026): the days left count today on both, and a parent with no budget of its own is measured only by the
 * spending its budgeted children cover — Household is Groceries' 1.250.000, not Supplies' 300.000 on top.
 */
test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string) {
  await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
}

const rp = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

test('the Budget page and Cashflow’s Against budget agree on every figure', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });

  await page.goto('/transactions');
  await spend(page, 'Weekly shop', 'Groceries', '1250000');
  await spend(page, 'Dinner out', 'Restaurants', '650000');
  await spend(page, 'Coffee', 'Cafe & dessert', '200000');
  await spend(page, 'Full tank', 'Fuel cost', '1700000');
  // No budget of their own, under parents with none: no budget covers them.
  await spend(page, 'Cleaning things', 'Supplies', '300000');
  await spend(page, 'Ride home', 'Ride hailing', '120000');

  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Food & beverage', '2000000');
  await setBudget(page, 'Fuel cost', '1500000');

  // Budget › Spending.
  await page.reload();
  const card = page.getByTestId('left-to-spend');
  await expect(card.getByTestId('gauge-figure')).toHaveText(rp('4.700.000'));
  // The same gauge as Against budget, its three figures under the arc.
  const under = (label: string) => card.locator('div.flex-1', { has: page.locator(`span:text-is("${label}")`) }).locator('b');
  await expect(under('Spent')).toHaveText(rp('3.800.000'));
  await expect(under('Budgeted')).toHaveText(rp('8.500.000'));
  // Each line: the figure alone ("−" when over); the label says left or over in words, and spent of the budget.
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', 'Groceries, 3.750.000 left, 1.250.000 of 5.000.000');
  await expect(page.getByTestId('line-Groceries').getByTestId('budget-figure')).toHaveText('3.750.000');
  await expect(page.getByTestId('line-Fuel cost')).toHaveAttribute('aria-label', 'Fuel cost, 200.000 over, 1.700.000 of 1.500.000');
  await expect(page.getByTestId('line-Fuel cost').getByTestId('budget-figure')).toHaveText('\u2212200.000');
  await expect(page.getByTestId('line-Food & beverage')).toHaveAttribute('aria-label', 'Food & beverage, 1.150.000 left, 850.000 of 2.000.000');
  await expect(page.getByTestId('line-Food & beverage').getByTestId('budget-figure')).toHaveText('1.150.000');
  // The days join the big figure's words (owner, 7 Dec 2026): "Left to spend for N days", the last day "today".
  const budgetWords = (await card.getByTestId('gauge-words').textContent()) ?? '';
  const budgetDays = budgetWords === 'Left to spend today' ? 1 : Number(budgetWords.match(/for (\d+) days$/)?.[1]);
  // Today counted: the month's last day reads 1, its first all of them.
  const now = await page.evaluate(() => {
    const d = new Date();
    return { day: d.getDate(), last: new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() };
  });
  expect(budgetDays).toBe(now.last - now.day + 1);

  // Cashflow › Expense › Against budget.
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await page.getByRole('button', { name: 'Against budget' }).click();
  const gauge = page.locator('div:has(> svg[role="img"])').filter({ hasText: 'Bills to pay' });
  await expect(gauge).toContainText(rp('4.700.000'));
  // Over reads as the Budget page reads it (6.2c): no "budgets over" line under the figure.
  await expect(gauge).not.toContainText('budget over');
  const figure = (label: string) => gauge.locator('div.flex-1', { has: page.locator(`span:text-is("${label}")`) }).locator('b');
  await expect(figure('Budgeted')).toHaveText(rp('8.500.000'));
  await expect(figure('Spent')).toHaveText(rp('3.800.000'));
  await expect(gauge.getByTestId('gauge-words')).toHaveText(budgetWords);

  await page.getByTestId('see-categories').click();
  const row = (name: string) => page.getByTestId('report-row').filter({ hasText: name });
  await expect(row('Household')).toContainText(/Spent Rp\s?1\.250\.000/);
  await expect(row('Household')).toContainText(/Rp\s?3\.750\.000 left/);
  await expect(row('Household')).toContainText(/25% of Rp\s?5\.000\.000/);
  await expect(row('Transportation')).toContainText(/Spent Rp\s?1\.700\.000/);
  await expect(row('Transportation')).toContainText(/−Rp\s?200\.000/);
  await expect(row('Transportation')).toContainText(/113% of Rp\s?1\.500\.000/);
  await expect(row('Food & beverage')).toContainText(/Spent Rp\s?850\.000/);
  await expect(row('Food & beverage')).toContainText(/Rp\s?1\.150\.000 left/);
  await expect(row('Food & beverage')).toContainText(/43% of Rp\s?2\.000\.000/);
  // Budgets only (owner, 27 Nov 2026): the three budgeted categories, and no row for spending that no budget covers.
  await expect(page.getByTestId('report-row')).toHaveCount(3);

  // A budget that has spent nothing yet still has its row; spending in a category with no budget anywhere has none.
  await page.goto('/transactions');
  await spend(page, 'New shoes', 'Clothing', '450000');
  await page.goto('/budget');
  await setBudget(page, 'Personal care', '400000');
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await page.getByRole('button', { name: 'Against budget' }).click();
  await page.getByTestId('see-categories').click();
  await expect(page.getByTestId('report-row')).toHaveCount(4);
  await expect(row('Personal care')).toContainText(/Rp\s?400\.000 left/);
  await expect(row('Personal care')).toContainText(/Spent Rp\s?0/);
  if (process.env.MOCK_SHOTS) return;

  // MOCK_SHOTS set: the page after the fix, for docs/mockups beside the 27 Nov captures.
  if (process.env.MOCK_SHOTS) {
    for (const name of ['Install Expanses', 'Not backed up']) {
      const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
      if (await notice.isVisible()) await notice.tap();
    }
    await page.setViewportSize({ width: 390, height: 1500 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: fileURLToPath(new URL('../../../docs/mockups/2026-11-27-gauge-numbers-after.png', import.meta.url)) });
  }
});
