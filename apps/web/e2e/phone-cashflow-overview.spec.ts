import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addEvent, recordIntoEvent } from './event-plan';

/*
 * Cashflow's chart card opens on Overview: the switch reads Overview · Expense · Income, and Overview's one page is the
 * money flow — income categories into Income, into Essential · Lifestyle · Debts & savings and Not spent, into the
 * biggest spending categories. The card is the same height on every tab and page (owner, 26 Nov 2026).
 *
 * Invented month: Rp 20.000.000 pay and Rp 2.000.000 from a side job in; Rp 9.000.000 on groceries (essential),
 * Rp 5.000.000 at restaurants (lifestyle) and Rp 1.000.000 of health insurance (Debts & savings). Income page 2 reads
 * 41 / 23 / 36; the flow tells its 36 apart into 5 spent under the mark and 31 not spent.
 */

const SHOTS = '../../docs/mockups/2026-11-26-cashflow-overview-shots';
const money = (figure: string) => `Rp\\s?${figure.replace(/\./g, '\\.')}`;

async function seedMonth(page: Page) {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary, wage, or pay', amount: '20000000' });
  await addTransaction(page, { mode: 'Income', description: 'Logo job', paidWith: 'Bank Satu', category: 'Freelance & consulting', amount: '2000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '9000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '5000000' });
  await addTransaction(page, { description: 'Premium', paidWith: 'Bank Satu', category: 'Health insurance', amount: '1000000' });
}

/** The install and backup banners off the top of the screen, so the shots show the card. */
async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

const radios = (page: Page) => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio');
const show = (page: Page, name: 'Overview' | 'Expense' | 'Income') => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name, exact: true });
const card = (page: Page) => page.getByTestId('spending-report').locator('section').first();

/** The card's height, once the page asked for is the one in view. */
async function heightWith(page: Page, shown: Locator) {
  await expect(shown).toBeInViewport({ ratio: 0.9 });
  return (await card(page).boundingBox())!.height;
}

