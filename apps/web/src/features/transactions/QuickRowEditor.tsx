import { categoryPath, formatMinor, matchCategory, matchPayment, parseLooseAmount, type PaymentOption } from '@expanses/core';
import type { AccountRow, CardRow } from '@expanses/db';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { moneyHolders } from '../../lib/queries';
import { offeredCategories } from '../categories/offered';
import { amountInput } from '../../lib/grouped-field';
import { cx } from '../../ui';
import { CategoryIcon } from '../categories/CategoryIcon';
import { cellCorner, cellLook, cellMarks, type CellPick } from './cell-look';
import type { CellColumn } from './cell-range';
import { CellCombo, type ComboAdd, type ComboOption } from './CellCombo';
import { BASE_COLUMNS, type DeskColumn } from './desk-columns';
import { foldName, lastFourOf, matchLastFour, matchPasted, pastedPayerOptions, payerOptions, paymentKey, type QuickValues, shownPaymentKey } from './quick-row';

/** Date, description, amount, paid with, category, then whatever the row can do. Shared by the list and the table. */
export const ROW_GRID = 'grid grid-cols-[5.5rem_minmax(0,1.6fr)_7.5rem_minmax(0,1.3fr)_minmax(0,1.1fr)_9.5rem] items-center gap-px';

/**
 * The wide screen's Cashflow table (Mac Cashflow D): a waiting row's circle (option A, 2026-11-21), Date, Note,
 * Category, Payment method, Amount (as the table opens: A4 moves and hides them), then what the row can do (what a category counts as is the peek's to say, not a column's). The typing row lays its cells out in this order too, so Tab moves along the columns as they read. The
 * columns themselves are the table's to say (`--desk-cols`, one of `DESK_COLUMNS`), so every row narrows at once.
 */
export const DESK_GRID = 'grid grid-cols-[var(--desk-cols)] items-center gap-px';

/**
 * The table's columns: `wide` across the box; `peek` while the side peek takes the right of the page. A narrow first one
 * for a waiting row's circle; Note and Category get the room first, Amount is as wide as a figure and no wider, and the
 * last column holds the typing row's Record whole.
 */
export const DESK_COLUMNS = {
  // Date holds another year's whole "13 Sep 2025", a waiting row's or a recorded one's.
  wide: '1.75rem 6.5rem minmax(0,2fr) minmax(0,1.7fr) minmax(0,1.2fr) 8rem 4.5rem',
  peek: '1.75rem 6.25rem minmax(0,1.6fr) minmax(0,1.4fr) minmax(0,1fr) 7.25rem 4.25rem',
} as const;

const CELL = 'h-9 w-full rounded-md bg-transparent px-2 text-body md:text-sm focus:bg-white focus:outline-2 focus:outline-slate-900';
const MISSING = 'bg-amber-50 ring-1 ring-amber-400 ring-inset';
/** The desk table's cell: 13 px, as tall as the rows under it, the Mac accent around the one being typed in. */
const DESK_CELL = 'h-[30px] w-full rounded-[5px] bg-transparent px-2 text-[13px] placeholder:text-[var(--ph-ink-3)] focus:bg-[var(--ph-surface)] focus:outline-2 focus:outline-[var(--mac-accent)]';
/**
 * A waiting row's cells read in the recorded rows' own colours (Mac Cashflow option E): the date grey, Paid with in the
 * second ink, the rest in ink. Set on the cell, which its field takes (`color: inherit`), so a picked row can turn it white.
 */
const DESK_TONE: Partial<Record<CellColumn, string>> = { date: 'text-[var(--ph-ink-3)]', paid: 'text-[var(--ph-ink-2)]' };

export type RowOptions = ReturnType<typeof buildRowOptions>;

/**
 * The columns the wide table shows, in their order (A4, owner 2026-12-02): Cashflow's own layout, moved and hidden as
 * its titles say. Every desk row draws its cells in this order, so Tab and the blue cells follow what is on screen.
 * Review and every other table keep the five main columns.
 */
export const DeskColumnsContext = createContext<readonly DeskColumn[]>(BASE_COLUMNS);
export const useDeskColumns = () => useContext(DeskColumnsContext);

