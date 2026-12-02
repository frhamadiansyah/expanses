/*
 * The Mac Cashflow table's columns (A4, owner 2026-12-02): drag a border to change a width (double-click fits it),
 * drag a title to move a column, Hide column, Show column › (the five main columns, then Workspace, Event, Goal and
 * Balance), Freeze column (the left edge up to it stays while the table slides sideways), and Reset (columns and sort,
 * never filters). Kept on this device, one layout per workspace: a Business workspace may want Event hidden and
 * Balance shown while Family keeps the five.
 */

export type DeskColumn = 'date' | 'description' | 'category' | 'paid' | 'amount' | 'workspace' | 'event' | 'goal' | 'balance';

/** The five main columns, in the order the table opens with. */
export const BASE_COLUMNS: readonly DeskColumn[] = ['date', 'description', 'category', 'paid', 'amount'];
/** The extra columns Show column › offers under a line: off until turned on. */
export const EXTRA_COLUMNS: readonly DeskColumn[] = ['workspace', 'event', 'goal', 'balance'];
export const ALL_COLUMNS: readonly DeskColumn[] = [...BASE_COLUMNS, ...EXTRA_COLUMNS];

/** What kind of data a column holds: what its filter and its sort words are shaped by. */
export type ColumnKind = 'date' | 'text' | 'number' | 'list';

export const COLUMN_KIND: Record<DeskColumn, ColumnKind> = {
  date: 'date',
  description: 'text',
  category: 'list',
  paid: 'list',
  amount: 'number',
  workspace: 'list',
  event: 'list',
  goal: 'list',
  balance: 'number',
};

export const COLUMN_TITLE: Record<DeskColumn, string> = {
  date: 'Date',
  description: 'Note',
  category: 'Category',
  paid: 'Payment method',
  amount: 'Amount',
  workspace: 'Workspace',
  event: 'Event',
  goal: 'Goal',
  balance: 'Balance',
};

/** Date and Amount are always shown: Hide column is not offered on them, and their eye is locked. */
export const LOCKED: ReadonlySet<DeskColumn> = new Set<DeskColumn>(['date', 'amount']);

/** Whether a column's figures sit at the right of their cells (the title stays at the left). */
export const RIGHT_ALIGNED: ReadonlySet<DeskColumn> = new Set<DeskColumn>(['amount', 'balance']);

export interface DeskLayout {
  /** The columns in the order shown, hidden ones kept in their place; an extra column never shown is not in it. */
  order: DeskColumn[];
  hidden: DeskColumn[];
  /** A width set by a drag or a double-click, in px; a column with none keeps its own share of the room. */
  widths: Partial<Record<DeskColumn, number>>;
  /** The left edge stays up to and with this column while the table slides sideways; null when nothing is frozen. */
  frozen: DeskColumn | null;
}

export const MIN_WIDTH = 60;

export function defaultLayout(): DeskLayout {
  return { order: [...BASE_COLUMNS], hidden: [], widths: {}, frozen: null };
}

const isColumn = (value: unknown): value is DeskColumn => typeof value === 'string' && (ALL_COLUMNS as readonly string[]).includes(value);

/** The columns shown, in their order. */
export function visibleColumns(layout: DeskLayout): DeskColumn[] {
  return layout.order.filter((column) => !layout.hidden.includes(column));
}

export function isShown(layout: DeskLayout, column: DeskColumn): boolean {
  return layout.order.includes(column) && !layout.hidden.includes(column);
}

/** The frozen columns: every shown one from the left up to and with `frozen`. */
export function frozenColumns(layout: DeskLayout): DeskColumn[] {
  const shown = visibleColumns(layout);
  const at = layout.frozen ? shown.indexOf(layout.frozen) : -1;
  return at < 0 ? [] : shown.slice(0, at + 1);
}

/** Moves a column to stand before `before`, or last when `before` is null. */
export function moveColumn(layout: DeskLayout, column: DeskColumn, before: DeskColumn | null): DeskLayout {
  if (column === before || !layout.order.includes(column)) return layout;
  const rest = layout.order.filter((one) => one !== column);
  const at = before ? rest.indexOf(before) : -1;
  rest.splice(at < 0 ? rest.length : at, 0, column);
  return { ...layout, order: rest };
}

/** Hides a column (never Date or Amount); a frozen edge at it goes with it. */
export function hideColumn(layout: DeskLayout, column: DeskColumn): DeskLayout {
  if (LOCKED.has(column) || !isShown(layout, column)) return layout;
  return { ...layout, hidden: [...layout.hidden, column], frozen: layout.frozen === column ? null : layout.frozen };
}

/** Shows a column: where it stood, or — an extra column shown for the first time — at the right end. */
export function showColumn(layout: DeskLayout, column: DeskColumn): DeskLayout {
  if (isShown(layout, column)) return layout;
  const order = layout.order.includes(column) ? layout.order : [...layout.order, column];
  return { ...layout, order, hidden: layout.hidden.filter((one) => one !== column) };
}

/** Show column ›'s eye: shown to hidden, hidden to shown; Date and Amount stay. */
export function toggleColumn(layout: DeskLayout, column: DeskColumn): DeskLayout {
  return isShown(layout, column) ? hideColumn(layout, column) : showColumn(layout, column);
}

export function freezeColumn(layout: DeskLayout, column: DeskColumn | null): DeskLayout {
  return { ...layout, frozen: column && isShown(layout, column) ? column : null };
}

