import type { FundLine } from '../budget/funds';
import { roundUpToMajor } from '../money/money';
import { addMonths, monthOf } from '../reports/periods';
import { nextOccurrenceMonth } from './schedule';

/*
 * A sinking fund: money put aside each month for a yearly bill. The earmark is COMPUTED from the day, so it needs no
 * job to run and cannot drift. The model (0103):
 *
 *   - `monthlyMinor` + `startedMonth` are the fund's first plan, in force from the start month.
 *   - Everything that happens afterwards is an ENTRY:
 *       'opening'  money already saved when the fund was set up (added once, on top of the months)
 *       'extra'    one-off money put in, dated (added once)
 *       'skip'     a begun month that adds nothing (`month` = YYYY-MM)
 *       'plan'     the monthly figure in force FROM `month` (YYYY-MM), until a later plan entry replaces it
 *   - Saved = opening + extras + the monthly figure in force for each begun month (start month .. current month, the
 *     current one counts) that is not skipped, capped at the bill amount. Walking month by month is what lets a
 *     recalculated figure change only the months to come while the months already counted keep what they added.
 *
 * Recalculating: `remaining / months left`, rounded UP to a whole major unit of the currency (so the bill is always
 * reached). After a change made today the current month is already settled (added, or skipped), so the new figure
 * applies from NEXT month and the months left run from next month up to, but not including, the due month, never
 * below one. (The owner's numbers: Rp 612.385 set up in October for April, skip November => remaining 510.320 over
 * the 4 months December..March = 127.580.) Saving the form again recalculates from the current month instead
 * ('now': the current month is still to be settled, so it counts among the months left).
 */

/** Whole months from one YYYY-MM to another; negative when `to` is earlier. */
export function monthsBetween(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + (Number(to.slice(5, 7)) - Number(from.slice(5, 7)));
}

/** What to set aside each month to reach `remainingMinor` in `monthsLeft` months, rounded up to a whole major unit. */
export function recalcMonthly(remainingMinor: number, monthsLeft: number, currency: string): number {
  if (remainingMinor <= 0) return 0;
  return roundUpToMajor(Math.ceil(remainingMinor / Math.max(1, monthsLeft)), currency);
}

export interface SinkingPlan {
  /** YYYY-MM the bill is next due in. */
  dueMonth: string;
  /** Months to save in, this one included, never below one. */
  monthsLeft: number;
  /** The amount to set aside each month: enough to reach the bill, rounded up to a whole unit of the currency. */
  monthlyMinor: number;
}

/**
 * What to set aside each month for a yearly bill made today. A date already past this month means next year's, and a
 * bill due this month or next leaves one month, so the whole amount is set aside at once.
 */
export function sinkingPlan(input: { targetMinor: number; today: string; repeatMonth: number; dayOfMonth: number; currency: string; repeatEvery?: number | null; startsMonth?: string }): SinkingPlan {
  const dueMonth = nextOccurrenceMonth(input.today, input.repeatMonth, input.dayOfMonth, input.repeatEvery, input.startsMonth);
  const monthsLeft = Math.max(1, monthsBetween(monthOf(input.today), dueMonth));
  const monthlyMinor = recalcMonthly(input.targetMinor, monthsLeft, input.currency);
  return { dueMonth, monthsLeft, monthlyMinor };
}

export type SinkingEntryKind = 'opening' | 'extra' | 'skip' | 'plan';

export interface SinkingEntry {
  id: string;
  kind: SinkingEntryKind;
  /** YYYY-MM for a skip (the month skipped) or a plan (the month it takes effect); null otherwise. */
  month: string | null;
  /** Money for opening and extra, the monthly figure for a plan, 0 for a skip. */
  amountMinor: number;
  /** YYYY-MM-DD the entry was made. */
  occurredOn: string;
}

export interface SinkingFundFacts {
  /** The first plan's monthly figure, in force from `startedMonth`. */
  monthlyMinor: number;
  /** YYYY-MM the saving began; that month counts. */
  startedMonth: string;
  entries: readonly SinkingEntry[];
  /** What was really put by, month by month (owner, 5 Dec 2026, B + b1). Absent: every begun month counts by itself. */
  ticks?: SinkingTicks;
}

