import { daysInMonth } from '../reports/periods';

/*
 * Until payday (owner, 26 Nov 2026): a pot of flexible money from one payday to the next, and what is left of it.
 *
 * Typed once (S1): the payday as a day of the month, what happens when it falls on a weekend, the pot each payday, and
 * whether bills and trips are left out. Everything here is worked out from those settings and the period's rows; nothing
 * is stored but the settings and which side income was added to the pot.
 */

/** What a payday on a Saturday or Sunday becomes: the Friday before, the Monday after, or the day itself. */
export type PaydayWeekend = 'before' | 'after' | 'same';

export const PAYDAY_WEEKENDS: readonly PaydayWeekend[] = ['before', 'after', 'same'];

/** Where the pot comes from (0137): typed once (Manual), or what the plan leaves this period (Automatic). */
export type PaydayPotSource = 'manual' | 'automatic';

export const PAYDAY_POT_SOURCES: readonly PaydayPotSource[] = ['manual', 'automatic'];

export const isPaydayPotSource = (value: unknown): value is PaydayPotSource => typeof value === 'string' && (PAYDAY_POT_SOURCES as readonly string[]).includes(value);

export interface PaydaySettings {
  /** 1–31; a month shorter than the day pays on its last day. */
  day: number;
  weekend: PaydayWeekend;
  /** The pot each payday as typed, in the workspace's currency (minor units); 0 when Automatic and never typed. */
  potMinor: number;
  /** Manual: `potMinor` is the pot. Automatic: the pot is worked out (`automaticPot`) and bills are left out. */
  potSource: PaydayPotSource;
  leaveOutBills: boolean;
  leaveOutEvents: boolean;
}

/** One side income row added to the pot: the row's id, and its date (so old ones can be let go). */
export interface PotAddition {
  id: string;
  on: string;
}

export const isPaydayDay = (day: unknown): day is number => typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31;

export const isPaydayWeekend = (value: unknown): value is PaydayWeekend => typeof value === 'string' && (PAYDAY_WEEKENDS as readonly string[]).includes(value);

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const plusDays = (date: string, n: number) => isoOf(utc(date) + n * DAY_MS);
/** Days from `from` to `to`, both YYYY-MM-DD; negative when `to` is earlier. */
const between = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);

/**
 * The payday of a calendar month: the day asked for, or the month's last day when it is shorter (31 in a 30-day month is
 * the 30th), then moved off a weekend by the rule — the Friday before, or the Monday after.
 */
export function paydayIn(year: number, month1: number, day: number, weekend: PaydayWeekend): string {
  const date = `${year}-${pad(month1)}-${pad(Math.min(day, daysInMonth(year, month1)))}`;
  const weekday = new Date(utc(date)).getUTCDay(); // 0 Sunday … 6 Saturday
  if (weekend === 'same' || (weekday !== 0 && weekday !== 6)) return date;
  if (weekend === 'before') return plusDays(date, weekday === 6 ? -1 : -2);
  return plusDays(date, weekday === 6 ? 2 : 1);
}

export interface PayPeriod {
  /** This period's payday. */
  from: string;
  /** The day before the next payday: the period's last day. */
  to: string;
  /** The next payday. */
  next: string;
  /** Every day of the period, first to last. */
  days: string[];
}

/**
 * The pay period `today` is in: from the latest payday on or before it to the day before the next one. The weekend rule
 * can move a payday into the month before (the 1st on a Sunday, paid the Friday before), so the months around today
 * are all asked.
 */
export function payPeriodOf(today: string, day: number, weekend: PaydayWeekend): PayPeriod {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const paydays: string[] = [];
  for (let step = -2; step <= 2; step += 1) {
    const index = year * 12 + (month - 1) + step;
    paydays.push(paydayIn(Math.floor(index / 12), (index % 12) + 1, day, weekend));
  }
  const from = paydays.filter((each) => each <= today).at(-1)!;
  const next = paydays.find((each) => each > today)!;
  const to = plusDays(next, -1);
  const days = Array.from({ length: between(from, to) + 1 }, (_, i) => plusDays(from, i));
  return { from, to, next, days };
}

