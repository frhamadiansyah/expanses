import { WATCH_BAND, type RatioStatus } from '../assets/health';
import type { CategoryNeed } from './needs';

/**
 * Essential · Lifestyle · Debts & savings: where a period's income went.
 *
 * Income and spending are the figures Cashflow already shows for the period; each spending category counts under its
 * resolved mark (unmarked is essential, as on the budget sheet and the emergency fund). Debts & savings is what is
 * left of the income once Essential and Lifestyle are taken off, so the three always add back to the income — and it
 * can go below nought, when more went out than came in. Spending in a category marked Debts & savings (donations, loan
 * interest) is neither Essential nor Lifestyle: it stays inside that remainder.
 *
 * Cashflow's Income page, the Budget box and the Financial health card all read this one function, through one reader
 * (db `essentialSplitIn`): events kept out taken off the income first, a sinking fund's month counted as its mark.
 */

/** The share of income each part is held against, in whole percent. The three add up to 100. */
export interface SpendingGuide {
  essential: number;
  lifestyle: number;
  debtsSavings: number;
}

export const DEFAULT_SPENDING_GUIDE: SpendingGuide = { essential: 50, lifestyle: 30, debtsSavings: 20 };

/** What is left to place before the three add up to 100: negative when they add up to more. */
export const guideLeft = (guide: SpendingGuide): number => 100 - guide.essential - guide.lifestyle - guide.debtsSavings;

/** Whole percents from 0 to 100 that add up to exactly 100. */
export function isValidGuide(guide: SpendingGuide): boolean {
  const parts = [guide.essential, guide.lifestyle, guide.debtsSavings];
  return parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 100) && guideLeft(guide) === 0;
}

/** A stored guide read back: anything that is not a valid guide reads as the default. */
export function readGuide(value: unknown): SpendingGuide {
  if (!value || typeof value !== 'object') return DEFAULT_SPENDING_GUIDE;
  const raw = value as Record<string, unknown>;
  const guide = { essential: Number(raw.essential), lifestyle: Number(raw.lifestyle), debtsSavings: Number(raw.debtsSavings) };
  return isValidGuide(guide) ? guide : DEFAULT_SPENDING_GUIDE;
}

export interface EssentialSplitInput {
  /** What Cashflow counts as income over the period. */
  incomeMinor: number;
  /** What Cashflow counts as spending over the period, by category, signed: a refund lowers its category. */
  spending: readonly { accountId: string; amountBaseMinor: number }[];
  /** Each spending category's resolved mark. Missing counts as essential. */
  needs: Readonly<Record<string, CategoryNeed>>;
  /**
   * Spending kept apart from the three parts and taken off the income first: what the period's events cost when the
   * workspace leaves events out (Cashflow's Income page 2, the Budget box and Financial health alike). The three then
   * share what is left.
   */
  apartMinor?: number;
}

export interface EssentialSplitParts {
  essential: number;
  lifestyle: number;
  debtsSavings: number;
}

export interface EssentialSplit {
  incomeMinor: number;
  /** What was taken off the income before the three parts (`apartMinor`), 0 when nothing was. */
  apartMinor: number;
  /** What the three parts share: the income less `apartMinor`. The percents and the bar are of this. */
  baseMinor: number;
  /** Every category's spending, Debts & savings marked ones included. */
  spendingMinor: number;
  /** The part of the spending in categories marked Debts & savings: inside `debtsSavingsMinor`, never beside it. */
  debtsSavingsSpentMinor: number;
  essentialMinor: number;
  lifestyleMinor: number;
  /** The base less both kinds of spending. Below nought when more was spent than earned. */
  debtsSavingsMinor: number;
  /** How much more was spent than earned, all spending counted (what was kept apart too), or 0. */
  overspentMinor: number;
  /** Whole percents of the base, or null with no base to divide by. Debts & savings is 0 when it went below nought. */
  percents: EssentialSplitParts | null;
  /** How much of the bar each part takes, 0 to 1, or null with no base. Adds up to 1 whenever anything was spent or kept. */
  bar: EssentialSplitParts | null;
}

