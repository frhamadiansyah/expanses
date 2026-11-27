import { type BudgetLine, type BudgetShare, bpOf, formatBp, formatMinor, parsePercentBp, type ShareBasis, shareOfMinor } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { findLine } from './budget-view';
import { type BudgetUnit, perMonthPreview } from './frequency-form';

/** What a % typed for a category is of: its parent's budget, or this month's take-home. */
export interface ShareBase {
  basis: ShareBasis;
  label: string;
  minor: number;
  /** The take-home is last month's income, none having been typed (option A, owner 26 Nov 2026). */
  fromLastMonth?: boolean;
}

/**
 * What a % for the category is of. A share already saved keeps the basis it was saved with while that basis is there
 * (take-home always is; a parent, while it has a budget). A new share, or one whose parent has gone, takes the tree's:
 * the parent's budget when the category's direct parent has one, take-home otherwise.
 */
export function shareBaseOf(lines: readonly BudgetLine[], categoryId: string, takeHomeMinor: number, stored: BudgetShare | null, fromLastMonth = false): ShareBase {
  const parentOf = (rows: readonly BudgetLine[], parent: BudgetLine | null): BudgetLine | null | undefined => {
    for (const row of rows) {
      if (row.id === categoryId) return parent;
      const found = parentOf(row.children, row);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const parent = parentOf(lines, null);
  if (parent && parent.capMinor !== null && stored?.basis !== 'take-home') return { basis: 'parent', label: parent.name, minor: parent.capMinor };
  return { basis: 'take-home', label: 'take-home', minor: takeHomeMinor, ...(fromLastMonth ? { fromLastMonth: true } : {}) };
}

/**
 * The Share row's name for a screen reader, all of what the row shows: "Share, 10% of take-home, 3.000.000" — "of
 * Food" for a share of the parent, "of last month's income" while the take-home is read from it. Just "Share" with
 * nothing to be a share of; no figure until one is typed.
 */
export function shareRowLabel(typed: string, shareMinor: number, base: ShareBase, currency: string): string {
  if (base.minor <= 0) return 'Share';
  const of = base.basis === 'take-home' && base.fromLastMonth ? "last month's income" : base.label;
  const percent = typed.trim();
  if (!percent || shareMinor <= 0) return `Share, % of ${of}`;
  return `Share, ${percent}% of ${of}, ${bareFigure(shareMinor, currency)}`;
}

/**
 * A typed amount as its share of the basis: the share its month is, whatever unit it was typed in. Empty when it
 * cannot be read or there is no basis.
 */
export function toPercent(amount: string, frequency: BudgetUnit, base: ShareBase, currency: string): string {
  const monthly = perMonthPreview(amount, frequency, currency);
  const bp = monthly === null ? null : bpOf(monthly, base.minor);
  return bp === null ? '' : formatBp(bp);
}

/** A typed share as the amount it comes to a month; empty when it cannot be read. */
export function toAmount(percent: string, base: ShareBase, currency: string): string {
  try {
    return bareFigure(shareOfMinor(base.minor, parsePercentBp(percent), currency), currency);
  } catch {
    return '';
  }
}

/** A child that is a % of a budget being removed, and the figure it keeps as an amount. */
export interface Dependant {
  name: string;
  minor: number;
}

/**
 * The children that are a % of this category's budget, each with the figure removing it leaves them at: its plan for
 * the month on screen, never that month's own figure — what `removeBudget` keeps when given the same month.
 */
export function dependantsOf(lines: readonly BudgetLine[], budgets: readonly BudgetRow[], categoryId: string): Dependant[] {
  return (findLine(lines, categoryId)?.children ?? []).flatMap((child) => {
    const row = budgets.find((stored) => stored.categoryAccountId === child.id);
    // A % of this budget in any of the child's amounts (0138); the child keeps its whole plan for the month.
    return row?.amounts.some((amount) => amount.share?.basis === 'parent') ? [{ name: child.name, minor: row.planMinor }] : [];
  });
}

/** What is asked before a budget with %-children goes: each child, and what it keeps. */
export function keptWarning(dependants: readonly Dependant[], currency: string, removing = 1): string {
  const kept = dependants.map((child) => `${child.name} keeps ${formatMinor(child.minor, currency)} a month`).join('; ');
  return `${kept}. ${removing > 1 ? 'Remove these budgets?' : 'Remove this budget?'}`;
}