/**
 * A row of the period, as the pot reads it: its date and what of it is spending and income, in the workspace's currency
 * (the figures Cashflow adds up), and whether it is a bill's payment, a trip's or event's, or the salary.
 */
export interface PaydayRow {
  id: string;
  on: string;
  spentMinor: number;
  earnedMinor: number;
  bill?: boolean;
  event?: boolean;
  salary?: boolean;
}

/** Whether a row's spending is taken from the pot: spending, and not a bill or a trip while those are left out. */
export function countsAgainstPot(row: PaydayRow, settings: Pick<PaydaySettings, 'leaveOutBills' | 'leaveOutEvents'>): boolean {
  if (row.spentMinor === 0) return false;
  if (settings.leaveOutBills && row.bill) return false;
  if (settings.leaveOutEvents && row.event) return false;
  return true;
}

/** Whether a row is side income: money earned that is not the salary. It never joins the pot by itself. */
export const isSideIncome = (row: PaydayRow): boolean => row.earnedMinor > 0 && !row.salary;

export type PaydayDayState = 'under' | 'over' | 'ahead';

export interface PaydayDay {
  on: string;
  /** What was spent from the pot that day. */
  spentMinor: number;
  /** That day's share: what was left at its start, over the days left from it (that day included). */
  allowanceMinor: number;
  /** Under (spent no more than its share), over, or still to come. */
  state: PaydayDayState;
  today: boolean;
}

export interface UntilPayday {
  period: PayPeriod;
  /** Days left until payday, today included. */
  daysLeft: number;
  /** The pot: the settings' amount and the side income added to it this period. */
  potMinor: number;
  addedMinor: number;
  /** Spent from the pot so far, today included. */
  spentMinor: number;
  /** What is left: the pot, plus what was added, less what was spent so far. */
  leftMinor: number;
  /** What can be spent a day from today on: what was left at the start of today over the days left. Fixed all day. */
  dailyMinor: number;
  days: PaydayDay[];
  /** The side income of the period, in date order, each with whether it was added to the pot. */
  sideIncome: (PaydayRow & { added: boolean })[];
  /** The rows taken from the pot so far (today included), in date order. */
  counted: PaydayRow[];
}

/** A share of what is left over the days left, in whole minor units, never below nothing. */
const shareOf = (leftMinor: number, days: number) => (leftMinor > 0 && days > 0 ? Math.floor(leftMinor / days) : 0);

/**
 * Until payday, worked out for `today`: the period, the pot and what was added to it, what was spent, what is left, the
 * day's amount and each day's colour.
 *
 * A side income row added to the pot joins it from its own day: from the start of that day, so adding one that came in
 * today raises today's amount at once. A day's share is what was left at its start over the days left from it; a past
 * day, and today, are over when what was spent on them is more than that share.
 */
export function untilPayday(input: { today: string; settings: PaydaySettings; rows: readonly PaydayRow[]; added: readonly PotAddition[] }): UntilPayday {
  const { today, settings } = input;
  const period = payPeriodOf(today, settings.day, settings.weekend);
  const inPeriod = input.rows.filter((row) => row.on >= period.from && row.on <= period.to);
  const addedIds = new Set(input.added.map((each) => each.id));
  const sideIncome = inPeriod
    .filter(isSideIncome)
    .map((row) => ({ ...row, added: addedIds.has(row.id) }))
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  // Side income added and come in by a day; spending so far, by day.
  const addedBy = new Map<string, number>();
  for (const row of sideIncome) if (row.added && row.on <= today) addedBy.set(row.on, (addedBy.get(row.on) ?? 0) + row.earnedMinor);
  const counted = inPeriod
    .filter((row) => row.on <= today && countsAgainstPot(row, settings))
    .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  const spentBy = new Map<string, number>();
  for (const row of counted) spentBy.set(row.on, (spentBy.get(row.on) ?? 0) + row.spentMinor);

  const total = period.days.length;
  let left = settings.potMinor;
  let dailyMinor = 0;
  const days: PaydayDay[] = period.days.map((on, index) => {
    if (on > today) return { on, spentMinor: 0, allowanceMinor: 0, state: 'ahead', today: false };
    left += addedBy.get(on) ?? 0;
    const allowanceMinor = shareOf(left, total - index);
    if (on === today) dailyMinor = allowanceMinor;
    const spentMinor = spentBy.get(on) ?? 0;
    left -= spentMinor;
    return { on, spentMinor, allowanceMinor, state: spentMinor > allowanceMinor ? 'over' : 'under', today: on === today };
  });
  const addedMinor = sideIncome.filter((row) => row.added).reduce((sum, row) => sum + row.earnedMinor, 0);
  const spentMinor = counted.reduce((sum, row) => sum + row.spentMinor, 0);
  return {
    period,
    daysLeft: between(today, period.to) + 1,
    potMinor: settings.potMinor + addedMinor,
    addedMinor,
    spentMinor,
    // An addition dated after today is in the pot already; the day's amount and colours wait for its day.
    leftMinor: settings.potMinor + addedMinor - spentMinor,
    dailyMinor,
    days,
    sideIncome,
    counted,
  };
}

