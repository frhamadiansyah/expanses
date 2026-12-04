import { groupedMajorString, parseLooseAmount, parseLooseDate } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { type ReactNode, useRef, useState } from 'react';
import { canPayWith } from '../../lib/account-types';
import { moneyHolders } from '../../lib/queries';
import { useCards } from '../cards/card-queries';
import { CategoryPicker } from './CategoryPicker';
import { CellBulkField } from './CellBulkField';
import { blockText, type CellAssignment, type CellChange, type CellColumn, type CellTarget, CELL_COLUMNS, changeLine, planChange, type SkipReason } from './cell-range';
import type { ListRow } from './list-model';
import { rememberedCategory, rememberedPaid } from './paste-categories';
import { PaymentSheet } from './PaymentSheet';
import type { RowOptions } from './QuickRowEditor';
import { isQuickEditable, notionKey, paymentOptions, quickFromDraft, quickFromTransaction, type QuickValues, shortDate, withoutNotionLinks } from './quick-row';
import type { TableHandlers } from './TransactionsTable';
import { useCellRange } from './useCellRange';
import type { UndoStack } from './undo-stack';
import { cashflowFigure } from './cashflow-desk-model';
import { blockLine, sumFigures, sumLine } from './table-figures';

/*
 * Mac Cashflow's blue cells (`cell-range`, owner 2026-11-18): a range down Date, Note, Category, Paid with or Amount,
 * across waiting drafts and recorded rows alike. A draft's cells change as its own cells save it (`saveDraft`, kept as
 * not recorded); a recorded row's as the account table's cells save it (`saveRecorded`) — the same reading, the same
 * set-aside question, the same refusals — and a row the table never lets be changed in cells is skipped, and said.
 * One Undo puts the whole change back, by the same paths.
 */

const same = (a: QuickValues, b: QuickValues) => (Object.keys(a) as (keyof QuickValues)[]).every((key) => a[key] === b[key]);

/** How many cells the rows' changes changed: a block's row counts each column it changed. */
const cellCount = (changes: readonly CellChange<QuickValues>[]) =>
  changes.reduce((sum, change) => sum + Math.max(1, CELL_COLUMNS.filter((column) => JSON.stringify(fieldsOf(change.before, column)) !== JSON.stringify(fieldsOf(change.after, column))).length), 0);

/** The fields a column's cell holds. */
function fieldsOf(values: QuickValues, column: CellColumn): Partial<QuickValues> {
  switch (column) {
    case 'date':
      return { date: values.date };
    case 'description':
      return { description: values.description };
    case 'amount':
      return { amount: values.amount };
    case 'category':
      return { categoryId: values.categoryId };
    case 'paid':
      return { accountId: values.accountId, cardId: values.cardId };
  }
}

