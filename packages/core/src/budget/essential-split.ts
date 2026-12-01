import { WATCH_BAND, type RatioStatus } from '../assets/health';
import type { CategoryNeed } from './needs';

/**
 * Essential · Lifestyle · Debts & savings: where a period's income went.
 *
 * Income and spending are the figures Cashflow already shows for the period; each spending category counts under its
 * resolved mark (unmarked is essential, as on the budget sheet and the emergency fund).
 *
 * Debts & savings is money actually put away or paid on debts in the period (owner, 1 Dec 2026, D1 "Saved so far") —
 * what Cashflow › Overview's money flow draws under it: spending in categories marked Debts & savings (a loan's
 * instalment, a donation) and what was put away (`putAwayMinor`: moved into savings accounts and time deposits,
 * reserved for goals and sinking funds, investments bought less sold). Not spent yet is what is left: the income less
 * Essential, Lifestyle and Debts & savings, so the four always add back to the income.
 *
 * Cashflow's Income page 2, the Budget box and the Financial health card all read this one function, through one reader
 * (db `essentialSplitIn`): events kept out taken off the income first, a sinking fund's month counted as its mark, and
 * what was put away read as the money flow reads it. The money flow itself rounds its shares with it too.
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

/**
 * Take-home over a period: every income category's total, each at nought at least (owner review, 1 Dec 2026) — a loss
 * on a sale is not negative pay. One rule for the split and for Cashflow's money flow, which draws no income below nought.
 */
export function takeHomeMinor(categories: readonly number[]): number {
  return categories.reduce((sum, minor) => sum + Math.max(0, minor), 0);
}

export interface EssentialSplitInput {
  /** What Cashflow counts as income over the period: take-home, each income category at nought at least (`takeHomeMinor`). */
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
  /**
   * What was put away in the period rather than spent: Savings (into savings accounts and time deposits, reserved for
   * goals and sinking funds) and Investments (bought less sold), as the money flow reads them. Counted in Debts & savings.
   */
  putAwayMinor?: number;
}

export interface EssentialSplitParts {
  essential: number;
  lifestyle: number;
  debtsSavings: number;
}

/** The three parts and what is not spent yet: the four shares of the income. */
export interface EssentialSplitShares extends EssentialSplitParts {
  notSpent: number;
}

export interface EssentialSplit {
  incomeMinor: number;
  /** What was taken off the income before the three parts (`apartMinor`), 0 when nothing was. */
  apartMinor: number;
  /** What the parts share: the income less `apartMinor`. The percents and the bar are of this. */
  baseMinor: number;
  /** Every category's spending, Debts & savings marked ones included. */
  spendingMinor: number;
  /** The part of the spending in categories marked Debts & savings: inside `debtsSavingsMinor`, never beside it. */
  debtsSavingsSpentMinor: number;
  /** What was put away (`putAwayMinor`, never below nought): inside `debtsSavingsMinor`, never beside it. */
  putAwayMinor: number;
  essentialMinor: number;
  lifestyleMinor: number;
  /** Put away or paid on debts: the spending marked Debts & savings (above nought) and what was put away. */
  debtsSavingsMinor: number;
  /**
   * The base less Essential, Lifestyle and Debts & savings. Below nought when more went out than came in, or when money
   * of earlier periods was put away (the money flow's Rollover).
   */
  notSpentMinor: number;
  /** How much more was spent than earned, all spending counted (what was kept apart too), or 0. */
  overspentMinor: number;
  /**
   * Whole percents of the base, or null with no base to divide by. Debts & savings is at most what Essential and
   * Lifestyle left of the base (money of earlier periods has no share of this one); Not spent yet is what is left after
   * it, never below nought. The four add up to 100 whenever Essential and Lifestyle stayed inside the base.
   */
  percents: EssentialSplitShares | null;
  /** How much of the bar each part takes, 0 to 1, or null with no base. Adds up to 1 whenever anything was spent, kept or left. */
  bar: EssentialSplitShares | null;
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
  const putAwayMinor = Math.max(0, input.putAwayMinor ?? 0);
  const baseMinor = incomeMinor - apartMinor;
  // Card cashback sits under the Debts & savings mark as spending below nought: money back is not money put away, so the
  // marked spending counts only above nought, as on the money flow, and the cashback stays in Not spent yet.
  const debtsSavingsMinor = Math.max(0, debtsSavingsSpentMinor) + putAwayMinor;
  const notSpentMinor = baseMinor - essentialMinor - lifestyleMinor - debtsSavingsMinor;
  const overspentMinor = Math.max(0, spendingMinor + apartMinor - incomeMinor);
  const base = { incomeMinor, apartMinor, baseMinor, spendingMinor, debtsSavingsSpentMinor, putAwayMinor, essentialMinor, lifestyleMinor, debtsSavingsMinor, notSpentMinor, overspentMinor };
  if (baseMinor <= 0) return { ...base, percents: null, bar: null };

