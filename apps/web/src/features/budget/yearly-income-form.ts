import { parseMajor } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { categoryGroups, offeredCategories } from '../categories/offered';

/*
 * The Yearly income sheet's Counted from (owner, 7 Dec 2026, W1): which income categories count as yearly income is
 * picked on the Yearly › Plan sheet where the yearly figure is typed, not by a switch on each category's page. The
 * stored flag is the same (`accounts.yearly_income`, written by `setYearlyIncome`); only where it is set moved.
 */

/**
 * The income categories Counted from offers, as a tree: the open book's income categories, open, outside every category
 * set — the switch was never shown on a set's category (`!inSet`), so the list keeps that rule — through the one filter
 * every category picker reads (`offeredCategories`), so Uncategorised and the like stay out here too.
 */
export function countedFromGroups(accounts: readonly AccountRow[], membership: Record<string, unknown>, inOpenBook: (a: AccountRow) => boolean) {
  return categoryGroups(offeredCategories(accounts, 'income', membership, inOpenBook));
}

/**
 * The Counted from row's answer: the ticked names in the list's order, the first two and +N for the rest — the rule
 * the card rules' category row reads (`countsSummary`) — and null when none is ticked, which the row draws as a grey
 * "None". A tick on a category the list no longer offers is not named.
 */
export function countedFromSummary(listed: readonly Pick<AccountRow, 'id' | 'name'>[], ticked: ReadonlySet<string>): string | null {
  const names = listed.filter((category) => ticked.has(category.id)).map((category) => category.name);
  if (names.length === 0) return null;
  return names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

/** One tap on a Counted from row: ticked becomes unticked, unticked ticked; a new set, the old one left as it was. */
export function toggleTick(ticked: ReadonlySet<string>, categoryId: string): Set<string> {
  const next = new Set(ticked);
  if (!next.delete(categoryId)) next.add(categoryId);
  return next;
}

/** What the ticks changed against the flags the sheet opened with: those to turn on and those to turn off, nothing else. */
export function tickChanges(before: ReadonlySet<string>, after: ReadonlySet<string>): { on: string[]; off: string[] } {
  return { on: [...after].filter((id) => !before.has(id)), off: [...before].filter((id) => !after.has(id)) };
}

/** Whether the sheet holds something unsaved: the figure moved, or any tick did — so ✕ asks before throwing either away. */
export function yearlyIncomeDirty(typed: string, opened: string, before: ReadonlySet<string>, after: ReadonlySet<string>): boolean {
  const { on, off } = tickChanges(before, after);
  return typed !== opened || on.length > 0 || off.length > 0;
}

/** What the sheet's ✓ writes: the figure (null when it is left alone) and the flags to turn on and off. */
export interface YearlyIncomeSave {
  minor: number | null;
  on: string[];
  off: string[];
}

/**
 * What ✓ saves (owner, 7 Dec 2026, W1). The ticks save with the figure, not as they are tapped. The figure is written
 * when it was changed — and when nothing else was, so ✓ on an untouched sheet asks for a figure as it always did — and
 * an empty one is refused then ("type a figure"). Ticks changed on a sheet whose figure was empty and stays empty save
 * alone: picking the categories never forces a figure, since with none the page reads what came in.
 */
export function yearlyIncomeSave(input: { typed: string; opened: string; currency: string; before: ReadonlySet<string>; after: ReadonlySet<string> }): YearlyIncomeSave {
  const { on, off } = tickChanges(input.before, input.after);
  const figureMoved = input.typed !== input.opened;
  if (!figureMoved && (on.length > 0 || off.length > 0)) return { minor: null, on, off };
  if (!input.typed.trim()) throw new Error('The yearly income is empty — type a figure');
  return { minor: parseMajor(input.typed, input.currency), on, off };
}

/**
 * Writes a save: each changed flag (`setYearlyIncome`, which also records it for a shared book's sync), then the figure
 * when there is one. The figure was read before anything is written (`yearlyIncomeSave` throws first), so a figure
 * typed wrong never leaves the ticks saved without it.
 */
export async function applyYearlyIncomeSave(
  save: YearlyIncomeSave,
  write: { flag: (categoryId: string, on: boolean) => Promise<void>; figure: (minor: number) => Promise<void> },
): Promise<void> {
  for (const id of save.on) await write.flag(id, true);
  for (const id of save.off) await write.flag(id, false);
  if (save.minor !== null) await write.figure(save.minor);
}