/**
 * The choices for the paid-with and category cells. Built once per list, not once per row. Categories are narrowed
 * by `offeredCategories` — the app's one category filter, so the cell offers exactly what `CategoryPicker` offers;
 * money accounts are never narrowed, because one bank account pays for every book.
 */
export function buildRowOptions(
  accounts: readonly AccountRow[],
  cards: readonly CardRow[],
  inOpenBook: (a: AccountRow) => boolean = () => true,
  /** Which categories belong to a category set. They belong to an event (§6), so no picker offers them. */
  membership: Record<string, unknown> = {},
  /** False while the queries these lists come from are still loading; the cells wait rather than offer nothing. */
  ready = true,
  /** The digits an account with no card shows beside its name (a bank account's number, a wallet's phone), by account. */
  numbers: Readonly<Record<string, string>> = {},
  /** Whose categories the Category cell offers: spending's (Cashflow's rows), or money in's (a capture of income in Review). */
  kind: 'expense' | 'income' = 'expense',
) {
  const money = moneyHolders(accounts);
  const toCombo = (option: PaymentOption): ComboOption => ({
    value: paymentKey(option.accountId, option.cardId),
    label: option.accountName,
    meta: option.last4 ?? undefined,
    keywords: option.holderName ?? undefined,
  });
  // The cell says what paid, so it offers only what can: never a locked deposit, never a house.
  const payments = payerOptions(money, cards, '');
  // A paste may also name a card or account switched off "For spending" (owner, 2026-11-22); picking by hand may not.
  const pasteable = pastedPayerOptions(money, cards);
  const paid: ComboOption[] = payments.map(toCombo);
  const categoryRows = offeredCategories(accounts, kind, membership, inOpenBook);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const categories: ComboOption[] = categoryRows
    .map((a) => ({
      value: a.id,
      label: a.name,
      detail: a.parentId ? byId.get(a.parentId)?.name : undefined,
      keywords: categoryPath([...accounts], a.id),
      icon: <CategoryIcon categoryId={a.id} accounts={accounts} size="xs" />,
    }))
    .sort((x, y) => (x.keywords ?? '').localeCompare(y.keywords ?? ''));
  const categoryMatch = categoryRows.map((a) => ({ id: a.id, name: a.name, parentName: a.parentId ? (byId.get(a.parentId)?.name ?? null) : null }));
  const foldedMatch = categoryMatch.map((o) => ({ ...o, name: foldName(o.name), parentName: o.parentName === null ? null : foldName(o.parentName) }));
  return {
    ready,
    /**
     * The paid-with list for one row. Built here rather than handed over whole, because what a row may offer
     * depends on what it already names: a purchase recorded against a house still has to show the house, and one
     * recorded against a card account with no card named still has to show that account. `key` is a `paymentKey`.
     */
    paidFor: (key: string): ComboOption[] => (key && !paid.some((option) => option.value === key) ? payerOptions(money, cards, key).map(toCombo) : paid),
    /** The key a row's Paid with cell shows its account and card by (`shownPaymentKey`): the one its choice has. */
    shownKey: (accountId: string, cardId: string | null | undefined) => shownPaymentKey(accountId, cardId, cards),
    categories,
    resolvePaid: (text: string) => {
      const hit = matchPayment(text, payments);
      return hit ? paymentKey(hit.accountId, hit.cardId) : null;
    },
    resolveCategory: (text: string) => matchCategory(text, categoryMatch),
    /**
     * A pasted Category cell (the wide table's paste, and a range of its cells): as typed, else with accents left out
     * and "&" read as "and" on both sides (`foldName`) — "Cafe" names "Café", "Food and Drink" names "Food & Drink".
     */
    resolvePastedCategory: (text: string) => matchCategory(text, categoryMatch) ?? matchCategory(foldName(text), foldedMatch),
    /**
     * A pasted Paid with cell (the wide table's paste, and a range of its cells): four digits — bare or after a mask —
     * name the one card or account showing them (`matchLastFour`), else nothing; any other text reads as a typed one.
     * Either way, only when nothing for spending matches, the cards and accounts switched off "For spending" are
     * matched too (`matchPasted`, owner 2026-11-22): an old list names cards since put aside.
     */
    resolvePastedPaid: (text: string) => {
      const four = lastFourOf(text);
      if (four) return matchPasted((options) => matchLastFour(four, options, numbers), payments, pasteable);
      const hit = matchPasted((options) => matchPayment(text, options), payments, pasteable);
      return hit ? paymentKey(hit.accountId, hit.cardId) : null;
    },
    /**
     * Whether a paste may fill a Paid with cell with this way to pay (`paymentKey`), as one remembered from an earlier
     * paste: one offered by hand, or one switched off "For spending" (`pastedPayerOptions`).
     */
    pasteMayName: (key: string) => pasteable.some((option) => paymentKey(option.accountId, option.cardId) === key),
  };
}