/** Whole percents that add up to `total`, each as close to its exact share as the total allows. */
function roundTo(values: readonly number[], total: number): number[] {
  const floors = values.map(Math.floor);
  let short = total - floors.reduce((sum, value) => sum + value, 0);
  const order = values.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (short <= 0) break;
    floors[index] = floors[index]! + 1;
    short -= 1;
  }
  return floors;
}

export function essentialSplit(input: EssentialSplitInput): EssentialSplit {
  let essentialMinor = 0;
  let lifestyleMinor = 0;
  let debtsSavingsSpentMinor = 0;
  for (const row of input.spending) {
    const need = input.needs[row.accountId];
    if (need === 'lifestyle') lifestyleMinor += row.amountBaseMinor;
    else if (need === 'debts_savings') debtsSavingsSpentMinor += row.amountBaseMinor;
    else essentialMinor += row.amountBaseMinor;
  }
  const spendingMinor = essentialMinor + lifestyleMinor + debtsSavingsSpentMinor;
  const incomeMinor = input.incomeMinor;
  const apartMinor = Math.max(0, input.apartMinor ?? 0);
  const baseMinor = incomeMinor - apartMinor;
  const debtsSavingsMinor = baseMinor - essentialMinor - lifestyleMinor;
  const overspentMinor = Math.max(0, spendingMinor + apartMinor - incomeMinor);
  const base = { incomeMinor, apartMinor, baseMinor, spendingMinor, debtsSavingsSpentMinor, essentialMinor, lifestyleMinor, debtsSavingsMinor, overspentMinor };
  if (baseMinor <= 0) return { ...base, percents: null, bar: null };

  const essential = Math.max(0, essentialMinor);
  const lifestyle = Math.max(0, lifestyleMinor);
  // Debts & savings on the bar: what was kept — which holds the spending marked so — or, when more went out than came
  // in, at least that spending, so the bar is the income when something was kept and what went out when not.
  const kept = Math.max(0, debtsSavingsMinor, debtsSavingsSpentMinor);
  const whole = essential + lifestyle + kept;
  const bar = whole > 0 ? { essential: essential / whole, lifestyle: lifestyle / whole, debtsSavings: kept / whole } : { essential: 0, lifestyle: 0, debtsSavings: 0 };

  const exact = [essentialMinor, lifestyleMinor, debtsSavingsMinor].map((part) => (part / baseMinor) * 100);
  const percents =
    debtsSavingsMinor >= 0 && essentialMinor >= 0 && lifestyleMinor >= 0
      ? (([e, l, d]) => ({ essential: e!, lifestyle: l!, debtsSavings: d! }))(roundTo(exact, 100))
      : { essential: Math.round(exact[0]!), lifestyle: Math.round(exact[1]!), debtsSavings: Math.max(0, Math.round(exact[2]!)) };
  return { ...base, percents, bar };
}

/**
 * The Financial health card's grade: on track once Debts & savings reaches the guide's share, then the same watch band
 * every other "at least" ratio uses. Nothing to grade without income.
 */
export function gradeSplit(split: EssentialSplit, guide: SpendingGuide): RatioStatus {
  if (split.percents === null) return 'unknown';
  const kept = (split.debtsSavingsMinor / split.baseMinor) * 100;
  if (kept >= guide.debtsSavings) return 'good';
  return kept >= guide.debtsSavings / WATCH_BAND ? 'watch' : 'act';
}

/** What a month's caps plan for each kind of spending: only the outermost cap in each branch, as the cap total reads them. */
/** Which sides at least one outermost cap was set under. */
export interface CappedSides {
  essential: boolean;
  lifestyle: boolean;
  debtsSavings: boolean;
}

export interface CapPlanNode {
  id: string;
  capMinor: number | null;
  children: readonly CapPlanNode[];
}

/**
 * A cap on a category marked Debts & savings (a zakat, a loan's interest) is money planned inside the Debts & savings
 * side, which plans the income less the Essential and Lifestyle caps: it is counted in `debtsSavingsMinor`, and neither
 * adds to nor takes from that side's plan.
 */
