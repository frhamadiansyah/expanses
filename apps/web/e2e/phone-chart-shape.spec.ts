import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Settings › Categories › Colours › Chart shape (owner, 2 Dec 2026): two small pictures of the ring, Pills and Thin, the
 * one in use edged in ink with ✓, and one line under them. Every ring, gauge and bar follows it: Thin draws the Cashflow
 * ring, the budget box ring and its bar, the Against budget gauge and the Net worth stacks thinner, square-ended, and
 * the gauge's knob as a tick. Kept on the device across a reload; Pills brings today's look back. Invented figures.
 */
const kept = (page: Page) => page.evaluate(() => localStorage.getItem('expanses.ring-shape'));
const looksOf = async (slice: Locator) => {
  await expect(slice).toBeVisible();
  return slice.evaluate((el) => ({ shape: el.getAttribute('data-shape'), cap: getComputedStyle(el).strokeLinecap, width: Number.parseFloat(el.getAttribute('stroke-width') ?? '0') }));
};

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '1200000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Sate Mbok Yem', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '72000' });
  await addTransaction(page, { description: 'Pasar Minggu', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '310000' });
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '1500000');
}

const cashflowRing = (page: Page) => page.getByTestId('spending-report').locator('svg[role="img"] path[stroke]').first();

async function openGauge(page: Page) {
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await expect(cashflowRing(page)).toBeVisible();
}

async function netWorthStacks(page: Page) {
  await page.goto('/net-worth');
  const views = page.getByRole('group', { name: 'Chart view' });
  await views.getByRole('button', { name: 'Bars' }).click();
  const stacks = page.getByTestId('net-worth-stacks');
  await expect(stacks).toBeVisible();
  return stacks;
}