  // The bar is what went out and what is left: the income when something is left, what went out when not.
  const parts = [essentialMinor, lifestyleMinor, debtsSavingsMinor, notSpentMinor].map((part) => Math.max(0, part));
  const whole = parts.reduce((sum, part) => sum + part, 0);
  const [be, bl, bd, bn] = parts.map((part) => (whole > 0 ? part / whole : 0));
  const bar = { essential: be!, lifestyle: bl!, debtsSavings: bd!, notSpent: bn! };

  const room = baseMinor - essentialMinor - lifestyleMinor;
  const kept = debtsSavingsShareMinor(base);
  const exact = [essentialMinor, lifestyleMinor, kept, Math.max(0, room - kept)].map((part) => (part / baseMinor) * 100);
  const [e, l, d, n] = essentialMinor >= 0 && lifestyleMinor >= 0 && room >= 0 ? roundTo(exact, 100) : exact.map(Math.round);
  return { ...base, percents: { essential: e!, lifestyle: l!, debtsSavings: d!, notSpent: n! }, bar };
}

/**
 * Debts & savings as a share of this period's base: what was put away or paid on debts, at most what Essential and
 * Lifestyle left of it — money of earlier periods put away now has no share of this one — and never below nought.
 */
export function debtsSavingsShareMinor(split: Pick<EssentialSplit, 'baseMinor' | 'essentialMinor' | 'lifestyleMinor' | 'debtsSavingsMinor'>): number {
  return Math.max(0, Math.min(split.debtsSavingsMinor, split.baseMinor - split.essentialMinor - split.lifestyleMinor));
}

/**
 * The Financial health card's grade: on track once what was put away or paid on debts reaches the guide's share of the
 * take-home, then the same watch band every other "at least" ratio uses. Nothing to grade without income.
 */
export function gradeSplit(split: EssentialSplit, guide: SpendingGuide): RatioStatus {
  if (split.percents === null) return 'unknown';
  const kept = (debtsSavingsShareMinor(split) / split.baseMinor) * 100;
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
  /** Past its plan: more used than planned (owner, 1 Dec 2026, O1, one rule for all three). */
  warn: boolean;
  /** How full the bar is, 0 to 1. */
  fill: number;
}

/**
 * The Budget box: what each part used of what the month planned. Essential and Lifestyle plan what their caps add up
 * to; Debts & savings plans the rest of the month's income — the take-home typed on the plan, else what came in so far.
 * Caps on Debts & savings categories are already inside that rest (`capsByNeed`). Before any take-home — none typed and
 * nothing in yet — Debts & savings has no plan (owner, 28 Nov 2026): a rest of nought less the caps is no plan at all.
 *
 * Debts & savings used is what was put away or paid on debts so far (`debtsSavingsMinor`, owner 1 Dec 2026, D1); what
 * is not spent yet is a line of its own under the box (`notSpentYet`).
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
  const debtsSavingsUsed = split.debtsSavingsMinor;
  // One plain rule for all three (owner, 1 Dec 2026, O1): a part is over once it used more than its plan. Spending past
  // the take-home no longer eats Debts & savings (D1); it shows as Not spent yet below nought (`notSpentYet`).
  const fillOf = (used: number, plan: number | null) => (plan === null ? 0 : plan > 0 ? Math.max(0, Math.min(1, used / plan)) : used > 0 ? 1 : 0);
  return [
    { key: 'essential', usedMinor: split.essentialMinor, plannedMinor: essentialPlan, warn: essentialPlan !== null && split.essentialMinor > essentialPlan, fill: fillOf(split.essentialMinor, essentialPlan) },
    { key: 'lifestyle', usedMinor: split.lifestyleMinor, plannedMinor: lifestylePlan, warn: lifestylePlan !== null && split.lifestyleMinor > lifestylePlan, fill: fillOf(split.lifestyleMinor, lifestylePlan) },
    // A plan of nought or less (caps above the take-home) is a limit of nought: over once anything is put away.
    { key: 'debtsSavings', usedMinor: debtsSavingsUsed, plannedMinor: debtsSavingsPlan, warn: debtsSavingsPlan !== null && debtsSavingsUsed > Math.max(0, debtsSavingsPlan), fill: fillOf(debtsSavingsUsed, debtsSavingsPlan) },
  ];
}

/**
 * The month's income as the Budget box reads it: what came in; before anything has come in, the take-home the plan
 * reads (typed, or last month's income), not nought — a month not yet paid is not a month in the red (owner, 26 Nov 2026).
 */
const takeHomeOf = (split: EssentialSplit, incomePlanMinor: number) => (split.incomeMinor <= 0 && incomePlanMinor > 0 ? incomePlanMinor : split.incomeMinor);

/**
 * The Budget box's Not spent yet: the month's income (`takeHomeOf`) less events kept apart, Essential, Lifestyle and
 * Debts & savings — the split's own `notSpentMinor` once anything has come in. Below nought when more went out than came
 * in (owner, 1 Dec 2026: shown with a real minus, in plain ink); null with no take-home at all.
 */
export function notSpentYet(split: EssentialSplit, incomePlanMinor: number): number | null {
  const income = takeHomeOf(split, incomePlanMinor);
  if (income <= 0) return null;
  return income - split.apartMinor - split.essentialMinor - split.lifestyleMinor - split.debtsSavingsMinor;
}
