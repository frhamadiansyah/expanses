import {
  addMonths,
  balanceSheet,
  DEFAULT_EMERGENCY_BASE,
  type EmergencyBase,
  type Goal,
  type HealthRatio,
  type RatioKey,
  householdEmergencyMonths,
  monthPeriod,
  passiveIncomePercent,
  periodMonthOf,
  type PeriodFlows,
  type RatioStatus,
  type SheetAsset,
  type SheetLiability,
  type SheetTotals,
  sheetTotals,
} from '@expanses/core';

/** A period with nothing in it: the ratios read from it are all "not enough data", their names and guides intact. */
export const EMPTY_FLOWS: PeriodFlows = { months: 0, incomeMinor: 0, spendingMinor: 0, lifestyleSpendingMinor: 0, debtPaymentsMinor: 0, nonMortgageDebtPaymentsMinor: 0, debtPrincipalMinor: 0, putAwayMinor: 0 };
/** A sheet with nothing on it, for the same reading. */
export const EMPTY_TOTALS: SheetTotals = { liquidMinor: 0, investMinor: 0, assetsMinor: 0, liabilitiesMinor: 0, netWorthMinor: 0 };

export type RatioPeriod = { key: 'ttm' } | { key: 'year'; year: number };

export interface PeriodRange {
  from: string;
  to: string;
  /** Balances are read on this date: today for the rolling year, 31 Dec for a calendar year. */
  balanceDate: string;
  label: string;
}

/**
 * The last 12 months end today, starting on the first day of the month eleven before this one — the workspace's
 * months ("Month starts on"), the calendar's until it is set. A calendar year runs 1 Jan to 31 Dec with balances at
 * its end.
 */
export function periodRange(period: RatioPeriod, today: string, monthStart = 1): PeriodRange {
  if (period.key === 'year') {
    return { from: `${period.year}-01-01`, to: `${period.year}-12-31`, balanceDate: `${period.year}-12-31`, label: String(period.year) };
  }
  return { from: monthPeriod(addMonths(periodMonthOf(today, monthStart), -11), monthStart).from, to: today, balanceDate: today, label: 'Last 12 months' };
}

/** Years worth offering in the period switch: this year back to the first year with data. */
export function periodChoices(today: string, earliestYear: number): RatioPeriod[] {
  const thisYear = Number(today.slice(0, 4));
  const years: RatioPeriod[] = [];
  for (let year = thisYear; year >= Math.min(earliestYear, thisYear); year -= 1) years.push({ key: 'year', year });
  return [{ key: 'ttm' }, ...years];
}

export const STATUS_LABELS: Record<RatioStatus, string> = {
  good: 'On track',
  watch: 'Watch',
  act: 'Act now',
  unknown: 'Not enough data',
};

export interface RatioDisplay {
  value: string;
  statusLabel: string;
  /** Width of the filled part of the gauge, 0 to 100. */
  gaugePercent: number;
  /** Where the guide mark sits on the gauge, 0 to 100. */
  targetPercent: number;
}

const oneDecimal = (value: number) => value.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function ratioDisplay(ratio: HealthRatio): RatioDisplay {
  const targetPercent = Math.min(100, (ratio.target / ratio.max) * 100);
  if (ratio.value === null) return { value: '—', statusLabel: STATUS_LABELS.unknown, gaugePercent: 0, targetPercent };
  const value = ratio.unit === 'months' ? `${oneDecimal(ratio.value)} months` : `${oneDecimal(ratio.value)}%`;
  const gaugePercent = Math.max(0, Math.min(100, (ratio.value / ratio.max) * 100));
  return { value, statusLabel: STATUS_LABELS[ratio.status], gaugePercent, targetPercent };
}

/** The Passive income card's figure and bar (6.2a): no grade, so no status word and no guide mark. */
export interface PassiveIncomeCard {
  value: string;
  /** Width of the bar's fill, 0 to 100: the bar is the whole way to all income being passive. */
  gaugePercent: number;
}

/**
 * The card, from a year of passive income (the Passive income page's `yearMinor`) and the last 12 months' income.
 * Null while either is unknown, and with no income in the 12 months: the card is then not shown at all.
 */
export function passiveIncomeCard(passiveMinor: number | null, incomeMinor: number | null): PassiveIncomeCard | null {
  if (passiveMinor === null || incomeMinor === null) return null;
  const percent = passiveIncomePercent(passiveMinor, incomeMinor);
  if (percent === null) return null;
  return { value: `${oneDecimal(percent)}%`, gaugePercent: Math.max(0, Math.min(100, percent)) };
}

