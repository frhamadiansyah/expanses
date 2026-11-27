import {
  assumedReturnBps,
  convertMinor,
  DEFAULT_INFLATION_BPS,
  EMERGENCY_RETURN_BPS,
  formatMinor,
  type GoalKind,
  monthsUntil,
  RETIREMENT_RETURN_BPS,
  type StageState,
} from '@expanses/core';
import { GOAL_HISTORY_LENGTH, type GoalHistoryEntry, type GoalPlanRow } from '@expanses/db';
import { CarFront, Gem, GraduationCap, House, type LucideIcon, MoonStar, Plane, ShieldCheck, Sunset, Target } from 'lucide-react';

export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
  emergency: 'Emergency fund',
  hajj: 'Hajj',
  umrah: 'Umrah',
  education: 'Education',
  retirement: 'Retirement',
  home: 'Home',
  wedding: 'Wedding',
  vehicle: 'Vehicle',
  holiday: 'Holiday',
  other: 'Other',
};

const STAGE_STATE_LABELS: Record<StageState, string> = {
  paid: 'Paid',
  covered: 'Covered',
  saving: 'Saving for this',
  later: 'Later',
};

export interface StageLine {
  stageId: string;
  name: string;
  when: string;
  todayMinor: number;
  targetMinor: number;
  stateLabel: string;
  state: StageState;
}

export interface GoalCard {
  goalId: string;
  name: string;
  kind: GoalKind;
  kindLabel: string;
  /** When the goal finishes: the last stage still to pay. */
  dueLabel: string;
  /** Months until that last stage, while one is still to pay; null for an emergency fund, which has no end. */
  monthsLeft: number | null;
  /** An emergency fund's measure in place of a date: "6 months of spending". Null for every other goal. */
  coverLabel: string | null;
  /** The goal's own currency: every `…Minor` figure of the card, but `currentBaseMinor`, is in it. */
  currency: string;
  currentMinor: number;
  /** What is saved in the base currency, for adding goals together; null when no rate is stored for the goal's currency. */
  currentBaseMinor: number | null;
  /** The part of `currentMinor` held on this phone; all of it for a private goal (C21). */
  ownMinor: number;
  /** The part held by the other members of a shared goal; 0 for a private one. */
  othersMinor: number;
  /** `ownMinor` in the base currency; null when no rate is stored. */
  ownBaseMinor: number | null;
  /** What the goal asks in all, paid payments included. */
  targetMinor: number;
  /** The payments marked paid, summed: progress made without money held. */
  paidMinor: number;
  progressPercent: number;
  statusLabel: 'Done' | 'Funded' | 'On track' | 'Behind';
  statusTone: 'good' | 'warn';
  neededMonthlyMinor: number;
  plannedMonthlyMinor: number;
  /** What is set up minus what is needed: negative means short. */
  differenceMinor: number;
  stageLines: StageLine[];
  riskWarning: string | null;
  /** Every stage paid. Never for an emergency fund: a standing level is rebuilt, not finished (ruling Q3). */
  done: boolean;
  /** The last day a stage was paid, when done. */
  doneOn: string | null;
  /** Each account that holds less of this goal's promise than it was promised, in that account's money. */
  shortLines: { accountName: string; shortMinor: number; currency: string }[];
  /** The same, in the goal's money at the day's rate: the red part of the bar, "Not in <account> yet" (owner, 28 Nov). */
  missingLines: { accountId: string; accountName: string; missingMinor: number }[];
  /** Every missing line added up, in the goal's money. */
  missingMinor: number;
}

/** Each kind's glyph and colour on the list, drawn in the kit's tinted circle. */
export const GOAL_KIND_MARKS: Record<GoalKind, { Glyph: LucideIcon; colour: string }> = {
  emergency: { Glyph: ShieldCheck, colour: '#ff9500' },
  retirement: { Glyph: Sunset, colour: '#a2845e' },
  hajj: { Glyph: MoonStar, colour: '#34c759' },
  umrah: { Glyph: MoonStar, colour: '#34c759' },
  education: { Glyph: GraduationCap, colour: '#007aff' },
  home: { Glyph: House, colour: '#5856d6' },
  wedding: { Glyph: Gem, colour: '#af52de' },
  vehicle: { Glyph: CarFront, colour: '#30b0c7' },
  holiday: { Glyph: Plane, colour: '#00a5a0' },
  other: { Glyph: Target, colour: '#8e8e93' },
};

/** "Dec 2027": the three-letter month on every engine (en-GB writes "Sept" on some), then the year. */
export const monthYear = (iso: string) => `${new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })} ${iso.slice(0, 4)}`;

