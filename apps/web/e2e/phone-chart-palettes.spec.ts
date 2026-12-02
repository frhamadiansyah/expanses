import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { openPlan, setBudget } from './budget';

/*
 * The charts besides a category's own colour follow the palette too (owner, 28 Nov 2026, mockup
 * 2026-11-28-all-charts-palette): Default draw the trend bars Apple blue; Nusantara draws them navy, Essential
 * terracotta on the split bar, Goal funding olive on the Plan bar and the gauge's arc jade.
 * Invented figures: Rp 18.000.000 pay, Rp 1.200.000 at the market, a Rp 4.000.000 Groceries budget.
 */
test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const IPHONE_BLUE = 'rgb(0, 122, 255)';
const NAVY = 'rgb(40, 63, 122)';
const TERRACOTTA = 'rgb(192, 98, 59)';
const OLIVE = 'rgb(95, 122, 58)';
const JADE = 'rgb(46, 139, 114)';

/** A drawn colour, waited for: a chart that is still settling is drawn again, and a node it replaced reads as nothing. */
const expectColour = (locator: Locator, property: 'fill' | 'stroke' | 'backgroundColor', colour: string) =>
  expect.poll(() => locator.evaluate((el, p) => getComputedStyle(el)[p], property)).toBe(colour);

async function show(page: Page, kind: 'Expense' | 'Income') {
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: kind }).click();
}

async function trendBar(page: Page) {
  await show(page, 'Expense');
  await page.getByTestId('spending-report').getByRole('button', { name: 'Over time' }).click();
  const bar = page.getByTestId('trend-bar').last();
  await expect(bar).toBeVisible();
  return bar;
}

async function pick(page: Page, name: string) {
  await page.goto('/categories/colours');
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByTestId(`palette-${name === 'Default' ? 'iphone' : name.toLowerCase()}`).getByTestId('palette-ticked')).toBeVisible();
}

test('the charts draw in the chosen palette: iPhone blue by default, Nusantara navy, terracotta, olive and jade', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '25000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '18000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '1200000' });
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '4000000');

  // Default, the default: the trend bars are Apple blue.
  await expectColour(await trendBar(page), 'fill', IPHONE_BLUE);

  await pick(page, 'Nusantara');

  // Cashflow › Expense: the trend bars navy, then Against budget's arc jade.
  await expectColour(await trendBar(page), 'fill', NAVY);
  await show(page, 'Expense');
  await page.getByRole('button', { name: 'Against budget' }).click();
  const gauge = page.locator('svg[role="img"]').filter({ hasText: 'Left to spend' }).first();
  await expect(gauge).toBeVisible();
  // The green of Left to spend (V4b): the palette's good.
  await expectColour(gauge.getByTestId('gauge-arc'), 'stroke', JADE);

  // Cashflow › Income's split: Essential terracotta, the money flow's own Essential.
  await show(page, 'Income');
  await page.getByRole('button', { name: 'Essential, lifestyle, debts and savings' }).click();
  const split = page.getByTestId('income-split');
  await expect(split).toBeInViewport();
  await expectColour(split.getByTestId('split-bar').locator('i').first(), 'backgroundColor', TERRACOTTA);

  // Budget › Plan: Goal funding olive, Flexible budget navy.
  await page.goto('/budget');
  await openPlan(page);
  await expectColour(page.getByTestId('goals-line').locator('span[aria-hidden]').first(), 'backgroundColor', OLIVE);
  await expectColour(page.getByTestId('caps-total').locator('span[aria-hidden]').first(), 'backgroundColor', NAVY);

  // Kept after a reload, and Default brings Apple blue back.
  await page.reload();
  await expectColour(await trendBar(page), 'fill', NAVY);
  await pick(page, 'Default');
  await expectColour(await trendBar(page), 'fill', IPHONE_BLUE);
});