export function useCashflowCells({
  rows,
  today,
  accounts,
  rowOptions,
  handlers,
  saveDraft,
  readOnly,
  baseCurrency,
  onStart,
  onRecord,
  undo: stack,
  onLook,
  onMenu,
  recordsWhole,
}: {
  /** The table's Undo and Redo (`undo-stack`): each change is put on it, and the line's Undo is its top. */
  undo: UndoStack;
  onLook?: (id: string) => void;
  onMenu?: Parameters<typeof useCellRange>[0]['onMenu'];
  rows: readonly ListRow[];
  /** The workspace's currency: what a sum of picked amounts is said in (`cashflowFigure`). */
  baseCurrency: string;
  today: string;
  accounts: readonly AccountRow[];
  rowOptions: RowOptions;
  handlers: TableHandlers;
  /** A draft's own save (the desk's, which also keeps what a paste taught). */
  saveDraft: TableHandlers['saveDraft'];
  readOnly: boolean;
  onStart: () => void;
  /** ⌘Return on picked cells: records the waiting rows they are in. */
  onRecord: (ids: readonly string[]) => void;
  /**
   * Whether a not-recorded row, its cells changed to these, records itself (the Mac table like Sheets, 2026-12-04: a row
   * of the table's own, once it has a date, an amount and a payment method). Its Undo puts it back waiting, as it was.
   */
  recordsWhole?: (id: string, values: QuickValues) => boolean;
}) {
  const cards = useCards().data ?? [];
  const ids = rows.map((row) => row.id);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const [note, setNote] = useState<{ text: string; entry: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<{ column: 'category' | 'paid'; ids: string[] } | null>(null);
  const recordedBy = useRef<Map<CellChange<QuickValues>, string>>(new Map());

  /** What a row holds now, or why it cannot take a change here: the account table's own rules for its cells. */
  const targetOf = (row: ListRow): CellTarget<QuickValues> => {
    if (row.kind === 'draft' && row.draft) return { id: row.id, draft: true, values: quickFromDraft(row.draft, today, accounts), refusal: null };
    const tx = row.tx;
    const refuse = (refusal: SkipReason): CellTarget<QuickValues> => ({ id: row.id, draft: false, values: null, refusal });
    if (!tx || readOnly || !handlers.filingKnown || row.deleted || row.instalment || row.sharedTransfer) return refuse('read only');
    if (handlers.elsewhereOf(tx.id)) return refuse('another workspace');
    if (handlers.tradeHoldings.has(tx.id) || handlers.paidByOther?.(tx)) return refuse('read only');
    if (!isQuickEditable(tx)) return refuse('not as cells');
    return { id: row.id, draft: false, values: quickFromTransaction(tx, today), refusal: null };
  };

  /** A cell's words, as copied: what the table shows in it, so a copy pastes back to the same thing. */
  const textOf = (row: ListRow, column: CellColumn): string => {
    switch (column) {
      case 'date':
        return row.date ? shortDate(row.date, today) : row.kind === 'draft' && row.draft ? row.draft.occurredOn : '';
      case 'description':
        return row.description;
      case 'category':
        return row.categoryName ?? '';
      case 'paid':
        return [row.accountLabel, row.last4 ?? ''].filter(Boolean).join(' ');
      case 'amount':
        return row.amountMinor ? groupedMajorString(Math.abs(row.amountMinor), row.currency) : '';
    }
  };

  /** Words put into a cell, read the way a paste into the typing row reads them; null when they do not fit it. */
  const withText = (values: QuickValues, column: CellColumn, text: string): QuickValues | null => {
    const typed = text.trim();
    switch (column) {
      case 'date': {
        if (!typed) return { ...values, date: '' };
        const iso = parseLooseDate(typed, today);
        return iso ? { ...values, date: shortDate(iso, today) } : null;
      }
      case 'description':
        // An address is never put into a cell.
        return { ...values, description: notionKey(typed) ? '' : withoutNotionLinks(typed) };
      case 'amount': {
        if (!typed) return { ...values, amount: '' };
        const currency = accounts.find((a) => a.id === values.accountId)?.currency ?? 'IDR';
        return parseLooseAmount(typed, currency) !== null ? { ...values, amount: typed } : null;
      }
      case 'category': {
        if (!typed) return { ...values, categoryId: '' };
        const offered = (id: string) => rowOptions.categories.some((option) => option.value === id);
        // A Notion link names only what this device remembers it as; words are matched first, then remembered.
        const link = notionKey(typed);
        const remembered = rememberedCategory(link ?? typed);
        const id = (link ? null : rowOptions.resolvePastedCategory(typed)) ?? (remembered && offered(remembered) ? remembered : null);
        return id ? { ...values, categoryId: id } : null;
      }
      case 'paid': {
        if (!typed) return { ...values, accountId: '', cardId: '' };
        const link = notionKey(typed);
        const remembered = rememberedPaid(link ?? typed);
        const known = remembered && rowOptions.pasteMayName(remembered) ? remembered : null;
        const key = (link ? null : rowOptions.resolvePastedPaid(typed)) ?? known;
        if (!key) return null;
        const [accountId = '', cardId = ''] = key.split(':');
        return { ...values, accountId, cardId };
      }
    }
  };

  async function apply(picked: readonly string[], next: (values: QuickValues, id: string) => QuickValues | null, opts: { clearing?: boolean } = {}) {
    const targets = picked.flatMap((id) => {
      const row = byId.get(id);
      return row ? [targetOf(row)] : [];
    });
    // A recorded row keeps a cell that is pasted empty: only a draft is cleared.
    const plan = planChange(targets, next, same, opts);
    if (plan.changes.length === 0) {
      setNote({ text: changeLine(0, plan.skipped), entry: null });
      return;
    }
    // One change on the table's stack, however many cells, put there as it starts (⌘Z waits for it to land): ⌘Z (or
    // the line's Undo) puts them all back, ⇧⌘Z makes them again. A row whose save failed is left out of both.
    const changes = plan.changes.map((change) => ({ ...change }));
    const saved = new Set<CellChange<QuickValues>>();
    // The rows a change made whole and so recorded: the transaction each became, for Undo to take back first.
    recordedBy.current = new Map();
    const recorded = recordedBy.current;
    let landed = () => undefined as void;
    // The rows it touched, as they stand now (a recorded row's edit follows the row that took its place): a paste taken
    // back from its toast lets its own rows go from here and leaves the others their ⌘Z (`dropRows`).
    let live = changes;
    const entry = stack.push({
      ready: new Promise<void>((resolve) => (landed = resolve)),
      undo: () => putBack(live.filter((c) => saved.has(c)), 'before', recorded),
      redo: () => putBack(live.filter((c) => saved.has(c)), 'after', recorded),
      rows: () => live.map((change) => change.id),
      forget: (gone) => {
        live = live.filter((change) => !gone.has(change.id));
        return live.map((change) => change.id);
      },
    });
    setBusy(true);
    const failed: { id: string; reason: SkipReason }[] = [];
    try {
      for (const change of changes) {
        // A recorded row's edit replaces it: Undo puts back the row that took its place.
        const records = change.draft && !!recordsWhole?.(change.id, change.after);
        const ok = change.draft
          ? await saveDraft(change.id, change.after, records, records ? (transactionId) => void recorded.set(change, transactionId) : undefined)
          : await handlers.saveRecorded(change.id, change.after, (replacement) => (change.id = replacement));
        if (ok) saved.add(change);
        else failed.push({ id: change.id, reason: 'not saved' });
      }
    } finally {
      setBusy(false);
      landed();
    }
    if (saved.size === 0) stack.drop(entry);
    setNote({ text: changeLine(cellCount([...saved]), [...plan.skipped, ...failed]), entry: saved.size > 0 ? entry : null });
  }

  /**
   * A change put back (`before`) or made again (`after`), by the same paths. A recorded row's edit replaces it, so each
   * change follows the row that took its place, for the next Undo or Redo.
   */
  async function putBack(changes: CellChange<QuickValues>[], side: 'before' | 'after', recorded: Map<CellChange<QuickValues>, string> = new Map()) {
    setBusy(true);
    try {
      for (const change of side === 'before' ? [...changes].reverse() : changes) {
        const transactionId = recorded.get(change);
        if (change.draft && side === 'before' && transactionId) {
          // Recorded by the change: waiting again first, then its cells as they were.
          await handlers.unrecord?.([{ draftId: change.id, transactionId }]);
          recorded.delete(change);
        }
        if (change.draft) {
          const records = side === 'after' && !!recordsWhole?.(change.id, change.after);
          await saveDraft(change.id, change[side], records, records ? (id) => void recorded.set(change, id) : undefined);
        } else await handlers.saveRecorded(change.id, change[side], (replacement) => (change.id = replacement));
      }
    } finally {
      setBusy(false);
    }
    setNote(null);
  }

  /**
   * Words put into cells, as a paste puts them (a paste, one value typed for several, Find and replace): each row's
   * cells in one change, a cell whose words do not fit it left as it was (the row skipped when none fit).
   */
  function pasteCells(assignments: readonly CellAssignment[]) {
    const byRow = new Map<string, CellAssignment[]>();
    for (const one of assignments) byRow.set(one.id, [...(byRow.get(one.id) ?? []), one]);
    void apply([...byRow.keys()], (values, id) => {
      let fitted = 0;
      const after = (byRow.get(id) ?? []).reduce((now, { column, text }) => {
        // An empty line pasted over a recorded row's cell leaves it as it is: only a draft's is cleared.
        if (!text.trim() && !byId.get(id)?.draft) {
          fitted++;
          return now;
        }
        const next = withText(now, column, text);
        if (!next) return now;
        fitted++;
        return next;
      }, values);
      return fitted > 0 ? after : null;
    });
  }

  const cells = useCellRange({
    ids,
    // One rule for the whole table (Record many, owner 2026-11-18): ⇧-click picks rows — recorded and waiting alike,
    // from the last row clicked to this one — and a drag (or Esc in a cell) picks cells. Once cells are blue, ⇧-click
    // in their column stretches them, as a spreadsheet does.
    shiftExtends: () => false,
    onStart: () => {
      setNote(null);
      onStart();
    },
    copyText: (columns, picked) => blockText(picked.map((id) => columns.map((column) => textOf(byId.get(id)!, column)))),
    onPaste: (assignments) => pasteCells(assignments),
    onFill: (columns, picked) => {
      const top = byId.get(picked[0]!);
      if (!top) return;
      const target = targetOf(top);
      // Each column filled down from its own top cell, in one change.
      void apply(picked.slice(1), (values) =>
        columns.reduce<QuickValues | null>((now, column) => {
          if (!now) return null;
          return target.values ? { ...now, ...fieldsOf(target.values, column) } : withText(now, column, textOf(top, column));
        }, values),
      );
    },
    onClear: (columns, picked) => void apply(picked, (values) => columns.reduce<QuickValues | null>((now, column) => (now ? withText(now, column, '') : null), values), { clearing: true }),
    onPick: (column, picked) => {
      if (column === 'category' || column === 'paid') setPicking({ column, ids: [...picked] });
    },
    onRecord,
    onLook,
    onMenu,
    enabled: !readOnly,
  });

  const money = moneyHolders([...accounts]).filter((account) => canPayWith(account));
  const sheet: ReactNode = picking ? (
    picking.column === 'category' ? (
      <CategoryPicker
        kind="expense"
        lockKind
        title={`Category for ${picking.ids.length} rows`}
        onPick={(categoryId) => {
          setPicking(null);
          void apply(picking.ids, (values) => ({ ...values, categoryId }));
        }}
        onClose={() => setPicking(null)}
      />
    ) : (
      <PaymentSheet
        title={`Payment method, for ${picking.ids.length} rows`}
        options={paymentOptions(money, cards)}
        accounts={[...accounts]}
        cards
        onPick={(option) => {
          setPicking(null);
          void apply(picking.ids, (values) => ({ ...values, accountId: option.accountId, cardId: option.cardId ?? '' }));
        }}
        onClose={() => setPicking(null)}
      />
    )
  ) : null;

  const line: ReactNode = note ? (
    <p data-testid="cell-change" role="status" className="flex flex-wrap items-center gap-x-[10px] px-[14px] pb-[6px] text-[11.5px] text-[var(--ph-ink-2)]">
      <span>{note.text}</span>
      {note.entry !== null && note.entry === stack.top() && (
        <button type="button" disabled={busy} onClick={() => void stack.undo()} className="text-[var(--mac-accent)] hover:underline disabled:opacity-50">
          Undo
        </button>
      )}
    </p>
  ) : null;

  // One blue cell (Esc in a cell, or the arrows): what the keys do with it; several: what they do with them all.
  // Several Amount cells: what they add up to, as a sheet says it (owner 2026-11-25).
  const hint = !cells.active
    ? null
    : cells.columns.length > 1
      ? blockLine(cells.picked.length, cells.columns.length)
      : cells.picked.length === 1
      ? '1 cell · ⌘C copies · ⌘V pastes · arrows move · ⇧↓ picks more · Return types · Esc lets go'
      : cells.range?.column === 'amount'
        ? `${sumLine(sumFigures(cells.picked.flatMap((id) => (byId.has(id) ? [cashflowFigure(byId.get(id)!, baseCurrency)] : [])), baseCurrency))} · ⌘C copies`
        : `${cells.picked.length} cells · type a value for all · ⌘V pastes · ⌘D fills down · Return chooses for all · Delete clears drafts`;

  // The picker for several cells, or the one value typed for them (`CellBulkField`).
  const picker: ReactNode = (
    <>
      {sheet}
      {cells.bulk && <CellBulkField key={cells.bulk.ids.join(',')} bulk={cells.bulk} onDone={cells.submitBulk} onCancel={cells.cancelBulk} />}
    </>
  );

  return { ...cells, busy, line, picker, hint, pasteCells, textOf };
}
