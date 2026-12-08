import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset } from './add-asset';
import { addTransaction, addTransfer } from './add-transaction';
import { addEvent, recordIntoEvent } from './event-plan';
import { addGoal, setAside } from './set-aside';

/*
 * Cashflow's chart card opens on Overview: the switch reads Overview · Expense · Income, and Overview's one page is the
 * money flow in four columns — income categories, the salary first, into the kind of income each is (Earned · Passive ·
 * Other, owner 30 Nov 2026), on into Essential · Lifestyle · Debts & savings and into the biggest spending categories,
 * with Not spent the last bar of the right-hand column, fed from the types past the parts, as B3 has it. One scale,
 * the sources and the right-hand column from the same top line to the same foot line, the types and parts in the middle
 * between them (owner, 1 Dec 2026). Names only on the chart, no legend, no line under it, no column names. The card is
 * the same height on every tab and page (owner, 26 Nov 2026).
 *
 * Invented month: Rp 20.000.000 pay and Rp 2.000.000 from a side job in; Rp 9.000.000 on groceries (essential),
 * Rp 5.000.000 at restaurants (lifestyle) and Rp 1.000.000 to charity (Debts & savings). Income page 2 and the flow
 * read the same four shares (owner, 1 Dec 2026, D1): 41 / 23 / 4, and 32 not spent yet — the month is still running.
 */

const SHOTS = '../../docs/mockups/2026-11-26-cashflow-overview-shots';
const money = (figure: string) => `Rp\\s?${figure.replace(/\./g, '\\.')}`;

async function seedMonth(page: Page) {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '20000000' });
  await addTransaction(page, { mode: 'Income', description: 'Logo job', paidWith: 'Bank Satu', category: 'Freelance & consulting', amount: '2000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '9000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '5000000' });
  await addTransaction(page, { description: 'Gift to the shelter', paidWith: 'Bank Satu', category: 'Charity', amount: '1000000' });
}

/** The install and backup banners off the top of the screen, so the shots show the card. */
async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

const radios = (page: Page) => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio');
const show = (page: Page, name: 'Overview' | 'Expense' | 'Income') => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name, exact: true });
/** A bar's drawn box: its rect's top and height. */
async function barOf(group: Locator) {
  const rect = group.locator('rect');
  return { y: Number(await rect.getAttribute('y')), h: Number(await rect.getAttribute('height')) };
}
async function columnHeight(groups: Locator) {
  let sum = 0;
  for (let i = 0; i < (await groups.count()); i += 1) sum += (await barOf(groups.nth(i))).h;
  return sum;
}

