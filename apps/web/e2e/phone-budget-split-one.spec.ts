import { expect, type Page, test } from '@playwright/test';
import { setBudget } from './budget';
import { addEvent, recordIntoEvent } from './event-plan';
import { openIncomeSplit, seedMonth } from './essential-split';

/*
 * One meaning everywhere (owner, 28 Nov 2026): Budget has no ⋯, and a tap on Left to spend opens Month so far inside the
 * card. The Essential · Lifestyle · Debts & savings box left Spending (owner, 2 Dec 2026, option 1): it is read on
 * Cashflow's Income page 2, where a trip kept out still comes off the take-home first.
 *
 * Invented month (seedMonth): Rp 20.000.000 in; groceries Rp 9.000.000 (essential), restaurants Rp 5.000.000
 * (lifestyle); then a Bali trip of Rp 4.000.000 kept out of Cashflow. Nothing put away, so Debts & savings is Rp 0 and
 * Not spent yet 20 − 4 − 9 − 5 = Rp 2.000.000 (owner, 1 Dec 2026, D1).
 */

const money = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

/** The install and backup banners off the top of the screen, so the shots show the cards. */
async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

test('by thumb: Spending has no split box; Left to spend opens Month so far; Cashflow Income page 2 keeps the split', async ({ page }) => {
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

  // The box is not on Spending any more.
  await expect(page.getByTestId('needs-box')).toHaveCount(0);
  await expect(page.getByRole('button', { name: `Where the take-home went, ${month}` })).toHaveCount(0);

  // Left to spend, closed by default: a › and no Month so far.
  const card = page.getByTestId('left-to-spend-toggle');
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('month-so-far')).toHaveCount(0);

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
  await card.tap();
  await expect(page.getByTestId('month-so-far')).toHaveCount(0);

  // Cashflow › Income's page 2 reads the same month the same way, the trip apart.
  const split = await openIncomeSplit(page);
  await expect(split).toBeInViewport();
  await expect(split.getByTestId('split-row-essential')).toContainText(money('9.000.000'));
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(money('5.000.000'));
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('2.000.000'));
  await expect(split.getByTestId('split-row-apart')).toContainText('Bali trip');

  // Essential there filters, as it always has.
  await split.getByTestId('split-row-essential').tap();
  await expect(page).toHaveURL(/need=essential/);
});
