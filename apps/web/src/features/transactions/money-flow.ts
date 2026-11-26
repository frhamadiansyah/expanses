import { currencyInfo, essentialSplit } from '@expanses/core';
import type { SplitKey } from '../essential-split/split-view';

/** A figure short enough to sit beside a bar — `12M`, `900K`, `45` — with no currency, since every bar shares one. */
export function compactMinor(amountMinor: number, currency: string): string {
  const { exponent } = currencyInfo(currency);
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(amountMinor / 10 ** exponent);
}

/** An income category (its top-level parent, as the ring folds it) and what it brought in over the period. */
export interface FlowSourceInput {
  key: string;
  name: string;
  amountMinor: number;
  /** The category a tap opens: the key itself when left out, null for a set. */
  categoryId?: string | null;
  /** Drawn first whatever its size: the salary (owner, 26 Nov 2026). */
  first?: boolean;
}

/**
 * A spending category (its top-level parent, or a category set as one) and what it cost, by the part each of its
 * categories counts under: a parent whose children carry different marks feeds more than one part.
 */
export interface FlowSpendingInput {
  key: string;
  name: string;
  parts: Partial<Record<SplitKey, number>>;
  /** The category a tap opens; null for a set, which is listed in its own card. */
  categoryId: string | null;
}

/** What events cost in the period, kept apart from the three parts as Income page 2 keeps it (`SplitApartRow`). */
export interface FlowApartInput {
  label: string;
  amountMinor: number;
}

export type FlowNodeKind = 'source' | 'income' | 'over' | 'part' | 'notSpent' | 'apart' | 'category' | 'others';

export interface FlowNode {
  /** Unique across the four columns. */
  key: string;
  name: string;
  amountMinor: number;
  kind: FlowNodeKind;
  /** The part a part bar is, or the part a category mostly counts under (its colour). */
  part?: SplitKey;
  /** A part's share of the income ("43%"); null with no income to divide by. Only parts and Not spent carry one. */
  percent?: string | null;
  /** A category's own id, for a tap. */
  categoryId?: string | null;
}

/** A band between two bars, as thick as the money it carries. */
export interface FlowLink {
  source: string;
  target: string;
  amountMinor: number;
}

export interface OverviewFlow {
  /** Income categories · Income (and what went out past it) · the parts · where the money went. */
  columns: [FlowNode[], FlowNode[], FlowNode[], FlowNode[]];
  links: FlowLink[];
  incomeMinor: number;
  /** Every category's spending, events kept apart not included. */
  spentMinor: number;
  apartMinor: number;
  notSpentMinor: number;
  /** How much more went out (spending and events) than came in, or 0. */
  overMinor: number;
}

export const PART_ORDER: readonly SplitKey[] = ['essential', 'lifestyle', 'debtsSavings'];
const PART_NAMES: Record<SplitKey, string> = { essential: 'Essential', lifestyle: 'Lifestyle', debtsSavings: 'Debts & savings' };

export const INCOME_KEY = 'income';
export const OVER_KEY = 'over';
export const NOT_SPENT_KEY = 'not-spent';
/** Not spent and the events apart reach the right-hand column too, so every column after the first adds up to the same. */
export const NOT_SPENT_END_KEY = 'not-spent:end';
export const APART_KEY = 'apart';
export const APART_END_KEY = 'apart:end';
export const OTHERS_KEY = 'others';
export const OTHER_INCOME_KEY = 'src:other-income';
export const partKey = (part: SplitKey) => `part:${part}`;
export const categoryKey = (key: string) => `cat:${key}`;
export const sourceKey = (key: string) => `src:${key}`;

export interface OverviewFlowOptions {
  /** How many spending categories stand on their own before the rest fold into Others. */
  topCategories: number;
  /** How many income categories stand on their own before the rest fold into Other income. */
  topSources?: number;
}

/** The biggest `top`, and the rest; a rest of one stands as itself rather than as a group of one. */
function keepTop<T>(items: readonly T[], top: number): { kept: T[]; rest: T[] } {
  if (items.length <= top + 1) return { kept: [...items], rest: [] };
  return { kept: items.slice(0, top), rest: items.slice(top) };
}

/**
 * The Overview page of Cashflow's card: one flow, left to right, from the income categories into Income, from Income
 * into Essential · Lifestyle · Debts & savings and what was not spent, and from those into the biggest spending
 * categories, the rest folded into Others. No money account appears anywhere: this is what the money was for, not where
 * it sat.
 *
 * The figures are the ones the rings and Income page 2 read — the same category totals over the same period — so the
 * shares here are Income page 2's, with its Debts & savings (what was not spent on Essential or Lifestyle) told apart
 * into what was spent in categories marked Debts & savings and what was not spent at all. Events the workspace keeps out
 * of Cashflow are kept apart as Income page 2 keeps them: a bar of their own beside the parts, with no share.
 *
 * When more went out than came in, the second column has a second bar under Income for the difference, so the flow
 * still adds up: Income fills the parts from the top down, and what it could not cover comes from that bar.
 */