/** The category id a source's test id carries: `flow-source-src:<id>`. */
const sourceKeyOf = async (source: Locator) => ((await source.getAttribute('data-testid')) ?? '').replace('flow-source-src:', '');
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
  // Left: the income categories, the salary first. No Income bar after them.
  const sources = flow.locator('[data-testid^="flow-source-"]');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(0)).toHaveAttribute('aria-label', new RegExp(`^Salary & wages: ${money('20.000.000')}$`));
  await expect(sources.nth(1)).toHaveAttribute('aria-label', new RegExp(`^Freelance & consulting: ${money('2.000.000')}$`));
  await expect(flow.locator('[data-testid^="flow-middle-"]')).toHaveCount(0);
  await expect(flow.getByTestId('flow-chart').locator('text').filter({ hasText: /^Income$/ })).toHaveCount(0);
  // Then the kind of income: pay and a side job are both earned, so one Earned bar; no Passive or Other with none of it.
  const types = flow.locator('[data-testid^="flow-type-"]');
  await expect(types).toHaveCount(1);
  await expect(flow.getByTestId('flow-type-type:earned')).toHaveAttribute('aria-label', new RegExp(`^Earned: ${money('22.000.000')}, 100%$`));
  await expect(flow.getByTestId('flow-type-type:earned')).toHaveText('Earned');
  await expect(flow.getByTestId('flow-band-src:' + (await sourceKeyOf(sources.nth(0))) + '|type:earned')).toHaveCount(1);
  // Third: the three parts, Income page 2's shares said to a screen reader only, the events apart ending there.
  const parts = flow.locator('[data-testid^="flow-part-"]');
  await expect(parts).toHaveCount(3);
  await expect(flow.getByTestId('flow-part-part:essential')).toHaveAttribute('aria-label', new RegExp(`^Essential: ${money('9.000.000')}, 41%$`));
  await expect(flow.getByTestId('flow-part-part:lifestyle')).toHaveAttribute('aria-label', new RegExp(`^Lifestyle: ${money('5.000.000')}, 23%$`));
  await expect(flow.getByTestId('flow-part-part:debtsSavings')).toHaveAttribute('aria-label', new RegExp(`^Debts & savings: ${money('1.000.000')}, 4%$`));
  await expect(flow.getByTestId('flow-part-not-spent')).toHaveCount(0);
  await expect(flow.locator('[data-testid^="flow-band-not-spent|"]')).toHaveCount(0);
  await expect(flow.getByTestId('flow-part-part:essential')).toHaveText('Essential');
  // Right: the categories, each beside its part, and nothing else. No money account anywhere.
  const targets = flow.locator('[data-testid^="flow-target-"]');
  await expect(targets).toHaveCount(4);
  await expect(targets.nth(0)).toHaveAttribute('aria-label', new RegExp(`^Household: ${money('9.000.000')}$`));
  await expect(targets.nth(1)).toHaveAttribute('aria-label', new RegExp(`^Food & beverage: ${money('5.000.000')}$`));
  await expect(targets.nth(2)).toHaveAttribute('aria-label', new RegExp(`^Donation: ${money('1.000.000')}$`));
  await expect(targets.nth(3)).toHaveAttribute('data-testid', 'flow-target-not-spent');
  // "Not spent yet" while the period still runs ("Not spent" once it has ended).
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveAttribute('aria-label', new RegExp(`^Not spent yet: ${money('7.000.000')}, 32%$`));
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveText('Not spent yet');
  await expect(flow.locator('[data-testid^="flow-band-not-spent|"]')).toHaveCount(0);
  await expect(flow.getByTestId('flow-band-type:earned|not-spent')).toHaveCount(1);
  // One scale: the sources, the types, the parts (Not spent's band passes beside them) and the right-hand column, Not spent last, add up to the same height.
  const sourcesHigh = await columnHeight(sources);
  expect(Math.abs((await columnHeight(types)) - sourcesHigh)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((await columnHeight(parts)) + (await barOf(flow.getByTestId('flow-target-not-spent'))).h - sourcesHigh)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((await columnHeight(targets)) - sourcesHigh)).toBeLessThanOrEqual(0.5);
  // The sources and the right-hand column start on one top line and end on one foot line; the types and the parts stand in the middle between (owner, 1 Dec 2026).
  const ends = async (groups: Locator) => {
    const first = await barOf(groups.first());
    const last = await barOf(groups.last());
    return [first.y, last.y + last.h] as const;
  };
  const [topLine, footLine] = await ends(sources);
  const [targetsTop, targetsFoot] = await ends(targets);
  expect(Math.abs(targetsTop - topLine)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(targetsFoot - footLine)).toBeLessThanOrEqual(0.5);
  // The parts with Not spent's band, which passes under Debts & savings the smallest gap below it, as far from both lines.
  const [partsTop, partsFoot] = await ends(parts);
  const notSpentBar = await barOf(flow.getByTestId('flow-target-not-spent'));
  expect(Math.abs(partsTop - topLine - (footLine - (partsFoot + 3 + notSpentBar.h)))).toBeLessThanOrEqual(0.5);
  const earned = await barOf(flow.getByTestId('flow-type-type:earned'));
  expect(Math.abs(earned.y - topLine - (footLine - earned.y - earned.h))).toBeLessThanOrEqual(0.5);
  // Names only: no figure, no share, no currency anywhere on the chart.
  const words = (await flow.getByTestId('flow-chart').textContent()) ?? '';
  expect(words).toContain('Salary');
  expect(words).toContain('Not spent');
  expect(words).not.toMatch(/\d|%|Rp/);
  await expect(flow.getByTestId('flow-chart')).not.toContainText('Bank Satu');
  // No legend and no line under the chart.
  await expect(flow.getByTestId('overview-legend')).toHaveCount(0);
  await expect(flow.getByTestId('overview-over')).toHaveCount(0);
  await expect(flow.locator('p')).toHaveCount(0);
  // One page: no bars to turn by, their strip kept empty.
  await expect(card(page).getByTestId('page-handle')).toHaveCount(0);
  await expect(card(page).getByTestId('page-bar')).toHaveCount(0);
  // The hidden total is still the month's spending.
  await expect(page.getByTestId('period-total')).toHaveText(new RegExp(`^${money('15.000.000')}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // A banner can come in late: off again just before the shot.
  await dismissBanners(page);
  await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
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
  await expect(group('Salary & wages')).toHaveCount(1);
  await expect(group('Groceries')).toHaveCount(1);
  await show(page, 'Expense').click();
  await expect(group('Groceries')).toHaveCount(1);
  await expect(group('Salary & wages')).toHaveCount(0);
  await show(page, 'Income').click();
  await expect(group('Salary & wages')).toHaveCount(1);
  await expect(group('Groceries')).toHaveCount(0);
  await show(page, 'Overview').click();
  await expect(group('Salary & wages')).toHaveCount(1);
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
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '10000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '9000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '2000000' });
  await addEvent(page, 'Bali trip');
  await recordIntoEvent(page, { description: 'Hotel in Ubud', amount: '3000000', paidWith: 'Bank Satu' });
  await page.goto('/transactions');
  await dismissBanners(page);

  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  // Rp 14.000.000 went out against Rp 10.000.000 in: an Overspent bar under the salary makes up the difference, named in
  // the ink every name is in, and nothing else says it — no line under the chart (owner, 26 Nov 2026).
  const sources = flow.locator('[data-testid^="flow-source-"]');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(1)).toHaveAttribute('data-testid', 'flow-source-over');
  await expect(flow.getByTestId('flow-source-over')).toHaveAttribute('aria-label', new RegExp(`^Overspent: ${money('4.000.000')}$`));
  await expect(flow.getByTestId('flow-source-over')).toHaveText('Overspent');
  await expect(flow.getByTestId('flow-source-over').locator('text')).toHaveAttribute('fill', 'var(--ph-ink)');
  // Overspent is not income: no type of its own, its bands pass beside Earned straight into the parts and the trip.
  await expect(flow.locator('[data-testid^="flow-type-"]')).toHaveCount(1);
  await expect(flow.getByTestId('flow-band-over|apart')).toHaveCount(1);
  await expect(flow.locator('[data-testid^="flow-band-over|type:"]')).toHaveCount(0);
  await expect(flow.getByTestId('overview-over')).toHaveCount(0);
  await expect(flow).not.toContainText('more than earned');
  await expect(flow.getByTestId('flow-part-not-spent')).toHaveCount(0);
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveCount(0);
  // The trip is apart, as on Income page 2: its own bar beside the parts with no share, named, ending there (P1).
  await expect(flow.getByTestId('flow-part-apart')).toHaveAttribute('aria-label', new RegExp(`^Bali trip: ${money('3.000.000')}$`));
  await expect(flow.getByTestId('flow-part-apart')).toHaveText('Bali trip');
  await expect(flow.locator('[data-testid^="flow-target-apart"]')).toHaveCount(0);
  await expect(flow.locator('[data-testid^="flow-band-apart|"]')).toHaveCount(0);
  // A banner can come in late: off again just before the shot.
  await dismissBanners(page);
  await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/overview-over-trip.png` });
});