/** "2 Sep 2026": the day, then `monthYear`'s three-letter month, never en-GB's "Sept". */
export const longDay = (iso: string) => `${Number(iso.slice(8, 10))} ${monthYear(iso)}`;

/**
 * The list's card: what is saved for the goals still running, and how many of the goals are on track. A done goal is
 * left out of the figure (its stages are paid, so nothing is owed on it) but counts as on track: it is funded. The
 * figure is everything held, a funded goal's surplus included.
 */
export function goalsTotals(
  cards: readonly (Pick<GoalCard, 'currentMinor' | 'done' | 'statusLabel'> & { currentBaseMinor?: number | null; ownMinor?: number; ownBaseMinor?: number | null })[],
): { savedMinor: number; onTrack: number; count: number } {
  // In the base currency: goals in other currencies are converted for this total only (a goal with no rate adds nothing).
  // Only this person's money: a partner's lines on a shared goal sit in accounts that are not this person's (C21).
  const saved = (card: (typeof cards)[number]) => {
    const base = card.ownBaseMinor !== undefined ? card.ownBaseMinor : card.currentBaseMinor;
    return base === undefined ? (card.ownMinor ?? card.currentMinor) : (base ?? 0);
  };
  const savedMinor = cards.filter((card) => !card.done).reduce((total, card) => total + saved(card), 0);
  const onTrack = cards.filter((card) => card.statusLabel !== 'Behind').length;
  return { savedMinor, onTrack, count: cards.length };
}

/** Behind the Short chip's ⓘ: why the goals are short, in funding order. */
export const shortfallWhy = (fitting: number, count: number) =>
  `Goals ask for more each month than is saved. In funding order, ${fitting} of ${count} fit in full and the rest wait. Move a date, lower a target, or reorder them.`;

/** "1 of 3 goals on track"; one goal reads "1 of 1 goal on track". */
export const onTrackLine = ({ onTrack, count }: { onTrack: number; count: number }) => `${onTrack} of ${count} ${count === 1 ? 'goal' : 'goals'} on track`;

/** "3 Aug" — for dates inside the year a goal's card is read in. */
export const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * What a goal form's box may take from one account: the money free there plus this goal's own promise there, which
 * the save replaces. `freeMinor` is the account's shared-out view (signed); with no view (nothing promised on the
 * account) it is the balance. All in the account's own money.
 */
export function roomFor(freeMinor: number | null, balanceMinor: number, ownPromiseMinor: number): number {
  return (freeMinor ?? balanceMinor) + ownPromiseMinor;
}

/** The box's hint: what is free for this goal, or — when the typed figure is more — how short it leaves the account. */
export function setAsideHint(roomMinor: number, typedMinor: number | null, accountName: string, currency: string): { text: string; warn: boolean } {
  if (typedMinor !== null && typedMinor > roomMinor) return { text: `That leaves ${accountName} ${formatMinor(typedMinor - roomMinor, currency)} short`, warn: true };
  return { text: `${formatMinor(Math.max(0, roomMinor), currency)} free for this goal`, warn: false };
}

/** A history line's day: "3 Aug" within the year it is read in, "3 Aug 2025" before it. */
export const historyDay = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? dayMonth(iso) : `${dayMonth(iso)} ${iso.slice(0, 4)}`);

/**
 * When a goal that was whole was borrowed from: the newest such borrow, and the day it last reached its target before that
 * (null when the records cannot say — ruling Q4 reads it "Fully funded until …"). Null when nothing was borrowed.
 */
export function fundedWindow(
  history: GoalHistoryEntry[],
  /** Whether the borrow with this history key was taken while the goal was whole (its draw's `wasWhole`). All, when absent. */
  wasWhole: (key: string) => boolean = () => true,
): { from: string | null; until: string; description: string; amountMinor: number; currency: string } | null {
  const borrow = history.filter((entry) => entry.kind === 'borrowed' && wasWhole(entry.key)).sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))[0];
  if (!borrow) return null;
  const reached = history
    .filter((entry) => entry.kind === 'reached' && entry.occurredOn <= borrow.occurredOn)
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))[0];
  return { from: reached?.occurredOn ?? null, until: borrow.occurredOn, description: borrow.text, amountMinor: Math.abs(borrow.amountMinor ?? 0), currency: borrow.currency };
}

/**
 * What a goal's card shows of its history — the newest six — and the funded window, which is read from all of it: the
 * day the goal reached its target can be older than the six, and cutting it off would say "until" when the app knows
 * "from" (ruling M3). `full` is `goalHistory` with no limit, newest first.
 */
export function cardHistory(full: GoalHistoryEntry[], wasWhole: (key: string) => boolean): { lines: GoalHistoryEntry[]; stood: ReturnType<typeof fundedWindow> } {
  return { lines: full.slice(0, GOAL_HISTORY_LENGTH), stood: fundedWindow(full, wasWhole) };
}