export function overviewFlow(
  sourcesIn: readonly FlowSourceInput[],
  spendingIn: readonly FlowSpendingInput[],
  apartIn: FlowApartInput | null,
  options: OverviewFlowOptions,
): OverviewFlow {
  // Refunds larger than what was spent would be bars of negative height: a category or part below nought is left out.
  const sourcesAll = sourcesIn.filter((source) => source.amountMinor > 0).sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first)) || b.amountMinor - a.amountMinor);
  const spending = spendingIn
    .map((category) => {
      const parts: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
      for (const part of PART_ORDER) parts[part] = Math.max(0, category.parts[part] ?? 0);
      return { ...category, parts, totalMinor: parts.essential + parts.lifestyle + parts.debtsSavings };
    })
    .filter((category) => category.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor);
  const apartMinor = Math.max(0, apartIn?.amountMinor ?? 0);

  const incomeMinor = sourcesAll.reduce((sum, source) => sum + source.amountMinor, 0);
  const partTotals: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
  for (const category of spending) for (const part of PART_ORDER) partTotals[part] += category.parts[part];
  const spentMinor = partTotals.essential + partTotals.lifestyle + partTotals.debtsSavings;
  const outMinor = spentMinor + apartMinor;
  const notSpentMinor = Math.max(0, incomeMinor - outMinor);
  const overMinor = Math.max(0, outMinor - incomeMinor);

  /*
   * The shares are Income page 2's own, read by the same function: Essential and Lifestyle as it rounds them, and its
   * Debts & savings told apart into what was spent under that mark and what was left, the two adding back up to it.
   */
  const split = essentialSplit({
    incomeMinor,
    spending: [
      { accountId: 'e', amountBaseMinor: partTotals.essential },
      { accountId: 'l', amountBaseMinor: partTotals.lifestyle },
      { accountId: 'd', amountBaseMinor: partTotals.debtsSavings },
    ],
    needs: { e: 'essential', l: 'lifestyle', d: 'debts_savings' },
    apartMinor,
  });
  const percents = split.percents;
  const ofBase = (minor: number) => Math.round((minor / split.baseMinor) * 100);
  const debtsSpentPercent = percents ? (notSpentMinor > 0 ? Math.min(percents.debtsSavings, ofBase(partTotals.debtsSavings)) : ofBase(partTotals.debtsSavings)) : null;
  // Spent more than earned: the parts are shares of what was spent (events apart left out), adding up to 100%, never
  // more; the overspend is told by the "More than earned" bar and the line under the flow (owner, 26 Nov 2026).
  const overspent = overMinor > 0 && spentMinor > 0;
  const percentOf: Record<SplitKey, number | null> = overspent
    ? sharesOfSpent(partTotals, spentMinor)
    : {
        essential: percents?.essential ?? null,
        lifestyle: percents?.lifestyle ?? null,
        debtsSavings: debtsSpentPercent,
      };
  const notSpentPercent = percents && debtsSpentPercent !== null ? percents.debtsSavings - debtsSpentPercent : null;
  const shown = (value: number | null) => (value === null ? null : `${value}%`);

  // Left: the income categories.
  const { kept: sourcesKept, rest: sourcesRest } = keepTop(sourcesAll, options.topSources ?? 4);
  const sources: FlowNode[] = sourcesKept.map((source) => ({ key: sourceKey(source.key), name: source.name, amountMinor: source.amountMinor, kind: 'source', categoryId: source.categoryId === undefined ? source.key : source.categoryId }));
  const otherIncome = sourcesRest.reduce((sum, source) => sum + source.amountMinor, 0);
  if (otherIncome > 0) sources.push({ key: OTHER_INCOME_KEY, name: 'Other income', amountMinor: otherIncome, kind: 'source', categoryId: null });

  // Second: Income, and under it what went out past it.
  const middle: FlowNode[] = [];
  if (incomeMinor > 0) middle.push({ key: INCOME_KEY, name: 'Income', amountMinor: incomeMinor, kind: 'income' });
  if (overMinor > 0) middle.push({ key: OVER_KEY, name: 'More than earned', amountMinor: overMinor, kind: 'over' });

  // Third: the parts, then what was not spent, then the events apart.
  const parts: FlowNode[] = PART_ORDER.filter((part) => partTotals[part] > 0).map((part) => ({
    key: partKey(part),
    name: PART_NAMES[part],
    amountMinor: partTotals[part],
    kind: 'part',
    part,
    percent: shown(percentOf[part]),
  }));
  if (notSpentMinor > 0) parts.push({ key: NOT_SPENT_KEY, name: 'Not spent', amountMinor: notSpentMinor, kind: 'notSpent', percent: shown(notSpentPercent) });
  if (apartMinor > 0) parts.push({ key: APART_KEY, name: apartIn?.label ?? 'Events', amountMinor: apartMinor, kind: 'apart' });

  // Right: the biggest categories, each beside the part it mostly counts under, then Others, Not spent and the events.
  const { kept, rest } = keepTop(spending, options.topCategories);
  const mainPart = (category: (typeof spending)[number]) => PART_ORDER.reduce((best, part) => (category.parts[part] > category.parts[best] ? part : best), 'essential' as SplitKey);
  const ordered = [...kept].sort((a, b) => PART_ORDER.indexOf(mainPart(a)) - PART_ORDER.indexOf(mainPart(b)) || b.totalMinor - a.totalMinor);
  const targets: FlowNode[] = ordered.map((category) => ({
    key: categoryKey(category.key),
    name: category.name,
    amountMinor: category.totalMinor,
    kind: 'category',
    part: mainPart(category),
    categoryId: category.categoryId,
  }));
  const othersParts: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
  for (const category of rest) for (const part of PART_ORDER) othersParts[part] += category.parts[part];
  const othersMinor = othersParts.essential + othersParts.lifestyle + othersParts.debtsSavings;
  if (othersMinor > 0) targets.push({ key: OTHERS_KEY, name: 'Others', amountMinor: othersMinor, kind: 'others' });
  if (notSpentMinor > 0) targets.push({ key: NOT_SPENT_END_KEY, name: 'Not spent', amountMinor: notSpentMinor, kind: 'notSpent' });
  if (apartMinor > 0) targets.push({ key: APART_END_KEY, name: apartIn?.label ?? 'Events', amountMinor: apartMinor, kind: 'apart' });

  const links: FlowLink[] = [];
  for (const source of sources) links.push({ source: source.key, target: INCOME_KEY, amountMinor: source.amountMinor });

  // Income fills the parts from the top down; what it could not cover comes from the bar under it.
  const givers = middle.map((node) => ({ key: node.key, left: node.amountMinor }));
  let giver = 0;
  for (const part of parts) {
    let need = part.amountMinor;
    while (need > 0 && giver < givers.length) {
      const from = givers[giver]!;
      const take = Math.min(need, from.left);
      if (take > 0) links.push({ source: from.key, target: part.key, amountMinor: take });
      from.left -= take;
      need -= take;
      if (from.left <= 0) giver += 1;
    }
  }

  for (const part of PART_ORDER) {
    for (const category of ordered) if (category.parts[part] > 0) links.push({ source: partKey(part), target: categoryKey(category.key), amountMinor: category.parts[part] });
    if (othersParts[part] > 0) links.push({ source: partKey(part), target: OTHERS_KEY, amountMinor: othersParts[part] });
  }
  if (notSpentMinor > 0) links.push({ source: NOT_SPENT_KEY, target: NOT_SPENT_END_KEY, amountMinor: notSpentMinor });
  if (apartMinor > 0) links.push({ source: APART_KEY, target: APART_END_KEY, amountMinor: apartMinor });

  return { columns: [sources, middle, parts, targets], links, incomeMinor, spentMinor, apartMinor, notSpentMinor, overMinor };
}

/** Nothing came in and nothing went out: no flow to draw. */
export const isEmptyFlow = (flow: OverviewFlow) => flow.incomeMinor === 0 && flow.spentMinor === 0 && flow.apartMinor === 0;

/** Each part's whole-number share of what was spent, the largest remainders rounded up so the three add up to 100. */
function sharesOfSpent(totals: Record<SplitKey, number>, spentMinor: number): Record<SplitKey, number> {
  const raw = PART_ORDER.map((part) => ({ part, exact: (totals[part] / spentMinor) * 100 }));
  const floors = raw.map((entry) => ({ ...entry, whole: Math.floor(entry.exact) }));
  let left = 100 - floors.reduce((sum, entry) => sum + entry.whole, 0);
  for (const entry of [...floors].sort((a, b) => b.exact - b.whole - (a.exact - a.whole))) {
    if (left <= 0) break;
    if (totals[entry.part] <= 0) continue;
    entry.whole += 1;
    left -= 1;
  }
  return Object.fromEntries(floors.map((entry) => [entry.part, entry.whole])) as Record<SplitKey, number>;
}
