import { type EssentialSplit, gradeSplit, guideLeft, isValidGuide, type NeedsPlanRow, type RatioStatus, type SpendingGuide } from '@expanses/core';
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

/** "50 / 30 / 20" on Cashflow, "50 · 30 · 20" on the health card. */
export const guideText = (guide: SpendingGuide, separator = ' / '): string => [guide.essential, guide.lifestyle, guide.debtsSavings].join(separator);

export interface SplitRowView {
  key: SplitKey;
  label: string;
  /** "52%", or null with no income to divide by. */
  percent: string | null;
  amountMinor: number;
  /** Debts & savings below nought. */
  warn: boolean;
  /**
   * Essential and Lifestyle filter the list; Debts & savings is what was not spent on either (spending marked Debts &
   * savings included), so it filters nothing.
   */
  filters: boolean;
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
  /** The bar's three widths, 0 to 100, or null with no income. */
  bar: { key: SplitKey; width: number; colour: string }[] | null;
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
export function apartRow(events: readonly SplitEvent[]): SplitApartRow | null {
  const spent = events.filter((event) => event.amountMinor > 0);
  if (spent.length === 0) return null;
  if (spent.length === 1) return { kind: 'event', eventId: spent[0]!.eventId, label: spent[0]!.name?.trim() || 'Event', amountMinor: spent[0]!.amountMinor };
  return { kind: 'events', label: `${spent.length} events`, amountMinor: spent.reduce((sum, event) => sum + event.amountMinor, 0) };
}

/** Cashflow's Income page 2. `events`: what was taken off the income first (`essentialSplitIn`'s `eventsApart`). */
export function splitView(split: EssentialSplit, guide: SpendingGuide, events: readonly SplitEvent[] = []): SplitView {
  const amounts: Record<SplitKey, number> = { essential: split.essentialMinor, lifestyle: split.lifestyleMinor, debtsSavings: split.debtsSavingsMinor };
  return {
    incomeMinor: split.incomeMinor,
    rows: SPLIT_KEYS.map((key) => ({
      key,
      label: SPLIT_LABELS[key],
      percent: split.percents ? `${split.percents[key]}%` : null,
      amountMinor: amounts[key],
      warn: key === 'debtsSavings' && split.debtsSavingsMinor < 0,
      filters: key !== 'debtsSavings',
    })),
    bar: split.bar ? SPLIT_KEYS.map((key) => ({ key, width: split.bar![key] * 100, colour: SPLIT_COLOURS[key] })) : null,
    zones: SPLIT_KEYS.map((key) => ({ key, width: guide[key], colour: zoneColour(key) })),
    apart: apartRow(events),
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
  bar: { key: SplitKey; width: number; colour: string }[] | null;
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
    bar: split?.bar ? SPLIT_KEYS.map((key) => ({ key, width: split.bar![key] * 100, colour: SPLIT_COLOURS[key] })) : null,
    marks: [guide.essential, guide.essential + guide.lifestyle],
    explanation: `Share of take-home pay over the period, by each category’s mark (unmarked counts as Essential). Debts & savings is what was not spent on Essential or Lifestyle, donations and loan interest marked so included; on track at ${guide.debtsSavings}% or more.`,
  };
}

export interface NeedsBoxRow {
  key: SplitKey;
  label: string;
  usedMinor: number;
  plannedMinor: number | null;
  warn: boolean;
  /** 0 to 100. */
  fill: number;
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
    colour: row.warn ? 'var(--mean-warn)' : SPLIT_COLOURS[row.key],
  }));
}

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
