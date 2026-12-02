import { categoryTree, type CategoryTreeNode, formatMinor, isoDate, parsePeriod, periodLabel, stepPeriod } from '@expanses/core';
import { budgetSheetFor, businessMonth, categoryTotalsIn, firstTransactionDate } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInOpenBook } from '../../lib/queries';
import { Button, Card, Empty, Money } from '../../ui';
import { SegmentedControl } from '../../ui/native';
import { useCategoryMarkColour } from '../categories/CategoryIcon';
import { useCategorySetMembership, useCategorySets } from '../categories/set-queries';
import { type CapReading, capReadings } from './budget-progress';
import { BudgetGauge } from './BudgetGauge';
import { OTHER_COLOUR, ringSlices, shade } from './category-colours';
import { CapLine, ShareLine } from './CategoryLines';
import { Deck, type DeckHandle } from './Deck';
import { Donut, type DonutSlice } from './Donut';
import { RING_SLICES } from './ring-geometry';
import { PeriodPicker, yearsSince } from './PeriodPicker';
import { TrendBars, TrendUnder, useSpendingTrend } from './SpendingTrend';
import { mergeUnconverted, Unconverted, type UnconvertedRow } from '../workspaces/Unconverted';
import { useMonthStart, useOpenBook } from '../workspaces/queries';
import { GuideSheet } from '../essential-split/GuideSheet';
import { IncomeSplit } from '../essential-split/IncomeSplit';
import { useEssentialSplit, useResolvedNeeds, useSpendingGuide } from '../essential-split/queries';
import { notSpentName, type SplitKey, splitView } from '../essential-split/split-view';
import { ringTotalMinor } from './ring-total';
import { usePhone } from '../../app/use-phone';
import { type FlowSpendingInput, isEmptyFlow, overviewFlow } from './money-flow';
import { OverviewFlowPage } from './MoneyFlow';
import { buildBusinessFlow } from './business-flow';
import { BusinessFlowPage } from './BusinessFlow';
import { categoryRank } from '../budget/budget-tree';
import { useLeftToSpend } from '../budget/queries';

/** How many spending categories stand on their own in the Overview's flow before the rest fold into Others. */
const FLOW_TOP_ON_PHONE = 5;
const FLOW_TOP_ON_WIDE = 7;

/** What the card is showing: the Overview's money flow, or one side of the ledger. */
export type ReportKind = 'overview' | 'expense' | 'income';


/** The node for a category anywhere in the tree, so a page showing one can draw it. */
function findNode(nodes: readonly CategoryTreeNode[], id: string): CategoryTreeNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const inside = findNode(node.children, id);
    if (inside) return inside;
  }
  return undefined;
}

/** A row under the ring: the colour it was drawn in, what it was, and what it came to. */
function Row({
  node,
  colour,
  totalMinor,
  month,
  currency,
  capMinor,
  spentMinor,
  against = 'month',
  onOpen,
}: {
  node: CategoryTreeNode;
  colour: string;
  totalMinor: number;
  month: string;
  /** What the figures read in: the open workspace's own currency. */
  currency: string;
  /** What this category was budgeted this month, if anything. The bar measures the month against it. */
  capMinor?: number | null;
  /** What the cap is measured by, when it is not the whole category: only the spending its budgets cover. */
  spentMinor?: number;
  /** What the row is being read against, which is whichever chart the card is showing. */
  against?: 'month' | 'budget';
  onOpen?: () => void;
}) {
  const inside =
    against === 'budget' ? (
      <CapLine colour={colour} name={node.name} amountMinor={spentMinor ?? node.totalMinor} capMinor={capMinor} currency={currency} />
    ) : (
      <ShareLine colour={colour} name={node.name} amountMinor={node.totalMinor} wholeMinor={totalMinor} currency={currency} />
    );
  // A category with children opens into them; one without goes straight to its transactions.
  /*
   * The last row of a list hands back its own floor and its own bottom padding, so the list ends where the card's own
   * padding starts. Without it a row's bottom half sits *inside* the card's padding and the gap under the list is the
   * card's 16 px plus the row's 10 plus whatever the row's 48 px floor had left over — a strip of white two and a half
   * times the one above the month pill, which is what the eye reads as the card being unfinished.
   *
   * The content is centred in the row's own floor, so the space either side of a divider is the same: a row's floor is
   * there for a thumb, not for the name to sit at the top of.
   */
  const row = 'flex min-h-12 w-full flex-col justify-center py-2.5 text-left last:min-h-0 last:pb-0';
  return onOpen ? (
    <button type="button" onClick={onOpen} className={row} data-testid="report-row">
      {inside}
    </button>
  ) : (
    <Link to="/transactions" search={{ account: node.id, month }} className={row} data-testid="report-row">
      {inside}
    </Link>
  );
}