/** How many months of spending an emergency fund holds, when its target is set in months rather than typed. */
function coverOf(plan: GoalPlanRow): string | null {
  const months = plan.goal.stages.find((stage) => !stage.paidOn && stage.targetMonths !== null)?.targetMonths ?? null;
  if (months === null) return null;
  return months === 1 ? '1 month of spending' : `${months} months of spending`;
}

/** "27 months left", "1 month left". */
export const monthsLeftLabel = (months: number) => (months === 1 ? '1 month left' : `${months} months left`);

/**
 * A goal's card. `me` is this phone's member in the book a shared goal is in: their own lines from another device
 * (`owner` is `me`, §11) count as theirs here, as on that device (final review I3). `baseCurrency` converts their part.
 */
export function goalCard(plan: GoalPlanRow, { me, baseCurrency }: { me?: string | null; baseCurrency?: string } = {}): GoalCard {
  const unpaid = plan.stages.filter((stage) => stage.state !== 'paid');
  const last = unpaid[unpaid.length - 1] ?? plan.stages[plan.stages.length - 1];
  const done = plan.goal.kind !== 'emergency' && plan.stages.length > 0 && plan.stages.every((stage) => stage.state === 'paid');
  const statusLabel = done ? 'Done' : plan.status === 'funded' ? 'Funded' : plan.status === 'on_track' ? 'On track' : 'Behind';
  const paidDays = plan.goal.stages.map((stage) => stage.paidOn).filter((day): day is string => !!day).sort();
  const othersMinor = plan.links.filter((link) => link.owner !== undefined && link.owner !== me).reduce((total, link) => total + (link.goalMinor ?? 0), 0);
  const ownMinor = plan.currentMinor - othersMinor;
  // This member's part in the base money: their own figure at the plan's rate, exact, not a share of a rounded whole (M4).
  const ownBaseMinor =
    othersMinor === 0 || plan.currentBaseMinor === null
      ? plan.currentBaseMinor
      : plan.rateToBase === null
        ? null
        : baseCurrency === undefined || baseCurrency === plan.currency
          ? ownMinor
          : convertMinor(ownMinor, plan.currency, baseCurrency, plan.rateToBase);
  const missingLines = plan.links
    .filter((link) => link.shortMinor > 0 && link.owner === undefined && (link.shortGoalMinor ?? 0) > 0)
    .map((link) => ({ accountId: link.accountId, accountName: link.name, missingMinor: link.shortGoalMinor ?? 0 }));
  return {
    goalId: plan.goalId,
    name: plan.goal.name,
    kind: plan.goal.kind,
    kindLabel: GOAL_KIND_LABELS[plan.goal.kind],
    dueLabel: last ? monthYear(last.dueOn) : '—',
    monthsLeft: plan.goal.kind === 'emergency' || done || unpaid.length === 0 ? null : unpaid[unpaid.length - 1]!.months,
    coverLabel: plan.goal.kind === 'emergency' ? coverOf(plan) : null,
    currency: plan.currency,
    currentMinor: plan.currentMinor,
    currentBaseMinor: plan.currentBaseMinor,
    ownMinor,
    othersMinor,
    ownBaseMinor,
    targetMinor: plan.allTargetMinor,
    paidMinor: plan.paidMinor,
    // Paid payments count as progress, so the bar only moves forward when one is marked.
    progressPercent: plan.allTargetMinor > 0 ? Math.max(0, Math.min(100, ((plan.paidMinor + plan.currentMinor) / plan.allTargetMinor) * 100)) : 0,
    statusLabel,
    statusTone: done || plan.status !== 'behind' ? 'good' : 'warn',
    neededMonthlyMinor: plan.requiredMonthlyMinor,
    plannedMonthlyMinor: plan.plannedMonthlyMinor,
    differenceMinor: plan.plannedMonthlyMinor - plan.requiredMonthlyMinor,
    stageLines: plan.stages.map((stage) => ({
      stageId: stage.stageId,
      name: stage.name,
      when: monthYear(stage.dueOn),
      todayMinor: stage.todayMinor,
      targetMinor: stage.targetMinor,
      stateLabel: STAGE_STATE_LABELS[stage.state],
      state: stage.state,
    })),
    riskWarning: plan.riskWarning,
    done,
    doneOn: done ? (paidDays.at(-1) ?? null) : null,
    shortLines: plan.links.filter((link) => link.shortMinor > 0 && link.owner === undefined).map((link) => ({ accountName: link.name, shortMinor: link.shortMinor, currency: link.currency })),
    missingLines,
    missingMinor: missingLines.reduce((total, line) => total + line.missingMinor, 0),
  };
}

