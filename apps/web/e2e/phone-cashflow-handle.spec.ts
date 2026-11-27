import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Cashflow's chart card opens its list from the current page's bar under the chart, and from nothing else: a tap on the
 * card while swiping between pages used to open it by accident (owner, 26 Nov 2026, mockup M3).
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** A finger dragged sideways across the deck, through Chromium's own touch input so the scroller really moves. */
async function swipe(page: Page, deck: Locator, direction: 'left' | 'right') {
  const box = (await deck.boundingBox())!;
  const y = box.y + box.height / 2;
  const [from, to] = direction === 'left' ? [box.x + box.width - 40, box.x + 40] : [box.x + 40, box.x + box.width - 40];
  const cdp = await page.context().newCDPSession(page);
  const steps = 12;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
  for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from + ((to - from) * i) / steps, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await addTransaction(page, { description: 'Warung Steak', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '500000' });
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary, wage, or pay', amount: '30000000' });
  // A budget, so the card has its Against budget page.
  await page.goto('/budget');
  await setBudget(page, 'Food & beverage', '300000');
  await expect(page.getByTestId('line-Food & beverage')).toHaveAttribute('aria-label', /\d over/);
  await page.goto('/transactions');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // The card opens on Overview; these are Expense's pages.
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
}

test('the chart never opens the list: swiping and tapping it leave the list folded', async ({ page }) => {
  await setUp(page);
  const chart = page.getByTestId('spending-report');
  const deck = chart.getByTestId('chart-deck');
  const handle = chart.getByTestId('page-handle');
  await expect(handle.getByTestId('page-bar')).toHaveCount(3);
  await expect(chart.getByRole('button', { name: 'Show categories' })).toHaveAttribute('aria-expanded', 'false');

  // Nothing on the card is a whole-card button any more.
  await expect(chart.locator('div[role="button"]')).toHaveCount(0);

  // A swipe turns the page and opens nothing; a swipe back, the same.
  await swipe(page, deck, 'left');
  await expect(chart.getByRole('button', { name: 'Show categories against budget' })).toBeVisible();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);
  await swipe(page, deck, 'right');
  await expect(chart.getByRole('button', { name: 'Show categories' })).toBeVisible();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // A tap on the chart's empty ground, and on the gauge, opens nothing either.
  const box = (await deck.boundingBox())!;
  await page.mouse.click(box.x + 24, box.y + 12);
  await expect(chart.getByTestId('report-row')).toHaveCount(0);
  await chart.getByRole('button', { name: 'Page 2 of 3: Against budget' }).click();
  await expect(chart.getByRole('button', { name: 'Show categories against budget' })).toBeVisible();
  await chart.locator('svg[role="img"]').nth(1).click();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // The bars only read: a tap writes the figure and the list stays folded.
  await chart.getByRole('button', { name: 'Page 3 of 3: Over time' }).click();
  const bars = chart.getByTestId('trend-bars');
  await expect(bars).toBeInViewport();
  await bars.getByTestId('trend-bar').last().click({ force: true });
  await expect(bars.getByTestId('net-worth-reading')).toBeVisible();
  await expect(chart.getByTestId('trend-under')).toHaveCount(0);
});

test('a slice of the ring still opens its category', async ({ page }) => {
  await setUp(page);
  const chart = page.getByTestId('spending-report');
  const slice = chart.locator('svg[role="img"]').first().locator('path').first();
  // A point on the slice's own stroke: the middle of its bounding box can fall in the ring's hole.
  const at = await slice.evaluate((path: SVGPathElement) => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const screen = point.matrixTransform(path.getScreenCTM()!);
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(at.x, at.y);
  await expect(chart.getByRole('button', { name: 'All categories' })).toBeVisible();
});

test('the current page’s bar opens and closes its own list, by tap or by key', async ({ page }) => {
  await setUp(page);
  const chart = page.getByTestId('spending-report');

  // The ring's bar: the categories.
  const show = chart.getByRole('button', { name: 'Show categories', exact: true });
  await expect(show).toHaveAttribute('aria-current', 'true');
  await expect(show).toHaveAttribute('data-testid', 'see-categories');
  await show.click();
  const hide = chart.getByRole('button', { name: 'Hide categories', exact: true });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await expect(hide).toHaveAttribute('data-testid', 'hide-categories');
  await expect(chart.getByTestId('report-row').first()).toBeVisible();
  await hide.click();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // Enter and Space work it too.
  await chart.getByTestId('see-categories').focus();
  await page.keyboard.press('Enter');
  await expect(chart.getByTestId('report-row').first()).toBeVisible();
  await chart.getByTestId('hide-categories').focus();
  await page.keyboard.press(' ');
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // The budget page's bar: each category against its budget.
  await chart.getByRole('button', { name: 'Page 2 of 3: Against budget' }).click();
  await chart.getByRole('button', { name: 'Show categories against budget' }).click();
  const food = chart.getByTestId('report-row').filter({ hasText: 'Food & beverage' });
  await expect(food).toContainText(/Rp\s?200\.000 over/);
  await expect(chart.getByRole('button', { name: 'Hide categories against budget' })).toHaveAttribute('aria-expanded', 'true');
  await chart.getByRole('button', { name: 'Hide categories against budget' }).click();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // The trend page's bar: the comparison and the biggest days.
  await chart.getByRole('button', { name: 'Page 3 of 3: Over time' }).click();
  await chart.getByRole('button', { name: 'Show comparison and biggest' }).click();
  await expect(chart.getByTestId('trend-under')).toBeVisible();
  await chart.getByRole('button', { name: 'Hide comparison and biggest' }).click();
  await expect(chart.getByTestId('trend-under')).toHaveCount(0);
});

test('the Income split page draws its bar but has nothing to open', async ({ page }) => {
  await setUp(page);
  const chart = page.getByTestId('spending-report');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Income' }).click();
  await chart.getByRole('button', { name: 'Page 2 of 2: Essential, lifestyle, debts and savings' }).click();
  await expect(chart.getByTestId('income-split')).toBeInViewport();

  const handle = chart.getByTestId('page-handle');
  await expect(handle.getByTestId('page-bar')).toHaveCount(2);
  // The page in view is marked, but it is not a button, and there is no toggle anywhere on the card.
  await expect(handle.locator('[aria-current="true"]')).toHaveAttribute('role', 'img');
  await expect(handle.locator('[aria-expanded]')).toHaveCount(0);
  await expect(chart.locator('[data-testid="see-categories"], [data-testid="hide-categories"]')).toHaveCount(0);

  // Back on Income's ring, its bar opens the categories again.
  await chart.getByRole('button', { name: 'Page 1 of 2: Where the month went' }).click();
  await chart.getByRole('button', { name: 'Show categories' }).click();
  await expect(chart.getByTestId('report-row').first()).toBeVisible();
});
