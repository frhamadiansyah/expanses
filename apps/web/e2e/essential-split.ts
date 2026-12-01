import { expect, type Page } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';
import { expectNeed, markNeed } from './categories';
import { addEvent, recordIntoEvent } from './event-plan';

/**
 * Essential · Lifestyle · Debts & savings, walked once for both shapes. Invented month: Rp 20.000.000 in; Rp 9.000.000
 * on groceries (never marked, so essential) and Rp 5.000.000 at restaurants (Food & beverage marked lifestyle) —
 * 45 / 25 / 0, nothing put away, and Rp 6.000.000 (30%) not spent yet (owner, 1 Dec 2026, D1).
 */
export async function seedMonth(page: Page) {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '20000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '9000000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '5000000' });
  await markNeed(page, 'Food & beverage', 'Lifestyle');
}

/** Cashflow, turned to Income and to its last page. */
export async function openIncomeSplit(page: Page) {
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Income' }).click();
  await page.getByRole('button', { name: 'Essential, lifestyle, debts and savings' }).click();
  const split = page.getByTestId('income-split');
  await expect(split).toBeInViewport();
  return split;
}

const money = (figure: string) => new RegExp(`Rp\\s?${figure.replace(/\./g, '\\.')}`);

export async function checkIncomePage(page: Page, shot?: string) {
  const split = await openIncomeSplit(page);
  await expect(split.getByTestId('income-split-headline')).toHaveText(/Where Rp\s?20\.000\.000 went/);
  await expect(split.getByTestId('split-row-essential')).toContainText('45%');
  await expect(split.getByTestId('split-row-essential')).toContainText(money('9.000.000'));
  await expect(split.getByTestId('split-row-lifestyle')).toContainText('25%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(money('5.000.000'));
  // Nothing put away and no debt paid: Debts & savings is 0; what is left is not spent yet, a grey fourth row.
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText('0%');
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText(money('0'));
  await expect(split.getByTestId('split-row-notSpent')).toContainText('Not spent yet');
  await expect(split.getByTestId('split-row-notSpent')).toContainText('30%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('6.000.000'));
  await expect(split.getByTestId('split-guide')).toHaveAttribute('aria-label', 'Guide 50 / 30 / 20');
  // No event spent this month: no row under the three.
  await expect(split.getByTestId('split-row-apart')).toHaveCount(0);
  // Debts & savings and Not spent yet list no spending of their own, so neither is a button.
  await expect(split.getByRole('button', { name: /Debts & savings|Not spent/ })).toHaveCount(0);
  if (shot) await page.screenshot({ path: shot });

  // Essential narrows the list to essential spending; the row stays lit, the others fade, and no chip is drawn.
  await split.getByTestId('split-row-essential').click();
  await expect(split.getByTestId('split-row-essential')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/need=essential/);
  await expect(page.getByText('Market run')).toBeVisible();
  await expect(page.getByText('Dinner out')).toHaveCount(0);
  await expect(page.getByText('Monthly pay')).toHaveCount(0);
  await expect(page.getByText(/^Only (Essential|Lifestyle)/i)).toHaveCount(0);
  if (shot) await page.screenshot({ path: shot.replace('.png', '-essential.png') });

  // Lifestyle swaps it; the same row again lets go.
  await split.getByTestId('split-row-lifestyle').click();
  await expect(page.getByText('Dinner out')).toBeVisible();
  await expect(page.getByText('Market run')).toHaveCount(0);
  await split.getByTestId('split-row-lifestyle').click();
  await expect(split.getByTestId('split-row-lifestyle')).toHaveAttribute('aria-pressed', 'false');
  await expect(page).not.toHaveURL(/need=/);
  await expect(page.getByText('Dinner out')).toBeVisible();
  await expect(page.getByText('Market run')).toBeVisible();
  await expect(page.getByText('Monthly pay')).toBeVisible();
}

export async function checkGuideSheet(page: Page, shot?: string) {
  let split = await openIncomeSplit(page);
  await split.getByTestId('split-guide').click();
  const sheet = page.getByRole('dialog', { name: 'Guide' });
  const save = sheet.getByRole('button', { name: 'Save guide' });
  await expect(sheet.getByTestId('guide-footer')).toHaveText('Adds up to 100%.');

  // Three percents that must add up to 100: Save waits until they do, and the footer says what is left.
  await sheet.getByLabel('Essential percent').fill('60');
  await expect(sheet.getByTestId('guide-footer')).toHaveText('10% over 100.');
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Lifestyle percent').fill('15');
  await expect(sheet.getByTestId('guide-footer')).toHaveText('5% left to place.');
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Debts & savings percent').fill('25');
  await expect(sheet.getByTestId('guide-footer')).toHaveText('Adds up to 100%.');
  await expect(sheet.getByTestId('guide-categories')).toBeVisible();
  if (shot) await page.screenshot({ path: shot });
  await save.click();
  await expect(sheet).toHaveCount(0);
  await expect(split.getByTestId('split-guide')).toHaveAttribute('aria-label', 'Guide 60 / 15 / 25');

  // Kept: after a reload the guide is still the workspace's own.
  await page.reload();
  split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-guide')).toHaveAttribute('aria-label', 'Guide 60 / 15 / 25');

  // The Health card reads the same guide: its line and its grade (nothing put away against 25 is Act now).
  await page.goto('/net-worth/health');
  const card = page.getByTestId('split-card');
  await expect(card.getByTestId('split-card-guide')).toHaveText('Guide: 60 · 15 · 25');
  await expect(card.getByTestId('split-card-status')).toHaveText(/act now/i);

  // Which categories are Essential leads to the categories list, where each mark is set.
  split = await openIncomeSplit(page);
  await split.getByTestId('split-guide').click();
  await page.getByRole('dialog', { name: 'Guide' }).getByTestId('guide-categories').click();
  await expect(page).toHaveURL(/\/categories$/);

  // Reset puts 50 / 30 / 20 back.
  split = await openIncomeSplit(page);
  await split.getByTestId('split-guide').click();
  await page.getByRole('dialog', { name: 'Guide' }).getByTestId('guide-reset').click();
  await expect(page.getByRole('dialog', { name: 'Guide' })).toHaveCount(0);
  await expect(split.getByTestId('split-guide')).toHaveAttribute('aria-label', 'Guide 50 / 30 / 20');
}

export async function checkBudgetBox(page: Page, shot?: string) {
  await page.goto('/budget');
  // Caps: groceries (essential) and Food & beverage (lifestyle). No take-home typed, so Debts & savings plans the
  // income so far less both.
  await setBudget(page, 'Groceries', '8000000');
  await setBudget(page, 'Food & beverage', '6000000');
  if ((await page.getByTestId('budget-page').getAttribute('data-desk')) === 'true') {
    // A wide screen's box reads the one split (owner, 1 Dec 2026, D1): shares of the take-home, nothing put away, the
    // Rp 6.000.000 left as Not spent yet in grey.
    const split = page.getByTestId('split-box');
    await expect(split.getByTestId('essential-spent')).toContainText('45%');
    await expect(split.getByTestId('essential-spent')).toContainText(money('9.000.000'));
    await expect(split.getByTestId('lifestyle-spent')).toContainText('25%');
    await expect(split.getByTestId('lifestyle-spent')).toContainText(money('5.000.000'));
    await expect(split.getByTestId('debts-savings-spent')).toContainText('0%');
    await expect(split.getByTestId('not-spent-yet')).toContainText('Not spent yet');
    await expect(split.getByTestId('not-spent-yet')).toContainText('30%');
    await expect(split.getByTestId('not-spent-yet')).toContainText(money('6.000.000'));
    if (shot) await page.screenshot({ path: shot });
    return;
  }
  const box = page.locator('section', { has: page.getByTestId('needs-essential') });
  await expect(box).toContainText('Essential · Lifestyle · Debts & savings');
  await expect(box.getByTestId('needs-essential-figure')).toHaveText(/Rp\s?9\.000\.000 of Rp\s?8\.000\.000/);
  // Past its plan: plain ink, never orange (owner, 1 Dec 2026, O1); the bar's part over darker and striped.
  await expect(box.getByTestId('needs-essential-figure')).toHaveAttribute('data-over', 'true');
  await expect(box.getByTestId('needs-essential-figure')).toHaveClass(/ph-ink\)/);
  await expect(box.getByTestId('needs-essential-figure')).not.toHaveClass(/warn/);
  await expect(box.getByTestId('needs-essential').getByTestId('use-bar-past')).toHaveCount(1);
  await expect(box.getByTestId('needs-lifestyle-figure')).toHaveText(/Rp\s?5\.000\.000 of Rp\s?6\.000\.000/);
  await expect(box.getByTestId('needs-lifestyle-figure')).not.toHaveAttribute('data-over');
  // Nothing put away yet, of the Rp 6.000.000 plan; the Rp 6.000.000 left is the grey Not spent yet line.
  await expect(box.getByTestId('needs-debtsSavings-figure')).toHaveText(/Rp\s?0 of Rp\s?6\.000\.000/);
  await expect(box.getByTestId('needs-not-spent')).toContainText('Not spent yet');
  await expect(box.getByTestId('needs-not-spent-figure')).toHaveText(/^Rp\s?6\.000\.000$/);
  if (shot) {
    await box.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot });
  }
}

