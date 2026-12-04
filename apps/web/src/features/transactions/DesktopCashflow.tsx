import { DeskNotices } from '../../app/DeskNotices';
import { categoryTree, formatMinor, isUncategorisedKey, monthName, parseLooseDate, parsePeriod, periodLabel, periodMonthOf, stepPeriod } from '@expanses/core';
import { type AccountRow, categoryTotalsIn, type DraftRow, firstTransactionDate, listDrafts } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChartColumn, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Equal, FileText, Inbox, PieChart, Plus, Repeat, Search, X } from 'lucide-react';
import { type CSSProperties, Fragment, type MouseEvent as ReactMouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useInOpenBook } from '../../lib/queries';
import { cx } from '../../ui';
import { CategoryIcon, useCategoryMarkColour } from '../categories/CategoryIcon';
import { useCategorySetMembership, useCategorySets } from '../categories/set-queries';
import { useMonthStart, useOpenBook } from '../workspaces/queries';
import { BOX, DailyBox, MonthBox, RingBox } from './CashflowBoxes';
import { cashflowFigure, clickAction, DESK_SORT, deskAmount, discardedLine, monthFigures, recordedCount, pageShortcut, peekKey, recordable, recordedToast, ringLegend, type Selection, type SelectionAction } from './cashflow-desk-model';
import { type BulkActions, SelectionPeek } from './CashflowPeek';
import type { ChipOption } from './ChipMenu';
import { categoryButtonLabel, type ListFilters, type ListRow, paidWithLook, type Sort } from './list-model';
import { ExportSheet } from './ExportSheet';
import { exportFigure, type ExportRow } from './table-export';
import { PeriodPicker, yearsSince } from './PeriodPicker';
import { DESK_GRID, DeskColumnsContext, type RowOptions, useDeskColumns } from './QuickRowEditor';
import { cellCorner, cellLook, cellMarks, type CellPick } from './cell-look';
import { stickyHead, useFits, useStuck } from './sticky-head';
import { figureText, sumFigures, totalFoot } from './table-figures';
import { blankFilter, type ColumnFilter, type ColumnFilters, type FilterRow, filtersOn, passesFilters, pillText } from './column-filters';
import { ALL_COLUMNS, type DeskColumn, type DeskLayout, defaultLayout, EXTRA_COLUMNS, gridTemplate, loadLayout, saveLayout, tableMinWidth, visibleColumns } from './desk-columns';
import { DeskTableHead, FilterPills, FilterPopover, frozenStyle, type ListChoice } from './DeskTableHead';
import { type RowBalance, useRunningBalances } from './use-running-balances';
import { useRemembered } from '../../lib/page-memory';
import { type CellColumn, isCellColumn } from './cell-range';
import { useCashflowCells } from './cashflow-cells';
import { type AddPaidChoice, addPaidChoices, fillAddedPaid, forgetMark, guessHint, keepMarks, learnFromSaved, paidHint, type PastedRow, pendingPaidLabel, pendingPaidOf, readMarks, rowsLine, unknownLinks, unknownLinksLine } from './paste-categories';
import { NewPaidPeek } from './NewPaidPeek';
import { cashflowLineParts, notRecordedTitle, pasteToastLine, recordsItself } from './paste-sheets';
import { DraftRowPeek } from './DraftRowPeek';
import { lastFourOf, quickFromDraft, type QuickValues, readQuick, shortDate } from './quick-row';
import { UndoToast } from '../../ui/UndoToast';
import { usePeekDoubleClick } from '../../ui/native/peek-double-click';
import { ReceiptPeek, ReceiptRowMenu } from './ReceiptPeek';
import { TableMenu, type TableMenuItem } from './TableMenu';
import { FindBar, type FindState, foundCellsStyle, Marked, NO_FIND } from './FindBar';
import { findRows, replaceAssignments } from './find-replace';
import { GROUP_CHOICES, type GroupBy, groupRows } from './group-rows';
import { HeadPopover, MenuItem, MenuLabel } from './ColumnHead';
import { copyToClipboard, pasteFromClipboard } from './clipboard';
import { useUndoKeys, useUndoStack } from './undo-stack';
import { useSpendingTrend } from './SpendingTrend';
import { NOT_MONTHLY_LABEL, notMonthlyWord } from './not-monthly';
import { type AddedPaidTarget, EditableRow, OpenRowIcon, type TableHandlers, TypingRow } from './TransactionsTable';
import { CARD_HEAD, CARD_NOTE, DeskBar, DeskTitle, PILL, PILL_BLUE, PILL_ROUND, StatTile, TileRow, tileMoney } from '../../ui/desk';
import { macV2 } from '../../ui/mac-detail';
import { PEEK_ROOM } from '../../ui/native/panel-frame';

type Filters = Omit<ListFilters, 'month'>;

/**
 * A side of the ledger by category over the period, read exactly as the phone's ring reads it (`SpendingReport`): the
 * same query, so the two share one read, the same tree of the open book's categories, a category set as one slice. Over a
 * period shorter than a year, not-monthly bills are left out as the phone's ring leaves them (`leaveOutNotMonthly`, the
 * same key).
 */
function useRing(kind: 'expense' | 'income', month: string, paidAccountId: string | undefined, leaveOutNotMonthly: boolean) {
  const { database, ws } = useApp();
  const accounts = useAccounts().data ?? [];
  const inOpenBook = useInOpenBook();
  const monthStart = useMonthStart();
  const period = parsePeriod(month, monthStart);
  const from = period?.from ?? '0000-01-01';
  const to = period?.to ?? '9999-12-31';
  const eventsInCaps = useOpenBook()?.countEventsInBudget ?? false;
  const totals = useQuery({
    queryKey: ['category-totals', ws.workspaceId, ws.bookId ?? null, kind, month, monthStart, eventsInCaps ? 'with-events' : 'without-events', paidAccountId ?? null, leaveOutNotMonthly ? 'not-monthly-out' : 'not-monthly-in'],
    queryFn: () => categoryTotalsIn(database, ws, kind, from, to, { excludeEvents: !eventsInCaps, billMonths: true, paidAccountId, leaveOutNotMonthly }),
  });
  const membership = useCategorySetMembership().data ?? {};
  const sets = useCategorySets().data ?? [];
  const ofKind = accounts.filter((a) => a.kind === kind);
  const amounts = (totals.data?.rows ?? []).map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor }));
  const tree = categoryTree(
    ofKind.filter((a) => membership[a.id] === undefined && inOpenBook(a)),
    amounts,
  );
  const setsMinor = sets.reduce((sum, set) => sum + categoryTree(ofKind.filter((a) => membership[a.id] === set.id), amounts).reduce((s, node) => s + node.totalMinor, 0), 0);
  const totalMinor = tree.reduce((sum, node) => sum + node.totalMinor, 0) + setsMinor;
  return { tree, setsMinor, totalMinor, currency: totals.data?.currency ?? ws.baseCurrency, ready: totals.isSuccess, eventsInCaps };
}

/**
 * What Cashflow's tiles add up (and Overview's, which shows the same month): the period's spending and income read
 * exactly as the ring reads them — not-monthly bills left out under a year while Not monthly is Hidden — and what is left.
 */
export function useCashflowTotals(month: string, paidAccountId: string | undefined, leaveOutNotMonthly: boolean, toReview: number) {
  const spent = useRing('expense', month, paidAccountId, leaveOutNotMonthly);
  const received = useRing('income', month, paidAccountId, leaveOutNotMonthly);
  return { figures: monthFigures(spent.ready ? spent.totalMinor : null, received.ready ? received.totalMinor : null, toReview), currency: spent.currency };
}

/*
 * Overview's Paste rows (owner, 2026-11-23): Cashflow opens with its typing row's Note cell taking the typing, ready for
 * ⌘V. Asked for once, by whoever opens the page next; the flag is the page's own, so no address carries it.
 */
let pasteNext = false;
export function openCashflowForPaste() {
  pasteNext = true;
}

const SEGMENTS: { value: Filters['type']; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
];

const GBTN = PILL;

/** Not-monthly bills over the period on show (the phone's ⋯ Not monthly, `leavesOutNotMonthly`): what the page's figures do with them. */
export interface DeskNotMonthly {
  /** The ring, the boxes and the day bars leave them out: less than a year, with Not monthly on Hidden. */
  out: boolean;
  /** Not monthly Shown, as this device keeps it. */
  shown: boolean;
  /** A year or longer always counts them: the Filter offers no row for them. */
  yearOrLonger: boolean;
  onShown: (shown: boolean) => void;
  /** "1 not in the ring", while some are left out. */
  note: string | null;
}

/**
 * Filter ⌄ (A4, owner 2026-12-02): what is not a column — rows deleted, rows not recorded yet, what still waits for a
 * category, Not monthly (a grey word, Hidden or Shown) — and Clear all filters, which takes every column's filter off
 * too. Category and Payment method are filtered from their own column titles now. Esc or a click outside closes it.
 */
