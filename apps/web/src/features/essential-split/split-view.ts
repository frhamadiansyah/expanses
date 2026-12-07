import { type EssentialSplit, gradeSplit, guideLeft, isoDate, isValidGuide, type NeedsPlanRow, type RatioStatus, type SpendingGuide } from '@expanses/core';
import { overShareOf } from '../budget/over-bar';
import { STATUS_LABELS } from '../networth/health-cards';

export type SplitKey = 'essential' | 'lifestyle' | 'debtsSavings';
export const SPLIT_KEYS: readonly SplitKey[] = ['essential', 'lifestyle', 'debtsSavings'];

export const SPLIT_LABELS: Record<SplitKey, string> = { essential: 'Essential', lifestyle: 'Lifestyle', debtsSavings: 'Debts & savings' };
/**
 * One colour per part wherever the three are drawn — the money flow's own three, in the chosen palette (owner, 28 Nov
 * 2026), so the Budget box, Cashflow's Income page 2 and Health say Essential in the flow's colour.
 */
export const SPLIT_COLOURS: Record<SplitKey, string> = { essential: 'var(--chart-essential)', lifestyle: 'var(--chart-lifestyle)', debtsSavings: 'var(--chart-debts)' };
export const SPLIT_TITLE = 'Essential · Lifestyle · Debts & savings';
/** What was not spent: the money flow's grey, beside the three parts wherever they are drawn (owner, 1 Dec 2026, D1). */
export const NOT_SPENT_COLOUR = 'var(--flow-not-spent)';

/**
 * The minus row's name when money of earlier months was put away (owner, 7 Dec 2026, mockup 2026-12-07-shares-earlier-
 * money.html): what was spent fitted inside the month's pay, but Debts & savings — put away — took more than was left. The
 * money flow's grey Rollover source is the same money (put away past what the period left).
 */
// "Rollover", the money flow's own word for the same money (owner, 7 Dec 2026).
export const FROM_EARLIER_LABEL = 'Rollover';

/**
 * One plain rule for the name (owner, 1 Dec 2026): "Not spent yet" while the period is still running — today inside it —
 * and "Not spent" for a period that has ended (or not begun).
 */
export const notSpentName = (range: { from: string; to: string }, today: string = isoDate()): string => (range.from <= today && today <= range.to ? 'Not spent yet' : 'Not spent');

/** "50 / 30 / 20" on Cashflow, "50 · 30 · 20" on the health card. */
export const guideText = (guide: SpendingGuide, separator = ' / '): string => [guide.essential, guide.lifestyle, guide.debtsSavings].join(separator);

export interface SplitRowView {
  key: SplitKey | 'notSpent';
  label: string;
  colour: string;
  /** "52%", or null with no income to divide by. */
  percent: string | null;
  amountMinor: number;
  /**
   * Essential and Lifestyle filter the list; Debts & savings is spending marked so and money put away (moves, reserves,
   * buys that are no one's spending), and Not spent yet no spending at all, so neither filters.
   */
  filters: boolean;
  /** Drawn in grey (ink-3), its label and figure: "From earlier months", a minus that is no overspending. */
  muted?: boolean;
}

/** An event's spending in the period, as `eventTotalsIn` reads it. */
export interface SplitEvent {
  eventId: string;
  name: string | null;
  amountMinor: number;
}

/**
 * The row under the three parts for what events cost in the period, taken off the income before the three share it:
 * one event by its name, opening its page; two or more as one row, opening the events list. Not drawn in the bar.
 */
export type SplitApartRow = { kind: 'event'; eventId: string; label: string; amountMinor: number } | { kind: 'events'; label: string; amountMinor: number };

export interface SplitView {
  incomeMinor: number;
  rows: SplitRowView[];
  /** The bar's widths, 0 to 100 — the three parts, then Not spent yet in grey — or null with no income. */
  bar: { key: SplitKey | 'notSpent'; width: number; colour: string }[] | null;
  /** The guide drawn as the bar's background: three pale zones, each as wide as its share of the guide, 0 to 100. */
  zones: { key: SplitKey; width: number; colour: string }[];
  /** The events taken off first, or null when none spent in the period. */
  apart: SplitApartRow | null;
  /** What was spent past the income, or 0. */
  overspentMinor: number;
  guide: string;
}