/** The ring, its legend and its rows — used for the month as a whole and for one category inside it. */
/**
 * The rows of Against budget: the budgeted top-level categories, most spent first as the ring orders them, then the
 * budgets that spent nothing this month. A category with no budget anywhere under it has none (owner, 27 Nov 2026).
 */
function againstBudget(ordered: readonly CategoryTreeNode[], budgeted: readonly { id: string; name: string }[], caps: Record<string, CapReading>): CategoryTreeNode[] {
  const spent = ordered.filter((node) => caps[node.id]);
  const seen = new Set(spent.map((node) => node.id));
  const idle = budgeted.filter((line) => caps[line.id] && !seen.has(line.id)).map((line) => ({ id: line.id, name: line.name, ownMinor: 0, totalMinor: 0, children: [] }));
  return [...spent, ...idle];
}

function Ring({
  nodes,
  totalMinor,
  middleLabel,
  month,
  currency,
  colourOf,
  transactions,
  caps,
  budgeted,
  showRows,
  header,
  extra = [],
  second,
  third,
  thirdLabel = 'Over time',
  under,
  page = 0,
  onPage,
  onOpen,
  onAsk,
  onFold,
  onBack,
}: {
  nodes: readonly CategoryTreeNode[];
  totalMinor: number;
  middleLabel: string;
  month: string;
  /** What the figures read in: the open workspace's own currency. */
  currency: string;
  /** How a child ring tints its slices. The month's own ring takes the palette, clashes resolved. */
  colourOf?: (node: CategoryTreeNode, index: number) => string;
  transactions: number;
  /** What each category was budgeted this month, and the spending those budgets cover, by category id. */
  caps?: Record<string, CapReading>;
  /**
   * Against budget lists budgets only (owner, 27 Nov 2026): a category with no budget anywhere under it has no row there,
   * and a budget that spent nothing this month still has one. These are the budgeted top-level categories, so the
   * ones with no spending can be drawn too; read only while `caps` is given.
   */
  budgeted?: readonly { id: string; name: string }[];
  /** Rows under the ring. The month folds them away until asked; a category always shows its own. */
  showRows?: boolean;
  /** Drawn inside the card above the ring, so the month and the kind travel with the chart. */
  header?: ReactNode;
  /** Slices with no row of their own here — a category set, listed in its own card below — so the ring still adds up. */
  extra?: readonly { key: string; label: string; totalMinor: number }[];
  /** A second chart, shown by swiping the card sideways. Given, the card grows a pair of dots. */
  second?: ReactNode;
  /** The spending over time, as the last page. Its own list replaces the categories while it is showing, folded the same way. */
  third?: ReactNode;
  /** What the last page is called, for its dot. */
  thirdLabel?: string;
  /** What is listed under the third page. */
  under?: ReactNode;
  /** Which chart is showing. The rows measure themselves against the same thing it does. */
  page?: number;
  onPage?: (page: number) => void;
  onOpen?: (node: CategoryTreeNode) => void;
  /** Unfolds the rows. Given together with onFold, the pair is how the current page's bar under the chart opens and closes the list. */
  onAsk?: () => void;
  onFold?: () => void;
  /** A category's ring: the middle is the way back to the month's. */
  onBack?: () => void;
}) {
  const onThird = third !== undefined && page === (second ? 2 : 1);
  const colourFor = useCategoryMarkColour();
  const ordered = [...nodes].sort((a, b) => b.totalMinor - a.totalMinor);
  const { shown, rest } = ringSlices(ordered.map((node) => ({ id: node.id, totalMinor: node.totalMinor })), RING_SLICES, colourFor);
  const byId = new Map(ordered.map((node) => [node.id, node]));
  const slices: DonutSlice[] = shown.map((slice, index) => ({
    key: slice.item.id,
    label: byId.get(slice.item.id)?.name ?? '',
    totalMinor: slice.totalMinor,
    colour: colourOf ? colourOf(byId.get(slice.item.id)!, index) : slice.colour,
  }));
  const colourById = new Map(slices.map((slice) => [slice.key, slice.colour]));
  const restMinor = rest.reduce((sum, item) => sum + item.totalMinor, 0);
  if (restMinor > 0) slices.push({ key: 'other', label: `${rest.length} smaller categories`, totalMinor: restMinor, colour: OTHER_COLOUR, grey: true });
  for (const slice of extra) if (slice.totalMinor > 0) slices.push({ ...slice, colour: OTHER_COLOUR, grey: true });
  /*
   * What each share is of: the slices drawn, so a category's share and its slice always agree. It is the month's total
   * except when a category holds money back of its own (Cashback & rewards into a card): that lowers the middle's
   * total but draws no slice, so Household reads 100% of the ring rather than 131% of a total it is larger than.
   */
  const sharedOf = slices.reduce((sum, slice) => sum + slice.totalMinor, 0);

  const donut = (
    <Donut
      slices={slices}
      totalMinor={sharedOf}
      middle={formatMinor(totalMinor, currency)}
      label={middleLabel}
      under={transactions > 0 ? `${transactions} transaction${transactions === 1 ? '' : 's'}` : undefined}
      onPick={onOpen ? (key) => { const node = byId.get(key); if (node) onOpen(node); } : undefined}
      onBack={onBack}
    />
  );
  /*
   * The card is a deck whether or not it has a second page to turn to.
   *
   * The budget gauge only exists for money going out over a month, and a card drawn without the deck when it is absent is
   * a card that changes height with which side of the ledger it is showing — the month's ring is the same size either
   * way, so what moved was the pager's own strip. One page keeps the furniture and offers nothing to turn to.
   */
  const pages = [donut, ...(second ? [second] : []), ...(third ? [third] : [])];
  const labels = [['Where the month went', true], ['Against budget', second !== undefined], [thirdLabel, third !== undefined]] as const;
  /*
   * The list opens from the current page's bar under the chart, never from the chart: a tap on the card while swiping
   * opened it by accident, and the chart's own taps (a slice, a bar) are readings. What each page's bar opens is that
   * page's own list; the Income split already shows its own and has none.
   */
  const whatOf = (at: number) => {
    if (at === 0) return 'categories';
    if (second !== undefined && at === 1) return 'categories against budget';
    return under ? 'comparison and biggest' : undefined;
  };
  const handle: DeckHandle | undefined =
    onAsk && onFold
      ? { open: showRows ?? false, onToggle: showRows ? onFold : onAsk, what: whatOf, testIds: { closed: 'see-categories', open: 'hide-categories' } }
      : undefined;
  const chart = (
    <Deck page={page} onPage={onPage} labels={handle || pages.length > 1 ? labels.filter(([, has]) => has).map(([label]) => label) : []} handle={handle}>
      {pages}
    </Deck>
  );

  return (
    <Card>
      {header}
      {/* No legend: the ring writes each name against its own slice, and the rows below name the rest. */}
      {chart}
      {onThird ? showRows && under : showRows && (
        <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
          {(caps ? againstBudget(ordered, budgeted ?? [], caps) : ordered).map((node, index) => (
            <Row
              key={node.id}
              node={node}
              colour={colourById.get(node.id) ?? (colourOf ? colourOf(node, index) : colourFor(node.id))}
              totalMinor={sharedOf}
              month={month}
              currency={currency}
              capMinor={caps?.[node.id]?.capMinor}
              spentMinor={caps?.[node.id]?.spentMinor}
              against={caps ? 'budget' : 'month'}
              onOpen={onOpen && node.children.length > 0 ? () => onOpen(node) : undefined}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

/**
 * Where a month's money went, by category: the list's transactions added up, except that a bill paid in another
 * month counts in the month of its bill (so August's internet paid on 3 September adds to August).
 *
 * It reads the month the page is already on, so switching between the list and this is a change of
 * view rather than a change of subject. A category with children opens into its own ring; one without
 * leads to the transactions behind it.
 */
export function SpendingReport({
  month,
  categoryId,
  kind,
  onKind,
  onPick,
  onBack,
  onMonth,
  alsoMissing = [],
  paidAccountId,
  leaveOutNotMonthly = false,
  need,
  onNeed,
  startOnSplit = false,
}: {
  month: string;
  categoryId?: string;
  /**
   * The Overview's money flow, money out or money in. The page holds it, so its list can follow it: the Overview lists
   * both sides.
   */
  kind: ReportKind;
  onKind: (kind: ReportKind) => void;
  onPick?: (id: string) => void;
  /** Leaves the category being looked at. Its ring's middle is the button; nothing else on the page moves. */
  onBack?: () => void;
  /** Given, the chart carries the month itself: the arrows step through them. */
  onMonth?: (month: string) => void;
  /** What the list below could not convert either. The chart says it once for the whole screen. */
  alsoMissing?: readonly UnconvertedRow[];
  /** The list's Paid with filter: the ring, the total and the categories read only what this account paid. */
  paidAccountId?: string;
  /**
   * Less than a year with the ⋯ menu's Not monthly on Hidden (`not-monthly.ts`): the ring, its total, the bars and the
   * income split leave out every payment of a bill that is not monthly, as the list's own totals do. The budget gauge
   * is the Budget page's and keeps them.
   */
  leaveOutNotMonthly?: boolean;
  /** Essential or Lifestyle, when the list is filtered to one from Income page 2. */
  need?: 'essential' | 'lifestyle';
  onNeed?: (need: 'essential' | 'lifestyle' | undefined) => void;
  /** Open on Income's "Where … went" page, as the Budget box asks for it (`?page=split`). Read as the chart opens. */
  startOnSplit?: boolean;
}) {
  const { database, ws } = useApp();
  const accounts = useAccounts().data ?? [];
  const colourFor = useCategoryMarkColour();
  const inOpenBook = useInOpenBook();
  const phone = usePhone();
  const overview = kind === 'overview';
  /**
   * A Business workspace's Overview is the business chart (owner, 30 Nov 2026), not the personal money flow: Expense and
   * Income are as they are everywhere. The personal flow's own readings are left unread there.
   */
  const openBook = useOpenBook();
  const businessOverview = overview && openBook?.kind === 'business';
  const personalOverview = overview && !businessOverview;
  /**
   * The side of the ledger the ring reads. The Overview reads money out here — its hidden total is the month's spending,
   * as Expense's is — and money in beside it, for the flow's left-hand column.
   */
  const side: 'expense' | 'income' = kind === 'income' ? 'income' : 'expense';
  // The categories are folded away until asked for: the list underneath is what most days are about.
  const [showAll, setShowAll] = useState(false);
  // Which chart the card is turned to. The rows follow it, so one denominator is on screen at a time. It is held by name,
  // not position: the budget page comes and goes with the side of the ledger, and the bars must not move when it does.
  // A list filtered to Essential or Lifestyle opens on the page that filtered it.
  const [pageName, setPageName] = useState<'ring' | 'budget' | 'trend'>(need || startOnSplit ? 'trend' : 'ring');
  const [guiding, setGuiding] = useState(false);
  const [picking, setPicking] = useState(false);
  // "month" is whatever period the page shows. All time is asked for as the widest possible stretch.
  const monthStart = useMonthStart();
  const period = parsePeriod(month, monthStart);
  const from = period?.from ?? '0000-01-01';
  const to = period?.to ?? '9999-12-31';
  // Budgets are monthly, so the budget page only exists when a single month is showing.
  const isMonth = period?.kind === 'month';
  const first = useQuery({ queryKey: ['first-transaction', ws.workspaceId], queryFn: () => firstTransactionDate(database, ws), enabled: picking });

  // A workspace that counts its events wants them in the chart too, so the chart and its budget never disagree
  // about what the month cost. Everywhere else an event is read on its own: a week in Singapore would otherwise
  // swallow the shape of an ordinary month.
  const eventsInCaps = openBook?.countEventsInBudget ?? false;
  // One key for both sides, so turning between Overview, Expense and Income reads what is already there.
  const totalsQuery = (which: 'expense' | 'income', enabled: boolean) => ({
    queryKey: ['category-totals', ws.workspaceId, ws.bookId ?? null, which, month, monthStart, eventsInCaps ? 'with-events' : 'without-events', paidAccountId ?? null, leaveOutNotMonthly ? 'not-monthly-out' : 'not-monthly-in'],
    enabled,
    queryFn: () => categoryTotalsIn(database, ws, which, from, to, { excludeEvents: !eventsInCaps, billMonths: true, paidAccountId, leaveOutNotMonthly }),
  });
  const totals = useQuery(totalsQuery(side, true));
  const budgets = useQuery({
    queryKey: ['budget-sheet', ws.workspaceId, ws.bookId ?? null, month],
    enabled: side === 'expense' && isMonth,
    queryFn: () => budgetSheetFor(database, ws, month),
  });
  // A workspace reads its chart in its own currency; the owner's is the answer until the first read arrives.
  const currency = totals.data?.currency ?? ws.baseCurrency;
  // Left to spend, J2 (owner, 2 Dec 2026): the Budget page's own reckoning, its month's bills still to pay taken off.
  // Null until the sheet and its bills are both in: no Against budget page before then, as before the sheet was read.
  const progress = useLeftToSpend(month, budgets, side === 'expense' && isMonth);
  // The gauge adds up the budget sheet's own figures, so it is labelled in the currency that sheet answered in.
  const gaugeCurrency = budgets.data?.currency ?? currency;
  // The budget page exists only where there is a budget to measure, and only for money going out.
  const hasBudgets = side === 'expense' && isMonth && progress !== null && progress.any;
  const pageNames: readonly ('ring' | 'budget' | 'trend')[] = hasBudgets ? ['ring', 'budget', 'trend'] : ['ring', 'trend'];
  const page = Math.max(0, pageNames.indexOf(pageName));
  const onBudgets = pageNames[page] === 'budget';
  const trend = useSpendingTrend(month, side, !eventsInCaps, leaveOutNotMonthly);
  /*
   * Income's last page is where the income went (Essential · Lifestyle · Debts & savings), not income over time: read
   * through the same totals as the two rings, over the same period and Paid with filter. Events the workspace leaves out
   * of Cashflow are taken off the income first and shown on a row of their own, so a trip is not read as money kept.
   */
  const guide = useSpendingGuide();
  // The Overview keeps events apart exactly as this page does, so it reads the same split for them.
  const split = useEssentialSplit({ from, to }, { paidAccountId, enabled: kind === 'income' || personalOverview, leaveOutNotMonthly, eventsApart: true });
  // The business chart's month, over the same period the page shows.
  const business = useQuery({
    queryKey: ['business-month', ws.workspaceId, ws.bookId ?? null, month, monthStart],
    enabled: businessOverview && !!ws.bookId,
    queryFn: () => businessMonth(database, ws, ws.bookId!, { from, to }),
  });
  // "Not spent yet" while the period runs, "Not spent" once it has ended: Income page 2's row and the flow's foot alike.
  const notSpentLabel = notSpentName({ from, to });
  const incomeSplit = split.data ? splitView(split.data.split, guide, split.data.events, notSpentLabel) : null;
  // The Overview reads its income, its Savings and Investments and its parts from that same split, so their rates count too.
  const missing = mergeUnconverted([...(totals.data?.missing ?? []), ...(personalOverview ? (split.data?.missing ?? []) : [])], alsoMissing);
  /** A category's budget, or what its children were budgeted between them, each against only the spending they cover. */
  const caps = capReadings(budgets.data?.lines ?? []);
  const membership = useCategorySetMembership().data ?? {};
  const sets = useCategorySets().data ?? [];
  /** One side's categories as the ring draws them: the open book's tree, and each set as a group of its own. */
  const treesOf = (which: 'expense' | 'income', rows: readonly { accountId: string; amountBaseMinor: number }[]) => {
    const ofKind = accounts.filter((a) => a.kind === which);
    const amounts = rows.map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
    return {
      // The monthly tree is the open book's; each set is already narrowed to the book by useCategorySets.
      tree: categoryTree(
        ofKind.filter((a) => membership[a.id] === undefined && inOpenBook(a)),
        amounts,
      ),
      // Each set is shown as its own group rather than mixed in: a renovation is read as a renovation.
      setGroups: sets.map((set) => ({ set, tree: categoryTree(ofKind.filter((a) => membership[a.id] === set.id), amounts) })).filter((group) => group.tree.length > 0),
    };
  };
  const countById = new Map((totals.data?.rows ?? []).map((row) => [row.accountId, row.transactions]));
  const { tree, setGroups } = treesOf(side, totals.data?.rows ?? []);
  // Income's total is take-home, each top-level category at nought at least, as the split and the bars read it.
  const total = ringTotalMinor(side, [tree, ...setGroups.map((group) => group.tree)].flat().map((node) => node.totalMinor));
  /** How many transactions sit under a category, its children included. */
  const countIn = (node: CategoryTreeNode): number => (countById.get(node.id) ?? 0) + node.children.reduce((sum, child) => sum + countIn(child), 0);
  const transactions = tree.reduce((sum, node) => sum + countIn(node), 0) + setGroups.flatMap((g) => g.tree).reduce((sum, node) => sum + countIn(node), 0);
  /**
   * The category being looked at, when the page is showing one. Its children make the ring. A category with nothing
   * in this period is not in the tree, but it is still the one being looked at: the ring is drawn empty around its
   * name, so the way back out of it stays where it is rather than going with the month.
   */
  const openAccount = categoryId ? accounts.find((a) => a.id === categoryId) : undefined;
  const open = categoryId
    ? (findNode([tree, ...setGroups.map((group) => group.tree)].flat(), categoryId) ??
      (openAccount ? { id: openAccount.id, name: openAccount.name, ownMinor: 0, totalMinor: 0, children: [] } : null))
    : null;

  /*
   * The Overview's flow, read from the same totals as the two rings and the same events-apart split as Income page 2:
   * income categories (top-level, as the ring folds them) on the left, spending categories on the right, each broken
   * into the parts its categories count under.
   */
  const needs = useResolvedNeeds(personalOverview).data;
  /*
   * The flow's columns are built from the very rows the split was read from (owner review, 1 Dec 2026): its income, and its
   * spending with any sinking funds' months — so the flow, Income page 2, the Budget box and Financial health cannot
   * disagree. Savings and Investments are the split's too (a fund's own savings account left out, nothing in a business).
   */
  const summed = (rows: readonly { accountId: string; amountBaseMinor: number }[]) => {
    const by = new Map<string, number>();
    for (const row of rows) by.set(row.accountId, (by.get(row.accountId) ?? 0) + row.amountBaseMinor);
    return [...by].map(([accountId, amountBaseMinor]) => ({ accountId, amountBaseMinor }));
  };
  const incomeTrees = personalOverview && split.data ? treesOf('income', summed(split.data.rows.income)) : null;
  const flowTrees = personalOverview && split.data ? treesOf('expense', summed(split.data.rows.spending)) : null;
  const listRank = categoryRank(accounts);
  const partOf = (id: string): SplitKey => {
    const need = needs?.[id];
    return need === 'lifestyle' ? 'lifestyle' : need === 'debts_savings' ? 'debtsSavings' : 'essential';
  };
  const partsUnder = (node: CategoryTreeNode, into: Partial<Record<SplitKey, number>> = {}) => {
    if (node.ownMinor !== 0) into[partOf(node.id)] = (into[partOf(node.id)] ?? 0) + node.ownMinor;
    for (const child of node.children) partsUnder(child, into);
    return into;
  };
  const flow =
    personalOverview && incomeTrees && flowTrees && needs && split.data
      ? overviewFlow(
          [
            // The sources stand in the category list's order (Settings › Categories, owner's B4, 1 Dec 2026), each in its type.
            ...incomeTrees.tree.map((node) => {
              const systemKey = accounts.find((a) => a.id === node.id)?.systemKey ?? null;
              return { key: node.id, name: node.name, amountMinor: node.totalMinor, rank: listRank.get(node.id), systemKey };
            }),
            ...incomeTrees.setGroups.map((group) => ({ key: `set:${group.set.id}`, name: group.set.name, amountMinor: group.tree.reduce((sum, node) => sum + node.totalMinor, 0), categoryId: null })),
          ],
          [
            ...flowTrees.tree.map((node): FlowSpendingInput => ({ key: node.id, name: node.name, parts: partsUnder(node), categoryId: node.id })),
            ...flowTrees.setGroups.map((group): FlowSpendingInput => {
              const parts: Partial<Record<SplitKey, number>> = {};
              for (const node of group.tree) partsUnder(node, parts);
              return { key: `set:${group.set.id}`, name: group.set.name, parts, categoryId: null };
            }),
          ],
          incomeSplit?.apart ? { label: incomeSplit.apart.label, amountMinor: incomeSplit.apart.amountMinor } : null,
          { topCategories: phone ? FLOW_TOP_ON_PHONE : FLOW_TOP_ON_WIDE, putAway: split.data.putAway, split: split.data.split, notSpentName: notSpentLabel },
        )
      : null;
  const businessFlow = businessOverview && business.data ? buildBusinessFlow(business.data, currency) : null;
  // Nothing sold, nothing paid back and nothing spent: the empty month every Cashflow shows, not an empty chart.
  const businessEmpty = businessFlow !== null && (businessFlow.columns[1]?.[0]?.minor ?? 0) <= 0;

  /** The month arrows and the Overview/out/in switch. A month with nothing in it still needs the way back. */
  const header = (
    <div>
      {onMonth && (
        <div className="flex items-center justify-between">
          {/* Arrows step by whatever the period is — a week, a month, a quarter, a year. All time and two chosen dates have no neighbours. */}
          {stepPeriod(month, -1) ? (
            <Button variant="ghost" className="px-2 py-1" aria-label="Earlier period" onClick={() => onMonth(stepPeriod(month, -1)!)}>
              <ChevronLeft size={18} aria-hidden />
            </Button>
          ) : (
            <span className="w-9" />
          )}
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="inline-flex min-h-9 items-center gap-1 rounded-full bg-slate-100 px-3 text-subheadline font-semibold"
            data-testid="chart-month"
            aria-label={`${periodLabel(month)}, choose a period`}
          >
            {periodLabel(month)}
            <ChevronDown size={14} aria-hidden className="text-slate-500" />
          </button>
          {stepPeriod(month, 1) ? (
            <Button variant="ghost" className="px-2 py-1" aria-label="Later period" onClick={() => onMonth(stepPeriod(month, 1)!)}>
              <ChevronRight size={18} aria-hidden />
            </Button>
          ) : (
            <span className="w-9" />
          )}
        </div>
      )}
      {/* The iOS segmented control, as every other either-or in the app is drawn. */}
      <SegmentedControl
        className="mt-5"
        label="Show"
        segments={[
          { key: 'overview', label: 'Overview' },
          { key: 'expense', label: 'Expense' },
          { key: 'income', label: 'Income' },
        ]}
        value={kind}
        onChange={(key) => onKind(key as ReportKind)}
      />
    </div>
  );

  return (
    <div className="space-y-4" data-testid="spending-report">
      {/*
        Out here rather than in the header: the header moves between the empty card and the ring as a period's totals
        arrive, and a sheet inside it would be drawn afresh there, back on its first tab. A portal, so it sits nowhere.
      */}
      {picking && onMonth && <PeriodPicker value={month} years={yearsSince(first.data ?? null)} onPick={onMonth} onClose={() => setPicking(false)} />}
      <Unconverted missing={missing} currency={currency} />
      {open ? (
        // The same card as the month's, header and all: the ring sits where it sat, and the month is still stepped from here.
        <Ring
          nodes={open.ownMinor > 0 ? [...open.children, { id: open.id, name: `${open.name} (general)`, ownMinor: open.ownMinor, totalMinor: open.ownMinor, children: [] }] : open.children}
          totalMinor={open.totalMinor}
          middleLabel={open.name}
          month={month}
          currency={currency}
          transactions={countIn(open)}
          showRows
          header={header}
          colourOf={(_, index) => shade(colourFor(open.id), index, Math.max(2, open.children.length))}
          onBack={onBack}
        />
      ) : (
        <>
          <div data-testid="period-total" className="sr-only">
            <Money minor={total} currency={currency} />
          </div>
          {businessOverview ? (
            businessEmpty ? (
              <Card>
                {header}
                <Empty>Nothing recorded for {periodLabel(month)}.</Empty>
              </Card>
            ) : (
              <Card>
                {header}
                <div className="pt-[23px]">
                  <BusinessFlowPage flow={businessFlow} currency={currency} onCategory={onPick} />
                </div>
              </Card>
            )
          ) : totals.isSuccess && tree.length === 0 && setGroups.length === 0 && (!overview || (flow !== null && isEmptyFlow(flow))) ? (
            <Card>
              {header}
              <Empty>Nothing recorded for {periodLabel(month)}.</Empty>
            </Card>
          ) : overview ? (
            /*
             * The Overview: one page, the money flow, with nothing to turn to and no list to open, so no deck and no dots.
             * The 30 px the deck's dots strip takes on the other tabs is shared above and below the chart instead, so the
             * card is still the same height whichever tab is showing, and the chart sits midway between the switch above
             * it and the card's edge below: 23 px over it, and 7 px plus the card's own 16 px under it.
             */
            <Card>
              {header}
              <div className="pt-[23px] pb-[7px]">
                <OverviewFlowPage flow={flow} currency={split.data?.currency ?? currency} onCategory={onPick} />
              </div>
            </Card>
          ) : (
            <Ring
              nodes={tree}
              extra={setGroups.map((group) => ({ key: `set:${group.set.id}`, label: group.set.name, totalMinor: group.tree.reduce((sum, node) => sum + node.totalMinor, 0) }))}
              totalMinor={total}
              middleLabel={side === 'expense' ? 'Total spent' : 'Total earned'}
              month={month}
              currency={currency}
              transactions={transactions}
              caps={onBudgets ? caps : undefined}
              budgeted={budgets.data?.lines ?? []}
              header={header}
              second={hasBudgets && progress ? <BudgetGauge progress={progress} currency={gaugeCurrency} month={month} today={isoDate()} monthStart={monthStart} /> : undefined}
              thirdLabel={kind === 'income' ? 'Essential, lifestyle, debts and savings' : undefined}
              third={
                kind === 'income' ? (
                  <IncomeSplit view={incomeSplit} currency={split.data?.currency ?? currency} active={need} onPick={(next) => onNeed?.(next)} onGuide={() => setGuiding(true)} />
                ) : trend ? (
                  // Keyed by what it draws, so a reading taken on one period or side is not carried onto the next.
                  <TrendBars key={`${month}:${kind}`} bars={trend.bars} unit={trend.unit} currency={trend.currency} />
                ) : (
                  // Held at the bars' own size while the days are read, so the card does not grow when they arrive.
                  <div className="aspect-[400/290] w-full" />
                )
              }
              under={kind === 'expense' && trend && <TrendUnder bars={trend.bars} unit={trend.unit} comparisons={trend.comparisons} kind={kind} currency={trend.currency} onPeriod={onMonth} />}
              page={page}
              onPage={(index) => setPageName(pageNames[index] ?? 'ring')}
              showRows={showAll}
              onAsk={() => setShowAll(true)}
              onFold={() => setShowAll(false)}
              onOpen={onPick ? (node) => onPick(node.id) : undefined}
            />
          )}
          {!overview && setGroups.map((group) => (
            <Card key={group.set.id}>
              <div data-testid={`set-group-${group.set.name}`}>
                <h2 className="mb-1 text-subheadline font-semibold">{group.set.name}</h2>
                <div className="divide-y divide-slate-100">
                  {(onBudgets ? group.tree.filter((node) => caps[node.id]) : group.tree).map((node) => (
                    <Row key={node.id} node={node} colour={colourFor(node.id)} totalMinor={total} month={month} currency={currency} capMinor={onBudgets ? caps[node.id]?.capMinor : undefined} spentMinor={onBudgets ? caps[node.id]?.spentMinor : undefined} against={onBudgets ? 'budget' : 'month'} />
                  ))}
                </div>
              </div>
            </Card>
          ))}
          {guiding && <GuideSheet guide={guide} onClose={() => setGuiding(false)} />}
        </>
      )}
    </div>
  );
}
