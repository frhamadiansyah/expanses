import type { DraftRow } from '@expanses/db';
import { BASE_COLUMNS, type DeskColumn } from './desk-columns';
import type { PastedColumn } from './quick-row';

/*
 * The Mac Cashflow table like Sheets or Notion (owner 2026-12-04, mockup 2026-12-04-mac-paste-flow, P3 + S6): a paste
 * lands in the table from the cell clicked, column by column; a row with a date, an amount and a payment method is
 * recorded the moment it lands; one missing any of them waits in place, not recorded, with Mail's blue dot and a red
 * corner on the empty cell; a toast says what happened, and ⌘Z takes the whole paste back. No pop-up, no Record button.
 */

/** The columns that take a paste's cells; the extra ones (Workspace, Event, Goal, Balance) take none. */
const TAKES: Partial<Record<DeskColumn, PastedColumn>> = { date: 'date', description: 'description', category: 'category', paid: 'paid', amount: 'amount' };

/**
 * Which column each pasted column lands in, from the clicked cell's column across the table's columns as shown (A4:
 * moved and hidden as their titles say). A column with no cells to take (Balance, say), and anything past the last
 * column, is left out. Null when the paste reads as it always has — from the first column of the table as it opens
 * (`PASTE_COLUMNS`, the six-column sheet with Counts as among it).
 */
export function pasteColumns(start: DeskColumn | null, shown: readonly DeskColumn[]): (PastedColumn | null)[] | null {
  const from = start ? shown.indexOf(start) : 0;
  const at = from < 0 ? 0 : from;
  const asOpened = BASE_COLUMNS.every((column, i) => shown[i] === column);
  if (at === 0 && asOpened) return null;
  return shown.slice(at).map((column) => TAKES[column] ?? null);
}

/** What a row needs before it can be recorded on the desk (`readQuick`'s `categoryLater` needs): a date, an amount, a payment method. */
export type Need = 'date' | 'amount' | 'paid with';

const NEED_WORDS: Record<Need, string> = { date: 'a date', amount: 'an amount', 'paid with': 'a payment method' };

/** The needs of a row in words: "a payment method", "a date and an amount", "a date, an amount and a payment method". */
export function needsLine(needs: readonly string[]): string {
  const words = needs.map((need) => NEED_WORDS[need as Need] ?? need);
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`;
}

/**
 * What hovering a not-recorded row's blue dot says: "Not recorded — needs a payment method". A capture that reads whole
 * waits for Review, where it came in.
 */
export function notRecordedTitle(needs: readonly string[], captured: boolean): string {
  if (needs.length > 0) return `Not recorded — needs ${needsLine(needs)}`;
  return captured ? 'Not recorded — waiting in Review' : 'Not recorded';
}

/** The cells a not-recorded row marks red (a corner, Sheets' invalid cell): the empty required ones. */
export function missingCells(needs: readonly string[]): ('date' | 'amount' | 'paid')[] {
  return needs.flatMap((need) => (need === 'date' ? ['date' as const] : need === 'amount' ? ['amount' as const] : need === 'paid with' ? ['paid' as const] : []));
}

/**
 * Whether a row typed or pasted into the table records itself as it stands: one of the table's own (a capture waits for
 * Review) with nothing it needs missing.
 */
export function recordsItself(draft: Pick<DraftRow, 'source'> | null | undefined, needs: readonly string[]): boolean {
  return !!draft && draft.source === 'manual' && needs.length === 0;
}

/**
 * The toast after a paste: "Pasted 10 · 8 recorded · 2 need a payment method". The rows still waiting are said by what
 * they need when they all need the same; otherwise by each need ("1 needs a date · 1 needs a payment method"), or, past
 * two kinds, as "3 not recorded".
 */
export function pasteToastLine(pasted: number, recorded: number, waiting: readonly (readonly string[])[]): string {
  const parts = [`Pasted ${pasted}`, `${recorded} recorded`];
  const groups = new Map<string, number>();
  for (const needs of waiting) {
    const key = needsLine(needs);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  if (groups.size > 2 || [...groups.keys()].some((key) => key === '')) parts.push(`${waiting.length} not recorded`);
  else for (const [needs, count] of groups) parts.push(`${count} ${count === 1 ? 'needs' : 'need'} ${needs}`);
  return parts.join(' · ');
}

/** What ⌘Z (or the toast's Undo) takes back of a paste: each recorded row voided and let go, each one waiting let go. */
export function pasteUndoSet(
  made: readonly string[],
  recorded: readonly { draftId: string; transactionId: string }[],
): { unrecord: { draftId: string; transactionId: string }[]; discard: string[] } {
  const mine = new Set(made);
  return { unrecord: recorded.filter((row) => mine.has(row.draftId)), discard: [...made] };
}

/**
 * The line under Cashflow's title: "October 2026 · 10 recorded · 2 not recorded". `notRecorded` is the part that filters
 * the table to those rows (null with none waiting).
 */
export function cashflowLineParts(period: string, recorded: number, notRecorded: number): { lead: string; notRecorded: string | null } {
  return { lead: `${period} · ${recorded} recorded`, notRecorded: notRecorded > 0 ? `${notRecorded} not recorded` : null };
}