function FilterMenu({
  filters,
  setFilter,
  pendingCount,
  needsCategory,
  notMonthly,
  columnsOn,
  onClearAll,
  open,
  setOpen,
}: {
  filters: Filters;
  setFilter: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
  pendingCount: number;
  needsCategory: { count: number; active: boolean; onShow: () => void; onClear: () => void };
  notMonthly: DeskNotMonthly;
  /** How many column filters are on: the dot lights for them too. */
  columnsOn: number;
  onClearAll: () => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open, setOpen]);
  // Not monthly Shown counts as one where it is offered, as the phone's ⋯ counts it.
  const shownOffered = notMonthly.shown && !notMonthly.yearOrLonger;
  const on = [filters.showDeleted, filters.onlyDrafts, filters.needsCategory, shownOffered].filter(Boolean).length + columnsOn;
  const check = 'flex items-center gap-2 rounded-[6px] px-2 py-[4px] text-[12.5px] text-[var(--ph-ink)] hover:bg-[var(--ph-fill)]';
  return (
    <div ref={box} className="relative">
      {/* v1's Filter pill: a blue dot while anything is on; how many is said (and read by the journeys), not drawn. */}
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} className={GBTN}>
        Filter
        {on > 0 && <span className="sr-only"> · {on}</span>}
        {on > 0 && <i aria-hidden data-testid="filter-dot" className="block h-[7px] w-[7px] rounded-full bg-[var(--mk-blue)]" />}
      </button>
      {open && (
        <div role="dialog" aria-label="Filter" className="mk-peek absolute right-0 z-30 mt-[6px] w-[280px] rounded-[12px] bg-[var(--mk-panel)] p-1 shadow-[var(--mk-panel-shadow)]">
          <label className={check}>
            <input type="checkbox" checked={filters.showDeleted} onChange={(event) => setFilter('showDeleted', event.target.checked)} />
            Show deleted
          </label>
          {(pendingCount > 0 || filters.onlyDrafts) && (
            <label className={check}>
              <input type="checkbox" checked={filters.onlyDrafts} onChange={(event) => setFilter('onlyDrafts', event.target.checked)} />
              Only not recorded ({pendingCount})
            </label>
          )}
          {(needsCategory.count > 0 || needsCategory.active) && (
            <label className={check}>
              <input type="checkbox" checked={needsCategory.active} onChange={(event) => (event.target.checked ? needsCategory.onShow() : needsCategory.onClear())} />
              Waiting for a category ({needsCategory.count})
            </label>
          )}
          {/* Not monthly (owner, 2026-11-18): Hidden, less than a year lists those bills greyed and leaves them out of its
              figures; a click shows the other word, the menu left open, as the phone's Sort cycles. A year counts them, and
              offers no row. */}
          {!notMonthly.yearOrLonger && (
            <button
              type="button"
              aria-label={`Not monthly, ${notMonthlyWord(notMonthly.shown)}`}
              data-testid="not-monthly-cycle"
              onClick={() => notMonthly.onShown(!notMonthly.shown)}
              className={cx(check, 'w-full justify-between text-left')}
            >
              <span>Not monthly</span>
              <span className="text-[var(--ph-ink-3)]">{notMonthlyWord(notMonthly.shown)}</span>
            </button>
          )}
          {on > 0 && (
            <div className="mt-1 border-t border-[var(--ph-hair)] pt-1">
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  notMonthly.onShown(false);
                }}
                className={cx(check, 'w-full text-left text-[var(--ph-ink-3)]')}
              >
                Clear all filters
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Things the page works out about a row that the table and the peek both show. */
export interface DeskRowHelpers {
  /** What paid: the payer's line in a shared workspace, else the account and its digits. */
  paidWith: (row: ListRow) => ReactNode;
  /** Whether the row opens in the full edit screen from here: the same refusals the list's click had. */
  editable: (row: ListRow) => boolean;
  /** An instalment month's row opens its plan instead of a peek. */
  openInstalment: (row: ListRow) => void;
  /** The label of a row that is not spending or income (a loan with a fee, say): "Lend & borrow". */
  kindLabel: (row: ListRow) => string | null;
  /** The category gesture (spec §9): its icon re-files the row at once, with Undo — when the row offers it. */
  refile: (row: ListRow) => (() => void) | null;
  /** The extra columns' words (A4): the workspace a row is filed in, its event and its goal, each with its id. */
  extras: (row: ListRow) => DeskExtras;
}

/** A row's Workspace, Event and Goal: what the cell says, and the id a filter picks it by. */
export interface DeskExtras {
  workspace: { id: string; name: string } | null;
  event: { id: string; name: string } | null;
  goal: { id: string; name: string } | null;
}

const peekable = (row: ListRow) => row.kind === 'tx' && !row.instalment && !row.sharedTransfer && !!row.tx;

const longDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Cashflow on a wide screen (Mac Cashflow D, owner-picked 2026-11-17): a title bar with the period, filters, search,
 * Scan receipt and ＋ Add; three boxes in the Overview's style; and the typing table across the full width, whose rows
 * open a side peek on a click and the full edit screen on a double-click or Return. The phone's Cashflow is not this
 * page — `TransactionsPage` draws it as before and hands this one what it has already worked out.
 */
export function DesktopCashflow({
  month,
  thisMonth,
  onMonth,
  filters,
  setFilter,
  narrowed,
  onClearAll,
  sort,
  onSort,
  kind,
  paidAccountId,
  rows: listedRows,
  emptyText,
  limitNote,
  pendingCount,
  drafts,
  accounts,
  rowOptions,
  handlers,
  today,
  baseCurrency,
  categoryOptions,
  paidOptions,
  paidAccountOf,
  readOnly,
  scan,
  onAdd,
  onEdit,
  chips,
  needsCategory,
  notMonthly,
  helpers,
  selection,
  onSelection,
  bulk,
  notices,
  children,
}: {
  month: string;
  thisMonth: string;
  onMonth: (next: string) => void;
  filters: Filters;
  setFilter: <K extends keyof Filters>(key: K, value: Filters[K]) => void;
  narrowed: boolean;
  onClearAll: () => void;
  sort: Sort;
  onSort: (sort: Sort) => void;
  kind: 'expense' | 'income';
  paidAccountId?: string;
  /** The table's rows, filtered and sorted as the page reads them. */
  rows: readonly ListRow[];
  emptyText: string;
  limitNote?: string;
  /** Review's queue (the inbox: captures and imports, not rows typed or pasted here): the To review tile. */
  pendingCount: number;
  /**
   * Every row waiting as not recorded: where a paste's rows are found again, whatever the table is narrowed to. In the
   * table they stand among `rows`, in their place by date, with a blue dot (owner 2026-12-04).
   */
  drafts: readonly DraftRow[];
  accounts: readonly AccountRow[];
  rowOptions: RowOptions;
  handlers: TableHandlers;
  today: string;
  baseCurrency: string;
  categoryOptions: readonly ChipOption[];
  paidOptions: readonly ChipOption[];
  /** The account a Payment method choice (`acct:`/`card:`) is paid from: what the tiles read while one is picked. */
  paidAccountOf?: (value: string) => string | undefined;
  readOnly: boolean;
  scan: { busy: boolean; scan: () => void };
  onAdd: () => void;
  onEdit: (row: ListRow) => void;
  /** What narrows the page beyond the filters: the account or category it was opened for, Essential or Lifestyle. */
  chips: { key: string; label: ReactNode; clearLabel: string; onClear: () => void }[];
  needsCategory: { count: number; active: boolean; onShow: () => void; onClear: () => void };
  /** Not-monthly bills over this period: left out of the ring, the boxes and the bars under a year, and the Filter's row. */
  notMonthly: DeskNotMonthly;
  helpers: DeskRowHelpers;
  /** The rows picked (`selectionReducer`): the page keeps them, since its bulk actions act on them. */
  selection: Selection;
  onSelection: (action: SelectionAction) => void;
  /** Several rows picked: what they add up to (formatted) and the list's bulk actions. */
  bulk: BulkActions & { spent: string | null; received: string | null };
  notices?: ReactNode;
  /** The page's sheets: Add, the set-aside question. */
  children?: ReactNode;
}) {
  const { database, ws } = useApp();
  // The columns (A4, owner 2026-12-02): moved, hidden, widened and frozen from their titles; kept on this device, one
  // layout per workspace (`desk-columns`).
  const layoutFor = ws.bookId ?? ws.workspaceId;
  const [layoutState, setLayoutState] = useState<{ for: string; layout: DeskLayout }>(() => ({ for: layoutFor, layout: loadLayout(layoutFor) }));
  const layout = layoutState.for === layoutFor ? layoutState.layout : loadLayout(layoutFor);
  const setLayout = (next: DeskLayout) => {
    setLayoutState({ for: layoutFor, layout: next });
    saveLayout(layoutFor, next);
  };
  const columns = visibleColumns(layout);
  // Each column's filter (A4): kept as the page's other filters are — for the visit, and back on Back. The rows a filter
  // leaves out are out of the table — not picked, not peeked, not counted in its Total — until it is taken off.
  const [colFilters, setColFilters] = useRemembered<ColumnFilters>('desk-column-filters', () => ({}));
  const setColumnFilter = (column: DeskColumn, filter: ColumnFilter | null) =>
    setColFilters((was) => {
      const next = { ...was };
      if (filter) next[column] = filter;
      else delete next[column];
      return next;
    });
  // A category or a payment method picked elsewhere (the ring's slice, an earlier visit's one-choice filter) becomes its
  // column's filter: one way to filter them on this table.
  useEffect(() => {
    if (!filters.cat && !filters.paid) return;
    setColFilters((was) => ({
      ...was,
      ...(filters.cat ? { category: { ...blankFilter('category'), vals: [filters.cat] } } : {}),
      ...(filters.paid ? { paid: { ...blankFilter('paid'), vals: [filters.paid] } } : {}),
    }));
    if (filters.cat) setFilter('cat', '');
    if (filters.paid) setFilter('paid', '');
  }, [filters.cat, filters.paid]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filterOpen, setFilterOpen] = useState<{ column: DeskColumn; anchor: HTMLElement } | null>(null);
  // Every category with the ones above it: a parent picked in Category's filter takes everything filed under it.
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const categoryChain = (id: string | null): string[] => {
    const chain: string[] = [];
    let at = id ? byId.get(id) : undefined;
    if (!at || isUncategorisedKey(at.systemKey)) return chain;
    while (at && !chain.includes(at.id)) {
      chain.push(at.id);
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    return chain;
  };
  const moneyKinds = new Set(['asset', 'liability']);
  const paidTokens = (row: ListRow) => [...row.accountIds.filter((id) => moneyKinds.has(byId.get(id)?.kind ?? '')).map((id) => `acct:${id}`), ...(row.cardId ? [`card:${row.cardId}`] : [])];
  // The Balance column is read only while it is shown or filtered on (`useRunningBalances`).
  const balanceOf = useRunningBalances(listedRows, accounts, columns.includes('balance') || !!colFilters.balance);
  const filterRow = (row: ListRow): FilterRow => {
    const extras = helpers.extras(row);
    return {
      date: row.date,
      description: row.description,
      amount: { minor: deskAmount(row).minor, currency: row.currency },
      balance: balanceOf(row),
      lists: {
        category: helpers.kindLabel(row) ? [] : categoryChain(row.categoryId),
        paid: paidTokens(row),
        workspace: extras.workspace ? [extras.workspace.id] : [],
        event: extras.event ? [extras.event.id] : [],
        goal: extras.goal ? [extras.goal.id] : [],
      },
    };
  };
  // Every column's filter counts, a hidden column's too: the columns shown first, in their order, then the rest.
  const filterOrder = [...columns, ...ALL_COLUMNS.filter((column) => !columns.includes(column))];
  // This month and Last month are the workspace's months, as the page's own period is.
  const monthStart = useMonthStart();
  const columnsOn = filtersOn(colFilters, filterOrder, baseCurrency);
  const narrowedRows = columnsOn.length > 0 ? listedRows.filter((row) => passesFilters(colFilters, filterRow(row), today, monthStart)) : listedRows;
  // Sorted by an extra column: the page's order (by date) turned into that column's, ties kept as they were.
  const extraSort = (EXTRA_COLUMNS as readonly string[]).includes(sort.key) ? (sort.key as DeskColumn) : null;
  const extraText = (row: ListRow, column: DeskColumn): string => (column === 'workspace' ? helpers.extras(row).workspace?.name : column === 'event' ? helpers.extras(row).event?.name : helpers.extras(row).goal?.name) ?? '';
  const filtered = extraSort
    ? [...narrowedRows].sort((a, b) => {
        const dir = sort.dir === 'asc' ? 1 : -1;
        if (extraSort === 'balance') {
          const x = balanceOf(a);
          const y = balanceOf(b);
          if (!x !== !y) return x ? -1 : 1;
          return x && y ? (x.minor - y.minor) * dir : 0;
        }
        const x = extraText(a, extraSort);
        const y = extraText(b, extraSort);
        if (!x !== !y) return x ? -1 : 1;
        return x.localeCompare(y, undefined, { sensitivity: 'base', numeric: true }) * dir;
      })
    : narrowedRows;
  // What each list column's filter offers: the page's own category and payment lists, the rows' workspaces, events and goals.
  const named = (pick: (extras: DeskExtras) => { id: string; name: string } | null): ListChoice[] => {
    const seen = new Map<string, string>();
    for (const row of listedRows) {
      const one = pick(helpers.extras(row));
      if (one) seen.set(one.id, one.name);
    }
    return [...seen].map(([value, label]) => ({ value, label })).sort((x, y) => x.label.localeCompare(y.label));
  };
  const choices: Partial<Record<DeskColumn, ListChoice[]>> = {
    category: categoryOptions.filter((option) => option.value).map((option) => ({ value: option.value, label: option.label, icon: option.icon, indent: option.indent, meta: option.meta, keywords: option.keywords })),
    paid: paidOptions.filter((option) => option.value).map((option) => ({ value: option.value, label: option.label, meta: option.meta, indent: option.indent, keywords: option.keywords })),
    workspace: named((extras) => extras.workspace),
    event: named((extras) => extras.event),
    goal: named((extras) => extras.goal),
  };
  const filterWords = {
    currency: baseCurrency,
    nameOf: (column: DeskColumn, value: string) => choices[column]?.find((choice) => choice.value === value)?.label ?? value,
  };
  // One Payment method picked: the tiles, the ring and the bars read that account, as the old Filter's pick did.
  const paidPick = colFilters.paid?.op === 'anyof' && colFilters.paid.vals.length === 1 ? paidAccountOf?.(colFilters.paid.vals[0]!) : undefined;
  const paidFor = paidAccountId ?? paidPick;
  const pickedCategory = colFilters.category?.op === 'anyof' && colFilters.category.vals.length === 1 ? colFilters.category.vals[0]! : '';
  // Group by (owner 2026-11-25, the table's ⋯ menu): the rows in their groups, a folded group's rows out of the table.
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const groupKeyOf = (row: ListRow): { key: string; label: string } => {
    if (groupBy === 'day') return { key: row.date, label: row.date ? longDate(row.date) : 'No date' };
    if (groupBy === 'paid') {
      const text = [row.accountLabel, row.last4 ?? ''].filter(Boolean).join(' ');
      return { key: text, label: text || 'No payment method' };
    }
    const kindLabel = helpers.kindLabel(row);
    return kindLabel ? { key: `kind:${kindLabel}`, label: kindLabel } : { key: row.categoryId ?? '', label: row.categoryName ?? 'Uncategorised' };
  };
  const groups = groupBy === 'none' ? null : groupRows(filtered, groupBy, groupKeyOf, (row) => cashflowFigure(row, baseCurrency), baseCurrency, sort.key === 'date' && sort.dir === 'desc');
  const foldKey = (key: string) => `${groupBy}:${key}`;
  const rows = groups ? groups.flatMap((group) => (folded.has(foldKey(group.key)) ? [] : group.rows)) : filtered;
  const colourFor = useCategoryMarkColour();
  // Under a year the ring, Spent / Received / Left and the day bars leave not-monthly bills out, as the phone's do.
  const ring = useRing(kind, month, paidFor, notMonthly.out);
  const totals = useCashflowTotals(month, paidFor, notMonthly.out, pendingCount);
  const trend = useSpendingTrend(month, kind, !ring.eventsInCaps, notMonthly.out);
  const legend = ringLegend(ring.tree, colourFor, ring.setsMinor);
  const figures = totals.figures;
  // The workspace's month start (`monthStart`) is read above, where the Date filter's This month and Last month need it.
  const period = parsePeriod(month, monthStart);
  const [picking, setPicking] = useState(false);
  const first = useQuery({ queryKey: ['first-transaction', ws.workspaceId], queryFn: () => firstTransactionDate(database, ws), enabled: picking });
  const [filtering, setFiltering] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  // v1's round search button opens the field in place; it stays open while it holds words.
  const [searching, setSearching] = useState(false);
  const searchOpen = searching || filters.q !== '';
  // Opened from Overview's Paste rows: the typing row's Note cell takes the typing, and the table's note says ⌘V.
  const [pasteReady, setPasteReady] = useState(false);
  useEffect(() => {
    if (!pasteNext) return;
    pasteNext = false;
    if (readOnly) return;
    window.setTimeout(() => {
      const note = document.querySelector<HTMLInputElement>('[data-testid="typing-row"] input[aria-label="Row date"]');
      if (!note) return;
      note.scrollIntoView({ block: 'center' });
      note.focus();
      setPasteReady(true);
      note.addEventListener('blur', () => setPasteReady(false), { once: true });
    }, 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The peek hangs from the title bar's foot, wherever a notice above the page has pushed it, and follows a scroll.
  const bar = useRef<HTMLElement>(null);
  const [peekTop, setPeekTop] = useState(52);

  // The rows picked, in the table's own order: one shows its side peek, several what can be done to them all at once.
  // A not-recorded row is picked too (⌘-click; ⇧-click from the last row clicked, picked or typed in; ⌘A), for ⌫; its
  // own peek opens from its open icon.
  const dispatch = onSelection;
  const peekIds = rows.filter(peekable).map((row) => row.id);
  const ids = [...peekIds, ...rows.filter((row) => row.kind === 'draft').map((row) => row.id)];
  const idsKey = ids.join(',');
  useEffect(() => dispatch({ type: 'listed', ids }), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = new Set(selection.ids);
  const one = selection.ids.length === 1 ? selection.ids[0]! : null;
  const selected = one ? rows.find((row) => row.id === one && peekable(row)) : undefined;
  const many = selection.ids.length > 1;
  useEffect(() => {
    if (!one) return;
    document.querySelector(`[data-row-id="${CSS.escape(one)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [one]);
  // A card or account being added from a Payment method cell (its pasted name, or the list's ＋ Add credit card or ＋ Add
  // account): today's new card or account form in the peek, and where the new one is put once saved.
  const [adding, setAdding] = useState<{ choice: AddPaidChoice; target?: AddedPaidTarget } | null>(null);
  // A not-recorded row open in the peek (its open icon): what it needs first, Record once whole.
  const [draftPeek, setDraftPeek] = useState<string | null>(null);
  const peekedDraft = draftPeek ? drafts.find((draft) => draft.id === draftPeek) : undefined;
  // The not-recorded row the peek changed, and its last save: once the peek is left (✕, Esc, another row or peek), a row
  // of the table's own that is then whole records itself, as one left in the table does (owner 2026-12-04) — read as the
  // row stands then, once that save has landed, so a change made to it in the table meanwhile is never written over.
  const peekLeft = useRef<{ id: string; saving: Promise<unknown> } | null>(null);
  useEffect(() => {
    const left = peekLeft.current;
    if (!left || left.id === draftPeek) return;
    peekLeft.current = null;
    void (async () => {
      await left.saving;
      const now = (await listDrafts(database, ws)).find((one) => one.id === left.id);
      if (!now) return;
      const values = quickFromDraft(now, today, accounts);
      if (recordsItself(now, needsOf(values))) await deskHandlers.saveDraft(left.id, values, true);
    })();
  }, [draftPeek]); // eslint-disable-line react-hooks/exhaustive-deps
  // Picking rows opens their own peek: the form gives way, as one peek does to another.
  useEffect(() => {
    if (selection.ids.length > 0) {
      setAdding(null);
      setDraftPeek(null);
    }
  }, [selection.ids.length]);
  const peeking = selected !== undefined || many || adding !== null || peekedDraft !== undefined;
  useEffect(() => {
    if (!peeking) return;
    const place = () => setPeekTop(Math.max(0, bar.current?.getBoundingClientRect().bottom ?? 52));
    place();
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place);
      window.removeEventListener('resize', place);
    };
  }, [peeking]);

  // A row this page may not change (a trade, another workspace's, a share that ended) has no edit screen: its peek, read
  // only, is all there is of it here.
  const edit = (row: ListRow) => {
    if (helpers.editable(row)) onEdit(row);
  };
  // A row's first click opens the peek, and the page making room for it can move the row from under the pointer: the
  // second click, at the same place and soon enough, is still the row's double-click (`usePeekDoubleClick`) — its edit
  // screen, never whatever box or row now sits there.
  const doubleClick = usePeekDoubleClick((id) => {
    const row = rows.find((one) => one.id === id);
    if (row && peekable(row)) edit(row);
  });
  // Keys for the whole page: ⌘N, ⌘F and ⌘A, and — while rows are picked — Esc, and with one ↑ ↓ and Return.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    const covered = filtering || picking || document.querySelector('[role="dialog"]') !== null;
    const shortcut = covered ? null : pageShortcut(event);
    // Esc lets the new card or account form go, unless a field of it is being typed in; then a not-recorded row's peek.
    if (adding && event.key === 'Escape' && !typing && !covered) {
      event.preventDefault();
      setAdding(null);
      return;
    }
    if (peekedDraft && event.key === 'Escape' && !typing && !covered) {
      event.preventDefault();
      setDraftPeek(null);
      return;
    }
    if (shortcut === 'new' && !readOnly) {
      event.preventDefault();
      onAdd();
      return;
    }
    // ⇧⌘H: Find and replace (Sheets' key), opened or its Find field taken.
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'h' && !covered) {
      event.preventDefault();
      setFinding((was) => was ?? NO_FIND);
      document.querySelector<HTMLInputElement>('#find-words')?.focus();
      return;
    }
    if (shortcut === 'search') {
      event.preventDefault();
      // Closed, the field opens and takes the focus as it mounts; open, its words are selected.
      if (!search.current) setSearching(true);
      search.current?.focus();
      search.current?.select();
      return;
    }
    // ⌫ (or Delete) discards the not-recorded rows picked, or the one with the focus, with Undo on the toast; never while
    // a cell is typed in, and never a recorded row (its peek's Delete asks twice).
    if ((event.key === 'Backspace' || event.key === 'Delete') && !typing && !covered && !readOnly && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const own = target?.closest('[data-testid="not-recorded-row"]')?.getAttribute('data-row-id');
      const chosen = selection.ids.length > 0 ? selection.ids : own ? [own] : [];
      const waitingIds = new Set(rows.filter((row) => row.kind === 'draft').map((row) => row.id));
      if (chosen.length > 0 && chosen.every((id) => waitingIds.has(id))) {
        event.preventDefault();
        void discardWaiting(chosen);
        return;
      }
    }
    // ⌘A in a field selects its text, as everywhere; on the table it picks every row listed.
    if (shortcut === 'all' && !typing) {
      event.preventDefault();
      if (ids.length > 0) dispatch({ type: 'all', ids });
      return;
    }
    // Space on a row whose peek is open closes it (quick look's way, owner 2026-11-25); a focused row's Space opens it.
    if (event.key === ' ' && selected && !typing && !covered && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !target?.closest('button, a')) {
      event.preventDefault();
      dispatch({ type: 'close' });
      return;
    }
    const action = peekKey(event.key, { count: selected ? 1 : selection.ids.length, typing, covered });
    if (!action) return;
    // Return on a button or a link (the peek's Delete, say) is that control's own press, never the edit screen.
    if (action === 'edit' && target?.closest('button, a')) return;
    event.preventDefault();
    if (action === 'close') dispatch({ type: 'close' });
    else if (action === 'up' || action === 'down') dispatch({ type: 'step', by: action === 'up' ? -1 : 1, ids: peekIds });
    else if (selected) edit(selected);
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, []);

  const icon = (categoryId: string) => <CategoryIcon categoryId={categoryId} accounts={accounts} size="xs" />;
  // What this device keeps of pasted rows (`paste-categories`): a guessed category's mark, an unmatched name to learn.
  const [marks, setMarks] = useState(readMarks);
  // Rows recorded from not-recorded rows on their own (filled and left, Record in the peek, ⌘Return): ⌘Z puts them back
  // waiting. A row that went to another month than the one shown says so in a toast, with Show › and Undo; one that
  // stays in sight needs no word — its blue dot going is the news.
  const [recorded, setRecordedState] = useState<{ items: { draftId: string; transactionId: string; month: string }[]; skipped: number; entry: number | null } | null>(null);
  const setRecorded = (next: { items: { draftId: string; transactionId: string; month: string }[]; skipped: number } | null) => {
    if (!next) return setRecordedState(null);
    // A paste taken back from its toast lets its own rows go from here; the others keep their ⌘Z (`dropRows`).
    let items = next.items;
    const entry = handlers.unrecord
      ? undo.push({
          undo: () => {
            setRecordedState(null);
            return handlers.unrecord?.(items);
          },
          rows: () => items.map((item) => item.draftId),
          forget: (gone) => {
            items = items.filter((item) => !gone.has(item.draftId));
            return items.map((item) => item.draftId);
          },
        })
      : null;
    const elsewhere = next.items.some((item) => item.month !== month);
    if (elsewhere) setPasted(null);
    setRecordedState(elsewhere ? { ...next, entry } : null);
  };
  // While several are recorded at once (⌘Return on picked cells), each row recorded joins one toast rather than its own.
  const batch = useRef<{ draftId: string; transactionId: string; month: string }[] | null>(null);
  const monthOf = (values: QuickValues) => {
    const iso = parseLooseDate(values.date, today);
    return iso ? periodMonthOf(iso, monthStart) : null;
  };
  // The paste's toast (owner 2026-12-04): how many landed, were recorded and wait, with Undo ⌘Z for the whole paste.
  const [pasted, setPasted] = useState<{ text: string; made: string[]; recorded: { draftId: string; transactionId: string }[]; entry: number; show: string | null } | null>(null);
  const deskHandlers: TableHandlers = {
    ...handlers,
    keepPasted: async (values, made, onMade) =>
      // The marks are kept as soon as the drafts exist, before their rows show: a row recorded at once still teaches.
      handlers.keepPasted(values, made, (ids) => {
        const byId = Object.fromEntries(ids.map((id, i) => [id, made?.[i] ?? {}]));
        setMarks(keepMarks(byId, new Set([...drafts.map((draft) => draft.id), ...ids])));
        onMade?.(ids);
      }),
    // A pasted row saved or recorded teaches its unmatched name or Notion link the value picked for it, and the other
    // waiting rows naming it fill in (`learnFromSaved`); one discarded is let go.
    // Taught as the save starts, so a paste straight after already knows it; a save that fails puts the marks back.
    saveDraft: async (id, values, record, onRecorded) => {
      const mine = readMarks()[id];
      const waitingNow = drafts.filter((draft) => draft.id !== id && marks[draft.id]).map((draft) => ({ id: draft.id, values: quickFromDraft(draft, today, accounts) }));
      // A row with no category (recorded under Uncategorised) teaches its name or link nothing: Uncategorised is no answer.
      const filedNowhere = !values.categoryId || isUncategorisedKey(accounts.find((a) => a.id === values.categoryId)?.systemKey);
      const { fills } = learnFromSaved(id, filedNowhere ? { ...values, categoryId: '' } : values, record, waitingNow);
      const recordedMonth = record ? monthOf(values) : null;
      // What this save records — the row, and the rows it fills in that are then whole — is one change: one ⌘Z (or the
      // toast's Undo) puts them all back waiting.
      const items: { draftId: string; transactionId: string; month: string }[] = [];
      const ok = await handlers.saveDraft(id, values, record, (transactionId) => {
        // A caller that hears what was recorded keeps its own way back (a change of several cells): no second Undo here.
        if (onRecorded) {
          onRecorded(transactionId);
          return;
        }
        if (recordedMonth) items.push({ draftId: id, transactionId, month: recordedMonth });
      });
      // Read back from the device, not from before the save: a paste made meanwhile has marks of its own.
      const now = readMarks();
      setMarks(!ok && mine ? keepMarks({ [id]: mine }, new Set(Object.keys(now))) : now);
      if (ok) {
        // The rows filled in from what this one taught are rows of the table too: whole, they record themselves.
        for (const fill of fills) {
          const fillMonth = monthOf(fill.values);
          const whole = recordsItself(drafts.find((draft) => draft.id === fill.id), needsOf(fill.values));
          await handlers.saveDraft(fill.id, fill.values, whole, (transactionId) => {
            if (fillMonth) items.push({ draftId: fill.id, transactionId, month: fillMonth });
          });
        }
      }
      if (items.length > 0) {
        if (batch.current) batch.current.push(...items);
        else setRecorded({ items, skipped: 0 });
      }
      return ok;
    },
    dismissDraft: async (id) => {
      const ok = await handlers.dismissDraft(id);
      if (ok) setMarks(forgetMark(id));
      return ok;
    },
  };
  /** What a row still needs before it can be recorded here: a date, an amount, a payment method (`readQuick`'s desk rule). */
  const needsOf = (values: QuickValues): readonly string[] => readQuick(values, accounts, today, baseCurrency, { categoryLater: true }).needs;
  /** The same, for a row given a card or account just added: this render's accounts may not hold it yet. */
  const needsBut = (values: QuickValues) => needsOf(values).filter((need) => need !== 'paid with');
  // A not-recorded row's cell typed in goes on the table's stack (owner 2026-11-25): ⌘Z puts the row back as it was. One
  // that records itself as it is left goes on the stack as recorded (`setRecorded`), ⌘Z putting it back waiting.
  const typedHandlers: TableHandlers = {
    ...deskHandlers,
    saveDraft: async (id, values, record, onRecorded) => {
      const was = drafts.find((draft) => draft.id === id);
      const before = was ? quickFromDraft(was, today, accounts) : null;
      const saving = deskHandlers.saveDraft(id, values, record, onRecorded);
      // On the stack as the save starts, so ⌘Z straight after waits for it; a save that fails leaves it.
      const entry =
        !record && before && (Object.keys(values) as (keyof QuickValues)[]).some((key) => values[key] !== before[key])
          ? undo.push({ ready: saving, undo: () => deskHandlers.saveDraft(id, before, false), redo: () => deskHandlers.saveDraft(id, values, false), rows: [id] })
          : null;
      const ok = await saving;
      if (!ok && entry !== null) undo.drop(entry);
      return ok;
    },
  };
  /*
   * A paste lands (owner 2026-12-04, like Sheets): every row it read is made in the table; those with a date, an amount
   * and a payment method are recorded at once — no category, Uncategorised; dated before their card or account, paid
   * off or a past purchase, as the Add form does — and the rest wait in place with their blue dot. One toast says what
   * happened; one ⌘Z (or its Undo) takes the whole paste back.
   */
  const takeBack = async (made: readonly string[], onVoided?: (transactionIds: string[]) => void) => {
    setPasted(null);
    await handlers.takeBackPaste?.(made, onVoided);
    for (const id of made) forgetMark(id);
    setMarks(readMarks());
  };
  const landPasted = async (rowsPasted: readonly PastedRow[]) => {
    // On the table's stack from the start (⌘Z while it lands waits for it, then takes it back whole), never after a
    // change made before it.
    const made: string[] = [];
    let landed = () => undefined as void;
    const entry = undo.push({ ready: new Promise<void>((resolve) => (landed = resolve)), undo: () => takeBack(made), rows: made });
    try {
      const values = rowsPasted.map((row) => row.values);
      made.push(
        ...((await deskHandlers.keepPasted(
          values,
          rowsPasted.map((row) => row.mark),
        )) ?? []),
      );
      if (made.length === 0) {
        undo.drop(entry);
        return;
      }
      const byDraft = new Map(made.map((id, i) => [id, values[i]!]));
      const whole = made.filter((id) => needsOf(byDraft.get(id)!).length === 0).map((id) => ({ id, values: byDraft.get(id)! }));
      const recordedRows: { draftId: string; transactionId: string }[] = [];
      if (whole.length > 0) await handlers.recordDrafts?.(whole, (draftId, transactionId) => recordedRows.push({ draftId, transactionId }));
      // Recorded as it shows is the owner's yes (`learnFromSaved`): a Notion link or a name a recorded row carried is
      // learnt as its category or payment method (the history guess too; Uncategorised teaches nothing), and the rows of
      // this paste still waiting that name it fill in — and, whole then, record themselves. Its mark goes.
      const waitingNow = made.filter((id) => !recordedRows.some((row) => row.draftId === id)).map((id) => ({ id, values: byDraft.get(id)! }));
      for (const row of [...recordedRows]) {
        const recordedValues = byDraft.get(row.draftId)!;
        const { fills } = learnFromSaved(row.draftId, recordedValues.categoryId ? recordedValues : { ...recordedValues, categoryId: '' }, true, waitingNow);
        for (const fill of fills) {
          const fillWhole = needsOf(fill.values).length === 0;
          await handlers.saveDraft(fill.id, fill.values, fillWhole, (transactionId) => recordedRows.push({ draftId: fill.id, transactionId }));
          byDraft.set(fill.id, fill.values);
          const at = waitingNow.findIndex((one) => one.id === fill.id);
          if (at >= 0) waitingNow[at] = fill;
        }
        forgetMark(row.draftId);
      }
      setMarks(readMarks());
      const waitingNeeds = made.filter((id) => !recordedRows.some((row) => row.draftId === id)).map((id) => needsOf(byDraft.get(id)!));
      const months = [...new Set(made.flatMap((id) => monthOf(byDraft.get(id)!) ?? []))].sort();
      const show = /^\d{4}-\d{2}$/.test(month) && months.length > 0 && !months.includes(month) ? months.at(-1)! : null;
      setDiscarded(null);
      setRecordedState(null);
      // Still on the stack (⌘Z while it landed already took it back otherwise): the toast says what happened.
      if (undo.has(entry)) setPasted({ text: pasteToastLine(made.length, recordedRows.length, waitingNeeds), made, recorded: recordedRows, entry, show });
    } finally {
      landed();
    }
  };
  deskHandlers.landPasted = (rowsPasted) => void landPasted(rowsPasted);
  // ＋ Add credit card or ＋ Add account from a Payment method list: the form in the peek, named after what was typed.
  const addPaid = (kind: 'card' | 'account', typed: string, target: AddedPaidTarget) => {
    // Adding a card or account from the peek is no leaving of the row: it records only once the new one is chosen for it.
    peekLeft.current = null;
    const four = lastFourOf(typed);
    dispatch({ type: 'close' });
    setDraftPeek(null);
    setAdding({ choice: { kind, label: kind === 'card' ? 'New credit card' : 'New account', rows: 0, last4: four, name: four || !typed ? null : typed, text: typed }, target });
  };
  // The new one comes back chosen for the row it was added from; a row of the table, then whole, records itself.
  const addedFor = async (target: AddedPaidTarget, accountId: string) => {
    if ('set' in target) {
      target.set(accountId);
      return;
    }
    const next = { ...target.values, accountId, cardId: '' };
    const draft = drafts.find((one) => one.id === target.draftId);
    await typedHandlers.saveDraft(target.draftId, next, recordsItself(draft ?? { source: 'manual' }, needsBut(next)));
  };
  // The blue cells: a range down one column, across recorded rows and the not-recorded ones among them (`cashflow-cells`).
  // Starting one lets the picked rows and their peek go, so the two selections never show at once.
  const tableRows = rows;
  // The table's Undo and Redo (owner 2026-11-25): ⌘Z puts back the last change made in it, ⇧⌘Z makes it again.
  const undo = useUndoStack();
  useUndoKeys(undo, !readOnly);
  // Quick look (Space on picked cells, as Finder's): the peek follows the cell as the arrows move it.
  const [look, setLook] = useState(false);
  // The right-click menu, at the pointer, for the row it was opened on.
  const [menu, setMenu] = useState<{ id: string; column: CellColumn | null; x: number; y: number } | null>(null);
  const cells = useCashflowCells({
    undo,
    onLook: (id) => {
      if (look) {
        setLook(false);
        dispatch({ type: 'close' });
        return;
      }
      const row = rows.find((one) => one.id === id);
      if (!row || !peekable(row)) return;
      setLook(true);
      dispatch({ type: 'open', id });
    },
    onMenu: setMenu,
    rows: tableRows,
    today,
    accounts,
    rowOptions,
    handlers,
    saveDraft: deskHandlers.saveDraft,
    readOnly,
    baseCurrency,
    onStart: () => {
      dispatch({ type: 'close' });
      setDraftPeek(null);
    },
    // A row of the table's own made whole by a change of cells (a paste, a fill, a choice for several) records itself.
    recordsWhole: (id, values) => recordsItself(drafts.find((draft) => draft.id === id), needsOf(values)),
    // ⌘Return on picked cells records the not-recorded rows they are in.
    onRecord: (ids) => void recordMany(recordable(ids, rows.filter((row) => row.kind === 'draft'), accounts, today, baseCurrency)),
  });
  const lookAt = cells.active ? (cells.range?.focus ?? null) : null;
  useEffect(() => {
    if (!look) return;
    // The blue let go: the peek stays, as a peek opened by a click.
    if (!lookAt) {
      setLook(false);
      return;
    }
    const row = rows.find((one) => one.id === lookAt);
    if (row && peekable(row)) {
      if (one !== lookAt) dispatch({ type: 'open', id: lookAt });
    } else if (selection.ids.length > 0) dispatch({ type: 'close' });
  }, [look, lookAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Find and replace (owner 2026-11-25, ⇧⌘H or the ⋯ menu): the rows shown holding the words in the column looked in.
  const [finding, setFinding] = useState<FindState | null>(null);
  const findTexts = finding ? tableRows.map((row) => ({ id: row.id, text: cells.textOf(row, finding.field) })) : [];
  const found = finding ? findRows(findTexts, finding.query) : [];
  // Picked: the rows ⌘-clicked, and the rows of the blue cells.
  const pickedRows = new Set([...selection.ids, ...(cells.active ? cells.picked : [])]);
  // The cells found that cannot mark their words: a not-recorded row's Note (being typed in), every Category or Payment method.
  const foundCells = finding ? found.filter((id) => finding.field !== 'description' || tableRows.find((row) => row.id === id)?.kind === 'draft').map((id) => ({ id, column: finding.field })) : [];
  const replace = (only: 'picked' | 'all') => {
    if (!finding) return;
    const reach = findTexts.filter((row) => only === 'all' || pickedRows.has(row.id));
    const assignments = replaceAssignments(reach, finding.field, finding.query, finding.replacement);
    if (assignments.length > 0) cells.pasteCells(assignments);
  };
  const guessOf = (id: string) => {
    const mark = marks[id];
    const hint = guessHint(mark);
    return mark?.guessed && hint ? { categoryId: mark.guessed.categoryId, hint } : null;
  };
  const paidGuessOf = (id: string) => {
    const mark = marks[id];
    const hint = paidHint(mark);
    return mark?.paidGuessed && hint ? { key: mark.paidGuessed, hint } : null;
  };
  // A not-recorded row's Paid with pasted as text that names nothing here yet: kept in the cell (dashed), and its picker
  // offers to add it — a credit card or a debit card's account by the last four digits, an account by the name.
  const markedRows = () => drafts.filter((draft) => marks[draft.id]).map((draft) => ({ id: draft.id, values: quickFromDraft(draft, today, accounts) }));
  const paidPendingOf = (row: ListRow) => {
    const text = pendingPaidOf(marks[row.id], { accountId: row.draft?.accountId ?? '' });
    if (!text) return null;
    const adds = readOnly
      ? []
      : addPaidChoices(text, markedRows(), marks).map((choice, i) => ({
          key: choice.kind,
          label: choice.label,
          // The rows waiting for it, said once, on the first choice.
          meta: i === 0 ? rowsLine(choice.rows) : undefined,
          onPick: () => {
            dispatch({ type: 'close' });
            setDraftPeek(null);
            setAdding({ choice });
          },
        }));
    return { text: pendingPaidLabel(text), adds };
  };
  // Added: the text is remembered as the new account, and every waiting row naming it fills in (`fillAddedPaid`) — and,
  // whole, records itself.
  const addedPaid = async (choice: AddPaidChoice, accountId: string) => {
    const { fills } = fillAddedPaid(choice.text, accountId, markedRows());
    setMarks(readMarks());
    for (const fill of fills) await typedHandlers.saveDraft(fill.id, fill.values, recordsItself(drafts.find((draft) => draft.id === fill.id), needsBut(fill.values)));
  };
  // Notion links among the waiting pasted rows this device does not know yet: a light grey count in the box header.
  const unknown = unknownLinks(marks, new Set(drafts.map((draft) => draft.id)));
  // Every row not recorded yet in the table: a capture or an import, or a row typed or pasted here.
  const notRecordedRows = rows.filter((row) => row.kind === 'draft');
  // ⌫'s toast: the rows discarded, put back by its Undo; a pasted row's marks are let go only once the toast has gone.
  const [discarded, setDiscarded] = useState<{ ids: string[]; entry: number } | null>(null);
  const discardWaiting = async (chosen: readonly string[]) => {
    const gone: string[] = [];
    for (const id of chosen) if (await handlers.dismissDraft(id)) gone.push(id);
    if (gone.length === 0) return;
    dispatch({ type: 'close' });
    setDraftPeek(null);
    setRecorded(null);
    // One toast at a time, where they all stand: the newest.
    setPasted(null);
    // On the table's stack: ⌘Z brings them back, ⇧⌘Z discards them again. A paste taken back lets its own rows go from
    // here (`dropRows`).
    let back = gone;
    const entry: number = undo.push({
      undo: () => {
        setDiscarded(null);
        return handlers.undiscard?.(back);
      },
      redo: async () => {
        for (const id of back) await handlers.dismissDraft(id);
        setDiscarded({ ids: back, entry });
      },
      rows: () => back,
      forget: (left) => {
        back = back.filter((id) => !left.has(id));
        return back;
      },
    });
    setDiscarded((was) => ({ ids: [...(was?.ids ?? []), ...gone], entry }));
  };
  const recordMany = async (which: { ready: readonly ListRow[]; skipped: number }) => {
    setDiscarded(null);
    batch.current = [];
    try {
      for (const row of which.ready) await deskHandlers.saveDraft(row.id, quickFromDraft(row.draft!, today, accounts), true);
    } finally {
      const items = batch.current ?? [];
      batch.current = null;
      if (items.length > 0) setRecorded({ items, skipped: which.skipped });
    }
  };
  /** The cells' Copy and Paste, at the head of the right-click menu, while cells are picked. */
  const cellItems = (): TableMenuItem[] =>
    !cells.active
      ? []
      : [
          {
            key: 'copy',
            label: 'Copy',
            keys: '⌘C',
            onPick: () => {
              copyToClipboard(cells.copied());
              cells.markCopied();
            },
          },
          ...(readOnly ? [] : [{ key: 'paste', label: 'Paste', keys: '⌘V', onPick: () => void pasteFromClipboard(cells.pasteText) }]),
        ];
  // The right-click menu (owner 2026-11-25): a recorded row's is its peek's own doings; a waiting row's, Delete.
  const rowMenu = (at: { id: string; x: number; y: number }) => {
    const close = () => setMenu(null);
    const row = tableRows.find((one) => one.id === at.id);
    if (!row) return null;
    if (peekable(row)) return <ReceiptRowMenu key={`menu:${at.id}`} transactionId={row.tx!.id} x={at.x} y={at.y} lead={cellItems()} onOpen={() => dispatch({ type: 'open', id: row.id })} onClose={close} />;
    const items = cellItems();
    if (row.kind === 'draft' && !readOnly) items.push({ key: 'delete', label: 'Delete', keys: '⌫', danger: true, divided: true, onPick: () => void discardWaiting([row.id]) });
    return items.length > 0 ? <TableMenu x={at.x} y={at.y} items={items} onClose={close} /> : null;
  };
  /** Opens a not-recorded row in the peek (its open icon): the rows picked and any other peek give way. */
  const openDraft = (id: string) => {
    dispatch({ type: 'close' });
    cells.clear();
    setAdding(null);
    setDraftPeek(id);
  };
  /**
   * One of the month's rows (owner 2026-12-04, like Sheets): a row not recorded yet is finished in its own cells, with
   * Mail's blue dot and a red corner on what it needs, and records itself once whole and left; a recorded row's cells
   * are picked by a click. Either opens in the side peek from the open icon at the end of its Note cell.
   */
  const renderRow = (row: ListRow) => {
    if (row.kind === 'draft') {
      const needs = row.draft ? needsOf(quickFromDraft(row.draft, today, accounts)) : [];
      return (
        <li key={`d:${row.id}`} className="list-none">
          <EditableRow
            row={row}
            options={rowOptions}
            accounts={accounts}
            today={today}
            baseCurrency={baseCurrency}
            handlers={typedHandlers}
            desk={{
              striped: false,
              selected: picked.has(row.id),
              // ⌘-click adds the row or takes it out; ⇧-click picks every row from the last one clicked (for ⌫).
              onPick: (keys) => dispatch(clickAction(row.id, keys, ids)),
              onPress: () => dispatch({ type: 'anchor', id: row.id }),
              dot: notRecordedTitle(needs, !!row.draft && row.draft.source !== 'manual'),
              records: row.draft?.source === 'manual',
              onOpen: () => openDraft(row.id),
              ...(readOnly ? {} : { addPaid }),
            }}
            guess={guessOf(row.id)}
            paidGuess={paidGuessOf(row.id)}
            paidPending={paidPendingOf(row)}
            pickedCell={cells.cellPick(row.id)}
          />
        </li>
      );
    }
    return (
      <DeskRow
        key={`t:${row.id}`}
        row={row}
        selected={picked.has(row.id)}
        pickedCell={cells.cellPick(row.id)}
        findWords={finding?.field === 'description' ? finding.query : null}
        today={today}
        accounts={accounts}
        helpers={helpers}
        balance={balanceOf(row)}
        onOpen={(keys) => (peekable(row) ? dispatch(keys ? clickAction(row.id, keys, ids) : { type: 'open', id: row.id }) : !keys?.metaKey && !keys?.shiftKey && row.instalment ? helpers.openInstalment(row) : undefined)}
        onPickCell={(column) => cells.pickCell(column, row.id)}
        onEdit={() => (peekable(row) ? edit(row) : undefined)}
      />
    );
  };
  const toast = recorded ? recordedToast(recorded.items.map((item) => item.month), recorded.skipped) : null;
  const at = selected ? peekIds.indexOf(selected.id) : -1;
  // Export… (E5): the rows recorded, the columns as on screen; a row's figures signed (money in above zero).
  const [exporting, setExporting] = useState(false);
  const exportRow = (row: ListRow): ExportRow => {
    const extras = helpers.extras(row);
    const figure = exportFigure(row);
    const look = paidWithLook(row);
    return {
      date: row.date,
      description: row.description,
      category: helpers.kindLabel(row) ?? row.categoryName ?? 'Uncategorised',
      paid: look.last4 ? `${look.name} ···· ${look.last4}` : look.name,
      amount: figure.amount,
      leftOut: figure.leftOut,
      workspace: extras.workspace?.name ?? '',
      event: extras.event?.name ?? '',
      goal: extras.goal?.name ?? '',
      balance: balanceOf(row) ?? null,
    };
  };
  const exportable = (list: readonly ListRow[]) => list.filter((row) => row.kind === 'tx' && !row.deleted).map(exportRow);
  // Clear search and filters takes every column's filter off too.
  const clearAll = () => {
    setColFilters({});
    onClearAll();
  };
  // The Filter button's Clear all filters: every filter, the columns' too; the sort and the search stay.
  const clearAllFilters = () => {
    setColFilters({});
    setFilter('showDeleted', false);
    setFilter('onlyDrafts', false);
    setFilter('cat', '');
    setFilter('paid', '');
    if (needsCategory.active) needsCategory.onClear();
  };
  // A title's Reset: the columns as the table opens, and its own order; the filters stay.
  const resetColumns = () => {
    setLayout(defaultLayout());
    onSort(DESK_SORT);
  };
  // Under the Amount column: the rows the table shows, and what they come to (owner 2026-11-25).
  const foot = totalFoot(sumFigures(filtered.map((row) => cashflowFigure(row, baseCurrency)), baseCurrency));
  // The line under the title (owner 2026-12-04): "October 2026 · 10 recorded · 2 not recorded", the last part a filter.
  const titleLine = cashflowLineParts(periodLabel(month), recordedCount(filtered), filters.onlyDrafts ? notRecordedRows.length : drafts.length);
  const periodNote = period?.kind === 'month' ? monthName(month, 'long') : periodLabel(month);
  // The column names stay on top while the month scrolls under them (owner 2026-11-25).
  const head = useStuck<HTMLDivElement>();
  const tableMin = Math.max(peeking ? 560 : 700, tableMinWidth(layout));
  const wide = useFits<HTMLDivElement>(tableMin + 20);
  const table = useRef<HTMLDivElement>(null);
  // The frozen columns' cells stand where they start, the lead circle with them (`frozenStyle`): measured from the titles.
  const [lefts, setLefts] = useState<Partial<Record<DeskColumn | 'lead', number>>>({});
  useLayoutEffect(() => {
    if (!layout.frozen) return;
    const cells = [...(head.ref.current?.querySelectorAll<HTMLElement>(':scope > [data-col]') ?? [])];
    const next: Partial<Record<DeskColumn | 'lead', number>> = {};
    let x = 2;
    for (const cell of cells) {
      next[cell.dataset.col as DeskColumn | 'lead'] = x;
      x += cell.offsetWidth + 1;
    }
    if (JSON.stringify(next) !== JSON.stringify(lefts)) setLefts(next);
  });
  // Fit (a double-click on a border): the column as wide as its longest words, its title and filter icon included.
  const fitWidth = (column: DeskColumn): number => {
    const context = document.createElement('canvas').getContext('2d');
    const cells = [...(table.current?.querySelectorAll<HTMLElement>(`[data-col="${column}"]`) ?? [])];
    let widest = 60;
    for (const cell of cells) {
      const style = getComputedStyle(cell);
      if (context) context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const input = cell.querySelector('input');
      const text = input ? input.value || input.placeholder : cell.innerText;
      const words = context ? context.measureText(text.trim()).width : text.length * 7.5;
      const icon = cell.querySelector('[data-testid="category-mark"], svg') && column === 'category' ? 26 : 0;
      const head = cell.dataset.headCol ? 40 : 0;
      widest = Math.max(widest, Math.ceil(words + icon + head + 22));
    }
    return Math.min(widest, 640);
  };

  return (
    <div className="min-h-dvh bg-[var(--ov-ground)]" data-testid="desktop-cashflow" {...doubleClick}>
      <DeskBar crumb="Cashflow" barRef={bar}>
        {chips.map((chip) => (
          <span key={chip.key} className="inline-flex h-[28px] max-w-[220px] items-center gap-1 rounded-full bg-[var(--mk-pill)] pr-[3px] pl-[11px] text-[12.5px] font-semibold text-[var(--mk-ink)]">
            <span className="min-w-0 truncate">{chip.label}</span>
            <button type="button" aria-label={chip.clearLabel} onClick={chip.onClear} className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-[var(--mk-ink-2)] hover:bg-[var(--mk-pill-hover)]">
              <X size={12} aria-hidden />
            </button>
          </span>
        ))}
        <div role="group" aria-label="Show" className="flex shrink-0 rounded-full bg-[var(--mk-seg)] p-[3px] text-[13px]">
          {SEGMENTS.map((segment) => (
            <button
              key={segment.value}
              type="button"
              aria-pressed={filters.type === segment.value}
              onClick={() => setFilter('type', segment.value)}
              className={cx(
                'rounded-full px-[13px] py-[4px] font-semibold whitespace-nowrap',
                filters.type === segment.value ? 'bg-[var(--mk-seg-on)] text-[var(--mk-seg-on-ink)] shadow-[var(--mk-seg-shadow)]' : 'text-[var(--mk-ink-2)] hover:text-[var(--mk-ink)]',
              )}
            >
              {segment.label}
            </button>
          ))}
        </div>
        {/* The month pill (v1): ‹ the period › — the period's name opens today's period picker. */}
        <div className="flex h-[34px] shrink-0 items-center rounded-full bg-[var(--mk-pill)] px-[4px] text-[13.5px] font-semibold text-[var(--mk-ink)]">
          <button type="button" aria-label="Earlier period" disabled={!stepPeriod(month, -1)} onClick={() => onMonth(stepPeriod(month, -1)!)} className="flex h-[26px] w-[24px] items-center justify-center rounded-full hover:bg-[var(--mk-pill-hover)] disabled:opacity-30">
            <ChevronLeft size={15} strokeWidth={2.4} aria-hidden />
          </button>
          <button type="button" data-testid="chart-month" aria-label={`${periodLabel(month)}, choose a period`} onClick={() => setPicking(true)} className="h-[26px] rounded-full px-[4px] whitespace-nowrap tabular-nums hover:bg-[var(--mk-pill-hover)]">
            {periodLabel(month)}
          </button>
          <button type="button" aria-label="Later period" disabled={!stepPeriod(month, 1)} onClick={() => onMonth(stepPeriod(month, 1)!)} className="flex h-[26px] w-[24px] items-center justify-center rounded-full hover:bg-[var(--mk-pill-hover)] disabled:opacity-30">
            <ChevronRight size={15} strokeWidth={2.4} aria-hidden />
          </button>
        </div>
        <FilterMenu
          filters={filters}
          setFilter={setFilter}
          pendingCount={pendingCount}
          needsCategory={needsCategory}
          notMonthly={notMonthly}
          columnsOn={columnsOn.length}
          onClearAll={clearAllFilters}
          open={filtering}
          setOpen={setFiltering}
        />
        {/* Search (v1): a round button that opens the field in place; ⌘F opens it too. Left empty, it closes again. */}
        {searchOpen ? (
          <label className="relative flex h-[34px] w-[200px] shrink-0 items-center rounded-full bg-[var(--mk-pill)] text-[13px]">
            <Search size={14} aria-hidden className="pointer-events-none absolute left-[12px] text-[var(--mk-ink-2)]" />
            <input
              ref={search}
              autoFocus={searching && filters.q === ''}
              type="search"
              value={filters.q}
              onChange={(event) => setFilter('q', event.target.value)}
              onBlur={() => setSearching(false)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  if (filters.q) setFilter('q', '');
                  else event.currentTarget.blur();
                }
              }}
              placeholder="Search"
              aria-label="Search transactions"
              title="Description, category, card digits or amount (⌘F)"
              autoComplete="off"
              className="h-full w-full rounded-full bg-transparent pr-3 pl-[32px] text-[13px] text-[var(--mk-ink)] placeholder:text-[var(--mk-ink-2)] focus:outline-2 focus:outline-[var(--mk-blue)]"
            />
          </label>
        ) : (
          <button type="button" aria-label="Search" title="Search (⌘F)" data-testid="search-open" onClick={() => setSearching(true)} className={PILL_ROUND}>
            <Search size={16} strokeWidth={2.2} aria-hidden />
          </button>
        )}
        {!readOnly && (
          <button type="button" disabled={scan.busy} onClick={() => scan.scan()} className={GBTN}>
            {scan.busy ? 'Reading the receipt…' : 'Scan receipt'}
          </button>
        )}
        {!readOnly && (
          <button type="button" aria-label="Add transaction" title="New transaction (⌘N)" onClick={onAdd} className={PILL_BLUE}>
            <Plus size={14} strokeWidth={2.6} aria-hidden /> Add
          </button>
        )}
      </DeskBar>
      {/* The app's notices, under the title bar rather than above it. */}
      <DeskNotices />
      <DeskTitle
        title="Cashflow"
        line={
          <>
            {titleLine.lead}
            {titleLine.notRecorded && (
              <>
                {' · '}
                <button
                  type="button"
                  data-testid="not-recorded-link"
                  aria-pressed={filters.onlyDrafts}
                  title={filters.onlyDrafts ? 'Show every row again' : 'Show only the rows not recorded yet'}
                  onClick={() => setFilter('onlyDrafts', !filters.onlyDrafts)}
                  className="text-[var(--mk-blue)] hover:underline"
                >
                  {titleLine.notRecorded}
                </button>
              </>
            )}
          </>
        }
      />
      {picking && <PeriodPicker value={month} years={yearsSince(first.data ?? null)} onPick={onMonth} onClose={() => setPicking(false)} />}

      {/*
       * While the peek is open the whole page makes room for it, tiles and table alike, so it covers no figure. The tiles
       * and (v2) the boxes go by the room they have (a container query, not the window's width), so they wrap rather
       * than squeeze.
       */}
      <div className={cx('@container px-[32px] pt-[2px] pb-[32px]', peeking && PEEK_ROOM)}>
        {notices && <div className="mb-[16px] space-y-[8px] empty:hidden">{notices}</div>}
        {/* v1's four tiles: the period's Spent, Received and Left, read as the ring reads them, and Review's queue. */}
        <TileRow testId="cashflow-tiles">
          <StatTile icon={ArrowUpRight} colour="red" value={figures.spentMinor === null ? '–' : tileMoney(figures.spentMinor, totals.currency)} label="Spent" testId="tile-spent" />
          <StatTile icon={ArrowDownLeft} colour="green" value={figures.receivedMinor === null ? '–' : tileMoney(figures.receivedMinor, totals.currency)} label="Received" testId="tile-received" />
          <StatTile icon={Equal} colour="blue" value={figures.leftMinor === null ? '–' : tileMoney(figures.leftMinor, totals.currency)} label="Left" testId="tile-left" />
          <StatTile
            icon={Inbox}
            colour="orange"
            value={figures.toReview}
            // v2 keeps the This month box, whose To review row is the journeys' `month-review`; v1 has only this tile.
            valueTestId={macV2 ? undefined : 'month-review'}
            label="To review"
            to="/review"
            search={{ from: 'cashflow' }}
            testId="tile-review"
          />
        </TileRow>
        {/* What the ring adds up to, read aloud and by the journeys; v2's ring box says it itself. */}
        {!macV2 && (
          <div data-testid="period-total" className="sr-only">
            {formatMinor(ring.totalMinor, ring.currency)}
          </div>
        )}

        {/* v2: the ring (a category's slice filters the table), the bars of each day and This month's four lines. */}
        {macV2 && (
          <div className="mb-[16px] grid grid-cols-1 items-stretch gap-[16px] @min-[478px]:grid-cols-2 @min-[478px]:[&>:first-child]:col-span-2 @min-[960px]:grid-cols-[1.25fr_1fr_0.85fr] @min-[960px]:[&>:first-child]:col-span-1">
            <RingBox
              kind={kind}
              items={legend.items}
              totalMinor={ring.totalMinor}
              currency={ring.currency}
              picked={pickedCategory}
              onPick={(id) => setColumnFilter('category', pickedCategory === id ? null : { ...blankFilter('category'), vals: [id] })}
              icon={icon}
              ready={ring.ready}
              period={periodLabel(month)}
              footnote={kind === 'expense' ? notMonthly.note : null}
              headIcon={PieChart}
            />
            <DailyBox icon={ChartColumn} kind={kind} bars={trend?.bars ?? null} unit={trend?.unit ?? 'day'} currency={trend?.currency ?? ring.currency} today={today} note={periodNote} />
            <MonthBox
              title={month === thisMonth ? 'This month' : periodLabel(month)}
              icon={FileText}
              figures={figures}
              currency={totals.currency}
              review={(count) =>
                count > 0 ? (
                  <Link to="/review" search={{ from: 'cashflow' }} className="text-[var(--mk-blue)] hover:underline">
                    {count}
                  </Link>
                ) : (
                  count
                )
              }
            />
          </div>
        )}
        {/* v1 has no ring: the not-monthly bills it leaves out are said under the tiles instead. */}
        {!macV2 && kind === 'expense' && notMonthly.note && (
          <p data-testid="not-monthly-note" className="-mt-[6px] mb-[10px] px-[4px] text-right text-[12px] text-[var(--mk-ink-2)]">
            {notMonthly.note}
          </p>
        )}

        {/*
         * While the peek is open (the page making room for it) the table's columns narrow (`DESK_COLUMNS.peek`): Note and
         * Category keep the room, and no column — the amount least of all — is under the peek.
         * Contained inline, so the table's own minimum width scrolls inside the card rather than widening the page.
         * v1's rows: 40px, a hairline under each, no zebra; the rows typed in keep their cells, drawn to the same height.
         */}
        <DeskColumnsContext.Provider value={columns}>
        <section
          className={cx(BOX, 'overflow-clip [contain:inline-size]')}
          style={{ '--desk-cols': gridTemplate(layout, peeking ? 'peek' : 'wide') } as CSSProperties}
          aria-label="Transactions"
        >
          <h2 className={cx(CARD_HEAD, 'min-h-[54px] flex-wrap pb-[8px]')}>
            <ArrowLeftRight size={17} strokeWidth={1.9} aria-hidden className="shrink-0" />
            <span className="shrink-0">Transactions</span>
            <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-[12px]">
              {/* The filters on, as pills (A4b): each whole, opening its filter on a click, ✕ taking it off. */}
              {/* Not recorded, from the line under the title (owner 2026-12-04): a pill like a column's, ✕ taking it off. */}
              {filters.onlyDrafts && (
                <span data-testid="pill-not-recorded" className="inline-flex items-center gap-[4px] rounded-full bg-[var(--mk-sel)] py-[3px] pr-[4px] pl-[11px] text-[12.5px] font-semibold text-[var(--mk-blue)]">
                  Not recorded
                  <button type="button" aria-label="Clear the Not recorded filter" onClick={() => setFilter('onlyDrafts', false)} className="rounded-full p-[3px] opacity-75 hover:opacity-100">
                    <X size={11} strokeWidth={2.8} aria-hidden />
                  </button>
                </span>
              )}
              <FilterPills
                filters={colFilters}
                order={filterOrder}
                words={filterWords}
                onOpen={(column, anchor) => setFilterOpen((was) => (was?.column === column ? null : { column, anchor }))}
                onClear={(column) => setColumnFilter(column, null)}
              />
              {/* Notion links of the waiting rows not known yet: a count, no colour (option E). */}
              {unknown > 0 && !cells.hint && (
                <span className={cx(CARD_NOTE, 'ml-0 font-normal')} data-testid="links-to-pick">
                  {unknownLinksLine(unknown)}
                </span>
              )}
              {/* The order the table reads in is said by its title's menu now (A4): only a passing note shows here. */}
              <span className={cx(CARD_NOTE, 'ml-0 font-normal empty:hidden')} data-testid="table-note">
                {pasteReady ? 'Ready for a paste: ⌘V' : (cells.hint ?? limitNote ?? '')}
              </span>
              <TableMore groupBy={groupBy} onGroupBy={setGroupBy} onFind={() => setFinding((was) => was ?? NO_FIND)} onExport={() => setExporting(true)} />
            </span>
          </h2>
          {finding && (
            <FindBar
              state={finding}
              onChange={setFinding}
              found={found.length}
              onPicked={found.filter((id) => pickedRows.has(id)).length}
              readOnly={readOnly}
              onReplace={(only) => replace(only)}
              onClose={() => setFinding(null)}
            />
          )}
          {finding && <style data-testid="found-cells">{foundCellsStyle(foundCells)}</style>}
          {cells.line}
          {/* Sideways scroll only when the window is narrower than the table: a box that scrolls would hold the sticky header
              in, so then (the peek open on a small window) the header does not stick. */}
          <div
            ref={wide.ref}
            className={cx('px-[10px] pb-[6px]', wide.fits ? 'overflow-x-clip' : 'overflow-x-auto')}
          >
            <div
              ref={table}
              data-desk-table
              style={{ minWidth: tableMin }}
              className={cx(
                'relative text-[13.5px]',
                // The rows typed in (waiting, and the typing row) stand as tall as a recorded row, a hairline under each;
                // the height is the cells' own row's, so a picked cell can fill it (`cell-look`).
                '[&_[data-testid=not-recorded-row]]:border-b [&_[data-testid=not-recorded-row]]:border-[var(--mk-line)] [&_[data-testid=not-recorded-row]_[data-quick-row]]:min-h-[40px]',
                '[&_[data-testid=typing-row]]:border-t-0 [&_[data-testid=typing-row]_[data-quick-row]]:py-[4px]',
              )}
            >
              {layout.frozen && <style data-testid="frozen-columns">{frozenStyle(layout, lefts)}</style>}
              <DeskTableHead
                layout={layout}
                onLayout={setLayout}
                sort={{ column: sort.key as DeskColumn, dir: sort.dir }}
                onSort={(next) => onSort({ key: next.column, dir: next.dir })}
                onReset={resetColumns}
                filters={colFilters}
                filterOpenFor={filterOpen?.column ?? null}
                onFilterIcon={(column, anchor) => setFilterOpen((was) => (was?.column === column ? null : { column, anchor }))}
                table={table}
                headRef={(node) => {
                  head.ref.current = node;
                }}
                fitWidth={fitWidth}
                currency={baseCurrency}
                className={cx(DESK_GRID, 'border-b border-[var(--mk-line)] px-0.5 text-[12.5px] font-semibold text-[var(--mk-ink-2)]', wide.fits && stickyHead(head.stuck))}
              />
              {rows.length === 0 && (
                <div className="border-b border-[var(--mk-line)] px-3 py-6 text-center text-[13px] text-[var(--mk-ink-2)]">
                  {emptyText}
                  {(narrowed || columnsOn.length > 0) && (
                    <>
                      {' '}
                      <button type="button" onClick={clearAll} className="text-[var(--mk-blue)] hover:underline">
                        Clear search and filters
                      </button>
                    </>
                  )}
                </div>
              )}
              {/* The month's rows as a list, each an item, in date order: a row not recorded yet (its blue dot) finished in
                  its own cells where it stands, the rest picked by the cell; the typing row last. */}
              <ul aria-label="Transactions" {...cells.containerProps}>
                {groups
                  ? groups.map((group) => {
                      const shut = folded.has(foldKey(group.key));
                      return (
                        <Fragment key={`g:${group.key}`}>
                          <GroupHead
                            label={group.label}
                            icon={groupBy === 'category' && group.rows[0]?.categoryId && !helpers.kindLabel(group.rows[0]) ? icon(group.rows[0].categoryId) : null}
                            count={group.rows.length}
                            total={'mixed' in group.sum ? null : figureText(group.sum.minor, group.sum.currency)}
                            folded={shut}
                            onFold={() =>
                              setFolded((was) => {
                                const next = new Set(was);
                                if (next.has(foldKey(group.key))) next.delete(foldKey(group.key));
                                else next.add(foldKey(group.key));
                                return next;
                              })
                            }
                          />
                          {!shut && group.rows.map(renderRow)}
                        </Fragment>
                      );
                    })
                  : rows.map(renderRow)}
              </ul>
              {/* The typing row is the table's last row: today's date, Tab across; leaving it records it. */}
              {!readOnly && <TypingRow options={rowOptions} accounts={accounts} today={today} baseCurrency={baseCurrency} handlers={deskHandlers} desk={{ addPaid }} />}
              {rows.length > 0 && (
                <div data-testid="table-total" className="flex items-baseline justify-between px-[10px] pt-[10px] pb-[4px] text-[12.5px] text-[var(--mk-ink-2)] tabular-nums">
                  <span>{foot.shown}</span>
                  {foot.total && (
                    <span>
                      Total <b className="ml-[6px] text-[14px] font-bold text-[var(--mk-ink)]">{foot.total}</b>
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
        </DeskColumnsContext.Provider>
      </div>

      {many && (
        <SelectionPeek top={peekTop} picked={selection.ids.length} spent={bulk.spent} received={bulk.received} actions={bulk} onClose={() => dispatch({ type: 'close' })} />
      )}
      {selected && (
        <ReceiptPeek
          top={peekTop}
          transactionId={selected.tx!.id}
          notMonthlyOut={!!selected.notMonthlyOut}
          first={at <= 0}
          last={at === peekIds.length - 1}
          onStep={(by) => dispatch({ type: 'step', by, ids: peekIds })}
          onClose={() => {
            setLook(false);
            dispatch({ type: 'close' });
          }}
          keys={!readOnly}
        />
      )}
      {/* ⌫ on waiting rows: how many went, with Undo (option A). */}
      {discarded && (
        <UndoToast
          key={`discarded:${discarded.ids.join(',')}`}
          icon="discarded"
          testId="discarded-toast"
          text={discardedLine(discarded.ids.length)}
          wide
          onUndo={() => {
            const { ids, entry } = discarded;
            setDiscarded(null);
            undo.drop(entry);
            void handlers.undiscard?.(ids);
          }}
          onDone={() => {
            for (const id of discarded.ids) forgetMark(id);
            setMarks(readMarks());
            setDiscarded(null);
          }}
        />
      )}
      {adding && !selected && !many && (
        <NewPaidPeek
          key={`${adding.choice.kind}:${adding.choice.text}`}
          top={peekTop}
          choice={adding.choice}
          onClose={() => setAdding(null)}
          onCreated={(accountId) => {
            const { choice, target } = adding;
            setAdding(null);
            void (target ? addedFor(target, accountId) : addedPaid(choice, accountId));
          }}
        />
      )}
      {peekedDraft && !selected && !many && !adding && (
        <DraftRowPeek
          key={`draft-peek:${peekedDraft.id}`}
          draft={peekedDraft}
          top={peekTop}
          accounts={accounts}
          rowOptions={rowOptions}
          today={today}
          baseCurrency={baseCurrency}
          busy={handlers.busy === peekedDraft.id}
          onSave={(values) => {
            peekLeft.current = { id: peekedDraft.id, saving: typedHandlers.saveDraft(peekedDraft.id, values, false) };
          }}
          onRecord={(values) => {
            peekLeft.current = null;
            setDraftPeek(null);
            void deskHandlers.saveDraft(peekedDraft.id, values, true);
          }}
          onDiscard={() => {
            peekLeft.current = null;
            void discardWaiting([peekedDraft.id]);
          }}
          onClose={() => setDraftPeek(null)}
          {...(readOnly ? {} : { addPaid })}
        />
      )}
      {/* The paste's toast (owner 2026-12-04): what landed, with Undo ⌘Z for the whole paste; it fades by itself. */}
      {pasted && (
        <UndoToast
          key={`paste:${pasted.made.join(',')}`}
          icon="recorded"
          testId="paste-toast"
          text={pasted.text}
          wide
          keys="⌘Z"
          extra={
            pasted.show ? (
              <button
                type="button"
                onClick={() => {
                  onMonth(pasted.show!);
                  setPasted(null);
                }}
                className="shrink-0 rounded-full px-[8px] py-[5px] text-[14px] leading-[18px] font-medium text-[var(--mac-accent)] hover:underline"
              >
                Show {monthName(pasted.show, 'long')} ›
              </button>
            ) : null
          }
          onUndo={() => {
            // The whole paste, whatever was done to its rows since (a row recorded after it, a cell typed): those changes
            // leave the stack with it, as ⌘Z would have put them back first.
            const { made, entry } = pasted;
            setPasted(null);
            undo.dropWithRows(entry, made);
            // A recorded row of the paste changed since (its cells) is known by its transaction: that change goes too.
            void takeBack(made, (voided) => undo.dropWithRows(-1, voided));
          }}
          onDone={() => setPasted(null)}
        />
      )}
      {cells.picker}
      {exporting && (
        <ExportSheet
          columns={columns}
          shown={() => exportable(filtered)}
          all={() => exportable(listedRows)}
          filtered={columnsOn.length > 0 || narrowed}
          filterLine={columnsOn.length > 0 ? columnsOn.map((column) => pillText(column, colFilters[column]!, filterWords)).join(' · ') : null}
          period={periodLabel(month)}
          onClose={() => setExporting(false)}
        />
      )}
      {filterOpen && (
        <FilterPopover
          key={filterOpen.column}
          column={filterOpen.column}
          anchor={filterOpen.anchor}
          filter={colFilters[filterOpen.column]}
          onChange={(filter) => setColumnFilter(filterOpen.column, filter)}
          onClear={() => setColumnFilter(filterOpen.column, null)}
          onClose={() => setFilterOpen(null)}
          choices={choices[filterOpen.column] ?? []}
          shown={filtered.length}
          currency={baseCurrency}
          today={today}
        />
      )}
      {menu && rowMenu(menu)}
      {/* Rows recorded from the waiting rows went to their own month: where, with Show › there, and Undo (option E). */}
      {recorded && toast && (
        <UndoToast
          key={`recorded:${recorded.items.map((item) => item.draftId).join(',')}`}
          icon="recorded"
          testId="recorded-toast"
          text={toast.text}
          wide
          extra={
            toast.show !== month ? (
              <button
                type="button"
                onClick={() => {
                  onMonth(toast.show);
                  setRecorded(null);
                }}
                className="shrink-0 rounded-full px-[8px] py-[5px] text-[14px] leading-[18px] font-medium text-[var(--mac-accent)] hover:underline"
              >
                Show ›
              </button>
            ) : null
          }
          onUndo={() => {
            const { items, entry } = recorded;
            setRecorded(null);
            if (entry !== null) undo.drop(entry);
            void handlers.unrecord?.(items);
          }}
          onDone={() => setRecorded(null)}
        />
      )}
      {children}
    </div>
  );
}

/** A row of the table, read only: a click selects it and opens the peek, a double-click or Return the edit screen. */
function DeskRow({
  row,
  selected,
  pickedCell,
  findWords,
  today,
  accounts,
  helpers,
  balance,
  onOpen,
  onPickCell,
  onEdit,
}: {
  row: ListRow;
  selected: boolean;
  /** What its cells show of the blue cells (`useCellRange`, `cell-look`), if any. */
  pickedCell: CellPick | null;
  /** Words Find and replace looks for in Note: marked where the note holds them. */
  findWords?: string | null;
  today: string;
  accounts: readonly AccountRow[];
  helpers: DeskRowHelpers;
  /** The Balance column's figure: what the row's money account held right after it. */
  balance: RowBalance | null | undefined;
  /** A ⌘- or ⇧-click, with the keys held (⌘ adds the row, ⇧ a range); Space, or the open icon, opens it alone. */
  onOpen: (keys?: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => void;
  /** A plain click on a cell (owner 2026-12-04, like Sheets): that cell picked, nothing opened. */
  onPickCell: (column: CellColumn) => void;
  onEdit: () => void;
}) {
  // Left out of the report (Rp 0, grey) or a not-monthly bill left out of the month (whole, grey, ↻ on its circle): `deskAmount`.
  const amount = deskAmount(row);
  const { notMonthlyOut, extra } = amount;
  const kindLabel = helpers.kindLabel(row);
  // v1 (owner, 2026-11-24) marks the picked row pale blue, its words as they were; v2 keeps the solid accent, white on it.
  const solid = selected && macV2;
  const grey = solid ? 'text-white/80' : 'text-[var(--ph-ink-3)]';
  const category = row.categoryName ? `${row.categoryName}${row.moreCounted ? ` +${row.moreCounted}` : ''}` : null;
  // Recorded with no category (Uncategorised): the cell stands blank, as it was typed or pasted (owner 2026-12-04).
  const blankCategory = !row.moreCounted && isUncategorisedKey(accounts.find((account) => account.id === row.categoryId)?.systemKey);
  const refile = helpers.refile(row);
  // The open icon: the peek for a recorded row, an instalment's plan; a row shared from another member opens nothing.
  const opens = !row.sharedTransfer && (row.kind === 'tx' && !!row.tx && !row.instalment ? true : !!row.instalment);
  // A not-monthly bill a month leaves out wears the phone's small grey ↻ on its category's circle (option D, owner
  // 2026-11-18), its amount grey; no words in the row.
  const mark = (
    <span className="relative inline-flex shrink-0">
      <CategoryIcon categoryId={row.categoryId} accounts={accounts} size="xs" />
      {notMonthlyOut && (
        <span
          role="img"
          aria-label={NOT_MONTHLY_LABEL}
          title={NOT_MONTHLY_LABEL}
          data-testid="not-monthly-badge"
          className={cx(
            'absolute -right-[4px] -bottom-[4px] flex h-[12px] w-[12px] items-center justify-center rounded-full ring-[1.5px]',
            solid ? 'bg-white text-[var(--mac-accent)] ring-[var(--mac-accent)]' : 'bg-[var(--ph-ink-3)] text-[var(--ph-surface)] ring-[var(--ph-surface)]',
          )}
        >
          <Repeat size={7} strokeWidth={3} aria-hidden />
        </span>
      )}
    </span>
  );
  // Each cell is marked for a range of blue cells, and drawn blue while in one (`cell-look`).
  const cell = (column: CellColumn) => ({ ...cellMarks(column, row.id, pickedCell), 'data-col': column });
  const blue = (column: CellColumn) => cellLook(column, pickedCell);
  const columns = useDeskColumns();
  const extras = helpers.extras(row);
  // The extra columns (A4): grey words, a dash where the row has none; Balance a figure at the right.
  const extraCell = (column: 'workspace' | 'event' | 'goal') => {
    const named = extras[column];
    return (
      <span key={column} data-col={column} className={cx('truncate px-2 py-[5px]', named ? (column === 'workspace' ? grey : '') : grey)}>
        {named?.name ?? '—'}
      </span>
    );
  };
  return (
    <li
      data-testid="transaction-row"
      data-row-id={row.id}
      data-peek-row={row.id}
      data-not-monthly-out={notMonthlyOut || undefined}
      aria-current={selected ? 'true' : undefined}
      tabIndex={row.sharedTransfer ? undefined : 0}
      title={row.sharedTransfer ? undefined : 'Click a cell to pick it · ⌘-click or ⇧-click to pick several rows · double-click to edit'}
      onClick={
        row.sharedTransfer
          ? undefined
          : (event: ReactMouseEvent) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                onOpen({ metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey });
                return;
              }
              const column = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
              if (isCellColumn(column)) onPickCell(column);
            }
      }
      onDoubleClick={row.sharedTransfer ? undefined : onEdit}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          onEdit();
        } else if (event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cx(
        DESK_GRID,
        'group cursor-default px-0.5 select-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--mac-accent)]',
        // v1's row: 40px, a hairline under it, no zebra.
        'min-h-[40px] border-b border-[var(--mk-line)]',
        solid ? 'bg-[var(--mac-accent)] text-white' : 'text-[var(--ph-ink)]',
        selected && !solid && 'rounded-[10px] bg-[var(--mk-sel)]',
        row.deleted && 'opacity-50',
      )}
    >
      {/* The first column is a waiting row's circle: a recorded row has none. */}
      <span data-col="lead" />
      {columns.map((column) => {
        switch (column) {
          case 'date':
            return (
      <span key="date" {...cell('date')} className={cx('truncate px-2 py-[5px] tabular-nums', grey, blue('date'))}>
        {cellCorner('date', pickedCell)}
        {shortDate(row.date, today)}
      </span>
            );
          case 'description':
            return (
      <span key="description" {...cell('description')} className={cx('relative flex min-w-0 items-center gap-1.5 px-2 py-[5px]', opens && 'group-hover:pr-[28px]', row.deleted && 'line-through', blue('description'))}>
        {cellCorner('description', pickedCell)}
        <span className="truncate">{row.description ? findWords ? <Marked text={row.description} query={findWords} /> : row.description : <span className={grey}>{category ?? kindLabel ?? 'No note'}</span>}</span>
        {row.instalment && (
          <span data-testid="instalment-pill" className={cx('shrink-0 rounded-full px-[6px] text-[11px] tabular-nums', solid ? 'bg-white/20' : 'bg-[var(--ph-fill)] text-[var(--ph-ink-2)]')}>
            {row.instalment.number} of {row.instalment.of}
          </span>
        )}
        {opens && <OpenRowIcon name={row.description} onOpen={() => onOpen()} />}
      </span>
            );
          case 'category':
            // On the selected row's accent the tinted mark sits on white, or it would sink into the blue.
            return (
      <span key="category" {...cell('category')} className={cx('flex min-w-0 items-center gap-[6px] px-2 py-[3px]', solid && '[&_[data-testid=category-mark]]:bg-white!', blue('category'))}>
        {cellCorner('category', pickedCell)}
        {kindLabel ? (
          <span className={cx('truncate', grey)}>{kindLabel}</span>
        ) : blankCategory ? null : (
          <>
            {refile ? (
              <button
                type="button"
                aria-label={categoryButtonLabel(row.description, { refund: !!row.refund, notMonthly: notMonthlyOut })}
                title="Change the category"
                onClick={(event) => {
                  // Re-filing is not opening: the row's own click (the peek) is left alone.
                  event.stopPropagation();
                  refile();
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-[var(--mac-accent)]"
              >
                {mark}
              </button>
            ) : (
              mark
            )}
            <span className="truncate">{category ?? 'Uncategorised'}</span>
          </>
        )}
      </span>
            );
          case 'paid':
            return (
      <span key="paid" {...cell('paid')} className={cx('truncate px-2 py-[5px]', solid ? 'text-white' : 'text-[var(--ph-ink-2)]', blue('paid'))}>
        {cellCorner('paid', pickedCell)}
        {helpers.paidWith(row)}
      </span>
            );
          case 'amount':
            return (
      <span
        key="amount"
        {...cell('amount')}
        className={cx('flex items-center justify-end gap-[6px] truncate px-2 py-[5px] text-right tabular-nums', amount.tone === 'up' && !solid && 'text-[var(--ph-up)]', amount.tone === 'grey' && !solid && 'text-[var(--ph-ink-3)]', blue('amount'))}
      >
        {cellCorner('amount', pickedCell)}
        {extra.length > 0 && (
          <span data-testid="amount-extra" title={extra.map((part) => part.text).join(' · ')} className={cx('truncate text-[11px]', grey)}>
            {extra.map((part, i) => (
              <span key={i}>
                {i > 0 && ' · '}
                {/* Said as what it is ("Excluded from report, Rp 85.000"), as the list's line says it. */}
                {part.label ? <span aria-label={part.label}>{part.text}</span> : part.text}
              </span>
            ))}
          </span>
        )}
        <span className="whitespace-nowrap">
          {amount.sign}
          {formatMinor(amount.minor, row.currency)}
        </span>
      </span>
            );
          case 'balance':
            return (
              <span key="balance" data-col="balance" className={cx('truncate px-2 py-[5px] text-right tabular-nums', balance && balance.minor < 0 && !solid && 'text-[var(--ph-ink-2)]')}>
                {balance ? formatMinor(balance.minor, balance.currency) : <span className={grey}>—</span>}
              </span>
            );
          default:
            return extraCell(column);
        }
      })}
      {/* The last column is the typing row's Record: a recorded row opens its peek on a click instead. */}
      <span data-col="last" />
    </li>
  );
}

/** The table's ⋯ (owner 2026-11-25): Group by — None, Category, Payment method, Day — Find and replace, and Export… (E5). */
function TableMore({ groupBy, onGroupBy, onFind, onExport }: { groupBy: GroupBy; onGroupBy: (by: GroupBy) => void; onFind: () => void; onExport: () => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label="More for the table"
        aria-expanded={open}
        title="Group by, Find and replace, Export"
        onClick={() => setOpen((was) => !was)}
        className={cx('flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full text-[var(--mk-ink-2)] hover:bg-[var(--mk-pill)]', (open || groupBy !== 'none') && 'bg-[var(--mk-pill)] text-[var(--mk-ink)]')}
      >
        <Ellipsis size={16} strokeWidth={2.2} aria-hidden />
      </button>
      {open && (
        <HeadPopover anchor={anchor.current} label="Table menu" onClose={() => setOpen(false)} width={210} tight>
          <div role="menu" aria-label="Group by">
            <MenuLabel>Group by</MenuLabel>
            {GROUP_CHOICES.map((choice) => (
              <MenuItem
                key={choice.value}
                on={groupBy === choice.value}
                onClick={() => {
                  onGroupBy(choice.value);
                  setOpen(false);
                }}
              >
                {choice.label}
              </MenuItem>
            ))}
          </div>
          <div className="mt-[4px] border-t border-[var(--mk-line)] pt-[4px] text-[13px]">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onFind();
              }}
              className="flex w-full items-center justify-between gap-[16px] rounded-[8px] px-[8px] py-[5px] text-left whitespace-nowrap font-normal hover:bg-[var(--mk-pill)]"
            >
              Find and replace…<span className="text-[12px] text-[var(--mk-ink-2)]">⇧⌘H</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onExport();
              }}
              className="flex w-full items-center justify-between gap-[16px] rounded-[8px] px-[8px] py-[5px] text-left whitespace-nowrap font-normal hover:bg-[var(--mk-pill)]"
            >
              Export…
            </button>
          </div>
        </HeadPopover>
      )}
    </>
  );
}

/** A group's head (Group by): its name, folding the group on a click, how many rows, and what they come to. */
function GroupHead({ label, icon, count, total, folded, onFold }: { label: string; icon: ReactNode; count: number; total: string | null; folded: boolean; onFold: () => void }) {
  return (
    <li data-testid="group-head" className="flex min-h-[36px] list-none items-center gap-[8px] border-b border-[var(--mk-line)] bg-[var(--mk-pill)] px-[10px] text-[13px]">
      <button type="button" aria-expanded={!folded} onClick={onFold} className="flex min-w-0 items-center gap-[8px] rounded-[6px] py-[4px] pr-[6px] font-semibold text-[var(--mk-ink)]">
        <ChevronDown size={13} strokeWidth={2.4} aria-hidden className={cx('shrink-0 text-[var(--mk-ink-2)] transition-transform', folded && '-rotate-90')} />
        {icon}
        <span className="truncate">{label}</span>
        <span data-testid="group-count" className="rounded-full bg-[var(--mk-card)] px-[7px] text-[11.5px] font-semibold text-[var(--mk-ink-2)] tabular-nums">
          {count}
        </span>
      </button>
      {total && (
        <b data-testid="group-total" className="ml-auto pr-[calc(var(--desk-last,4.5rem)+6px)] font-bold text-[var(--mk-ink)] tabular-nums">
          {total}
        </b>
      )}
    </li>
  );
}
