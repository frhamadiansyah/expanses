import { expect, type Locator, type Page, test } from '@playwright/test';
import { MORE_GROUPS, REACHABLE, SETTINGS_ITEMS, TABS } from '../src/app/nav';
import { openAccount } from './accounts';
import { addTransaction, addForm } from './add-transaction';
import { setBudget } from './budget';

/** Anything a finger is meant to hit must be at least this tall or wide. */
const TAP = 44;

async function settle(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

test('the tab bar carries the three places, the add button and the account', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const bar = page.getByRole('navigation', { name: 'Main' });
  for (const tab of TABS) await expect(bar.getByRole('link', { name: tab.label })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Add a transaction' })).toBeVisible();
  await expect(bar.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account');
  // The ten-item bar is gone: nothing else hides in there.
  await expect(bar.getByRole('link')).toHaveCount(TABS.length + 1);
});

test('every screen is reachable on a phone, through a tab or through the Account page', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const bar = page.getByRole('navigation', { name: 'Main' });
  const reachable = new Set<string>();
  for (const tab of TABS) reachable.add(await bar.getByRole('link', { name: tab.label }).getAttribute('href') ?? '');

  await bar.getByRole('link', { name: 'Account' }).click();
  await expect(page).toHaveURL(/\/account$/);
  reachable.add('/account');
  // Capture is drawn on the phone app only; the browser does not offer it, and its address still works.
  for (const item of SETTINGS_ITEMS.filter((each) => each.to !== '/settings/capture')) {
    const link = page.getByRole('link', { name: new RegExp(`^${item.label}`) });
    await expect(link).toBeVisible();
    reachable.add((await link.getAttribute('href')) ?? '');
  }
  reachable.add('/settings/capture');
  for (const group of MORE_GROUPS) {
    for (const item of group.items) {
      // Backup and Review carry a note in their name ("Backup · today"), so match on the label alone.
      const link = page.getByRole('link', { name: new RegExp(`^${item.label}`) });
      await expect(link).toBeVisible();
      reachable.add((await link.getAttribute('href')) ?? '');
    }
  }
  for (const route of REACHABLE) expect(reachable).toContain(route);
});

test('the Account page is a main page: no way back, and a screen opened from it comes back to it', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const bar = page.getByRole('navigation', { name: 'Main' });
  await bar.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Account', exact: true }).first()).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toHaveCount(1);
  await page.getByRole('link', { name: 'Tax report' }).click();
  await expect(page.getByRole('heading', { name: /tax/i }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/tax-report$/);
});

test('a purchase is recorded from the add button without leaving the screen', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });

  await page.goto('/wallet');
  await settle(page);
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await expect(page).toHaveURL(/\/wallet$/);
  await page.goto('/transactions');
  await expect(page.getByText('Superindo').first()).toBeVisible();
});

test('the phone header adds, searches and filters from three round buttons', async ({ page }) => {
  await page.goto('/transactions');
  await settle(page);
  // At rest the list starts straight after the title: no search field, no filter chips on show.
  await expect(page.getByLabel('Search transactions')).not.toBeVisible();
  await expect(page.getByRole('button', { name: /^Month/ })).not.toBeVisible();

  // Search takes the header over: one field and a way out, until closing it gives the title back.
  const header = page.locator('header').first();
  const restHeader = (await header.boundingBox())!;
  const titleAt = (await page.getByRole('heading', { name: 'Cashflow' }).boundingBox())!;
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByLabel('Search transactions')).toBeFocused();
  // The field is drawn in the title's own row rather than in place of the header, so nothing below it moves: the
  // header keeps its height and the row its top, which is what keeps the chart and the list where the thumb left
  // them. (The input's own box is centred inside its 44 px capsule, so the capsule is what is measured.)
  const openHeader = (await header.boundingBox())!;
  const fieldAt = (await page.getByLabel('Search transactions').locator('..').boundingBox())!;
  expect(Math.round(openHeader.height)).toBe(Math.round(restHeader.height));
  expect(Math.abs(fieldAt.y - titleAt.y)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: /^Workspace, / })).toHaveCount(0);
  await page.getByLabel('Search transactions').fill('nothing like it');
  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(page.getByLabel('Search transactions')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Cashflow' })).toBeVisible();

  // The corner is the workspace, one tap from its switcher; the filters live in the history's ⋯ menu.
  await expect(page.getByRole('button', { name: /^Workspace, / })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Month/ })).toHaveCount(0);

  // The header's + opens the same form the tab bar's does.
  await page.getByRole('button', { name: 'Add a transaction' }).first().click();
  await expect(addForm(page).getByLabel('Remarks')).toBeVisible();
});