/**
 * B + b1 (owner, 5 Dec 2026): a fund's saved total counts only what was really put by — its opening and extras, and each
 * month ticked: linked transfers reaching the month's figure, or "Already in the account". Months that began before the
 * update (before `from`) count by themselves, unless taken back ("Not reserved").
 */
export interface SinkingTicks {
  /** YYYY-MM: the first month that needs a tick. Null: none yet (a fund not read since the update) — every month counts. */
  from: string | null;
  /** What is linked to each month (YYYY-MM): transfers' parts, or the month's whole figure for "Already in the account". */
  linked: ReadonlyMap<string, number>;
  /** Months before `from` taken back: they need a tick like any other. */
  takenBack: ReadonlySet<string>;
}

export interface SinkingMonth {
  month: string;
  /** 1-based place in the run of months since the start. */
  index: number;
  /** What the month added: its monthly figure, 0 when skipped. */
  amountMinor: number;
  skipped: boolean;
  current: boolean;
  /**
   * What the month really put by (B): all of it when it counts by itself (before the update, not taken back), else what
   * is linked to it, never more than its figure. The same as `amountMinor` for a fund with no ticks.
   */
  countedMinor: number;
  /** How it counts: 'before' the update, 'linked' (or Already in the account) in full, 'part' linked, or 'none'. */
  ticked: 'before' | 'linked' | 'part' | 'none';
}

export interface SinkingProgress {
  /** What is set aside today, never above the target: opening, extras and what each begun month really put by (B). */
  savedMinor: number;
  /**
   * What the plan has set aside by today, never above the target: every begun month counted (the saved total before B).
   * What a month's set-aside figure is worked out from; `savedMinor` is never above it.
   */
  planSavedMinor: number;
  /** The plan's total before the cap. The recalculations work from the plan, never from what is ticked (B). */
  rawMinor: number;
  /** Opening, extras and every begun month before the current one (skips left out), by the plan: settled for good. */
  closedMinor: number;
  /**
   * What the fund needs this month (B): this month's figure and every earlier month not really put by — the "to
   * reserve" a set-aside line carries. With every month counted, this month's figure alone (as before B).
   */
  dueThisMonthMinor: number;
  /** Months begun, this one included, never above `monthsTotal`. */
  monthsDone: number;
  /** Months from the start to the due month, at least one. */
  monthsTotal: number;
  /** The figure set aside each month from next month on: what 'Each month' shows. */
  monthlyMinor: number;
  /** Every begun month, oldest first. */
  months: SinkingMonth[];
}

/** What one month really put by (B + b1). */
export function sinkingMonthCounted(ticks: SinkingTicks | undefined, month: string, amountMinor: number): Pick<SinkingMonth, 'countedMinor' | 'ticked'> {
  if (!ticks || ticks.from === null) return { countedMinor: amountMinor, ticked: 'before' };
  if (month < ticks.from && !ticks.takenBack.has(month)) return { countedMinor: amountMinor, ticked: 'before' };
  const linked = Math.max(0, Math.min(amountMinor, ticks.linked.get(month) ?? 0));
  return { countedMinor: linked, ticked: amountMinor > 0 && linked >= amountMinor ? 'linked' : linked > 0 ? 'part' : 'none' };
}

/** The monthly figure in force for `month`: the latest plan entry taking effect on or before it, else the first plan. */
export function monthlyAt(fund: SinkingFundFacts, month: string): number {
  let best: SinkingEntry | null = null;
  for (const entry of fund.entries) {
    if (entry.kind !== 'plan' || entry.month === null || entry.month > month) continue;
    if (!best || entry.month >= best.month!) best = entry;
  }
  return best ? best.amountMinor : fund.monthlyMinor;
}

const MAX_WALK = 600;

/**
 * `currentMonth`: the month today is in, when it is not today's calendar month — the workspace's month, for one whose
 * months start on another day (owner, 7 Dec 2026, C3: from the 25th, 27 December is in "January", so January's figure is
 * the one to reserve). A fund's month 'YYYY-MM' is that workspace month; only which month is "this one" moves.
 */
