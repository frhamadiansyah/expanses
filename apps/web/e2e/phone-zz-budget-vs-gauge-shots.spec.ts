import { expect, type Page, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Screenshots only, for docs/mockups/2026-11-27-budget-vs-cashflow-gauge.html: the Budget page's Spending tab next to
 * Cashflow's budget gauge, on the same invented month. Skipped unless MOCK_SHOTS is set; it asserts nothing about the
 * app beyond what it needs to reach each screen.
 */
test.skip(!process.env.MOCK_SHOTS, 'screenshots for a mockup, run by hand');

// MOCK_SHOTS_OUT (a folder, ending in /) sends the shots elsewhere, so a later run does not overwrite the study's captures.
const out = process.env.MOCK_SHOTS_OUT ?? fileURLToPath(new URL('../../../docs/mockups/2026-11-27-budget-vs-gauge-shots/', import.meta.url));

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string) {
  await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
}

/** The browser's own notices (install, backup) off the screen, so a shot shows the page. */
async function quiet(page: Page) {
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    if (await notice.isVisible()) await notice.tap();
  }
}

/**
 * A shot of the screen. `tall` grows the phone to that height first, so a long page is seen whole with the tab bar at
 * its foot rather than floating over the middle of a full-page capture.
 */
async function shot(page: Page, name: string, tall = 844) {
  await quiet(page);
  await page.setViewportSize({ width: 390, height: tall });
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}${name}.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

test('budget page vs cashflow gauge, same month', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(out, { recursive: true });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });

  await page.goto('/transactions');
  // Budgeted: Groceries 5.000.000, Food & beverage 2.000.000, Fuel cost 1.500.000.
  await spend(page, 'Weekly shop', 'Groceries', '1250000');
  await spend(page, 'Dinner out', 'Restaurants', '650000');
  await spend(page, 'Coffee', 'Cafe & dessert', '200000');
  await spend(page, 'Full tank', 'Fuel cost', '1700000');
  // No budget of their own, but their parents hold a budgeted child: Cashflow's parent row takes them in.
  await spend(page, 'Cleaning things', 'Supplies', '300000');
  await spend(page, 'Ride home', 'Ride hailing', '120000');

  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Food & beverage', '2000000');
  await setBudget(page, 'Fuel cost', '1500000');

  // (a) Budget › Spending.
  await page.reload();
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  await expect(page.getByTestId('line-Fuel cost')).toBeVisible();
  await shot(page, 'a-budget-spending', 1500);

  // (b) A budget row's tap: its budget sheet (there is no page of its own).
  await page.getByTestId('line-Groceries').click();
  await expect(page.getByRole('dialog', { name: 'Groceries' })).toBeVisible();
  await shot(page, 'b-budget-row-tap');
  await page.keyboard.press('Escape');

  // (c) Cashflow › Expense › Against budget, with the categories open.
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await shot(page, 'c0-cashflow-expense-ring');
  await page.getByRole('button', { name: 'Against budget' }).click();
  await page.waitForTimeout(500);
  await shot(page, 'c1-cashflow-gauge');
  await page.getByTestId('see-categories').click();
  await expect(page.getByTestId('report-row').filter({ hasText: 'Household' })).toBeVisible();
  await shot(page, 'c2-cashflow-gauge-rows', 1500);

  // (d) A category opened from those rows: Household.
  await page.getByTestId('report-row').filter({ hasText: 'Household' }).click();
  await page.waitForTimeout(800);
  await shot(page, 'd-cashflow-category-open', 1300);
});