/** Where an element sits down the page, whatever the page has been scrolled to. */
const pageY = (target: Locator) => target.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

test('the month’s chart leads the list, and a category opens inside the ring', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });

  await page.goto('/transactions');
  await settle(page);
  // The tab bar's + opens the form as a sheet over whatever screen you are on. Two categories, one of them under a
  // parent: the ring has a category to open, and the list has a row to leave out once it is open.
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await addTransaction(page, { description: 'Warung Steak', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '100000' });

  // The chart sits above the list, on the same page: no view to switch to.
  const chart = page.getByTestId('spending-report');
  await expect(chart).toBeVisible();
  // The card opens on Overview; the ring is Expense's.
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();

  // The month is moved from the chart itself, and the list follows it.
  const thisMonth = await chart.getByTestId('chart-month').textContent();
  await chart.getByRole('button', { name: 'Earlier period' }).click();
  await expect(chart.getByTestId('chart-month')).not.toHaveText(thisMonth ?? '');
  await expect(page).toHaveURL(/month=/);
  await expect(chart.getByTestId('chart-month')).toBeVisible();
  await chart.getByRole('button', { name: 'Later period' }).click({ force: true });
  await expect(chart.getByTestId('chart-month')).toHaveText(thisMonth ?? '');
  await expect(page.getByTestId('statement-line')).toHaveCount(0);

  // Its categories are folded away until asked for, and fold back again.
  await chart.getByTestId('see-categories').click();
  await expect(chart.getByTestId('report-row').first()).toBeVisible();
  await chart.getByTestId('hide-categories').click();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);
  await chart.getByTestId('see-categories').click();

  // Opening a category changes the ring and the list, and nothing else: the title stays what it was, no line is pushed
  // in above the chart, and the chart and the ring inside it are where they were. The way back is the ring's middle.
  const title = page.getByRole('heading', { name: 'Cashflow' });
  const ring = chart.locator('svg[role="img"]').first();
  const back = chart.getByRole('button', { name: 'All categories' });
  const row = (text: string) => page.getByTestId('transaction-row').filter({ hasText: text });
  await expect(back).toHaveCount(0);
  const chartAt = await pageY(chart);
  const ringAt = await pageY(ring);
  await chart.getByTestId('report-row').filter({ hasText: 'Household' }).click();
  await expect(back).toContainText('Household');
  await expect(back).toContainText('Rp 250.000');
  await expect(page).toHaveURL(/account=/);
  await expect(title).toBeVisible();
  await expect(page.getByRole('button', { name: 'All transactions' })).toHaveCount(0);
  await expect(chart.getByTestId('report-row').filter({ hasText: 'Groceries' })).toBeVisible();
  await expect(row('Superindo')).toBeVisible();
  await expect(row('Warung Steak')).toHaveCount(0);
  expect(Math.abs((await pageY(chart)) - chartAt)).toBeLessThanOrEqual(1);
  expect(Math.abs((await pageY(ring)) - ringAt)).toBeLessThanOrEqual(1);

  // The month is still stepped from the chart inside a category, and the category is kept while it is.
  await expect(chart.getByTestId('chart-month')).toHaveText(thisMonth ?? '');
  await chart.getByRole('button', { name: 'Earlier period' }).click();
  await expect(chart.getByTestId('chart-month')).not.toHaveText(thisMonth ?? '');
  await expect(page).toHaveURL(/account=/);
  await expect(back).toContainText('Household');
  await chart.getByRole('button', { name: 'Later period' }).click({ force: true });
  await expect(chart.getByTestId('chart-month')).toHaveText(thisMonth ?? '');
  await expect(back).toContainText('Rp 250.000');

  // The middle leads back to every category, and again nothing else moves.
  await back.click();
  await expect(back).toHaveCount(0);
  await expect(page).not.toHaveURL(/account=/);
  await expect(chart.locator('[data-testid="see-categories"], [data-testid="hide-categories"]')).toBeVisible();
  await expect(row('Warung Steak')).toBeVisible();
  await expect(title).toBeVisible();
  expect(Math.abs((await pageY(chart)) - chartAt)).toBeLessThanOrEqual(1);
  expect(Math.abs((await pageY(ring)) - ringAt)).toBeLessThanOrEqual(1);
});

