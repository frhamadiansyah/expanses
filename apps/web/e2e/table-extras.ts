import { expect, type Locator, type Page } from '@playwright/test';

/*
 * Helpers for the Mac tables' Sheets and Notion behaviours (`table-extras*.spec.ts`). Every figure, place and account in
 * those journeys is invented.
 */

/**
 * The Mac table's paste (owner 2026-12-04, like Sheets): no sheet to check first — the rows land at once and a toast says
 * what happened. Waits for that toast; a paste that reads no rows (Notion's page links) lands nothing, and after a short
 * wait nothing more is asked.
 */
export async function addChecked(page: Page, wait = 3_000) {
  try {
    await page.getByTestId('paste-toast').waitFor({ timeout: wait });
  } catch {
    return;
  }
}

/**
 * Pastes rows into Cashflow's typing row as ⌘V does: each with a date, an amount and a payment method recorded at once,
 * the rest waiting in place (not recorded). Waits until every row is in the table, one way or the other.
 */
export async function pasteRows(page: Page, lines: readonly string[]) {
  await expect(page.getByTestId('typing-row').getByLabel('Row payment method')).toBeEnabled();
  await page.getByTestId('typing-row').getByLabel('Row date').evaluate((input, plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, lines.join('\n'));
  await addChecked(page, 20_000);
  await expect(page.locator('[data-testid="transaction-row"], [data-testid="not-recorded-row"]')).toHaveCount(lines.length, { timeout: 20_000 });
}

/**
 * Rows waiting in Review's queue, as a statement import puts them (Date, Note, Category, Paid with, Amount, tab apart; the
 * category is left for Review): rows pasted into Cashflow's table wait there, not in Review (owner 2026-12-04).
 */
export async function queueRows(page: Page, lines: readonly string[]) {
  await page.waitForFunction(() => typeof window.__queueDrafts === 'function');
  await page.evaluate(async (rows) => {
    await window.__queueDrafts!(
      rows.map((line) => {
        const [occurredOn = '', description = '', , account = '', amount = ''] = line.split('\t');
        return { occurredOn, description, amount, ...(account ? { account } : {}) };
      }),
    );
  }, lines);
}

/** The rows a paste recorded at once: none left waiting, `count` recorded. */
export async function recordAll(page: Page, count: number) {
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(count, { timeout: 10_000 });
}

export const cellOf = (row: Locator, column: string) => row.locator(`[data-cell="${column}"]`);
export const recordedRow = (page: Page, note: string) => page.getByTestId('transaction-row').filter({ hasText: note });

/** Drags from one cell to another: the cells between them picked. */
export async function dragCells(page: Page, from: Locator, to: Locator) {
  await from.hover({ position: { x: 6, y: 6 } });
  await page.mouse.down();
  await to.hover({ position: { x: 8, y: 8 } });
  await page.mouse.up();
}

/** The notes of the recorded rows, top to bottom. */
export async function notes(page: Page): Promise<string[]> {
  return page.getByTestId('transaction-row').locator('[data-cell="description"]').allInnerTexts();
}

/** What ⌘C puts on the clipboard where the keyboard rests: read from the copy event the page answers. */
export async function copyHere(page: Page): Promise<string> {
  return page.evaluate(() => {
    const data = new DataTransfer();
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  });
}

/** ⌘V of text where the keyboard rests. */
export async function pasteHere(page: Page, text: string) {
  await page.evaluate((plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
