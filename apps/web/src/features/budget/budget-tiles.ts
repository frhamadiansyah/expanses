import type { NeedsPlanRow } from '@expanses/core';
import { tileMoney } from '../../ui/desk';
import { overShareOf } from './over-bar';

/*
 * The three tiles on the Mac Budget (v1, owner approved 2026-11-23): Essential, Lifestyle and Debts & savings, each the
 * figure the phone's Essential · Lifestyle · Debts & savings box shows (`needsPlan`) — what it used this month, of what
 * the month planned for it — with one tag saying how that stands. One plain rule a side:
 * - Essential and Lifestyle are spending: the tag is what is left of the plan, or "… over" once past it — in plain ink,
 *   never red or orange (owner, 1 Dec 2026, O1); the tile's bar has its part over darker and striped.
 * - Debts & savings is what was put away or paid on debts so far (owner, 1 Dec 2026, D1): the tag is what is still to go
 *   to reach its plan, "On plan" once reached. It never goes below nought: spending past the take-home shows on the
 *   fourth tile, Not spent yet (`notSpentTile`), below nought with a real minus.
 * No plan for a side (no cap set under it): no tag, no bar, and the label is its name alone.
 */

export type TileTone = 'side' | 'over';

export interface BudgetTile {
  key: NeedsPlanRow['key'];
  usedMinor: number;
  plannedMinor: number | null;
  /** "Rp 2,79 jt left", "Rp 110.000 over", "Rp 4,15 jt to go", "On plan"; null with no plan. */
  tag: { text: string; tone: TileTone } | null;
  /** The tile's bar: used ÷ plan (`overShareOf`, past 1 once over, a plan of nought or less wholly over); null with no plan. */
  share: number | null;
}

export function budgetTiles(rows: readonly NeedsPlanRow[], currency: string): BudgetTile[] {
  return rows.map((row) => {
    const base = { key: row.key, usedMinor: row.usedMinor, plannedMinor: row.plannedMinor, share: row.plannedMinor === null ? null : overShareOf(row.usedMinor, row.plannedMinor) };
    if (row.plannedMinor === null) return { ...base, tag: null };
    const leftMinor = row.plannedMinor - row.usedMinor;
    if (row.key === 'debtsSavings') {
      return { ...base, tag: { text: leftMinor > 0 ? `${tileMoney(leftMinor, currency)} to go` : 'On plan', tone: 'side' } };
    }
    return {
      ...base,
      tag: leftMinor >= 0 ? { text: `${tileMoney(leftMinor, currency)} left`, tone: 'side' } : { text: `${tileMoney(-leftMinor, currency)} over`, tone: 'over' },
    };
  });
}

/**
 * The fourth tile (owner, 1 Dec 2026, D1): Not spent yet — the take-home less Essential, Lifestyle and Debts & savings,
 * as the phone's box reads it (`notSpentYet`). Below nought with a real minus, in plain ink. Null with no take-home.
 */
export function notSpentTile(minor: number | null, currency: string): { value: string; below: boolean } | null {
  if (minor === null) return null;
  return { value: tileMoney(minor, currency), below: minor < 0 };
}