/** A part's colour, faint: the guide's zone behind the bar. Mixed into the card's own surface, so it reads in dark mode too. */
export const zoneColour = (key: SplitKey): string => `color-mix(in srgb, ${SPLIT_COLOURS[key]} 18%, var(--ph-surface))`;

/** The events taken off first, as one row: Cashflow's Income page 2 and the Budget box. */
export function apartRow(events: readonly SplitEvent[], netMinor: number = Math.max(0, events.reduce((sum, event) => sum + event.amountMinor, 0))): SplitApartRow | null {
  /*
   * Events net (owner re-review, 1 Dec 2026): a refund lowers what the trips cost, so the row is the split's own
   * `apartMinor` — the events' total, never below nought. Events at nought or below are not named; those that spent are,
   * their figures drawn down together in proportion to that net total.
   */
  const spent = events.filter((event) => event.amountMinor > 0);
  if (spent.length === 0 || netMinor <= 0) return null;
  if (spent.length === 1) return { kind: 'event', eventId: spent[0]!.eventId, label: spent[0]!.name?.trim() || 'Event', amountMinor: netMinor };
  return { kind: 'events', label: `${spent.length} events`, amountMinor: netMinor };
}

/** The bar's parts: the three, then what is not spent yet in grey (owner, 1 Dec 2026, D1). */
function barOf(split: EssentialSplit): SplitView['bar'] {
  if (!split.bar) return null;
  return [...SPLIT_KEYS.map((key) => ({ key, width: split.bar![key] * 100, colour: SPLIT_COLOURS[key] })), { key: 'notSpent' as const, width: split.bar.notSpent * 100, colour: NOT_SPENT_COLOUR }];
}

/**
 * Cashflow's Income page 2. `events`: what was taken off the income first (`essentialSplitIn`'s `eventsApart`).
 * `notSpentLabel`: the fourth row's name, `notSpentName` of the period. That row is there whenever it is not nought.
 */
export function splitView(split: EssentialSplit, guide: SpendingGuide, events: readonly SplitEvent[] = [], notSpentLabel = 'Not spent yet'): SplitView {
  const amounts: Record<SplitKey, number> = { essential: split.essentialMinor, lifestyle: split.lifestyleMinor, debtsSavings: split.debtsSavingsMinor };
  const rows: SplitRowView[] = SPLIT_KEYS.map((key) => ({
    key,
    label: SPLIT_LABELS[key],
    colour: SPLIT_COLOURS[key],
    percent: split.percents ? `${split.percents[key]}%` : null,
    amountMinor: amounts[key],
    filters: key !== 'debtsSavings',
  }));
  // Not spent yet whenever it is not nought (owner review, 1 Dec 2026): below nought too — more went out than came in, or
  // money of earlier months was put away — with no share of the income then, as on the Budget box. Below nought only for
  // what was put away (owner, 7 Dec 2026) — Essential, Lifestyle and what Debts & savings spent fit inside the pay, put
  // away left out — the minus is named for where the money came from, in grey. Real overspending keeps its own name,
  // cashback under a Debts & savings mark netting the spending down included (money back is not less spent).
  if (split.notSpentMinor !== 0) {
    const percent = split.percents && split.notSpentMinor > 0 ? `${split.percents.notSpent}%` : null;
    const earlier = split.notSpentMinor < 0 && split.notSpentMinor + split.putAwayMinor >= 0;
    rows.push({
      key: 'notSpent',
      label: earlier ? FROM_EARLIER_LABEL : notSpentLabel,
      colour: NOT_SPENT_COLOUR,
      percent,
      amountMinor: split.notSpentMinor,
      filters: false,
      ...(earlier ? { muted: true } : {}),
    });
  }
  return {
    incomeMinor: split.incomeMinor,
    rows,
    bar: barOf(split),
    zones: SPLIT_KEYS.map((key) => ({ key, width: guide[key], colour: zoneColour(key) })),
    apart: apartRow(events, split.apartMinor),
    overspentMinor: split.overspentMinor,
    guide: guideText(guide),
  };
}