/**
 * The pay period before the one `today` is in: the last one finished. Its income is the take-home an Automatic pot reads
 * when none is typed — a calendar month can hold two salaries, or none, once the weekend rule moves a payday.
 */
export function lastPayPeriodOf(today: string, day: number, weekend: PaydayWeekend): PayPeriod {
  return payPeriodOf(plusDays(payPeriodOf(today, day, weekend).from, -1), day, weekend);
}

/** A bill's occurrence as the Automatic pot reads it: the day it is due and what it comes to in the workspace's money. */
export interface PeriodBill {
  id: string;
  name: string;
  dueOn: string;
  minor: number;
  /** A skipped or paused occurrence counts for nothing. */
  settled?: 'skipped' | 'paused' | null;
  /** The bill's category: a budget's sinking fund on it (or above it) pays it in the month it is due. */
  categoryId?: string;
  /**
   * Paid for this occurrence already (Budget's Left to spend, J2, 2 Dec 2026: only the ones still to pay are taken off).
   * The pot and the Plan count a paid bill all the same.
   */
  paid?: boolean;
}

/** The bills due inside the period (skipped and paused ones left out), soonest first, and what they come to. */
export function billsThisPeriod<T extends PeriodBill>(bills: readonly T[], period: Pick<PayPeriod, 'from' | 'to'>): { minor: number; bills: T[] } {
  const due = bills
    .filter((bill) => !bill.settled && bill.dueOn >= period.from && bill.dueOn <= period.to)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name));
  return { minor: due.reduce((sum, bill) => sum + bill.minor, 0), bills: due };
}

/** What an Automatic pot is made of: the plan's take-home, debt payments and goals, and this period's bills. */
export interface AutomaticPotParts {
  takeHomeMinor: number;
  /** No take-home typed: the income of the last pay period stands in for it. */
  takeHomeFromLastPeriod: boolean;
  debtMinor: number;
  goalsMinor: number;
  billsMinor: number;
}

/** Take-home less debt payments, goals and this period's bills. May be below nothing; it is not held at nought. */
export const automaticPot = (parts: Pick<AutomaticPotParts, 'takeHomeMinor' | 'debtMinor' | 'goalsMinor' | 'billsMinor'>): number =>
  parts.takeHomeMinor - parts.debtMinor - parts.goalsMinor - parts.billsMinor;

/**
 * The settings `untilPayday` reads: as kept for Manual; for Automatic, the worked-out pot, with bills left out — they
 * were taken off the pot up front, so their payments are not taken from it again.
 */
export function potSettingsOf(settings: PaydaySettings, automaticMinor: number | null): PaydaySettings {
  if (settings.potSource !== 'automatic') return settings;
  return { ...settings, potMinor: automaticMinor ?? 0, leaveOutBills: true };
}

/** The day strip's columns: the days in three rows, the last of them ending short when the days do not divide by three. */
export const stripColumns = (days: number): number => Math.max(1, Math.ceil(days / 3));

/**
 * The additions after one more is added (or taken out): only the ones of this period or later are kept, so the list
 * never grows past a period's side income.
 */
export function withAddition(added: readonly PotAddition[], periodFrom: string, change: { id: string; on: string; add: boolean }): PotAddition[] {
  const kept = added.filter((each) => each.on >= periodFrom && each.id !== change.id);
  return change.add ? [...kept, { id: change.id, on: change.on }] : kept;
}