/**
 * While the household's goals have not loaded yet, `emergencyTargetMonths` is unset and the emergency fund would
 * grade against the guide's flat 3-month fallback — a household asking 12 would flash "good" before flipping to
 * its real grade once goals arrive. Blank that one row instead, the same "not enough data" shape `ratioDisplay`
 * already draws for `value: null`.
 */
export function withEmergencyLoading(ratios: HealthRatio[], goalsPending: boolean): HealthRatio[] {
  if (!goalsPending) return ratios;
  return ratios.map((ratio) => (ratio.key === 'emergency_fund' ? { ...ratio, value: null, status: 'unknown' } : ratio));
}

/**
 * The base of the emergency goal the card grades against — the one asking the most months, as
 * `householdEmergencyMonths` reads them — so the card opens counting what that goal counts. A goal with no working
 * counts essential spending, as the goal's own figure does. Null with no emergency goal: the card's own default.
 */
export function emergencyGoalBase(
  goals: readonly Pick<Goal, 'id' | 'kind' | 'stages'>[],
  calculators: readonly { goalId: string; kind: string; inputs: unknown }[],
): EmergencyBase | null {
  const months = householdEmergencyMonths(goals);
  if (months === null) return null;
  const goal = goals.find((each) => each.kind === 'emergency' && each.stages.some((stage) => !stage.paidOn && stage.targetMonths === months));
  const working = calculators.find((row) => row.kind === 'emergency' && row.goalId === goal?.id);
  return (working?.inputs as { base?: EmergencyBase } | undefined)?.base ?? DEFAULT_EMERGENCY_BASE;
}

/**
 * The balance-sheet totals the ratios read on the period's balance date — or none, with the currencies named, while
 * any row there has no rate: `sheetInputsAt` gives such a row 0, so a ratio built from it would be wrong, not partial.
 * The five totals come from `sheetTotals` alone, the one reader the life cover prefill shares (spec §12).
 */
export function ratioTotals(inputs: { assets: SheetAsset[]; liabilities: SheetLiability[]; missing: readonly string[] } | undefined): {
  totals: SheetTotals | null;
  missing: string[];
} {
  const missing = [...(inputs?.missing ?? [])];
  if (missing.length > 0) return { totals: null, missing };
  return { totals: sheetTotals(balanceSheet(inputs?.assets ?? [], inputs?.liabilities ?? [])), missing: [] };
}

/**
 * What the ratios are read from (joint-net-worth §8.2): the household's sheet when the group files jointly — this
 * phone's rows and the other's shared items, its missing rates included — else this phone's own sheet, as always.
 * Only the balance sheet is joint; the cash flows the ratios divide by stay this phone's own.
 */
export function ratioInputs<T extends { assets: SheetAsset[]; liabilities: SheetLiability[]; missing: readonly string[] }>(
  own: T | undefined,
  joint: { assets: SheetAsset[]; liabilities: SheetLiability[]; missing: readonly string[] } | null,
): { assets: SheetAsset[]; liabilities: SheetLiability[]; missing: readonly string[] } | undefined {
  return joint ? { assets: joint.assets, liabilities: joint.liabilities, missing: joint.missing } : own;
}

/**
 * The ratios the household's balance sheet answers (joint-net-worth §8.2, controller ruling, review round 1): those
 * built on the sheet alone — debt to assets, solvency, investments to net worth. Every ratio with an income or spending
 * denominator (emergency fund, savings, surplus, debt payments) and liquidity stay this phone's own, own sheet over own
 * flows: the flows are one person's, and a household's money over one person's spending would overstate it.
 */
export const JOINT_RATIO_KEYS: ReadonlySet<RatioKey> = new Set<RatioKey>(['debt_to_assets', 'solvency', 'investments_to_net_worth']);

/**
 * The ratios as the page shows them. `joint` undefined: not filing jointly, the personal ratios as they are. `joint`
 * null: filing jointly but the household's sheet cannot be told (loading, an error, a month it holds no value for) —
 * its ratios are blank, never the personal figures under the household's name.
 */
export function withJointRatios(personal: HealthRatio[], joint: HealthRatio[] | null | undefined): HealthRatio[] {
  if (joint === undefined) return personal;
  return personal.map((ratio) => {
    if (!JOINT_RATIO_KEYS.has(ratio.key)) return ratio;
    return joint?.find((each) => each.key === ratio.key) ?? { ...ratio, value: null, status: 'unknown' };
  });
}