export interface SplitCardView {
  name: string;
  value: string;
  status: RatioStatus;
  statusLabel: string;
  benchmark: string;
  bar: { key: SplitKey | 'notSpent'; width: number; colour: string }[] | null;
  marks: [number, number];
  explanation: string;
}

/** The Financial health card, in the same parts as every other card there. */
export function splitCard(split: EssentialSplit | undefined, guide: SpendingGuide): SplitCardView {
  const status = split ? gradeSplit(split, guide) : 'unknown';
  const percents = split?.percents ?? null;
  return {
    name: SPLIT_TITLE,
    value: percents ? guideText({ essential: percents.essential, lifestyle: percents.lifestyle, debtsSavings: percents.debtsSavings }, ' · ') : '—',
    status,
    statusLabel: STATUS_LABELS[status],
    benchmark: guideText(guide, ' · '),
    bar: split ? barOf(split) : null,
    marks: [guide.essential, guide.essential + guide.lifestyle],
    explanation: `Share of take-home pay over the period, by each category’s mark (unmarked counts as Essential). Debts & savings is what was put away or paid on debts, as on the money flow; grey is not spent yet. On track at ${guide.debtsSavings}% or more.`,
  };
}

export interface NeedsBoxRow {
  key: SplitKey;
  label: string;
  usedMinor: number;
  plannedMinor: number | null;
  /** Past its plan: the figure in plain ink, the bar's part over darker and striped (owner, 1 Dec 2026, O1). */
  warn: boolean;
  /** 0 to 100. */
  fill: number;
  /** Used ÷ planned once past its plan, for the bar's limit tick (infinite past a plan of nought: no tick); null otherwise. */
  overShare: number | null;
  /** The part's own colour, fine or over: no orange, no new colour (O1). */
  colour: string;
}

/** The Budget box's three rows. */
export function needsBoxRows(rows: readonly NeedsPlanRow[]): NeedsBoxRow[] {
  return rows.map((row) => ({
    key: row.key,
    label: SPLIT_LABELS[row.key],
    usedMinor: row.usedMinor,
    plannedMinor: row.plannedMinor,
    warn: row.warn,
    fill: row.fill * 100,
    overShare: row.warn && row.plannedMinor !== null ? overShareOf(row.usedMinor, row.plannedMinor) : null,
    colour: SPLIT_COLOURS[row.key],
  }));
}

/** A figure that may go below nought, with a real minus ("−Rp 1.800.000"), never a hyphen. */
export const signedMoney = (minor: number, format: (minor: number) => string): string => (minor < 0 ? `−${format(-minor)}` : format(minor));

export type GuideDraft = Record<SplitKey, string>;

export const draftOf = (guide: SpendingGuide): GuideDraft => ({ essential: String(guide.essential), lifestyle: String(guide.lifestyle), debtsSavings: String(guide.debtsSavings) });

/** What the Guide sheet's three boxes come to: the guide to save, or why it cannot be saved yet. */
export function readDraft(draft: GuideDraft): { guide: SpendingGuide | null; footer: string } {
  const parse = (text: string) => (/^\s*\d{1,3}\s*$/.test(text) ? Number(text) : Number.NaN);
  const guide = { essential: parse(draft.essential), lifestyle: parse(draft.lifestyle), debtsSavings: parse(draft.debtsSavings) };
  if (SPLIT_KEYS.some((key) => Number.isNaN(guide[key]))) return { guide: null, footer: 'Whole percents only, from 0 to 100.' };
  const left = guideLeft(guide);
  if (left > 0) return { guide: null, footer: `${left}% left to place.` };
  if (left < 0) return { guide: null, footer: `${-left}% over 100.` };
  return isValidGuide(guide) ? { guide, footer: 'Adds up to 100%.' } : { guide: null, footer: 'Whole percents only, from 0 to 100.' };
}