export async function checkHealthCard(page: Page, shot?: string) {
  await page.goto('/net-worth/health');
  const card = page.getByTestId('split-card');
  await expect(card).toContainText('Essential · Lifestyle · Debts & savings');
  // Nothing put away: Debts & savings 0%, graded Act now; the 30% not spent yet is grey on the bar, not graded.
  await expect(card.getByTestId('split-card-value')).toHaveText('45 · 25 · 0');
  await expect(card.getByTestId('split-card-guide')).toHaveText('Guide: 50 · 30 · 20');
  await expect(card.getByTestId('split-card-status')).toHaveText(/act now/i);
  // Right after Savings ratio.
  const names = await page.locator('h3').allInnerTexts();
  expect(names[names.indexOf('Savings ratio') + 1]).toBe('Essential · Lifestyle · Debts & savings');
  if (shot) {
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shot });
  }
}

/**
 * The third mark: Groceries given Debts & savings on its page leaves Essential on Cashflow's Income page 2 and is
 * counted in Debts & savings — 0 / 25 / 45, 30% not spent yet — and the Essential filter no longer lists it.
 */
export async function checkThirdMark(page: Page, shot?: string) {
  await markNeed(page, 'Groceries', 'Debts & savings');
  await expectNeed(page, 'Groceries', 'Debts & savings', 'Custom');
  const split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-row-essential')).toContainText('0%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText('25%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(money('5.000.000'));
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText('45%');
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText(money('9.000.000'));
  await expect(split.getByTestId('split-row-notSpent')).toContainText('30%');
  // Still no button: Debts & savings filters nothing.
  await expect(split.getByRole('button', { name: /Debts & savings/ })).toHaveCount(0);
  if (shot) await page.screenshot({ path: shot });
  await split.getByTestId('split-row-essential').click();
  await expect(page).toHaveURL(/need=essential/);
  await expect(page.getByText('Market run')).toHaveCount(0);
  await expect(page.getByText('Dinner out')).toHaveCount(0);
}

/**
 * A trip paid this month (invented, on the seeded month): Rp 4.000.000 for a Bali trip is left out of Cashflow, so it is
 * taken off the income first and the parts share the other Rp 16.000.000 — 56 / 31 / 0, 13% not spent yet. The trip is a row of its own
 * under a line, with no share, and leads to its event. A second event makes the row "2 events", leading to the list.
 */
export async function checkEventApart(page: Page, shot?: string) {
  await addEvent(page, 'Bali trip');
  await recordIntoEvent(page, { description: 'Hotel in Ubud', amount: '4000000', paidWith: 'Bank Satu' });
  let split = await openIncomeSplit(page);
  await expect(split.getByTestId('income-split-headline')).toHaveText(/Where Rp\s?20\.000\.000 went/);
  await expect(split.getByTestId('split-row-essential')).toContainText('56%');
  await expect(split.getByTestId('split-row-essential')).toContainText(money('9.000.000'));
  await expect(split.getByTestId('split-row-lifestyle')).toContainText('31%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText(money('5.000.000'));
  // Not spent yet no longer holds the trip's money.
  await expect(split.getByTestId('split-row-debtsSavings')).toContainText('0%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText('13%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('2.000.000'));
  const trip = split.getByTestId('split-row-apart');
  await expect(trip).toContainText('Bali trip');
  await expect(trip).toContainText(money('4.000.000'));
  await expect(trip).not.toContainText('%');
  if (shot) await page.screenshot({ path: shot });
  await trip.click();
  await expect(page).toHaveURL(/\/events\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Bali trip', exact: true })).toBeVisible();

  await addEvent(page, 'Wedding');
  await recordIntoEvent(page, { description: 'Wedding gift', amount: '1000000', paidWith: 'Bank Satu' });
  split = await openIncomeSplit(page);
  await expect(split.getByTestId('split-row-essential')).toContainText('60%');
  await expect(split.getByTestId('split-row-lifestyle')).toContainText('33%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText('7%');
  await expect(split.getByTestId('split-row-notSpent')).toContainText(money('1.000.000'));
  await expect(split.getByTestId('split-row-apart')).toContainText('2 events');
  await expect(split.getByTestId('split-row-apart')).toContainText(money('5.000.000'));
  await split.getByTestId('split-row-apart').click();
  await expect(page).toHaveURL(/\/events$/);
}
