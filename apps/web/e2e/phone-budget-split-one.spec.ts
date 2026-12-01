import { expect, type Page, test } from '@playwright/test';
import { setBudget } from './budget';
import { addEvent, recordIntoEvent } from './event-plan';
import { seedMonth } from './essential-split';

/*
 * One meaning everywhere (owner, 28 Nov 2026): Budget has no ⋯. The Essential · Lifestyle · Debts & savings box reads the
 * month as Cashflow's Income page 2 does — a trip kept out comes off the take-home first — and a tap on it opens that
 * page for the same month, with a ‹ back to Budget. A tap on Left to spend opens Month so far inside the card.
 *
 * Invented month (seedMonth): Rp 20.000.000 in; groceries Rp 9.000.000 (essential), restaurants Rp 5.000.000
 * (lifestyle); then a Bali trip of Rp 4.000.000 kept out of Cashflow. Nothing put away, so Debts & savings is Rp 0 and
 * Not spent yet 20 − 4 − 9 − 5 = Rp 2.000.000 (owner, 1 Dec 2026, D1).
 */

const SHOTS = '../../docs/mockups/2026-11-28-split-one-built';
const money = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

/** The install and backup banners off the top of the screen, so the shots show the cards. */
async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

test('by thumb: the Budget box opens Cashflow Income page 2 on its month and back; Left to spend opens Month so far', async ({ page }) => {
  test.setTimeout(240_000);
  await seedMonth(page);
  await addEvent(page, 'Bali trip');
  await recordIntoEvent(page, { description: 'Hotel in Ubud', amount: '4000000', paidWith: 'Bank Satu' });

  await page.goto('/budget');
  // Caps on groceries (essential) and Food & beverage (lifestyle); no take-home typed: Debts & savings plans the income
  // so far less both, 20 − 8 − 6 = Rp 6.000.000.
  await setBudget(page, 'Groceries', '8000000');
  await setBudget(page, 'Food & beverage', '6000000');
  await page.goto('/budget');
  await dismissBanners(page);
  const month = (await page.getByTestId('budget-month').textContent())!.trim();
  // No ⋯ any more.
  await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);

  // The box: the trip taken off the take-home first, not read as kept.
  const box = page.getByRole('button', { name: `Where the take-home went, ${month}` });
  await expect(box).toBeVisible();
  await expect(box.getByTestId('needs-essential-figure')).toHaveText(/^Rp\s?9\.000\.000 of Rp\s?8\.000\.000$/);
  await expect(box.getByTestId('needs-lifestyle-figure')).toHaveText(/^Rp\s?5\.000\.000 of Rp\s?6\.000\.000$/);
  await expect(box.getByTestId('needs-debtsSavings-figure')).toHaveText(/^Rp\s?0 of Rp\s?6\.000\.000$/);
  await expect(box.getByTestId('needs-not-spent')).toContainText('Not spent yet');
  await expect(box.getByTestId('needs-not-spent-figure')).toHaveText(/^Rp\s?2\.000\.000$/);
  await expect(box.getByTestId('needs-apart')).toHaveText(/^Bali trip Rp\s?4\.000\.000 · kept out$/);

  // Left to spend, closed by default: a › and no Month so far.
  const card = page.getByTestId('left-to-spend').getByRole('button', { name: /Left to spend/ });
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('month-so-far')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}-budget.png` });

  // A tap opens Month so far under the figure; ⓘ explains Left over; a second tap closes it.
  await card.tap();
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  const rows = page.getByTestId('month-so-far');
  await expect(rows).toBeVisible();
  await expect(rows).toContainText('Take-home received');
  await expect(rows.getByTestId('month-spent')).toHaveText(money('14.000.000'));
  await expect(rows.getByTestId('event-line')).toHaveText(money('4.000.000'));
  await expect(rows.getByTestId('left-over-actual')).toBeVisible();
  await rows.getByRole('button', { name: 'About Left over' }).tap();
  await expect(rows).toContainText('Take-home received, less spending, events, debt payments and what was reserved for goals.');
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await page.screenshot({ path: `${SHOTS}-budget-open.png` });
  await card.tap();
  await expect(page.getByTestId('month-so-far')).toHaveCount(0);

  // The box opens Cashflow › Income on its "Where … went" page, for the same month.
  await box.tap();
  await expect(page).toHaveURL(/\/transactions\?.*page=split/);
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
  await expect(page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Income' })).toHaveAttribute('aria-checked', 'true');
  const split = page.getByTestId('income-split');
  await expect(split).toBeInViewport();
  await expect(split.getByTestId('split-row-essential')).toContainText(money('9.000.000'));
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(money('5.000.000'));
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('2.000.000'));
  await expect(split.getByTestId('split-row-apart')).toContainText('Bali trip');
  await expect(page.getByRole('button', { name: `${month}, choose a period` })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}-cashflow.png` });

  // Essential there filters, as it always has.
  await split.getByTestId('split-row-essential').tap();
  await expect(page).toHaveURL(/need=essential/);

  // ‹ Budget goes back.
  await page.locator('header').getByRole('link', { name: 'Budget', exact: true }).first().tap();
  await expect(page).toHaveURL(/\/budget/);
  await expect(page.getByTestId('budget-page')).toBeVisible();
  await expect(page.getByRole('button', { name: `Where the take-home went, ${month}` })).toBeVisible();
});