export function sinkingProgress(fund: SinkingFundFacts, targetMinor: number, dueMonth: string, today: string, currentMonth?: string): SinkingProgress {
  const current = currentMonth ?? monthOf(today);
  const skipped = new Set(fund.entries.filter((e) => e.kind === 'skip' && e.month).map((e) => e.month!));
  const lump = fund.entries.filter((e) => e.kind === 'opening' || e.kind === 'extra').reduce((sum, e) => sum + e.amountMinor, 0);
  const begun = Math.max(0, Math.min(MAX_WALK, monthsBetween(fund.startedMonth, current) + 1));
  const months: SinkingMonth[] = [];
  let closed = lump;
  let raw = lump;
  let put = lump;
  let closedPut = lump;
  const ticks = fund.ticks;
  for (let i = 0; i < begun; i++) {
    const month = addMonths(fund.startedMonth, i);
    const isSkipped = skipped.has(month);
    const amountMinor = isSkipped ? 0 : monthlyAt(fund, month);
    const isCurrent = month === current;
    const counted = sinkingMonthCounted(ticks, month, amountMinor);
    months.push({ month, index: i + 1, amountMinor, skipped: isSkipped, current: isCurrent, ...counted });
    raw += amountMinor;
    put += counted.countedMinor;
    if (!isCurrent) {
      closed += amountMinor;
      closedPut += counted.countedMinor;
    }
  }
  const monthsTotal = Math.max(1, monthsBetween(fund.startedMonth, dueMonth));
  const next = addMonths(current > fund.startedMonth ? current : fund.startedMonth, 1);
  const planSaved = Math.max(0, Math.min(targetMinor, raw));
  return {
    savedMinor: Math.max(0, Math.min(planSaved, put)),
    planSavedMinor: planSaved,
    dueThisMonthMinor: Math.max(0, planSaved - Math.min(planSaved, closedPut)),
    rawMinor: raw,
    closedMinor: closed,
    monthsDone: Math.min(monthsTotal, begun),
    monthsTotal,
    monthlyMinor: monthlyAt(fund, next),
    months,
  };
}

/**
 * The monthly figure that reaches the bill from here. 'next': a change made today (skip, extra) — the current month is
 * settled, so it is worked out from what is saved over the months from next month up to the due month. 'now': the
 * form saved again — the current month is still to be settled and counts among the months left. `currentMonth`: the
 * workspace month today is in, as `sinkingProgress` takes it (owner, 7 Dec 2026, C3), so a change counts its months from
 * the month the fund's view says is running.
 */
export function sinkingRecalc(
  fund: SinkingFundFacts,
  targetMinor: number,
  dueMonth: string,
  today: string,
  currency: string,
  from: 'now' | 'next' = 'next',
  currentMonth?: string,
): { monthlyMinor: number; monthsLeft: number; effectiveFrom: string } {
  const progress = sinkingProgress(fund, targetMinor, dueMonth, today, currentMonth);
  const current = currentMonth ?? monthOf(today);
  const base = current > fund.startedMonth ? current : fund.startedMonth;
  if (from === 'now') {
    const monthsLeft = Math.max(1, monthsBetween(base, dueMonth));
    return { monthlyMinor: recalcMonthly(targetMinor - progress.closedMinor, monthsLeft, currency), monthsLeft, effectiveFrom: base };
  }
  const monthsLeft = Math.max(1, monthsBetween(base, dueMonth) - 1);
  return { monthlyMinor: recalcMonthly(targetMinor - progress.rawMinor, monthsLeft, currency), monthsLeft, effectiveFrom: addMonths(base, 1) };
}

/** The fund with a plan entry added: later plans (from the same month or after) are replaced by it. */
export function withPlan(fund: SinkingFundFacts, from: string, monthlyMinor: number): SinkingFundFacts {
  const kept = fund.entries.filter((e) => !(e.kind === 'plan' && e.month !== null && e.month >= from));
  return { ...fund, entries: [...kept, { id: `plan-${from}`, kind: 'plan', month: from, amountMinor: monthlyMinor, occurredOn: `${from}-01` }] };
}

export interface SinkingExtraPreview {
  savedMinor: number;
  monthlyMinor: number;
  wasMonthlyMinor: number;
  monthsLeft: number;
  /** Money the extra adds to what is promised (an extra past the bill adds only up to it). */
  promisedMinor: number;
}

/**
 * What putting in `amountMinor` today leaves: the new Saved figure and the monthly figure (kept as it was or recalculated).
 * `currentMonth`: the workspace month today is in (C3).
 */
