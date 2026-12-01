import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction, addTransfer } from './add-transaction';
import { setBudget } from './budget';
import { markNeed } from './categories';
import { openIncomeSplit } from './essential-split';

/*
 * Debts & savings is what was put away or paid on debts (owner, 1 Dec 2026, D1 "Saved so far"), read the same in all
 * four places. The mockup's invented month: Rp 15.000.000 take-home; Essential Rp 1.750.000 (groceries), Lifestyle
 * Rp 280.000 (a cafe); Rp 1.000.000 moved from the bank into a savings account; a Rp 500.000 loan instalment in
 * Interest, a category marked Debts & savings. Debts & savings Rp 1.500.000 (10%); Not spent yet Rp 11.470.000 (76%).
 */

const SHOTS = process.env.D1_SHOTS;
const money = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/d1-built-${name}.png` });
};

test('by thumb: the mockup month reads Debts & savings 1.500.000 (10%) and Not spent yet 11.470.000 (76%) in all four places', async ({ page }) => {
  test.setTimeout(300_000);
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Dua', balance: '0' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '15000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '1750000' });
  await addTransaction(page, { description: 'Coffee', paidWith: 'Bank Satu', category: 'Restaurants', amount: '280000' });
  await addTransaction(page, { description: 'Loan instalment', paidWith: 'Bank Satu', category: 'Interest', amount: '500000' });
  await addTransfer(page, { from: 'Bank Satu', to: 'Tabungan Dua', amount: '1000000', note: 'Put away' });
  await markNeed(page, 'Food & beverage', 'Lifestyle');

  // 1. Budget › Spending box: caps of 6.800.000 (Essential) and 1.700.000 (Lifestyle) plan 6.500.000 for Debts & savings.
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '6800000');
  await setBudget(page, 'Food & beverage', '1700000');
  await page.goto('/budget');
  await dismissBanners(page);
  const box = page.getByTestId('needs-box');
  await expect(box.getByTestId('needs-essential-figure')).toHaveText(/^Rp\s?1\.750\.000 of Rp\s?6\.800\.000$/);
  await expect(box.getByTestId('needs-lifestyle-figure')).toHaveText(/^Rp\s?280\.000 of Rp\s?1\.700\.000$/);
  await expect(box.getByTestId('needs-debtsSavings-figure')).toHaveText(/^Rp\s?1\.500\.000 of Rp\s?6\.500\.000$/);
  await expect(box.getByTestId('needs-not-spent')).toContainText('Not spent yet');
  await expect(box.getByTestId('needs-not-spent-figure')).toHaveText(/^Rp\s?11\.470\.000$/);
  await expect(box).not.toContainText(/\byou(r)?\b/i);
  await box.scrollIntoViewIfNeeded();
  await shot(page, 'budget');

  // 2. Cashflow › Income page 2: four rows, the fourth grey.
  const split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-row-essential')).toContainText('12%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText('2%');
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText('10%');
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText(money('1.500.000'));
  await expect(split.getByTestId('split-row-notSpent')).toContainText('Not spent yet');
  await expect(split.getByTestId('split-row-notSpent')).toContainText('76%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('11.470.000'));
  await expect(split.getByTestId('split-guide')).toHaveAttribute('aria-label', 'Guide 50 / 30 / 20');
  await shot(page, 'income');

  // 3. Cashflow › Overview money flow: the same Debts & savings, its foot named Not spent yet while the month runs.
  await page.goto('/transactions');
  await dismissBanners(page);
  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-part-part:debtsSavings')).toHaveAttribute('aria-label', new RegExp(`^Debts & savings: Rp\\s?1\\.500\\.000, 10%$`));
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveAttribute('aria-label', new RegExp(`^Not spent yet: Rp\\s?11\\.470\\.000, 76%$`));
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveText('Not spent yet');
  await shot(page, 'flow');

  // 4. Net worth › Financial health: graded on the 10% put away, Act now; not spent yet grey on the bar.
  await page.goto('/net-worth/health');
  const card = page.getByTestId('split-card');
  await expect(card.getByTestId('split-card-value')).toHaveText('12 · 2 · 10');
  await expect(card.getByTestId('split-card-status')).toHaveText(/act now/i);
  await expect(card).toContainText('grey is not spent yet');
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'health');
});