test('by thumb: Chart shape Thin redraws the ring, the gauge, the budget box and the Net worth stacks; kept after a reload; Pills again', async ({ page }) => {
  test.setTimeout(240_000);
  await setUp(page);

  // Today's look first: Pills, round ends.
  await openGauge(page);
  const pillsRing = await looksOf(cashflowRing(page));
  expect(pillsRing).toMatchObject({ shape: 'pills', cap: 'round' });
  const chart = page.getByTestId('spending-report');
  await chart.getByRole('button', { name: 'Page 2 of 3: Against budget' }).click();
  const pillsGauge = await looksOf(chart.getByTestId('gauge-arc'));
  expect(pillsGauge).toMatchObject({ shape: 'pills', cap: 'round' });
  await expect(chart.getByTestId('gauge-knob')).toHaveCount(1);
  await expect(chart.getByTestId('gauge-tick')).toHaveCount(0);

  // The picker: two equal tiles side by side under "Chart shape", Pills ticked, the line under them, no preview ring.
  await page.goto('/categories/colours');
  const group = page.getByTestId('chart-shape');
  await expect(group).toContainText('Chart shape');
  await expect(page.getByTestId('chart-shape-note')).toHaveText('Every ring, gauge and bar in the app follows it.');
  await expect(page.getByTestId('palette-preview')).toHaveCount(0);
  await expect(page.getByTestId('chart-shape-pills')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('chart-shape-pills').getByTestId('chart-shape-ticked')).toBeVisible();
  await expect(page.getByTestId('ring-picture-pills')).toBeVisible();
  await expect(page.getByTestId('ring-picture-thin')).toBeVisible();
  const left = (await page.getByTestId('chart-shape-pills').boundingBox())!;
  const right = (await page.getByTestId('chart-shape-thin').boundingBox())!;
  expect(Math.abs(left.width - right.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(left.y - right.y)).toBeLessThanOrEqual(1);
  expect(await kept(page)).toBeNull();

  // Thin: the ✓ moves, and it is kept on the device.
  await page.getByTestId('chart-shape-thin').click();
  await expect(page.getByTestId('chart-shape-thin')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('chart-shape-thin').getByTestId('chart-shape-ticked')).toBeVisible();
  await expect(page.getByTestId('chart-shape-pills').getByTestId('chart-shape-ticked')).toHaveCount(0);
  expect(await kept(page)).toBe('thin');

  // Cashflow's ring and the gauge: thinner, square ends, the knob a tick.
  await openGauge(page);
  const thinRing = await looksOf(cashflowRing(page));
  expect(thinRing).toMatchObject({ shape: 'thin', cap: 'butt' });
  expect(thinRing.width).toBeLessThan(pillsRing.width);
  await chart.getByRole('button', { name: 'Page 2 of 3: Against budget' }).click();
  const thinGauge = await looksOf(chart.getByTestId('gauge-arc'));
  expect(thinGauge).toMatchObject({ shape: 'thin', cap: 'butt' });
  expect(thinGauge.width).toBeLessThan(pillsGauge.width);
  await expect(chart.getByTestId('gauge-tick')).toHaveCount(1);
  await expect(chart.getByTestId('gauge-knob')).toHaveCount(0);
  // No round ends in Thin: not the arc's, not the grey's after the gap.
  await expect(chart.locator('[data-testid^="gauge-end-"]')).toHaveCount(0);

  // Budget: the box's ring and the bar under it.
  await page.goto('/budget');
  const box = page.getByTestId('budget-box-Household');
  await expect(box.getByTestId('box-ring')).toHaveAttribute('data-shape', 'thin');
  expect(await looksOf(box.getByTestId('box-ring-used'))).toMatchObject({ shape: null, cap: 'butt' });
  const bar = box.getByTestId('use-bar').first();
  await expect(bar).toHaveAttribute('data-shape', 'thin');
  expect(await bar.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('0px');

  // Net worth: the stacks are square (no round clip) and the figure line finer.
  const stacks = await netWorthStacks(page);
  await expect(stacks).toHaveAttribute('data-shape', 'thin');
  expect(await stacks.getAttribute('clip-path')).toBeNull();

  // Kept after a reload.
  await page.reload();
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: 'Bars' }).click();
  await expect(page.getByTestId('net-worth-stacks')).toHaveAttribute('data-shape', 'thin');

  // Pills again: today's look back, nothing left remembered.
  await page.goto('/categories/colours');
  await page.getByTestId('chart-shape-pills').click();
  await expect(page.getByTestId('chart-shape-pills').getByTestId('chart-shape-ticked')).toBeVisible();
  expect(await kept(page)).toBeNull();
  await openGauge(page);
  expect(await looksOf(cashflowRing(page))).toMatchObject({ shape: 'pills', cap: 'round' });
  const pillsStacks = await netWorthStacks(page);
  await expect(pillsStacks).toHaveAttribute('data-shape', 'pills');
  expect(await pillsStacks.getAttribute('clip-path')).toMatch(/^url\(#/);
});

test('a device that picked Thin for the Expense ring before still draws Thin', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('expanses.ring-shape', 'thin'));
  await page.goto('/categories/colours');
  await expect(page.getByTestId('chart-shape-thin')).toHaveAttribute('aria-checked', 'true');
});

test('the Net worth line runs the full width, edge to edge, and keeps its dots whole: the Thin dot, and a tap’s dot in either shape', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('expanses.ring-shape', 'thin'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });
  await page.goto('/net-worth');
  const line = page.getByTestId('net-worth-line-view');
  await expect(line).toBeVisible();
  const inside = async (dot: Locator) => {
    const box = (await line.boundingBox())!;
    const own = (await dot.boundingBox())!;
    expect(own.x).toBeGreaterThanOrEqual(box.x - 0.5);
    expect(own.x + own.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  };
  await inside(page.getByTestId('net-worth-last-dot'));

  // The line itself is not inset: it starts at the left edge of the drawing and ends at the right.
  const viewBox = (await line.getAttribute('viewBox'))!.split(' ').map(Number);
  const drawingWidth = viewBox[2]!;
  const xs = (await page.getByTestId('net-worth-line').first().getAttribute('points'))!.split(' ').map((pair) => Number(pair.split(',')[0]));
  expect(xs[0]).toBe(0);
  expect(xs[xs.length - 1]).toBe(drawingWidth);

  // A tap on the right edge reads the last month; its dot is whole too, in Thin and in Pills.
  const tapRight = async () => {
    const box = (await line.boundingBox())!;
    await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
    await expect(page.getByTestId('net-worth-reading')).toBeVisible();
    await inside(page.getByTestId('net-worth-reading').locator('circle'));
  };
  await tapRight();
  await page.evaluate(() => localStorage.removeItem('expanses.ring-shape'));
  await page.reload();
  await expect(line).toBeVisible();
  await expect(page.getByTestId('net-worth-last-dot')).toHaveCount(0);
  await tapRight();
});