/**
 * How full each stage's bar is, in the stages' order: a paid or covered stage is full, a later one empty, and the one
 * being saved for holds what is left once the covered stages ahead of it have taken their targets. An approximation
 * — the plan carries money forward with its return — that never claims more than the goal holds.
 */
export function stageShares(card: Pick<GoalCard, 'currentMinor' | 'stageLines'>): number[] {
  let left = card.currentMinor;
  return card.stageLines.map((line) => {
    if (line.state === 'paid') return 1;
    if (line.state === 'later') return 0;
    if (line.state === 'covered') {
      left -= line.targetMinor;
      return 1;
    }
    return line.targetMinor > 0 ? Math.max(0, Math.min(1, left / line.targetMinor)) : 0;
  });
}

export interface GoalTemplate {
  kind: GoalKind;
  label: string;
  growthBps: number;
  returnBps: number;
  /** Every template opens with one stage; you add the rest, because schemes differ. */
  stage: { name: string; targetMinor: number | null; targetMonths: number | null; monthsAway: number };
  hint: string;
}

/** The return a goal opens with: the horizon band for when it is needed, except the two that have figures of their own. */
export function prefilledReturnBps(kind: GoalKind, dueOn: string, today: string): number {
  if (kind === 'emergency') return EMERGENCY_RETURN_BPS;
  if (kind === 'retirement') return RETIREMENT_RETURN_BPS;
  return assumedReturnBps(monthsUntil(today, dueOn));
}

const bandReturn = (monthsAway: number) => assumedReturnBps(monthsAway);

export const GOAL_TEMPLATES: GoalTemplate[] = [
  {
    kind: 'emergency',
    label: 'Emergency fund',
    growthBps: 0,
    returnBps: EMERGENCY_RETURN_BPS,
    stage: { name: 'Emergency fund', targetMinor: null, targetMonths: 6, monthsAway: 24 },
    hint: 'Months of spending, with loan principal added, kept in savings or a deposit.',
  },
  {
    kind: 'hajj',
    label: 'Hajj or umrah',
    growthBps: 500,
    returnBps: bandReturn(12),
    stage: { name: 'First payment', targetMinor: null, targetMonths: null, monthsAway: 12 },
    hint: 'Put in the first payment the scheme asks for, at the price it costs today, then add a stage for each payment that follows.',
  },
  {
    kind: 'education',
    label: 'Education',
    growthBps: 1000,
    returnBps: bandReturn(120),
    stage: { name: 'First year', targetMinor: null, targetMonths: null, monthsAway: 120 },
    hint: 'Education costs rise faster than everything else, so the growth starts at 10% a year. The return follows how far away it is.',
  },
  {
    kind: 'retirement',
    label: 'Retirement',
    growthBps: DEFAULT_INFLATION_BPS,
    returnBps: RETIREMENT_RETURN_BPS,
    stage: { name: 'Retirement fund', targetMinor: null, targetMonths: null, monthsAway: 240 },
    hint: 'Pension savings already held, from work or otherwise, are not counted yet; add them as other assets to include them.',
  },
  { kind: 'home', label: 'Home down payment', growthBps: 700, returnBps: bandReturn(36), stage: { name: 'Down payment', targetMinor: null, targetMonths: null, monthsAway: 36 }, hint: 'Property prices move with the area, so check the growth directly.' },
  { kind: 'wedding', label: 'Wedding', growthBps: 500, returnBps: bandReturn(24), stage: { name: 'Wedding', targetMinor: null, targetMonths: null, monthsAway: 24 }, hint: 'Add stages for the venue deposit and the balance if paid in steps.' },
  { kind: 'vehicle', label: 'Vehicle', growthBps: 300, returnBps: bandReturn(36), stage: { name: 'Vehicle', targetMinor: null, targetMonths: null, monthsAway: 36 }, hint: 'A down payment and the loan go on Debts; this is for paying cash.' },
  { kind: 'holiday', label: 'Holiday', growthBps: 300, returnBps: bandReturn(9), stage: { name: 'Holiday', targetMinor: null, targetMonths: null, monthsAway: 9 }, hint: 'Short goals belong in savings or a money market fund, not shares.' },
];

export function templateFor(kind: GoalKind): GoalTemplate | undefined {
  return GOAL_TEMPLATES.find((template) => template.kind === kind);
}

/** The date a template's first stage lands on, so the form opens with something sensible. */
export function templateDueOn(template: GoalTemplate, today: string): string {
  const [year, month, day] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year!, month! - 1 + template.stage.monthsAway, day!));
  return date.toISOString().slice(0, 10);
}