test('by thumb: Cashflow opens on Overview, its money flow, one card height on every tab and page, the list following', async ({ page }) => {
  test.setTimeout(180_000);
  await seedMonth(page);
  await page.goto('/transactions');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await dismissBanners(page);

  // The switch: Overview first, and the card opens on it.
  await expect(radios(page)).toHaveText(['Overview', 'Expense', 'Income']);
  await expect(show(page, 'Overview')).toBeChecked();

  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  // Left: the income categories, biggest first.
  const sources = flow.locator('[data-testid^="flow-source-"]');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toHaveAttribute('aria-label', new RegExp(`^Salary, wage, or pay: ${money('20.000.000')}$`));
  await expect(sources.nth(1)).toHaveAttribute('aria-label', new RegExp(`^Freelance & consulting: ${money('2.000.000')}$`));
  await expect(flow.getByTestId('flow-middle-income')).toHaveAttribute('aria-label', new RegExp(`^Income: ${money('22.000.000')}$`));
  // Middle: the three parts and Not spent, with Income page 2's shares.
  await expect(flow.getByTestId('flow-part-part:essential')).toHaveAttribute('aria-label', new RegExp(`^Essential: ${money('9.000.000')}, 41%$`));
  await expect(flow.getByTestId('flow-part-part:lifestyle')).toHaveAttribute('aria-label', new RegExp(`^Lifestyle: ${money('5.000.000')}, 23%$`));
  await expect(flow.getByTestId('flow-part-part:debtsSavings')).toHaveAttribute('aria-label', new RegExp(`^Debts & savings: ${money('1.000.000')}, 5%$`));
  await expect(flow.getByTestId('flow-part-not-spent')).toHaveAttribute('aria-label', new RegExp(`^Not spent: ${money('7.000.000')}, 31%$`));
  await expect(flow.getByTestId('flow-part-part:essential')).toContainText('41%');
  // Right: the categories, each beside its part, then Not spent. No money account anywhere.
  const targets = flow.locator('[data-testid^="flow-target-"]');
  await expect(targets).toHaveCount(4);
  await expect(targets.nth(0)).toHaveAttribute('aria-label', new RegExp(`^Household: ${money('9.000.000')}$`));
  await expect(targets.nth(1)).toHaveAttribute('aria-label', new RegExp(`^Food & beverage: ${money('5.000.000')}$`));
  await expect(targets.nth(2)).toHaveAttribute('aria-label', new RegExp(`^Protection: ${money('1.000.000')}$`));
  await expect(targets.nth(3)).toHaveAttribute('aria-label', new RegExp(`^Not spent: ${money('7.000.000')}$`));
  await expect(flow.getByTestId('flow-chart')).not.toContainText('Bank Satu');
  await expect(flow.getByTestId('overview-legend')).toHaveText(/Essential\s*Lifestyle\s*Debts & savings\s*Not spent/);
  await expect(flow.getByTestId('overview-over')).toHaveCount(0);
  // One page: no bars to turn by, their strip kept empty.
  await expect(card(page).getByTestId('page-handle')).toHaveCount(0);
  await expect(card(page).getByTestId('page-bar')).toHaveCount(0);
  // The hidden total is still the month's spending.
  await expect(page.getByTestId('period-total')).toHaveText(new RegExp(`^${money('15.000.000')}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${SHOTS}/overview.png` });

  // The same height on every tab and page.
  const overview = await heightWith(page, flow);
  await show(page, 'Expense').click();
  const expenseRing = await heightWith(page, card(page).locator('svg[role="img"]').first());
  await page.screenshot({ path: `${SHOTS}/expense-ring.png` });
  await card(page).getByRole('button', { name: 'Page 2 of 2: Over time' }).click();
  const expenseBars = await heightWith(page, card(page).getByTestId('trend-bars'));
  await page.screenshot({ path: `${SHOTS}/expense-bars.png` });
  await show(page, 'Income').click();
  await card(page).getByRole('button', { name: 'Page 1 of 2: Where the month went' }).click();
  const incomeRing = await heightWith(page, card(page).locator('svg[role="img"]').first());
  await page.screenshot({ path: `${SHOTS}/income-ring.png` });
  await card(page).getByRole('button', { name: 'Page 2 of 2: Essential, lifestyle, debts and savings' }).click();
  const incomeSplit = await heightWith(page, card(page).getByTestId('income-split'));
  await page.screenshot({ path: `${SHOTS}/income-split.png` });
  await show(page, 'Overview').click();
  const overviewAgain = await heightWith(page, flow);
  for (const height of [expenseRing, expenseBars, incomeRing, incomeSplit, overviewAgain]) expect(Math.abs(height - overview)).toBeLessThanOrEqual(0.5);

  // The list: Overview lists both sides, by day and by category; Expense and Income each list their own by category.
  await expect(page.getByText('Monthly pay')).toBeVisible();
  await expect(page.getByText('Market run')).toBeVisible();
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  const group = (name: string) => page.getByTestId('category-group').filter({ hasText: name });
  await expect(group('Salary, wage, or pay')).toHaveCount(1);
  await expect(group('Groceries')).toHaveCount(1);
  await show(page, 'Expense').click();
  await expect(group('Groceries')).toHaveCount(1);
  await expect(group('Salary, wage, or pay')).toHaveCount(0);
  await show(page, 'Income').click();
  await expect(group('Salary, wage, or pay')).toHaveCount(1);
  await expect(group('Groceries')).toHaveCount(0);
  await show(page, 'Overview').click();
  await expect(group('Salary, wage, or pay')).toHaveCount(1);
  await expect(group('Groceries')).toHaveCount(1);
  await page.getByRole('button', { name: 'Days', exact: true }).click();

  // A category on the right opens its list, as a slice of the ring does; its way back is Overview again.
  await flow.locator('[data-testid^="flow-target-cat:"]').filter({ hasText: 'Household' }).click();
  await expect(page).toHaveURL(/account=/);
  await expect(show(page, 'Expense')).toBeChecked();
  await expect(page.getByText('Market run')).toBeVisible();
  await expect(page.getByText('Dinner out')).toHaveCount(0);
  await page.getByTestId('ring-back').click();
  await expect(page).not.toHaveURL(/account=/);
  await expect(show(page, 'Overview')).toBeChecked();
});

test('by thumb: a month that spent more than it earned, a trip kept apart, still reads as one flow', async ({ page }) => {
  test.setTimeout(180_000);
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary, wage, or pay', amount: '10000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '9000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '2000000' });
  await addEvent(page, 'Bali trip');
  await recordIntoEvent(page, { description: 'Hotel in Ubud', amount: '3000000', paidWith: 'Bank Satu' });
  await page.goto('/transactions');
  await dismissBanners(page);

  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  // Rp 14.000.000 went out against Rp 10.000.000 in: a second bar under Income carries the difference.
  await expect(flow.getByTestId('flow-middle-over')).toHaveAttribute('aria-label', new RegExp(`^More than earned: ${money('4.000.000')}$`));
  await expect(flow.getByTestId('overview-over')).toHaveText(new RegExp(`^Spent ${money('4.000.000')} more than earned$`));
  await expect(flow.getByTestId('flow-part-not-spent')).toHaveCount(0);
  // The trip is apart, as on Income page 2: its own bar with no share, named on the right.
  await expect(flow.getByTestId('flow-part-apart')).toHaveAttribute('aria-label', new RegExp(`^Bali trip: ${money('3.000.000')}$`));
  await expect(flow.getByTestId('flow-target-apart:end')).toContainText('Bali trip');
  await page.screenshot({ path: `${SHOTS}/overview-over-trip.png` });
});

test.describe('in the dark', () => {
  test.use({ colorScheme: 'dark' });

  test('by thumb: the Overview reads in the dark', async ({ page }) => {
    test.setTimeout(180_000);
    await seedMonth(page);
    await page.goto('/transactions');
    await dismissBanners(page);
    const flow = page.getByTestId('overview-flow');
    await expect(flow.getByTestId('flow-chart')).toBeVisible();
    await expect(flow.locator('[data-testid^="flow-target-"]')).toHaveCount(4);
    await page.screenshot({ path: `${SHOTS}/overview-dark.png` });
  });
});