/*
 * Earned · Passive · Other (owner, 30 Nov 2026, mockup P1). Invented month: Rp 15.000.000 pay, Rp 3.000.000 from a side
 * job, Rp 1.500.000 in dividends and a Rp 500.000 gift; Rp 6.000.000 on groceries and Rp 2.000.000 at restaurants.
 */
test('by thumb: pay, dividends and a gift read as Earned, Passive and Other, in that order', async ({ page }) => {
  test.setTimeout(180_000);
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '15000000' });
  await addTransaction(page, { mode: 'Income', description: 'Logo job', paidWith: 'Bank Satu', category: 'Freelance & consulting', amount: '3000000' });
  await addTransaction(page, { mode: 'Income', description: 'Fund payout', paidWith: 'Bank Satu', category: 'Investment income', amount: '1500000' });
  await addTransaction(page, { mode: 'Income', description: 'Wedding gift', paidWith: 'Bank Satu', category: 'Gifts & grants', amount: '500000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '6000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '2000000' });
  await page.goto('/transactions');
  await dismissBanners(page);

  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  const types = flow.locator('[data-testid^="flow-type-"]');
  await expect(types).toHaveText(['Earned', 'Passive', 'Other']);
  await expect(flow.getByTestId('flow-type-type:earned')).toHaveAttribute('aria-label', new RegExp(`^Earned: ${money('18.000.000')}, 90%$`));
  await expect(flow.getByTestId('flow-type-type:passive')).toHaveAttribute('aria-label', new RegExp(`^Passive: ${money('1.500.000')}, 8%$`));
  await expect(flow.getByTestId('flow-type-type:other')).toHaveAttribute('aria-label', new RegExp(`^Other: ${money('500.000')}, 3%$`));
  // The sources stand in the types' order, so the bands into them never cross.
  const sources = flow.locator('[data-testid^="flow-source-"]');
  await expect(sources).toHaveCount(4);
  await expect(sources.nth(2)).toHaveAttribute('aria-label', new RegExp(`^Investment income: ${money('1.500.000')}$`));
  await expect(flow.getByTestId('flow-band-src:' + (await sourceKeyOf(sources.nth(2))) + '|type:passive')).toHaveCount(1);
  // What Earned leaves over and the rest end in Not spent, at the foot of the right-hand column.
  await expect(flow.getByTestId('flow-band-type:passive|not-spent')).toHaveCount(1);
  await expect(flow.getByTestId('flow-band-type:other|not-spent')).toHaveCount(1);
  // Names only, no column names under the chart.
  const words = (await flow.getByTestId('flow-chart').textContent()) ?? '';
  expect(words).not.toMatch(/\d|%|Rp/);
  for (const heading of ['Type', 'Spent as', 'Category']) await expect(flow.getByText(heading, { exact: true })).toHaveCount(0);
  // Every name sits apart from the one above it in its column.
  for (const prefix of ['flow-source-', 'flow-type-', 'flow-part-', 'flow-target-']) {
    const boxes = [];
    for (const label of await flow.locator(`[data-testid^="${prefix}"] text`).all()) boxes.push((await label.boundingBox())!);
    for (let i = 1; i < boxes.length; i += 1) expect(boxes[i]!.y).toBeGreaterThanOrEqual(boxes[i - 1]!.y + boxes[i - 1]!.height - 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dismissBanners(page);
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('overview-types.png') });
});

