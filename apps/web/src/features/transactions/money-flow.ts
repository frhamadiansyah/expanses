import { currencyInfo, type EssentialSplit, essentialSplit } from '@expanses/core';
import type { SplitKey } from '../essential-split/split-view';
import type { TreeColumnNode } from './tree-sankey';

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
  /**
   * Where it stands among the sources whatever its size, lowest first: its place in the category list, as Settings ›
   * Categories orders it (owner's B4, 1 Dec 2026). Left out (a set), a source follows those, biggest first.
   */
  rank?: number;
  /** Its top-level category's built-in key (`income.salary`), which tells its type; null or left out for one of the owner's own. */
  systemKey?: string | null;
}

/**
 * What kind of income a source is (owner, 30 Nov 2026, mockup P1): earned by work, passive (what money earns), or
 * anything else — cashback, gifts, other income, an owner-made category.
 */
export type IncomeType = 'earned' | 'passive' | 'other';
export const INCOME_TYPE_ORDER: readonly IncomeType[] = ['earned', 'passive', 'other'];
const INCOME_TYPE_NAMES: Record<IncomeType, string> = { earned: 'Earned', passive: 'Passive', other: 'Other' };
// Profit payout (buying for others and keeping the margin) is earned; Personal sales (own things sold) is other.
const EARNED_KEYS: ReadonlySet<string> = new Set(['income.salary', 'income.bonus', 'income.freelance', 'income.affiliate', 'income.side_business', 'income.profit_payout']);
const PASSIVE_KEYS: ReadonlySet<string> = new Set(['income.investment', 'income.realized_gains']);

