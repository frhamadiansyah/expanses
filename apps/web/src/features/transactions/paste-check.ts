import { parseLooseAmount, parseLooseDate } from '@expanses/core';
import type { PasteMark, PastedRow } from './paste-categories';
import type { PastedCells } from './quick-row';

/*
 * Paste with a check sheet (E1, owner 2026-12-02): rows copied from a spreadsheet and pasted on the Mac Cashflow table
 * are read as today (the same parser, the same category guesses), then listed in a sheet before they land — Date, Note,
 * Amount, Payment method and the Category guessed — with ⚠ and the reason on a row that cannot be read whole. A row's
 * Category or Payment method can be changed there, or the row unticked; Add N rows lands the rest as waiting rows, as
 * a paste did before.
 */

export interface CheckRow {
  values: PastedRow['values'];
  mark: PasteMark;
  /** The cells as pasted: what the sheet shows where nothing could be read. */
  cells: PastedCells;
  /** The date read, YYYY-MM-DD, or null. */
  date: string | null;
  /** The amount read, in the payment method's currency, or null. */
  amountMinor: number | null;
  currency: string;
  /** Why the row cannot be recorded as it stands: said with ⚠. Empty when it reads whole. */
  problems: string[];
  ticked: boolean;
}

/** The pasted rows as the sheet lists them. `currencyOf` says a payment method's currency (the workspace's when none). */
export function checkRows(rows: readonly (PastedRow & { cells: PastedCells })[], today: string, currencyOf: (accountId: string) => string): CheckRow[] {
  return rows.map((row) => {
    const currency = currencyOf(row.values.accountId);
    const date = parseLooseDate(row.values.date, today);
    const amountMinor = row.values.amount.trim() ? parseLooseAmount(row.values.amount, currency) : null;
    return { ...row, date, amountMinor, currency, problems: problemsOf(row.values, row.cells, date, amountMinor), ticked: true };
  });
}

function problemsOf(values: PastedRow['values'], cells: PastedCells, date: string | null, amountMinor: number | null): string[] {
  const problems: string[] = [];
  if (!date) problems.push(values.date.trim() ? `Date not read: “${values.date.trim()}”` : 'No date');
  if (amountMinor === null) problems.push(values.amount.trim() ? `Amount not read: “${values.amount.trim()}”` : 'No amount');
  if (!values.accountId) problems.push(cells.paid.trim() ? `Payment method not found: “${cells.paid.trim()}”` : 'No payment method');
  return problems;
}

/** A row's Category picked in the sheet: no longer a guess, and nothing left to teach from its cell. */
export function withCategory(row: CheckRow, categoryId: string): CheckRow {
  return { ...row, values: { ...row.values, categoryId }, mark: { ...row.mark, guessed: undefined } };
}

/** A row's Payment method picked in the sheet (a `paymentKey`): read again in its currency. */
export function withPaid(row: CheckRow, key: string, today: string, currencyOf: (accountId: string) => string): CheckRow {
  const [accountId = '', cardId = ''] = key.split(':');
  const values = { ...row.values, accountId, cardId };
  const mark = { ...row.mark, paidGuessed: undefined };
  return checkRows([{ values, mark, cells: row.cells }], today, currencyOf).map((next) => ({ ...next, ticked: row.ticked }))[0]!;
}

/** What Add N rows lands: the rows still ticked, their values and marks in the order pasted. */
export function rowsToAdd(rows: readonly CheckRow[]): PastedRow[] {
  return rows.filter((row) => row.ticked).map((row) => ({ values: row.values, mark: row.mark }));
}

/** "Add 12 rows", "Add 1 row". */
export const addLabel = (count: number) => `Add ${count} ${count === 1 ? 'row' : 'rows'}`;

/** "Check 12 rows", the sheet's title. */
export const checkTitle = (count: number) => `Check ${count} ${count === 1 ? 'row' : 'rows'}`;