export function QuickRowEditor({
  values,
  onChange,
  needs,
  options,
  actions,
  onSubmit,
  onCancel,
  currency,
  autoFocus = false,
  className,
  onDescriptionBlur,
  onPaste,
  layout = 'row',
  categoryGuessed,
  paidGuessed,
  paidPending,
  cellRow,
  pickedCell,
  onTabOut,
  lead,
  placeholders = false,
  categoryCell,
  marks = [],
  paidTail,
  noteEnd,
  onReturn,
}: {
  values: QuickValues;
  onChange: (patch: Partial<QuickValues>) => void;
  needs: readonly string[];
  options: RowOptions;
  actions: ReactNode;
  onSubmit: () => void;
  onCancel: () => void;
  currency: string;
  autoFocus?: boolean;
  /** Replaces the editing frame, for a row that sits among others in the table. */
  className?: string;
  onDescriptionBlur?: () => void;
  /**
   * Handed text (and its HTML, when the clipboard has some) pasted into a cell, and the column of the cell pasted into
   * (the desk's paste lands from there, `pasteColumns`); true when taken as rows.
   */
  onPaste?: (text: string, html: string, column: CellColumn) => boolean;
  /** `desk`: the wide Cashflow table's column order (`DESK_GRID`). */
  layout?: 'row' | 'desk';
  /** The category was filled in by a guess (a paste's): why, said on the cell. */
  categoryGuessed?: string | null;
  /** Paid with was filled in from what this device remembers of a paste's cell: why, said on the cell. */
  paidGuessed?: string | null;
  /** Paid with pasted as text that names nothing in cicis yet: shown in the cell, and what the cell offers to add. */
  paidPending?: { text: string | null; adds: readonly ComboAdd[] } | null;
  /**
   * A desk row's id, which marks each of its cells for a range of blue cells (`useCellRange`): `data-cell` and
   * `data-cell-row` on the cell. Left out on the typing row, which is no part of a range.
   */
  cellRow?: string;
  /** What this row's cells show of the blue cells (`cell-look`), if any. */
  pickedCell?: CellPick | null;
  /**
   * The desk's Tab on the last cell (Amount): true when the row took it (the typing row keeps itself as waiting and
   * starts a fresh one). Otherwise Tab goes on to the next row's Date, as a spreadsheet does.
   */
  onTabOut?: () => boolean;
  /** The desk's first column: a waiting row's circle; blank on the typing row. */
  lead?: ReactNode;
  /** A blank cell of a row in the table says its column's word in grey (Review's rows: something missing). */
  placeholders?: boolean;
  /** In place of the Category cell's list: a transfer's "to which account" (Review), which has no category. */
  categoryCell?: ReactNode;
  /**
   * The Mac table's not-recorded row (owner 2026-12-04): the empty cells it needs before it records, each with a small red
   * corner (Sheets' invalid cell) and its column's word in grey.
   */
  marks?: readonly ('date' | 'amount' | 'paid')[];
  /** What the Payment method cell's list always ends with (`CellCombo`'s `tail`): "＋ Add credit card", "＋ Add account". */
  paidTail?: (typed: string) => readonly ComboAdd[];
  /** At the right end of the Note cell: the row's open icon, shown on hover. */
  noteEnd?: ReactNode;
  /** The desk's plain Return in a cell: true when the row took it (the typing row records itself and starts afresh). */
  onReturn?: () => boolean;
}) {
  const columns = useDeskColumns();
  const paste = (column: CellColumn) => (event: React.ClipboardEvent<HTMLInputElement>) => {
    if (onPaste?.(event.clipboardData.getData('text/plain'), event.clipboardData.getData('text/html'), column)) event.preventDefault();
  };
  const pasteInto = (column: CellColumn) => (onPaste ? (text: string, html: string) => onPaste(text, html, column) : undefined);
  // The desk marks no cell as missing (option E): a blank cell is just blank, and Record stays grey until none is.
  const missing = (cell: string) => layout !== 'desk' && needs.includes(cell);
  const CELL_ = layout === 'desk' ? DESK_CELL : CELL;
  const dense = layout === 'desk';
  // A row of the table (not the typing row): no word in a blank cell, and its figure read as the recorded rows print it
  // ("Rp 320.000") until the cell is typed in.
  const inTable = layout === 'desk' && !!cellRow;
  const hint = (word: string, column?: CellColumn) => (inTable && !placeholders && !(column && (marks as readonly string[]).includes(column)) ? undefined : word);
  const [amountFocused, setAmountFocused] = useState(false);
  const amountMinor = inTable && !amountFocused ? parseLooseAmount(values.amount, currency) : null;
  // Typed, the figure groups as it goes ("250.000"), held plain ("250000") for every reader, as main's amount fields do
  // (`amountInput`; the typed-dot rule: in rupiah a "." is ignored, in a cents currency it is the decimal).
  const grouped = amountInput(values.amount, currency, (amount) => onChange({ amount }));
  const amountShown = amountMinor !== null && values.amount.trim() !== '' ? formatMinor(amountMinor, currency) : grouped.value;
  const date = (
    <input
      key="date"
      aria-label="Row date"
      autoComplete="off"
      placeholder={hint('Date', 'date')}
      value={values.date}
      onPaste={paste('date')}
      onChange={(event) => onChange({ date: event.target.value })}
      className={cx(CELL_, 'tabular', missing('date') && MISSING)}
    />
  );
  const description = (
    <input
      key="description"
      aria-label="Row description"
      autoComplete="off"
      autoFocus={autoFocus}
      placeholder={layout === 'desk' ? hint('Note') : 'Description'}
      value={values.description}
      onPaste={paste('description')}
      onBlur={onDescriptionBlur}
      onChange={(event) => onChange({ description: event.target.value })}
      className={cx(CELL_, missing('description') && MISSING)}
    />
  );
  const amount = (
    <input
      key="amount"
      aria-label={`Row amount (${currency})`}
      autoComplete="off"
      inputMode="decimal"
      placeholder={hint('Amount', 'amount')}
      value={amountShown}
      onPaste={paste('amount')}
      onFocus={() => setAmountFocused(true)}
      onBlur={() => setAmountFocused(false)}
      onChange={grouped.onChange}
      className={cx(CELL_, 'tabular text-right', missing('amount') && MISSING)}
    />
  );
  const paid = (
    <CellCombo
      key="paid"
      label="Row payment method"
      dense={dense}
      placeholder={layout === 'desk' ? hint('Payment method', 'paid') : 'Name or last digits'}
      value={options.shownKey(values.accountId, values.cardId)}
      options={options.paidFor(options.shownKey(values.accountId, values.cardId))}
      resolve={options.resolvePaid}
      disabled={!options.ready}
      invalid={missing('paid with')}
      guessed={paidGuessed}
      pending={paidPending}
      tail={paidTail}
      onPaste={pasteInto('paid')}
      onChange={(key) => {
        const [accountId = '', cardId = ''] = key.split(':');
        onChange({ accountId, cardId });
      }}
    />
  );
  const category = (
    <CellCombo
      key="category"
      label="Row category"
      dense={dense}
      placeholder={layout === 'desk' ? hint('Category') : 'Search categories'}
      value={values.categoryId}
      options={options.categories}
      resolve={options.resolveCategory}
      disabled={!options.ready}
      invalid={missing('category')}
      guessed={categoryGuessed}
      onPaste={pasteInto('category')}
      onChange={(categoryId) => onChange({ categoryId })}
    />
  );
  const ends = (
    <div key="actions" className={cx('flex items-center gap-1 pl-1', layout === 'desk' ? 'justify-start' : 'justify-end')}>
      {actions}
    </div>
  );
  // A desk row's cells are marked for a range of blue cells, and drawn blue while in one (`cell-look`).
  const cell = (column: CellColumn, node: ReactNode) =>
    layout === 'desk' && cellRow ? (
      <div key={column} data-col={column} {...cellMarks(column, cellRow, pickedCell)} className={cx('relative min-w-0 rounded-[5px]', DESK_TONE[column], cellLook(column, pickedCell))}>
        {node}
        {column === 'description' && noteEnd}
        {cellCorner(column, pickedCell)}
        {(marks as readonly string[]).includes(column) && (
          // Sheets' invalid-cell mark: a small red triangle in the cell's top right corner.
          <span aria-hidden data-testid="missing-corner" className="pointer-events-none absolute top-0 right-0 h-0 w-0 border-t-[7px] border-l-[7px] border-t-[#e0352b] border-l-transparent" />
        )}
      </div>
    ) : (
      <div key={column} data-col={column} className="min-w-0">
        {node}
      </div>
    );
  const byColumn: Partial<Record<DeskColumn, ReactNode>> = {
    date: cell('date', date),
    description: cell('description', description),
    category: cell('category', categoryCell ?? category),
    paid: cell('paid', paid),
    amount: cell('amount', amount),
  };
  const cells =
    layout === 'desk'
      ? [
          <div key="lead" className="flex items-center justify-center">
            {lead}
          </div>,
          // A column a row typed in has nothing for (Workspace, Event, Goal, Balance) stands blank.
          ...columns.map((column) => byColumn[column] ?? <div key={column} data-col={column} aria-hidden className="min-w-0" />),
          ends,
        ]
      : [date, description, amount, paid, category, ends];
  return (
    <div
      data-quick-row={layout === 'desk' || undefined}
      className={cx(layout === 'desk' ? DESK_GRID : ROW_GRID, className ?? 'rounded-lg bg-white p-0.5 ring-2 ring-slate-900')}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') {
          event.preventDefault();
          // The wide table (owner, 2026-11-24, Notion's and a sheet's way): Return ends the cell's typing — what was typed
          // is kept, and a row's cell is picked (`useCellRange`) — and ⌘Return records the row. The phone's row: Return.
          if (layout !== 'desk' || event.metaKey || event.ctrlKey) onSubmit();
          else if (!onReturn?.()) (event.target as HTMLElement).blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        } else if (event.key === 'Tab' && layout === 'desk' && !event.altKey && !event.metaKey && !event.ctrlKey) {
          // The cells go in the columns' order on screen (Date › Note › Category › Payment method › Amount as the table
          // opens); past either end, the next or last row's.
          const fields = [...event.currentTarget.querySelectorAll<HTMLInputElement>('[data-col] input')];
          const out = !event.shiftKey && event.target === fields[fields.length - 1];
          const back = event.shiftKey && event.target === fields[0];
          if (!out && !back) return;
          if (out && onTabOut?.()) {
            event.preventDefault();
            return;
          }
          const next = neighbourCell(event.currentTarget, out ? 1 : -1);
          if (!next) return;
          event.preventDefault();
          next.focus();
          next.select();
        }
      }}
    >
      {cells}
    </div>
  );
}

/**
 * The cell a desk row's Tab goes to past its ends: the next row's Date, or with ⇧ the row before's Amount. Rows typed in
 * place are the waiting rows and the typing row, in the order the table shows them; null past the last (or first).
 */
function neighbourCell(row: HTMLElement, step: 1 | -1): HTMLInputElement | null {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-quick-row]')];
  const other = rows[rows.indexOf(row) + step];
  const fields = [...(other?.querySelectorAll<HTMLInputElement>('[data-col] input') ?? [])];
  return (step === 1 ? fields[0] : fields[fields.length - 1]) ?? null;
}