export function setWidth(layout: DeskLayout, column: DeskColumn, width: number): DeskLayout {
  return { ...layout, widths: { ...layout.widths, [column]: Math.max(MIN_WIDTH, Math.round(width)) } };
}

/** Whether the layout is anything but the table's own: Reset has something to put back. */
export function layoutChanged(layout: DeskLayout): boolean {
  return JSON.stringify(layout) !== JSON.stringify(defaultLayout());
}

/** A layout read back from storage: anything unknown or broken falls back to the table's own. */
export function readLayout(raw: string | null): DeskLayout {
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<DeskLayout>) : null;
    if (!parsed || !Array.isArray(parsed.order)) return defaultLayout();
    const order = [...new Set(parsed.order.filter(isColumn))];
    // The five main columns are always in the order, even if a stored one lost some.
    for (const column of BASE_COLUMNS) if (!order.includes(column)) order.push(column);
    const hidden = (Array.isArray(parsed.hidden) ? parsed.hidden.filter(isColumn) : []).filter((column) => order.includes(column) && !LOCKED.has(column));
    const widths: Partial<Record<DeskColumn, number>> = {};
    for (const [column, width] of Object.entries(parsed.widths ?? {})) if (isColumn(column) && typeof width === 'number' && Number.isFinite(width)) widths[column] = Math.max(MIN_WIDTH, Math.round(width));
    const layout: DeskLayout = { order, hidden: [...new Set(hidden)], widths, frozen: null };
    return isColumn(parsed.frozen) && isShown(layout, parsed.frozen) ? { ...layout, frozen: parsed.frozen } : layout;
  } catch {
    return defaultLayout();
  }
}

/** Where a workspace's layout is kept on this device. */
export const layoutKey = (workspace: string) => `cashflow-desk-columns:${workspace}`;

export function loadLayout(workspace: string, store: Pick<Storage, 'getItem'> | null = safeStorage()): DeskLayout {
  try {
    return readLayout(store?.getItem(layoutKey(workspace)) ?? null);
  } catch {
    return defaultLayout();
  }
}

export function saveLayout(workspace: string, layout: DeskLayout, store: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()): void {
  try {
    if (layoutChanged(layout)) store?.setItem(layoutKey(workspace), JSON.stringify(layout));
    else store?.removeItem(layoutKey(workspace));
  } catch {
    // A private window or full storage: the layout lasts the visit.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/*
 * The grid. A column with no width set keeps today's share of the room (wide, or narrowed while the peek is open); one
 * dragged or fitted is that many px. Around them: the waiting row's circle first, the typing row's Record last.
 */
const TRACK = {
  wide: { date: '6.5rem', description: 'minmax(0,2fr)', category: 'minmax(0,1.7fr)', paid: 'minmax(0,1.2fr)', amount: '8rem', workspace: 'minmax(0,1fr)', event: 'minmax(0,1fr)', goal: 'minmax(0,1fr)', balance: '8.5rem' },
  peek: { date: '6.25rem', description: 'minmax(0,1.6fr)', category: 'minmax(0,1.4fr)', paid: 'minmax(0,1fr)', amount: '7.25rem', workspace: 'minmax(0,1fr)', event: 'minmax(0,1fr)', goal: 'minmax(0,1fr)', balance: '8rem' },
} as const satisfies Record<'wide' | 'peek', Record<DeskColumn, string>>;
/** The least room a column with no width set is drawn in: what the table's own width adds up. */
const LEAST: Record<DeskColumn, number> = { date: 100, description: 140, category: 120, paid: 110, amount: 116, workspace: 100, event: 100, goal: 100, balance: 128 };
const LEAD = 28;
const LAST = 72;

/** The table's `grid-template-columns`: the circle, each column shown, and Record (taking what is left once every column has a width). */
export function gridTemplate(layout: DeskLayout, mode: 'wide' | 'peek'): string {
  const shown = visibleColumns(layout);
  const tracks = shown.map((column) => (layout.widths[column] ? `${layout.widths[column]}px` : TRACK[mode][column]));
  const flexible = tracks.some((track) => track.includes('fr'));
  const last = mode === 'wide' ? '4.5rem' : '4.25rem';
  return ['1.75rem', ...tracks, flexible ? last : `minmax(${last},1fr)`].join(' ');
}

/** The table's least width: wider than its box, it slides sideways. */
export function tableMinWidth(layout: DeskLayout): number {
  return LEAD + LAST + visibleColumns(layout).reduce((sum, column) => sum + (layout.widths[column] ?? LEAST[column]), 0) + visibleColumns(layout).length + 1;
}

/** The sort words of a column's menu, by the kind of data it holds; the first is the order it opens in. */
export const SORT_CHOICES: Record<ColumnKind, readonly { dir: 'asc' | 'desc'; label: string }[]> = {
  date: [
    { dir: 'asc', label: 'Sort old to new' },
    { dir: 'desc', label: 'Sort new to old' },
  ],
  number: [
    { dir: 'asc', label: 'Sort low to high' },
    { dir: 'desc', label: 'Sort high to low' },
  ],
  text: [
    { dir: 'asc', label: 'Sort A to Z' },
    { dir: 'desc', label: 'Sort Z to A' },
  ],
  list: [
    { dir: 'asc', label: 'Sort A to Z' },
    { dir: 'desc', label: 'Sort Z to A' },
  ],
};
