import { expect, type Locator, type Page } from '@playwright/test';
import { openAccount } from './accounts';
import { pasteRows, recordAll } from './table-extras';

/*
 * Helpers for the Mac Cashflow table's A4 journeys (`mac-table-a4*.spec.ts`): column menus, filters per column, the
 * paste check sheet and Export…. Every place, figure and account is invented.
 */

export const ROWS = [
  '2026-10-03\tGrab Ride\t\tBank Contoh\t38.000',
  '2026-10-05\tGrab Food\t\tBank Contoh\t92.500',
  '2026-10-09\tApotek Contoh\t\tBank Contoh\t24.000',
  '2026-10-14\tToko Contoh\t\tBank Contoh\t118.000',
];

/** A bank account and four recorded rows in October 2026 (the clock pinned to 20 Oct). */
export async function fourRows(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteRows(page, ROWS);
  // The check sheet lists them first (E1): Add lands them as waiting rows.
  await recordAll(page, 4);
}

export const head = (page: Page) => page.getByTestId('table-head');
/** A column's title cell. */
export const title = (page: Page, column: string) => head(page).locator(`[data-head-col="${column}"]`);
/** Opens a column's title menu with a click on its cell. */
export async function openMenu(page: Page, column: string, name: string): Promise<Locator> {
  await title(page, column).click({ position: { x: 14, y: 12 } });
  const menu = page.getByRole('menu', { name: `${name} menu` });
  await expect(menu).toBeVisible();
  return menu;
}
/** Opens a column's filter popover from its icon. */
const KEYS: Record<string, string> = { Date: 'date', Note: 'description', Category: 'category', 'Payment method': 'paid', Amount: 'amount', Workspace: 'workspace', Event: 'event', Goal: 'goal', Balance: 'balance' };
/** A column's filter icon (named "Column filter", described by its title). */
export const filterIcon = (page: Page, name: string) => head(page).locator(`[data-filter-icon="${KEYS[name]}"]`);
export async function openFilter(page: Page, name: string): Promise<Locator> {
  await filterIcon(page, name).click();
  const pop = page.getByRole('dialog', { name: `${name} filter` });
  await expect(pop).toBeVisible();
  return pop;
}
/** Picks a filter's condition from its word menu. */
export async function condition(pop: Locator, word: string) {
  await pop.getByRole('button', { name: /^Condition:/ }).click();
  await pop.getByRole('menu', { name: 'Condition' }).getByRole('menuitemradio', { name: word, exact: true }).click();
}
/** The column titles shown, left to right. */
export async function titles(page: Page): Promise<string[]> {
  return head(page).locator('[data-head-col]').evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).dataset.headCol!));
}
export const rows = (page: Page) => page.getByTestId('transaction-row');