export function sinkingExtraPreview(
  fund: SinkingFundFacts,
  targetMinor: number,
  dueMonth: string,
  today: string,
  currency: string,
  amountMinor: number,
  keepMonthly: boolean,
  currentMonth?: string,
): SinkingExtraPreview {
  const before = sinkingProgress(fund, targetMinor, dueMonth, today, currentMonth);
  const after: SinkingFundFacts = { ...fund, entries: [...fund.entries, { id: 'new-extra', kind: 'extra', month: null, amountMinor, occurredOn: today }] };
  const recalculated = sinkingRecalc(after, targetMinor, dueMonth, today, currency, 'next', currentMonth);
  const saved = sinkingProgress(after, targetMinor, dueMonth, today, currentMonth).savedMinor;
  return {
    savedMinor: saved,
    monthlyMinor: keepMonthly ? before.monthlyMinor : recalculated.monthlyMinor,
    wasMonthlyMinor: before.monthlyMinor,
    monthsLeft: recalculated.monthsLeft,
    promisedMinor: saved - before.savedMinor,
  };
}

export interface SinkingSaveInput {
  existing: SinkingFundFacts | null;
  /** Whether the existing monthly figure was typed by the owner (kept through a skip). */
  existingCustom: boolean;
  targetMinor: number;
  /** The bill's amount when it was last saved; a different amount recalculates an automatic figure. */
  oldTargetMinor?: number | null;
  today: string;
  dueMonth: string;
  currency: string;
  /** What the owner typed for 'Each month'; null works it out. */
  typedMonthlyMinor: number | null;
  /** 'Already saved': undefined leaves it as it was, 0 or null clears it. */
  openingMinor?: number | null;
  /**
   * The workspace month today is in (owner, 7 Dec 2026, C3): a new fund starts in it and a change counts from it, as the
   * fund's view reads its months. Today's calendar month when not given.
   */
  currentMonth?: string;
}

export interface SinkingSaveResult {
  /** The fund after the save. */
  facts: SinkingFundFacts;
  custom: boolean;
  /** The plan entry to write, if the monthly figure changed. */
  plan: { from: string; monthlyMinor: number } | null;
  /** The opening amount to store; undefined leaves it. */
  openingMinor: number | null | undefined;
}

/** What saving the bill form does to a fund: a new fund, or an edit of one. Pure, so the refusal can be checked first. */
export function sinkingSavePlan(input: SinkingSaveInput): SinkingSaveResult {
  const month = input.currentMonth ?? monthOf(input.today);
  const opening = input.openingMinor === undefined ? undefined : input.openingMinor && input.openingMinor > 0 ? input.openingMinor : null;
  const withOpening = (fund: SinkingFundFacts): SinkingFundFacts => {
    if (opening === undefined) return fund;
    const rest = fund.entries.filter((e) => e.kind !== 'opening');
    return { ...fund, entries: opening === null ? rest : [...rest, { id: 'opening', kind: 'opening', month: null, amountMinor: opening, occurredOn: input.today }] };
  };
  if (!input.existing) {
    const seed = withOpening({ monthlyMinor: 0, startedMonth: month, entries: [] });
    const monthsLeft = Math.max(1, monthsBetween(month, input.dueMonth));
    const openingNow = seed.entries.reduce((sum, e) => sum + e.amountMinor, 0);
    const monthly = input.typedMonthlyMinor ?? recalcMonthly(input.targetMinor - openingNow, monthsLeft, input.currency);
    return { facts: { ...seed, monthlyMinor: monthly }, custom: input.typedMonthlyMinor !== null, plan: null, openingMinor: opening };
  }
  let facts = withOpening(input.existing);
  const latest = sinkingProgress(input.existing, input.targetMinor, input.dueMonth, input.today, month).monthlyMinor;
  const openingOf = (fund: SinkingFundFacts) => fund.entries.find((e) => e.kind === 'opening')?.amountMinor ?? 0;
  const openingChanged = opening !== undefined && openingOf(facts) !== openingOf(input.existing);
  const targetChanged = input.oldTargetMinor != null && input.oldTargetMinor !== input.targetMinor;
  let custom = input.existingCustom;
  let plan: SinkingSaveResult['plan'] = null;
  if (input.typedMonthlyMinor !== null) {
    custom = true;
    if (input.typedMonthlyMinor !== latest) plan = { from: month > facts.startedMonth ? month : facts.startedMonth, monthlyMinor: input.typedMonthlyMinor };
  } else if (input.existingCustom || targetChanged || openingChanged) {
    custom = false;
    const r = sinkingRecalc(facts, input.targetMinor, input.dueMonth, input.today, input.currency, 'now', month);
    if (r.monthlyMinor > 0 && r.monthlyMinor !== latest) plan = { from: r.effectiveFrom, monthlyMinor: r.monthlyMinor };
  }
  if (plan) facts = withPlan(facts, plan.from, plan.monthlyMinor);
  return { facts, custom, plan, openingMinor: opening };
}