/*
 * Savings and Investments out of Not spent (owner, 28 Nov 2026, mockup c). The month above, plus Rp 1.500.000 moved into
 * a savings account, Rp 1.000.000 set aside on Bank Satu for an emergency fund, and a Rp 2.000.000 retail bond bought.
 * Of the Rp 7.000.000 left, Savings is Rp 2.500.000 and Investments Rp 2.000.000: Not spent is Rp 2.500.000.
 */
test('by thumb: a savings transfer, a goal reserve and a bond buy leave Not spent as Savings and Investments', async ({ page }) => {
  test.setTimeout(240_000);
  await seedMonth(page);
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Dua', balance: '5000000' });
  await page.goto('/transactions');
  await addTransfer(page, { from: 'Bank Satu', to: 'Tabungan Dua', amount: '1500000', note: 'Put away' });
  await addGoal(page, 'Emergency fund', '30000000');
  await setAside(page, 'Emergency fund', 'Bank Satu (IDR)', '1000000');
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond');
  await notRecorded(page);
  await page.getByLabel('Par value', { exact: true }).fill('2000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('2000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).not.toHaveURL(/\/new$/);
  await page.goto('/transactions');
  await dismissBanners(page);

  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  // Debts & savings carries what was spent under the mark and what was put away: Rp 5.500.000, 25% of the Rp 22.000.000.
  await expect(flow.getByTestId('flow-part-part:debtsSavings')).toHaveAttribute('aria-label', new RegExp(`^Debts & savings: ${money('5.500.000')}, 25%$`));
  const targets = flow.locator('[data-testid^="flow-target-"]');
  await expect(targets).toHaveCount(6);
  await expect(targets.nth(3)).toHaveAttribute('aria-label', new RegExp(`^Savings: ${money('2.500.000')}, 11%$`));
  await expect(targets.nth(4)).toHaveAttribute('aria-label', new RegExp(`^Investments: ${money('2.000.000')}, 9%$`));
  await expect(flow.getByTestId('flow-target-not-spent')).toHaveAttribute('aria-label', new RegExp(`^Not spent yet: ${money('2.500.000')}, 11%$`));
  await expect(flow.getByTestId('flow-target-savings')).toHaveText('Savings');
  await expect(flow.getByTestId('flow-target-investments')).toHaveText('Investments');
  // Both fed from Debts & savings; neither opens anything (nobody's category), as Not spent does not.
  await expect(flow.getByTestId('flow-band-part:debtsSavings|savings')).toHaveCount(1);
  await expect(flow.getByTestId('flow-band-part:debtsSavings|investments')).toHaveCount(1);
  await expect(flow.getByTestId('flow-target-savings')).not.toHaveAttribute('role', 'button');
  await expect(flow.getByTestId('flow-source-rollover')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dismissBanners(page);
  await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
  await card(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: '../../docs/mockups/2026-11-28-money-flow-built/flow.png' });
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
    // A banner can come in late: off again just before the shot.
    await dismissBanners(page);
    await expect(page.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/overview-dark.png` });
  });
});

/*
 * The chart shape reaches the flow (owner, 8 Dec 2026, A): in Pills each bar is a capsule, round at its top and foot as
 * the ring's pieces are, a short one as round as its height lets it be; in Thin every bar is square, as it always was.
 */
test('by thumb: the flow’s bars are capsules in Pills and square in Thin', async ({ page }) => {
  test.setTimeout(180_000);
  await seedMonth(page);
  await page.goto('/transactions');
  await dismissBanners(page);
  const flow = page.getByTestId('overview-flow');
  const bar = (testId: string) => flow.getByTestId(testId).locator('rect');
  // Pills, the starting shape: every bar rounds by half its 10 px width, a short one by half its height.
  await expect(bar('flow-type-type:earned')).toHaveAttribute('rx', '5');
  const bars = flow.getByTestId('flow-chart').locator('rect[width="10"]');
  expect(await bars.count()).toBeGreaterThan(5);
  for (let i = 0; i < (await bars.count()); i += 1) {
    const height = Number(await bars.nth(i).getAttribute('height'));
    expect(Number(await bars.nth(i).getAttribute('rx'))).toBeCloseTo(Math.min(5, height / 2), 5);
  }
  if (process.env.SHOTS_OUT) {
    await dismissBanners(page);
    await page.screenshot({ path: `${process.env.SHOTS_OUT}/overview-pills.png` });
  }

  await page.goto('/categories/colours');
  await page.getByTestId('chart-shape-thin').click();
  await expect(page.getByTestId('chart-shape-thin')).toHaveAttribute('aria-checked', 'true');
  await page.goto('/transactions');
  await expect(flow.getByTestId('flow-chart')).toBeVisible();
  for (const testId of ['flow-type-type:earned', 'flow-part-part:essential', 'flow-target-not-spent']) await expect(bar(testId)).not.toHaveAttribute('rx', /.*/);
});
