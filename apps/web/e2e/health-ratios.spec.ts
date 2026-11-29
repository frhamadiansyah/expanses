import { expect, type Route, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { YAHOO, yahooChart } from './listed-prices';
import { addHoldingFlow } from './securities';
import { todayIn } from './today';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('the emergency card divides cash by a month of spending, and the debt guide starts at 30%', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '4000000' });

  // The ratios left the Overview for a screen of their own behind the gauge in the corner.
  await page.goto('/net-worth/health');
  // Rp 16 jt left in the bank against Rp 4 jt of one month's spending.
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Liquidity ratio', exact: true }) }).last();
  await expect(card).toContainText('4,0 months');
  // The screen is the switch and the tiles: no count of the months read; each tile keeps its one line on how it is worked out.
  await expect(page.getByText(/months? of transactions/)).toHaveCount(0);
  await expect(page.getByText('How the ratios are worked out')).toHaveCount(0);
  await expect(card).toContainText('Cash & equivalents ÷');

  // What the fund counts, the debt guide and each ratio's working are the Settings page behind the ⚙.
  await page.locator('header').getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/net-worth\/health\/settings$/);
  await expect(page.getByLabel('Debt servicing guide')).toHaveValue('3000');
  await expect(page.getByText('How the ratios are worked out')).toBeVisible();
  const base = page.getByRole('radiogroup', { name: 'Emergency fund counts' });
  await expect(base.getByRole('radio', { name: 'Essential spending' })).toHaveAttribute('aria-checked', 'true');
  await base.getByRole('radio', { name: 'All spending' }).click();
  await expect(base.getByRole('radio', { name: 'All spending' })).toHaveAttribute('aria-checked', 'true');

  // ‹ goes back to the tiles, which read the choice. Nothing is marked lifestyle, so the figure does not move.
  await page.getByRole('button', { name: 'Financial health' }).click();
  await expect(page).toHaveURL(/\/net-worth\/health$/);
  await expect(card).toContainText('4,0 months');
});

test('Passive income: the Passive income page’s year over all income, last 12 months, after Surplus, with no grade (6.2a)', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  const paidOn = await todayIn(page, 100);
  // Yahoo's history: Rp 50 a share, 100 days ago. A thousand shares held: Rp 50.000 a year.
  await page.route(YAHOO, (route: Route) => {
    if (!route.request().url().includes('events=div')) return route.fulfill({ json: yahooChart(6_150) });
    const chart = yahooChart(6_150);
    const at = Date.parse(`${paidOn}T02:00:00Z`) / 1000;
    return route.fulfill({ json: { chart: { ...chart.chart, result: [{ ...chart.chart.result[0], events: { dividends: { [String(at)]: { amount: 50, date: at } } } }] } } });
  });
  await addHoldingFlow(page, { search: 'BBCA', broker: { new: 'Stockbit' }, quantity: '10', price: '8.750', date: await todayIn(page, 400) });
  await page.getByRole('button', { name: 'Add holding' }).click();
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();

  // No income in the 12 months: no card.
  await page.goto('/net-worth/health');
  await expect(page.getByRole('heading', { name: 'Surplus', exact: true })).toBeVisible();
  await expect(page.getByTestId('passive-income-card')).toHaveCount(0);

  await openAccount(page, { subtype: 'bank', name: 'Bank Pelita', balance: '5000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Pelita', category: 'Salary, wage, or pay', amount: '1000000' });

  await page.goto('/net-worth/health');
  const card = page.getByTestId('passive-income-card');
  // Rp 50.000 ÷ Rp 1.000.000.
  await expect(card.getByTestId('passive-income-value')).toHaveText('5,0%');
  await expect(card).toContainText('Of all income, last 12 months');
  // No grade: none of the status words the graded cards carry.
  for (const word of ['On track', 'Watch', 'Act now', 'Not enough data']) await expect(card.getByText(word)).toHaveCount(0);
  // Last of the income cards: straight after Surplus.
  const [surplus, passive] = [
    await page.locator('section', { has: page.getByRole('heading', { name: 'Surplus', exact: true }) }).last().boundingBox(),
    await card.boundingBox(),
  ];
  expect(passive!.y).toBeGreaterThan(surplus!.y);
});