export function capsByNeed(
  lines: readonly CapPlanNode[],
  needs: Readonly<Record<string, CategoryNeed>>,
): { essentialMinor: number; lifestyleMinor: number; debtsSavingsMinor: number; any: boolean; capped: CappedSides } {
  let essentialMinor = 0;
  let lifestyleMinor = 0;
  let debtsSavingsMinor = 0;
  let any = false;
  const capped: CappedSides = { essential: false, lifestyle: false, debtsSavings: false };
  const walk = (rows: readonly CapPlanNode[]) => {
    for (const row of rows) {
      if (row.capMinor === null) {
        walk(row.children);
        continue;
      }
      any = true;
      const need = needs[row.id];
      if (need === 'lifestyle') {
        lifestyleMinor += row.capMinor;
        capped.lifestyle = true;
      } else if (need === 'debts_savings') {
        debtsSavingsMinor += row.capMinor;
        capped.debtsSavings = true;
      } else {
        essentialMinor += row.capMinor;
        capped.essential = true;
      }
    }
  };
  walk(lines);
  return { essentialMinor, lifestyleMinor, debtsSavingsMinor, any, capped };
}

export interface NeedsPlanRow {
  key: 'essential' | 'lifestyle' | 'debtsSavings';
  usedMinor: number;
  /** Null when no cap is set at all: the row shows what was used and nothing to measure it against. */
  plannedMinor: number | null;
  /** Spending past its plan, or Debts & savings below nought. */
  warn: boolean;
  /** How full the bar is, 0 to 1. */
  fill: number;
}

/**
 * The Budget box: what each part used of what the month planned. Essential and Lifestyle plan what their caps add up
 * to; Debts & savings plans the rest of the month's income — the take-home typed on the plan, else what came in so far.
 * Caps on Debts & savings categories are already inside that rest (`capsByNeed`). Before any take-home — none typed and
 * nothing in yet — Debts & savings has no plan (owner, 28 Nov 2026): a rest of nought less the caps is no plan at all.
 */
export function needsPlan(
  split: EssentialSplit,
  caps: { essentialMinor: number; lifestyleMinor: number; any: boolean; capped?: CappedSides },
  incomePlanMinor: number,
): NeedsPlanRow[] {
  const income = incomePlanMinor > 0 ? incomePlanMinor : split.incomeMinor;
  // A side is planned only when a cap is set under it: caps only on donations plan no Essential or Lifestyle at nought.
  // Debts & savings plans the rest of the income whenever any cap is set. Without `capped`, any cap plans every side.
  const sidePlan = (has: boolean | undefined, minor: number) => (caps.any && (has ?? true) ? minor : null);
  const essentialPlan = sidePlan(caps.capped?.essential, caps.essentialMinor);
  const lifestylePlan = sidePlan(caps.capped?.lifestyle, caps.lifestyleMinor);
  const debtsSavingsPlan = caps.any && income > 0 ? income - caps.essentialMinor - caps.lifestyleMinor : null;
  // Before anything has come in this month, what is left for Debts & savings is read from the take-home the plan reads
  // (typed, or last month's income), not from nought: a month not yet paid is not a month in the red (owner, 26 Nov 2026).
  const debtsSavingsUsed =
    split.incomeMinor <= 0 && incomePlanMinor > 0 ? incomePlanMinor - split.apartMinor - split.essentialMinor - split.lifestyleMinor : split.debtsSavingsMinor;
  const fillOf = (used: number, plan: number | null) => (plan === null ? 0 : plan > 0 ? Math.max(0, Math.min(1, used / plan)) : used > 0 ? 1 : 0);
  return [
    { key: 'essential', usedMinor: split.essentialMinor, plannedMinor: essentialPlan, warn: essentialPlan !== null && split.essentialMinor > essentialPlan, fill: fillOf(split.essentialMinor, essentialPlan) },
    { key: 'lifestyle', usedMinor: split.lifestyleMinor, plannedMinor: lifestylePlan, warn: lifestylePlan !== null && split.lifestyleMinor > lifestylePlan, fill: fillOf(split.lifestyleMinor, lifestylePlan) },
    // Not flagged before any take-home either: a month not yet paid is not a month in the red.
    { key: 'debtsSavings', usedMinor: debtsSavingsUsed, plannedMinor: debtsSavingsPlan, warn: income > 0 && debtsSavingsUsed < 0, fill: fillOf(debtsSavingsUsed, debtsSavingsPlan) },
  ];
}
