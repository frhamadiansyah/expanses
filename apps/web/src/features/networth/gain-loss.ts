import { sumToBase } from '@expanses/core';
import type { AssetValueRow } from '@expanses/db';

/**
 * What the holdings held now have gained or lost against what they cost, for the line under the Assets total and the
 * Gain and loss page it opens (owner, 8 Dec 2026, "where can I see total profit & loss of my asset?").
 *
 * One plain rule (feedback: keep rules simple): the total adds up what is priced by the market or tracked by money —
 * shares, funds, bonds, gold — the same holdings All trades lists. A thing valued by an estimate (a laptop, a car, a
 * house) is listed apart and counted in nothing, because its value moves by use or by a guess, not by a market.
 * Money accounts are never here: what they hold is what they cost.
 */

export interface GainLine {
  accountId: string;
  name: string;
  currency: string;
  costMinor: number;
  valueMinor: number;
  gainMinor: number;
}

export interface GainTotal {
  /** In the base currency; null when a rate is missing, and `missing` names the currencies. */
  costMinor: number | null;
  valueMinor: number | null;
  gainMinor: number | null;
  missing: string[];
  /** Some figure was converted from another currency, so the total wears ≈. */
  converted: boolean;
}

export interface GainLoss {
  /** Investments, the biggest gain or loss first. */
  held: GainLine[];
  total: GainTotal;
  /** Things valued by an estimate that differs from their cost, the biggest change first; not in the total. */
  others: GainLine[];
}

type Rates = Readonly<Record<string, number>>;

const lineOf = (row: AssetValueRow): GainLine => ({
  accountId: row.accountId,
  name: row.name,
  currency: row.currency,
  costMinor: row.costMinor,
  valueMinor: row.valueMinor,
  gainMinor: row.valueMinor - row.costMinor,
});

const biggestFirst = (a: GainLine, b: GainLine) => Math.abs(b.gainMinor) - Math.abs(a.gainMinor) || a.name.localeCompare(b.name);

export function gainLossFrom(values: readonly AssetValueRow[], baseCurrency: string, ratesToBase: Rates): GainLoss {
  // Held now: a holding sold out (nothing left, nothing in) has no gain to hold; its sale is in Realized this year.
  const held = values
    .filter((row) => (row.mode === 'market' || row.mode === 'amount') && !(row.costMinor === 0 && row.valueMinor === 0))
    .map(lineOf)
    .sort(biggestFirst);
  const others = values
    .filter((row) => row.mode === 'snapshot' && row.person === null && row.costMinor > 0 && row.valueMinor !== row.costMinor)
    .map(lineOf)
    .sort(biggestFirst);
  const sum = (pick: (line: GainLine) => number) => sumToBase({ amounts: held.map((line) => ({ minor: pick(line), currency: line.currency })), baseCurrency, ratesToBase });
  const cost = sum((line) => line.costMinor);
  const value = sum((line) => line.valueMinor);
  const missing = [...new Set([...cost.missing, ...value.missing])].sort();
  const known = missing.length === 0 && cost.totalMinor !== null && value.totalMinor !== null;
  return {
    held,
    others,
    total: {
      costMinor: known ? cost.totalMinor : null,
      valueMinor: known ? value.totalMinor : null,
      gainMinor: known ? value.totalMinor! - cost.totalMinor! : null,
      missing,
      converted: held.some((line) => line.currency !== baseCurrency),
    },
  };
}