test('no screen scrolls sideways at phone width', async ({ page }) => {
  for (const route of REACHABLE) {
    await page.goto(route);
    await settle(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${route} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(1);
  }
});

/**
 * The chart card is one height whichever side of the ledger it is showing.
 *
 * What moved was never the ring — it is drawn from a fixed shape and comes out the same size either way — but the pager's
 * own strip, which exists because the budget gauge does, and the gauge only exists for money going out over a month. The
 * strip is furniture now, kept whether there is a second page to turn to or not, so the list under the chart stays put
 * and nothing is resized to fit.
 */
test('the chart card keeps its height when the month is read the other way', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Steak', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '500000' });
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary, wage, or pay', amount: '30000000' });

  // A budget, so the outgoing side really does have a second page to turn to — which is the difference being measured.
  await page.goto('/budget');
  await setBudget(page, 'Food & beverage', '300000');
  await page.goto('/transactions');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  const card = page.getByTestId('spending-report').locator('section').first();
  const ring = card.locator('svg[role="img"]').first();
  await expect(ring).toBeVisible();
  const expense = (await card.boundingBox())!;
  const expenseRing = (await ring.boundingBox())!;

  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Income' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Income' })).toBeChecked();
  const income = (await card.boundingBox())!;
  const incomeRing = (await ring.boundingBox())!;

  // The card, to the pixel — and the ring itself untouched, which is the whole point of it: nothing is resized to fit.
  expect(Math.abs(income.height - expense.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(incomeRing.height - expenseRing.height)).toBeLessThanOrEqual(1);
});

/**
 * Nothing on the chart card's pages is placed against a box outside the card's own scroller. The bars' screen-reader
 * line is absolutely placed; with the scroller unpositioned it was placed against the page instead, and iOS WebKit
 * then counted the third page's left edge as the page's width — 756 px on a 402 px phone, so Cashflow scrolled
 * sideways onto blank ground. Chromium does not widen the page for it, so what is asserted is the cause, which both
 * engines share: every absolutely placed thing in the deck is contained by the deck.
 */