/**
 * Reserved (owner, 3–4 Dec 2026): money already in the fund's account for it, set once in a bill's Settings (and, before
 * 4 Dec, on a budget's sheet). Never below nothing, never more than the amount it saves for. Null when it is fine; the
 * refusal in words otherwise — the one wording both a bill and a budget give.
 */
export function reservedRefusal(openingMinor: number, amountMinor: number): string | null {
  if (!Number.isSafeInteger(openingMinor) || openingMinor < 0) return 'Reserved must be a figure of nothing or more';
  if (openingMinor > amountMinor) return 'Reserved cannot be more than the amount';
  return null;
}

/**
 * The grey line under a bill's Sinking fund row (owner, 4 Dec 2026, mockup "Sinking fund in one place" frame 1): the
 * figure Save would set aside each month from here, worked out as `sinkingSavePlan` does, and — while this round needs
 * more than the steady figure (the amount over the months between, rounded up) — "until <due month>, then <steady> a
 * month". `every` is the months between (12 for a year).
 */
export function sinkingSheetLine(input: SinkingSaveInput & { every: number }): FundLine {
  const result = sinkingSavePlan(input);
  const monthly = result.plan?.monthlyMinor ?? (input.existing ? sinkingProgress(input.existing, input.targetMinor, input.dueMonth, input.today, input.currentMonth).monthlyMinor : result.facts.monthlyMinor);
  const steady = recalcMonthly(input.targetMinor, Math.max(1, input.every), input.currency);
  if (monthly > steady) return { kind: 'catch-up', monthlyMinor: monthly, untilMonth: input.dueMonth, thenMinor: steady };
  return { kind: 'steady', monthlyMinor: monthly, dueMonth: input.dueMonth };
}

export interface SinkingHistoryRow {
  kind: 'opening' | 'month' | 'extra';
  /** Sort key, newest first. */
  key: string;
  /** YYYY-MM for a month row; YYYY-MM-DD for the others. */
  date: string;
  /** For a month row: its place among the months, and the months in all. */
  index: number | null;
  monthsTotal: number;
  amountMinor: number;
  skipped: boolean;
  current: boolean;
  entryId: string | null;
}

/** Every entry and every begun month, newest first. Months not begun are not listed. */
export function sinkingHistory(fund: SinkingFundFacts, targetMinor: number, dueMonth: string, today: string, currentMonth?: string): SinkingHistoryRow[] {
  const progress = sinkingProgress(fund, targetMinor, dueMonth, today, currentMonth);
  const rows: SinkingHistoryRow[] = progress.months.map((m) => ({
    kind: 'month',
    key: `${m.month}-01`,
    date: m.month,
    index: m.index,
    monthsTotal: progress.monthsTotal,
    amountMinor: m.amountMinor,
    skipped: m.skipped,
    current: m.current,
    entryId: null,
  }));
  for (const entry of fund.entries) {
    if (entry.kind !== 'opening' && entry.kind !== 'extra') continue;
    rows.push({
      kind: entry.kind,
      key: entry.kind === 'opening' ? `${entry.occurredOn.slice(0, 7)}-00` : entry.occurredOn,
      date: entry.occurredOn,
      index: null,
      monthsTotal: progress.monthsTotal,
      amountMinor: entry.amountMinor,
      skipped: false,
      current: false,
      entryId: entry.id,
    });
  }
  return rows.sort((a, b) => b.key.localeCompare(a.key));
}