/** An income category's type, by its top-level category's built-in key. */
export function incomeTypeOf(systemKey: string | null | undefined): IncomeType {
  if (systemKey && EARNED_KEYS.has(systemKey)) return 'earned';
  if (systemKey && PASSIVE_KEYS.has(systemKey)) return 'passive';
  return 'other';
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

/**
 * What was not spent but put away in the period, beside the categories (owner, 28 Nov 2026, mockup c): read by
 * `savedAndInvestedIn` in packages/db, over the same period and workspace, in the same currency.
 */
export interface FlowPutAwayInput {
  /** Moved into savings accounts and time deposits, net, plus reserved for goals and sinking funds, net. */
  savingsMinor: number;
  /** Bought (bonds, shares, funds, gold…) less sold. */
  investmentsMinor: number;
}

export type FlowNodeKind = 'source' | 'over' | 'rollover' | 'type' | 'part' | 'apart' | 'category' | 'others' | 'savings' | 'investments' | 'notSpent';

export interface FlowNode {
  /** Unique across the four columns. */
  key: string;
  name: string;
  amountMinor: number;
  kind: FlowNodeKind;
  /** The part a part bar is, or the part a category mostly counts under. */
  part?: SplitKey;
  /**
   * A part's share of the income ("43%"), or Not spent's; null with no income to divide by. Read out by its bar's
   * accessible name only: the chart itself shows names and nothing else (owner, 26 Nov 2026).
   */
  percent?: string | null;
  /** A category's own id, for a tap. */
  categoryId?: string | null;
  /** The type a type bar is. */
  incomeType?: IncomeType;
}

/** A band between two bars, as thick as the money it carries. */
export interface FlowLink {
  source: string;
  target: string;
  amountMinor: number;
}

export interface OverviewFlow {
  /**
   * Where the money came from (the income categories, then what went out past them) · the kind of income it was
   * (Earned · Passive · Other) · the parts it went to (and the events kept apart) · where it ended (the biggest
   * categories, the events, and what was not spent).
   */
  columns: [FlowNode[], FlowNode[], FlowNode[], FlowNode[]];
  /**
   * The bands, in the order they are laid down each side of a bar: a source fills the parts top down before the next
   * source starts, and a part feeds its categories top down.
   */
  links: FlowLink[];
  /**
   * What the sources and the parts each add up to: the income, or what went out when more went out than came in, and
   * Rollover. The types are this less Overspent and Rollover, whose bands pass beside them straight into the parts; the
   * categories on the right are this less the events, which end in the parts' column; Not spent ends on the right (B3).
   */
  totalMinor: number;
  incomeMinor: number;
  /** Every category's spending, events kept apart not included. */
  spentMinor: number;
  apartMinor: number;
  notSpentMinor: number;
  /** How much more went out (spending and events) than came in, or 0. */
  overMinor: number;
  savingsMinor: number;
  investmentsMinor: number;
  /** What of Savings and Investments this period's income did not cover — money from earlier periods — or 0. */
  rolloverMinor: number;
}

export const PART_ORDER: readonly SplitKey[] = ['essential', 'lifestyle', 'debtsSavings'];
const PART_NAMES: Record<SplitKey, string> = { essential: 'Essential', lifestyle: 'Lifestyle', debtsSavings: 'Debts & savings' };

/** What went out past the income: a source of its own, under the income categories. */
export const OVER_KEY = 'over';
/** Savings and Investments put away with money from earlier periods: the last source, into Debts & savings only. */
export const ROLLOVER_KEY = 'rollover';
export const SAVINGS_KEY = 'savings';
export const INVESTMENTS_KEY = 'investments';
/** What was not spent: fed from the types, past the parts, to a bar at the foot of the right-hand column (owner, 1 Dec 2026, B3). */
export const NOT_SPENT_KEY = 'not-spent';
/** What events kept apart cost: one bar under the parts, ending there. */
export const APART_KEY = 'apart';
export const OTHERS_KEY = 'others';
export const OTHER_INCOME_KEY = 'src:other-income';
export const partKey = (part: SplitKey) => `part:${part}`;
export const categoryKey = (key: string) => `cat:${key}`;
export const sourceKey = (key: string) => `src:${key}`;
export const typeKey = (type: IncomeType) => `type:${type}`;

export interface OverviewFlowOptions {
  /** How many spending categories stand on their own before the rest fold into Others. */
  topCategories: number;
  /** How many income categories stand on their own before the rest fold into Other income. */
  topSources?: number;
  /** What was put away rather than spent; left out, everything left is Not spent. */
  putAway?: FlowPutAwayInput | null;
  /**
   * The period's Essential · Lifestyle · Debts & savings result (`essentialSplitIn`), the one every other place reads: the
   * parts, Not spent and the shares are drawn from it. `putAway` is then its Savings and Investments.
   */
  split?: EssentialSplit;
  /**
   * The foot bar's name (and so its aria-label): "Not spent yet" while the period is still running, "Not spent" once it
   * has ended (split-view `notSpentName`, owner 1 Dec 2026). Left out, "Not spent".
   */
  notSpentName?: string;
}

/** The biggest `top`, and the rest; a rest of one stands as itself rather than as a group of one. */
function keepTop<T>(items: readonly T[], top: number): { kept: T[]; rest: T[] } {
  if (items.length <= top + 1) return { kept: [...items], rest: [] };
  return { kept: items.slice(0, top), rest: items.slice(top) };
}

/**
 * The Overview page of Cashflow's card: one flow, left to right, in four columns (owner, 26 and 30 Nov 2026) — the
 * income categories in the category list's order, into Earned · Passive · Other, those into Essential · Lifestyle · Debts &
 * savings, and those into the biggest
 * spending categories, the rest folded into Others. What was not spent has no bar among the parts (owner, 1 Dec 2026, B3):
 * its band runs from the types past them, to a bar at the foot of the right-hand column. No money account appears anywhere: this is what the money was for, not
 * where it sat.
 *
 * The figures are the ones the rings and Income page 2 read — the same category totals over the same period — so the
 * shares here are Income page 2's, with its Debts & savings (what was not spent on Essential or Lifestyle) told apart
 * into what was spent in categories marked Debts & savings and what was not spent at all. Events the workspace keeps out
 * of Cashflow are kept apart as Income page 2 keeps them: a bar of their own beside the parts, with the event's name and no
 * share, ending there.
 *
 * Money in is money out, so every column is drawn to one scale. When more went out than came in, an "Overspent" bar under
 * the income categories makes up the difference: the sources fill the parts from the top down, the first source first, and what
 * they could not cover comes from it.
 *
 * What was left is told apart (owner, 28 Nov 2026, mockup c): Savings (moved into savings accounts and deposits, and
 * reserved for goals and sinking funds) and Investments (bought less sold) are fed from Debts & savings, after its
 * categories; Not spent is only what is left after them. Both are drawn whole: what the period's income could not
 * cover (put away from money of earlier periods) comes from a grey "Rollover" source under the income, into Debts &
 * savings only (owner, 28 Nov 2026). Rollover is there only when nothing is left, so it and Not spent never show together.
 */
export function overviewFlow(
  sourcesIn: readonly FlowSourceInput[],
  spendingIn: readonly FlowSpendingInput[],
  apartIn: FlowApartInput | null,
  options: OverviewFlowOptions,
): OverviewFlow {
  // Refunds larger than what was spent would be bars of negative height: a category or part below nought is left out.
  // Grouped by type, Earned first, so no band into the types crosses another; in a type, in the category list's order, then biggest first.
  const typeRank = (source: FlowSourceInput) => INCOME_TYPE_ORDER.indexOf(incomeTypeOf(source.systemKey));
  const sourcesAll = sourcesIn
    .filter((source) => source.amountMinor > 0)
    .sort((a, b) => typeRank(a) - typeRank(b) || (a.rank ?? 99) - (b.rank ?? 99) || b.amountMinor - a.amountMinor);
  const apartGiven = Math.max(0, apartIn?.amountMinor ?? 0);
  const apartName = apartIn?.label ?? 'Events';
  const incomeMinor = sourcesAll.reduce((sum, source) => sum + source.amountMinor, 0);
  // Savings and Investments whole; what the period left could not cover rolls over from earlier periods.
  const investmentsMinor = Math.max(0, options.putAway?.investmentsMinor ?? 0);
  const savingsMinor = Math.max(0, options.putAway?.savingsMinor ?? 0);
  const putAwayMinor = savingsMinor + investmentsMinor;

  // Each category's parts as drawn: a bar cannot be below nought.
  const spending = spendingIn.map((category) => {
    const parts: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
    for (const part of PART_ORDER) parts[part] = Math.max(0, category.parts[part] ?? 0);
    return { ...category, parts, totalMinor: 0 };
  });
  const drawn: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
  for (const category of spending) for (const part of PART_ORDER) drawn[part] += category.parts[part];

  /*
   * The one Essential · Lifestyle · Debts & savings reading (owner review, 1 Dec 2026): Cashflow hands the flow the very
   * result Income page 2, the Budget box and Financial health read (`essentialSplitIn`), so the parts, Not spent and every
   * share are that result's. Without one, it is read here from the categories by the same function.
   */
  const split =
    options.split ??
    essentialSplit({
      incomeMinor,
      spending: [
        { accountId: 'e', amountBaseMinor: drawn.essential },
        { accountId: 'l', amountBaseMinor: drawn.lifestyle },
        { accountId: 'd', amountBaseMinor: drawn.debtsSavings },
      ],
      needs: { e: 'essential', l: 'lifestyle', d: 'debts_savings' },
      apartMinor: apartGiven,
      putAwayMinor,
    });
  // The events' bar is the split's own net total (owner re-review, 1 Dec 2026): a refund lowers the trips.
  const apartMinor = split.apartMinor;
  // What each part spent as the split counts it: a refund or cashback nets inside its part, so a 500.000 instalment and
  // 75.000 cashback are 425.000 of Debts & savings.
  const partTotals: Record<SplitKey, number> = {
    essential: Math.max(0, split.essentialMinor),
    lifestyle: Math.max(0, split.lifestyleMinor),
    debtsSavings: Math.max(0, split.debtsSavingsMinor - split.putAwayMinor),
  };
  /*
   * The categories carry exactly their part's figure: where refunds or cashback took a part below what its categories
   * spent, each category's share of it is drawn smaller in proportion (the biggest takes the rounding); where the split
   * counts more than the categories drawn, the rest is Others'.
   */
  const extraOthers: Record<SplitKey, number> = { essential: 0, lifestyle: 0, debtsSavings: 0 };
  for (const part of PART_ORDER) {
    const target = partTotals[part];
    const have = drawn[part];
    if (have <= target) {
      extraOthers[part] = target - have;
      continue;
    }
    let given = 0;
    let biggest: (typeof spending)[number] | null = null;
    for (const category of spending) {
      const was = category.parts[part];
      if (was <= 0) continue;
      if (!biggest || was > biggest.parts[part]) biggest = category;
      category.parts[part] = Math.floor((was * target) / have);
      given += category.parts[part];
    }
    if (biggest) biggest.parts[part] += target - given;
  }
  for (const category of spending) category.totalMinor = category.parts.essential + category.parts.lifestyle + category.parts.debtsSavings;
  const shownSpending = spending.filter((category) => category.totalMinor > 0).sort((a, b) => b.totalMinor - a.totalMinor);

  const spentMinor = partTotals.essential + partTotals.lifestyle + partTotals.debtsSavings;
  const outMinor = spentMinor + apartMinor;
  const leftMinor = Math.max(0, incomeMinor - outMinor);
  const overMinor = Math.max(0, outMinor - incomeMinor);
  const rolloverMinor = Math.max(0, putAwayMinor - leftMinor);
  const notSpentMinor = Math.max(0, leftMinor - putAwayMinor);
  // The Debts & savings bar: what was spent under that mark, and what was put away.
  const partAmounts: Record<SplitKey, number> = { ...partTotals, debtsSavings: partTotals.debtsSavings + putAwayMinor };

  const percents = split.percents;
  const ofBase = (minor: number) => Math.round((minor / split.baseMinor) * 100);
  // Spent more than earned: the parts are shares of what was spent (events apart left out), adding up to 100%, never
  // more; the overspend is told by the Overspent bar and the line under the flow (owner, 26 Nov 2026).
  const overspent = overMinor > 0 && spentMinor > 0;
  const percentOf: Record<SplitKey, number | null> = overspent
    ? sharesOfSpent(partAmounts, spentMinor + putAwayMinor)
    : {
        essential: percents?.essential ?? null,
        lifestyle: percents?.lifestyle ?? null,
        debtsSavings: percents?.debtsSavings ?? null,
      };
  const notSpentPercent = percents?.notSpent ?? null;
  const shown = (value: number | null) => (value === null ? null : `${value}%`);

  // Left: the income categories, then what went out past them.
  const { kept: sourcesKept, rest: sourcesRest } = keepTop(sourcesAll, options.topSources ?? 4);
  const sources: FlowNode[] = sourcesKept.map((source) => ({ key: sourceKey(source.key), name: source.name, amountMinor: source.amountMinor, kind: 'source', categoryId: source.categoryId === undefined ? source.key : source.categoryId }));
  const otherIncome = sourcesRest.reduce((sum, source) => sum + source.amountMinor, 0);
  if (otherIncome > 0) sources.push({ key: OTHER_INCOME_KEY, name: 'Other income', amountMinor: otherIncome, kind: 'source', categoryId: null });
  if (overMinor > 0) sources.push({ key: OVER_KEY, name: 'Overspent', amountMinor: overMinor, kind: 'over' });
  if (rolloverMinor > 0) sources.push({ key: ROLLOVER_KEY, name: 'Rollover', amountMinor: rolloverMinor, kind: 'rollover' });

  // Then the kind of income each was: a type only when some income was of it. Overspent and Rollover are not income:
  // their bands pass beside the types.
  const typeLinks: FlowLink[] = [];
  const typeTotals: Record<IncomeType, number> = { earned: 0, passive: 0, other: 0 };
  for (const source of sourcesKept) {
    const type = incomeTypeOf(source.systemKey);
    typeTotals[type] += source.amountMinor;
    typeLinks.push({ source: sourceKey(source.key), target: typeKey(type), amountMinor: source.amountMinor });
  }
  const foldedTypes: Record<IncomeType, number> = { earned: 0, passive: 0, other: 0 };
  for (const source of sourcesRest) foldedTypes[incomeTypeOf(source.systemKey)] += source.amountMinor;
  for (const type of INCOME_TYPE_ORDER) {
    if (foldedTypes[type] <= 0) continue;
    typeTotals[type] += foldedTypes[type];
    typeLinks.push({ source: OTHER_INCOME_KEY, target: typeKey(type), amountMinor: foldedTypes[type] });
  }
  const types: FlowNode[] = INCOME_TYPE_ORDER.filter((type) => typeTotals[type] > 0).map((type) => ({
    key: typeKey(type),
    name: INCOME_TYPE_NAMES[type],
    amountMinor: typeTotals[type],
    kind: 'type',
    incomeType: type,
    percent: `${Math.round((typeTotals[type] / incomeMinor) * 100)}%`,
  }));

  // Third: the parts, then the events apart.
  const parts: FlowNode[] = PART_ORDER.filter((part) => partAmounts[part] > 0).map((part) => ({
    key: partKey(part),
    name: PART_NAMES[part],
    amountMinor: partAmounts[part],
    kind: 'part',
    part,
    percent: shown(percentOf[part]),
  }));
  if (apartMinor > 0) parts.push({ key: APART_KEY, name: apartName, amountMinor: apartMinor, kind: 'apart' });
  /*
   * Not spent, as B3 has it (owner, 1 Dec 2026): no bar among the parts; its band runs from the types past them, straight
   * to a bar of its own at the foot of the right-hand column, after Savings and Investments.
   */
  const notSpent: FlowNode | null = notSpentMinor > 0 ? { key: NOT_SPENT_KEY, name: options.notSpentName ?? 'Not spent', amountMinor: notSpentMinor, kind: 'notSpent', percent: shown(notSpentPercent) } : null;

  // Right: the biggest categories, grouped by the part each mostly counts under, then Others, Savings and Investments.
  const { kept, rest } = keepTop(shownSpending, options.topCategories);
  const mainPart = (category: (typeof shownSpending)[number]) => PART_ORDER.reduce((best, part) => (category.parts[part] > category.parts[best] ? part : best), 'essential' as SplitKey);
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
  for (const part of PART_ORDER) othersParts[part] += extraOthers[part];
  const othersMinor = othersParts.essential + othersParts.lifestyle + othersParts.debtsSavings;
  if (othersMinor > 0) targets.push({ key: OTHERS_KEY, name: 'Others', amountMinor: othersMinor, kind: 'others' });
  const shareOfIncome = (minor: number) => (percents ? `${Math.min(ofBase(minor), 100)}%` : null);
  if (savingsMinor > 0) targets.push({ key: SAVINGS_KEY, name: 'Savings', amountMinor: savingsMinor, kind: 'savings', part: 'debtsSavings', percent: shareOfIncome(savingsMinor) });
  if (investmentsMinor > 0) targets.push({ key: INVESTMENTS_KEY, name: 'Investments', amountMinor: investmentsMinor, kind: 'investments', part: 'debtsSavings', percent: shareOfIncome(investmentsMinor) });
  if (notSpent) targets.push(notSpent);

  // The types fill the parts, the events and then Not spent from the top down, each type used up before the next, and
  // Overspent what they could not. Rollover feeds Debts & savings alone, after the income's own share of it.
  const links: FlowLink[] = [...typeLinks];
  const givers = [...types, ...sources.filter((node) => node.kind === 'over')].map((node) => ({ key: node.key, left: node.amountMinor }));
  let giver = 0;
  for (const taker of notSpent ? [...parts, notSpent] : parts) {
    const rolled = taker.key === partKey('debtsSavings') ? rolloverMinor : 0;
    let need = taker.amountMinor - rolled;
    while (need > 0 && giver < givers.length) {
      const from = givers[giver]!;
      const take = Math.min(need, from.left);
      if (take > 0) links.push({ source: from.key, target: taker.key, amountMinor: take });
      from.left -= take;
      need -= take;
      if (from.left <= 0) giver += 1;
    }
    if (rolled > 0) links.push({ source: ROLLOVER_KEY, target: taker.key, amountMinor: rolled });
  }

  for (const part of PART_ORDER) {
    for (const category of ordered) if (category.parts[part] > 0) links.push({ source: partKey(part), target: categoryKey(category.key), amountMinor: category.parts[part] });
    if (othersParts[part] > 0) links.push({ source: partKey(part), target: OTHERS_KEY, amountMinor: othersParts[part] });
  }
  if (savingsMinor > 0) links.push({ source: partKey('debtsSavings'), target: SAVINGS_KEY, amountMinor: savingsMinor });
  if (investmentsMinor > 0) links.push({ source: partKey('debtsSavings'), target: INVESTMENTS_KEY, amountMinor: investmentsMinor });

  return {
    columns: [sources, types, parts, targets],
    links,
    totalMinor: Math.max(incomeMinor, outMinor) + rolloverMinor,
    incomeMinor,
    spentMinor,
    apartMinor,
    notSpentMinor,
    overMinor,
    savingsMinor,
    investmentsMinor,
    rolloverMinor,
  };
}

/** A bar as laid out, or a pass: the room a band crossing a column keeps there, with no bar of its own. */
export interface FlowPlace {
  key: string;
  column: number;
  y: number;
  h: number;
  pass: boolean;
}

export interface OverviewLayout {
  /** Every bar and pass, column by column, top down. */
  nodes: FlowPlace[];
  /** Each band's way, by `source|target`: its two ends, with the passes it crosses between. */
  routes: Map<string, string[]>;
  /** The height of a unit of money: one scale for every column. */
  scale: number;
}

/**
 * The flow laid out with its outer columns filling the same height, top line to foot line, and the middle two centred
 * between them (owner, 1 Dec 2026: "i want them to be same"; "for the 2nd and 3rd bar, if it will be not as tall as the
 * 1st and 4th bar, put it in the middle"). One scale for every column, so a bar is its money times it wherever it stands;
 * the scale is the largest that lets the column needing the most room — its money and the smallest gap between each two
 * of its bars — fit the height. The sources and the right-hand column spread what they have left over evenly into the
 * gaps between their bars (at least the smallest gap each), so the first bar starts on the top line and the last ends on
 * the foot line; the right-hand column, short by the events kept apart, the same way. The types and the parts keep the
 * smallest gap and stand in the middle, as much room above as below. A column of one bar stands in the middle too.
 *
 * A band that skips a column — Overspent and Rollover past the types, Not spent past the parts — keeps a pass there, at
 * the column's foot, spaced as a bar is, so the band never crosses a bar. A pass is shared by the bands of the one bar on
 * its near side: Overspent's own, Rollover's, or Not spent's.
 */
export function layoutOverview(flow: OverviewFlow, { height, gap = 3 }: { height: number; gap?: number }): OverviewLayout {
  const columnOf = new Map<string, number>();
  flow.columns.forEach((column, c) => column.forEach((node) => columnOf.set(node.key, c)));
  const kindOf = new Map(flow.columns.flat().map((node) => [node.key, node.kind]));
  const passes: TreeColumnNode[][] = flow.columns.map(() => []);
  const passMinor = new Map<string, number>();
  const into = new Map<string, number>();
  const out = new Map<string, number>();
  const routes = new Map<string, string[]>();
  for (const link of flow.links) {
    const from = columnOf.get(link.source);
    const to = columnOf.get(link.target);
    if (from === undefined || to === undefined) continue;
    const route = [link.source];
    const anchor = kindOf.get(link.source) === 'over' || kindOf.get(link.source) === 'rollover' ? link.source : link.target;
    for (let c = from + 1; c < to; c += 1) {
      const key = `pass:${anchor}@${c}`;
      if (!passMinor.has(key)) passes[c]!.push({ id: key, minor: 0 });
      passMinor.set(key, (passMinor.get(key) ?? 0) + link.amountMinor);
      route.push(key);
    }
    route.push(link.target);
    for (let i = 1; i < route.length; i += 1) {
      out.set(route[i - 1]!, (out.get(route[i - 1]!) ?? 0) + link.amountMinor);
      into.set(route[i]!, (into.get(route[i]!) ?? 0) + link.amountMinor);
    }
    routes.set(`${link.source}|${link.target}`, route);
  }
  // A bar is as tall as the most money that meets it on either side, so its bands always fit on it.
  const columns: TreeColumnNode[][] = flow.columns.map((column, c) =>
    [...column.map((node) => ({ id: node.key, minor: node.amountMinor })), ...passes[c]!.map((pass) => ({ id: pass.id, minor: passMinor.get(pass.id)! }))].map((node) => ({
      id: node.id,
      minor: Math.max(node.minor, into.get(node.id) ?? 0, out.get(node.id) ?? 0),
    })),
  );

  // The scale the tightest column allows: its money and its smallest gaps exactly the height.
  let scale = Infinity;
  for (const column of columns) {
    const money = column.reduce((sum, node) => sum + node.minor, 0);
    if (money > 0) scale = Math.min(scale, Math.max(0, height - (column.length - 1) * gap) / money);
  }
  if (!Number.isFinite(scale)) scale = 0;

  const nodes: FlowPlace[] = [];
  const outer = (c: number) => c === 0 || c === columns.length - 1;
  columns.forEach((column, c) => {
    const drawn = column.reduce((sum, node) => sum + node.minor * scale, 0);
    // The outer columns share what their bars leave of the height evenly between them; the middle ones keep the smallest
    // gap and stand in the middle, as one bar alone does anywhere.
    const spread = column.length > 1 && outer(c) ? (height - drawn) / (column.length - 1) : gap;
    const tall = drawn + (column.length - 1) * spread;
    let y = (height - tall) / 2;
    for (const node of column) {
      const h = node.minor * scale;
      nodes.push({ key: node.id, column: c, y, h, pass: node.id.startsWith('pass:') });
      y += h + spread;
    }
  });
  return { nodes, routes, scale };
}

/** Nothing came in and nothing went out: no flow to draw. */
export const isEmptyFlow = (flow: OverviewFlow) => flow.incomeMinor === 0 && flow.spentMinor === 0 && flow.apartMinor === 0 && flow.savingsMinor === 0 && flow.investmentsMinor === 0;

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