test('Cashflow never scrolls sideways: whatever the chart card places is placed inside its own scroller', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  const deck = page.getByTestId('chart-deck');
  await expect(deck.locator('[data-testid="trend-bars"]')).toHaveCount(1);

  const escaped = await deck.evaluate((box) =>
    [...box.querySelectorAll('*')]
      .filter((el) => getComputedStyle(el).position === 'absolute')
      .filter((el) => {
        const holder = (el as HTMLElement).offsetParent;
        return holder === null || !(holder === box || box.contains(holder));
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class')}`),
  );
  expect(escaped).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/**
 * The card's last page draws the period over time: a bar per day of the month, read by tapping it, and the month's
 * biggest days under it — each one line, and each a way into that day.
 */
test('the chart card turns to the month over time, and a bar is read by tapping it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await addTransaction(page, { description: 'Kopi Kenangan', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '40000' });
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  const chart = page.getByTestId('spending-report');
  const card = chart.locator('section').first();
  const ringHeight = (await card.boundingBox())!.height;
  await chart.getByRole('button', { name: 'Over time' }).click();
  const bars = chart.getByTestId('trend-bars');
  await expect(bars).toBeInViewport();
  // One bar for every day of the month so far; the days still to come are not drawn.
  const today = new Date();
  await expect(bars.getByTestId('trend-bar')).toHaveCount(today.getDate());
  // So the bars fill the width: today's is the last, against the drawing's right edge, and its day is the last tick.
  const svg = (await bars.locator('svg').boundingBox())!;
  const lastBar = (await bars.getByTestId('trend-bar').last().boundingBox())!;
  expect(svg.x + svg.width - (lastBar.x + lastBar.width)).toBeLessThan(svg.width / today.getDate());
  await expect(bars.locator('svg text').last()).toHaveText(String(today.getDate()));
  // Every bar is the palette's one main colour, at one strength: no bar is singled out by colour.
  const fills = await bars.getByTestId('trend-bar').evaluateAll((rects) => [...new Set(rects.map((rect) => `${rect.getAttribute('fill')} ${rect.getAttribute('fill-opacity')}`))]);
  expect(fills).toEqual(['var(--chart-main) 0.9']);
  // A dashed line at the daily average, and the figures above the bars say it.
  await expect(bars.getByTestId('trend-average')).toHaveCount(1);
  const average = Math.round(290_000 / today.getDate()).toLocaleString('id-ID');
  await expect(bars.getByTestId('trend-figures')).toHaveText(`Spent so far Rp 290.000 · avg ${average} a day`);

  // Nothing is written on the bars until one is tapped, and a tap only reads: the list stays folded.
  await expect(bars.getByTestId('net-worth-reading')).toHaveCount(0);
  await expect(chart.getByTestId('trend-under')).toHaveCount(0);
  await bars.getByTestId('trend-bar').last().click({ force: true });
  await expect(bars.getByTestId('net-worth-reading')).toContainText('Rp 290.000');
  // The reading takes the figures' strip while it is up.
  await expect(bars.getByTestId('trend-figures')).toHaveCount(0);
  await expect(chart.getByTestId('trend-under')).toHaveCount(0);
  // The same bar again lets go of the reading.
  await bars.getByTestId('trend-bar').last().click({ force: true });
  await expect(bars.getByTestId('net-worth-reading')).toHaveCount(0);
  await expect(bars.getByTestId('trend-figures')).toBeVisible();

  // The page's bar under the chart opens its own list: the categories stay with the ring.
  await chart.getByRole('button', { name: 'Show comparison and biggest' }).click();
  await expect(chart.getByTestId('trend-under')).toBeVisible();
  await expect(chart.getByTestId('report-row')).toHaveCount(0);

  // Under the bars, the biggest day, on one line, and nothing to compare a first month with.
  await expect(chart.getByTestId('trend-comparisons')).toHaveCount(0);
  await expect(chart.getByTestId('trend-biggest')).toHaveCount(1);
  await expect(chart.getByTestId('trend-biggest')).toContainText('Rp 290.000');
  // The drawing is the ring's own size, so the card grows only by the list under it.
  const drawing = (await bars.boundingBox())!.height;
  expect(drawing).toBeLessThanOrEqual(ringHeight);

  // The day opens the list on that day.
  await chart.getByTestId('trend-biggest').click();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  await expect(page).toHaveURL(new RegExp(`month=${day}(\\.|%2E){2}${day}`));
});

/**
 * The list under the chart ends where the card's own padding begins.
 *
 * A row is floored at 48 so a thumb can find it, and that floor is not all content: the few pixels it has over are a
 * row's business *between* rows, not under the last one, where they stack on top of the card's padding and leave a strip
 * of white wider than the one above the month pill. The last row hands back both, so the two strips are the same.
 */
test('the list under the chart is padded like the top of the card', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Superindo', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '250000' });
  await addTransaction(page, { description: 'Kopi Kenangan', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '40000' });
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  const chart = page.getByTestId('spending-report');
  await chart.getByTestId('see-categories').click();
  await expect(chart.getByTestId('report-row')).toHaveCount(2);

  const gaps = await chart.evaluate((report) => {
    const card = report.querySelector('section');
    const pill = report.querySelector('[data-testid="chart-month"]');
    const rows = [...report.querySelectorAll('[data-testid="report-row"]')];
    if (!card || !pill || rows.length < 2) throw new Error('the card is not showing a list');
    const cardBox = card.getBoundingClientRect();
    // A row's content, not the row's box: the box carries the floor and the thumb's padding around it.
    const content = (row: Element) => row.firstElementChild!.getBoundingClientRect();
    const lastContent = content(rows[rows.length - 1]!);
    return {
      above: Math.round(pill.getBoundingClientRect().top - cardBox.top),
      below: Math.round(cardBox.bottom - lastContent.bottom),
      between: Math.round(content(rows[1]!).top - content(rows[0]!).bottom),
    };
  });

  expect(Math.abs(gaps.below - gaps.above), `the strip under the list is ${gaps.below} against the card's ${gaps.above}`).toBeLessThanOrEqual(1);
  // And the rows keep their own spacing, so the last one handing its floor back changed nothing above it.
  expect(gaps.between).toBeGreaterThan(gaps.above);
});

test('everything in the tab bar is big enough to hit', async ({ page }) => {
  await page.goto('/');
  await settle(page);
  const bar = page.getByRole('navigation', { name: 'Main' });
  const targets = await bar.getByRole('link').all();
  targets.push(...(await bar.getByRole('button').all()));
  for (const target of targets) {
    const box = await target.boundingBox();
    expect(box).not.toBeNull();
    expect(Math.min(box!.width, box!.height), `${await target.textContent()} is ${box!.width}×${box!.height}`).toBeGreaterThanOrEqual(TAP);
  }
});
