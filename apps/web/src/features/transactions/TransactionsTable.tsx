import { formatMinor } from '@expanses/core';
import type { AccountRow, PurchasePayer, TransactionView } from '@expanses/db';
import { Check, Lock, RotateCcw, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, cx } from '../../ui';
import { payerLine } from '../sharing/sharing-copy';
import type { RowBook } from '../workspaces/filing';
import { SwitchToEdit } from '../workspaces/SwitchToEdit';
import type { CellPick } from './cell-look';
import type { ComboAdd } from './CellCombo';
import { isEditable } from './draft';
import { type ListRow, showsPaidWith } from './list-model';
import { QuickRowEditor, ROW_GRID, type RowOptions } from './QuickRowEditor';
import { type PasteMark, type PastedRow, pastedCategories, rememberedCategory, rememberedPaid } from './paste-categories';
import { needWords } from './need-words';
import { ReceiptLink } from './ReceiptLink';
import { groupedAmountCell, isNotionPageLinks, isQuickEditable, NOTION_ROWS_LINE, type PastedCells, parsePastedRows, pastedCells, paymentKey, quickFromDraft, quickFromTransaction, type QuickValues, readQuick, shortDate, valuesFromCells } from './quick-row';
import { macV2 } from '../../ui/mac-detail';

export interface TableHandlers {
  busy: string | null;
  /** Posts a typed row. Resolves false when it could not, so the row keeps what was typed. */
  recordTyped: (values: QuickValues) => Promise<boolean>;
  /** Keeps a typed row as not recorded, to finish later. */
  keepTyped: (values: QuickValues) => Promise<boolean>;
  /**
   * Keeps pasted rows as not recorded. Resolves to the drafts made (in the order pasted), or null when none could be.
   * `marks` (the desk's) say, row by row, how a category was guessed and which unmatched name it had.
   */
  keepPasted: (rows: QuickValues[], marks?: PasteMark[], onMade?: (ids: string[]) => void) => Promise<string[] | null>;
  /**
   * The desk's paste check (E1): the rows a paste read, handed over to be checked in a sheet before they land. Absent,
   * a paste lands at once (`keepPasted`).
   */
  checkPasted?: (rows: (PastedRow & { cells: PastedCells })[]) => void;
  /** The category history files this note under, paid with this account first when one is chosen. */
  guessCategory: (description: string, accountId: string | null) => Promise<string | null>;
  /** Saves a recorded row's cells. An edit replaces the row: `onSaved` hears the new row's id. */
  saveRecorded: (id: string, values: QuickValues, onSaved?: (replacement: string) => void) => Promise<boolean>;
  /** `onRecorded` hears the transaction a Record posted (the desk's toast takes it back with Undo). */
  saveDraft: (id: string, values: QuickValues, record: boolean, onRecorded?: (transactionId: string) => void) => Promise<boolean>;
  /** Takes recorded drafts back to waiting: each one's transaction voided, the draft reopened (the desk toast's Undo). */
  unrecord?: (recorded: readonly { draftId: string; transactionId: string }[]) => Promise<boolean>;
  /** The desk's ⌫ toast's Undo: the waiting rows discarded wait again, as they were. */
  undiscard?: (draftIds: readonly string[]) => Promise<boolean>;
  dismissDraft: (id: string) => Promise<boolean>;
  deleteRecorded: (id: string) => Promise<boolean>;
  /** Whether this row may be copied into a new one: the one rule the swipe, the receipt and the route share. */
  canDuplicate: (tx: TransactionView) => boolean;
  /** Opens the Add screen on a copy of this row. */
  duplicate: (id: string) => void;
  /** The full form, for a row too involved to edit as cells. */
  renderForm: (tx: TransactionView, onDone: () => void) => ReactNode;
  /** A trade's money half, by its transaction: the holding whose page corrects it, so its units stay in step. */
  tradeHoldings: ReadonlyMap<string, string>;
  /** The workspace a row has to be opened in before it can be edited; null when this one will do. */
  elsewhereOf: (transactionId: string) => RowBook | null;
  /**
   * False while an owner-wide list is still finding out which workspace each row belongs to: no badge has come
   * back yet, so no row may be edited — an edit made in that window could re-file another workspace's spending.
   */
  filingKnown: boolean;
  /**
   * Who paid, for a purchase in a shared workspace (household sharing spec §11): the account cell says what they paid
   * with, and a purchase another member paid for is corrected in the full form rather than in cells. Null for one paid
   * from this member's own account (`payerToShow`), whose cell names it by its digits.
   */
  payerOf?: (tx: TransactionView) => PurchasePayer | null;
  /** Posted here against another member's placeholder, known before the payers query answers. */
  paidByOther?: (tx: TransactionView) => boolean;
}

/**
 * A waiting row's Record on the desk (option E): black while the row is complete, grey while a cell is blank — the one
 * thing, with its ✕, that tells a waiting row from a recorded one.
 */
const DESK_RECORD =
  'inline-flex shrink-0 items-center rounded-[6px] bg-[var(--ph-ink)] px-[9px] py-[2px] text-[11.5px] font-medium text-[var(--ph-surface)] disabled:bg-[var(--ph-chevron)] disabled:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mac-accent)]';

const same = (a: QuickValues, b: QuickValues) => (Object.keys(a) as (keyof QuickValues)[]).every((key) => a[key] === b[key]);
const currencyOf = (values: QuickValues, accounts: readonly AccountRow[], base: string) => accounts.find((a) => a.id === values.accountId)?.currency ?? base;

/** Deleting asks twice, in place. */
function TwoTap({ busy, label, onConfirm }: { busy: boolean; label: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={armed ? `Click again to ${label.toLowerCase()}` : label}
      title={armed ? 'Click again' : label}
      onBlur={() => setArmed(false)}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      className={cx(
        'inline-flex items-center justify-center text-xs font-medium',
        'h-8 rounded-lg px-2',
        armed ? 'bg-red-700 text-white' : 'text-slate-400 hover:bg-slate-100 hover:text-red-700',
      )}
    >
      {armed ? 'Sure?' : <X size={16} aria-hidden />}
    </button>
  );
}

/** The wide Cashflow's table (Mac Cashflow D, option E) draws the typing row and a waiting draft in its own columns. */
interface DeskLayout {
  /** The zebra's second shade, as the recorded row in its place would wear it. */
  striped?: boolean;
  /** Picked with ⌘-click (Record N): the accent, as a picked recorded row. */
  selected?: boolean;
  /**
   * A press on the row with ⌘ (Ctrl off a Mac) or ⇧ held: picks it (⌘ adds or takes it out, ⇧ every row from the last
   * one clicked to this one) rather than typing in it.
   */
  onPick?: (keys: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => void;
  /** A plain press on the row: the rows picked step aside while it is typed in, and a ⇧-click reaches from here. */
  onPress?: () => void;
  /**
   * A waiting row's circle (option A, owner 2026-11-21): `off` when unticked; a click (⇧ for a range) turns it. A row
   * that cannot be recorded draws it dashed and takes no tick.
   */
  tick?: { off: boolean; onToggle: (shift: boolean) => void };
}

/**
 * A waiting row's circle in the desk's first column: blue with a tick while it goes with the header's Record N, an
 * empty blue ring once unticked, dashed grey while a date, amount or Paid with is missing (its hover says which).
 */
function TickButton({ ready, on, needs, description, onToggle }: { ready: boolean; on: boolean; needs: readonly string[]; description: string; onToggle: (shift: boolean) => void }) {
  const name = description || 'row';
  return (
    <button
      type="button"
      data-testid="waiting-tick"
      data-tick={ready ? (on ? 'on' : 'off') : 'missing'}
      role="checkbox"
      aria-checked={ready && on}
      aria-disabled={!ready || undefined}
      aria-label={ready ? `Record ${name}` : `${name}: needs ${needWords(needs)}`}
      title={ready ? (on ? 'Goes with Record in the header · click to leave it out' : 'Left out · click to record it with the others') : `Needs ${needWords(needs)}`}
      onClick={(event) => {
        if (ready) onToggle(event.shiftKey);
      }}
      className="flex h-[22px] w-[22px] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--mac-accent)]"
    >
      <span
        aria-hidden
        className={cx(
          'flex h-[15px] w-[15px] items-center justify-center rounded-full',
          !ready ? 'border-[1.5px] border-dashed border-[var(--ph-ink-3)]' : on ? 'bg-[var(--mac-accent)] text-white' : 'border-[1.5px] border-[var(--mac-accent)]',
        )}
      >
        {ready && on && <Check size={10} strokeWidth={3} />}
      </span>
    </button>
  );
}

export function TypingRow({
  options,
  accounts,
  today,
  baseCurrency,
  handlers,
  desk,
}: {
  options: RowOptions;
  accounts: readonly AccountRow[];
  today: string;
  baseCurrency: string;
  handlers: TableHandlers;
  desk?: DeskLayout;
}) {
  const blank = (carry?: QuickValues): QuickValues => ({ date: carry?.date ?? shortDate(today, today), description: '', amount: '', accountId: carry?.accountId ?? '', cardId: carry?.cardId ?? '', categoryId: '' });
  const [values, setValues] = useState<QuickValues>(() => blank());
  const [guessed, setGuessed] = useState(false);
  // A paste that could not be read as rows, and why (the desk's line under the row).
  const [notice, setNotice] = useState<string | null>(null);
  const touched = values.description !== '' || values.amount !== '' || values.categoryId !== '';
  // The desk records a row once its date, amount and Paid with read; no category files it under Uncategorised.
  const { needs } = readQuick(values, accounts, today, baseCurrency, { categoryLater: !!desk });
  const busy = handlers.busy === 'typing';

  // The date and the account carry down to the next row, since a batch is usually one day and one card.
  const reset = () => {
    setValues(blank(values));
    setGuessed(false);
  };
  const record = async () => {
    if (needs.length === 0 ? await handlers.recordTyped(values) : await handlers.keepTyped(values)) reset();
  };
  const frame = useRef<HTMLDivElement>(null);
  // The desk's Tab past Amount keeps the row as it is, waiting with its Record, and the fresh row's Date takes the typing.
  const keepAndGoOn = () => {
    if (!touched || busy) return false;
    void handlers.keepTyped(values).then((ok) => {
      if (!ok) return;
      reset();
      const date = frame.current?.querySelector<HTMLInputElement>('input[aria-label="Row date"]');
      date?.focus();
      date?.select();
    });
    return true;
  };

  return (
    <div
      ref={frame}
      data-testid="typing-row"
      title={desk ? 'Type a row: Tab moves along, ⌘Return records it. Or paste from a spreadsheet: Date · Note · Category · Payment method · Amount (or with a header row, any order)' : undefined}
      className={desk ? 'border-t border-dashed border-[var(--ph-chevron)]' : 'border-b border-slate-200 bg-slate-50/60'}
    >
      <QuickRowEditor
        layout={desk ? 'desk' : 'row'}
        values={values}
        onChange={(patch) => {
          if ('categoryId' in patch) setGuessed(false);
          setValues((v) => ({ ...v, ...patch }));
        }}
        needs={touched ? needs : []}
        options={options}
        currency={currencyOf(values, accounts, baseCurrency)}
        className="p-0.5"
        onSubmit={() => touched && !busy && void record()}
        onCancel={reset}
        onTabOut={desk ? keepAndGoOn : undefined}
        onDescriptionBlur={() => {
          const description = values.description.trim();
          if (!description || values.categoryId) return;
          void handlers.guessCategory(description, values.accountId || null).then((categoryId) => {
            if (!categoryId) return;
            setValues((v) => (v.categoryId ? v : { ...v, categoryId }));
            setGuessed(true);
          });
        }}
        onPaste={(text, html) => {
          // Notion's whole rows (their page links, no cells) would land as notes: the desk says how to copy cells instead.
          if (desk && isNotionPageLinks(text, html)) {
            setNotice(NOTION_ROWS_LINE);
            return true;
          }
          const rows = parsePastedRows(text);
          if (rows.length === 0) return false;
          setNotice(null);
          // Read in the columns this table shows; a header row (taken, never kept) may name them in any order.
          const cells = pastedCells(rows, desk ? 'desk' : 'row');
          // A Paid with cell reads four digits as the card or account showing them, and may name one switched off
          // "For spending" (`resolvePastedPaid`); the desk reads a Category cell with accents left out and "&" as "and"
          // (`resolvePastedCategory`).
          const paid = options.resolvePastedPaid;
          const category = desk ? options.resolvePastedCategory : options.resolveCategory;
          const read = cells.map((each) => ({ cells: each, values: valuesFromCells(each, { paid, category }, today) }));
          if (read.length === 0) return true;
          if (!desk) {
            void handlers.keepPasted(read.map((row) => row.values));
            return true;
          }
          // The desk fills a category the paste left empty, or named in words no category has, and a Paid with it remembers
          // (a name or a Notion link), as `pastedCategories` says.
          const offered = (categoryId: string) => options.categories.some((option) => option.value === categoryId);
          // A remembered way to pay came from a paste, so it may be one switched off "For spending" (`pasteMayName`).
          const offeredPaid = options.pasteMayName;
          const ctx = { remembered: (name: string) => rememberedCategory(name), history: handlers.guessCategory, offered, rememberedPaid: (name: string) => rememberedPaid(name), offeredPaid };
          void pastedCategories(read, ctx).then((rows) => {
            // The Mac table checks them in a sheet first (E1); Add there lands them as this did.
            if (handlers.checkPasted) {
              handlers.checkPasted(rows.map((row, i) => ({ ...row, cells: read[i]!.cells })));
              return null;
            }
            return handlers.keepPasted(
              rows.map((row) => row.values),
              rows.map((row) => row.mark),
            );
          });
          return true;
        }}
        actions={
          <>
            {desk ? (
              <button type="button" className={DESK_RECORD} disabled={!touched || needs.length > 0 || busy} title={needs.length ? `Needs ${needWords(needs)}` : 'Record this row'} onClick={() => void record()}>
                Record
              </button>
            ) : (
              <Button className="px-2.5 py-1.5" disabled={!touched || needs.length > 0 || busy} title={needs.length ? `Needs ${needWords(needs)}` : 'Record this row'} onClick={() => void record()}>
                Record
              </Button>
            )}
            {/* The desk's row keeps an unfinished row with ⌘Return alone, as its hover says: no second button. */}
            {!desk && (
              <Button variant="ghost" className="px-2 py-1.5 text-xs" disabled={!touched || busy} title="Keep it as not recorded, to finish later" onClick={() => void handlers.keepTyped(values).then((ok) => ok && reset())}>
                Later
              </Button>
            )}
          </>
        }
      />
      {/* The desk's typing row is the table's last row and says nothing under it (option E) but the guess, or why a
          paste was not taken; how to type and paste is said on its hover. */}
      {desk ? (
        <>
          {guessed && <p className="px-2.5 pb-1 text-[11px] text-[var(--ph-ink-3)]">Category guessed from the last time this was bought here</p>}
          {notice && (
            <p data-testid="paste-notice" role="status" className="px-2.5 pb-1.5 text-[11.5px] text-[var(--ph-ink-2)]">
              {notice}
            </p>
          )}
        </>
      ) : (
        <p className="px-2.5 pb-1.5 text-xs text-slate-500">
          {guessed ? 'Category guessed from the last time this was bought here · ' : ''}Type a row and press <kbd>Enter</kbd> · paste rows straight from a spreadsheet · an incomplete row waits as not recorded
        </p>
      )}
    </div>
  );
}

export function EditableRow({
  row,
  options,
  accounts,
  today,
  baseCurrency,
  handlers,
  desk,
  guess,
  paidGuess,
  paidPending,
  pickedCell,
}: {
  row: ListRow;
  options: RowOptions;
  accounts: readonly AccountRow[];
  today: string;
  baseCurrency: string;
  handlers: TableHandlers;
  desk?: DeskLayout;
  /** A pasted row's category filled in by a guess: marked as guessed while the row still names it. */
  guess?: { categoryId: string; hint: string } | null;
  /** Its Paid with filled in from what this device remembers (a `paymentKey`): marked so while the row still names it. */
  paidGuess?: { key: string; hint: string } | null;
  /** Its Paid with pasted as text naming nothing in cicis yet (the desk's): kept in the cell, with what to add for it. */
  paidPending?: { text: string | null; adds: readonly ComboAdd[] } | null;
  /** What this row's cells show of the desk's blue cells (`cell-look`), if any. */
  pickedCell?: CellPick | null;
}) {
  const isDraft = row.kind === 'draft';
  const read = isDraft ? quickFromDraft(row.draft!, today, accounts) : quickFromTransaction(row.tx!, today);
  // The desk's table prints a waiting row's figure grouped, as every row beside it is ("320.000", not "320000").
  const initial = desk ? groupedAmountCell(read, currencyOf(read, accounts, baseCurrency)) : read;
  const [values, setValuesState] = useState(initial);
  // Leaving the row saves a draft; the cell being left settles its own value in the same moment, so the
  // save reads the newest values from here rather than from a render that has not happened yet.
  const latest = useRef(values);
  const setValues = (next: QuickValues | ((v: QuickValues) => QuickValues)) => {
    latest.current = typeof next === 'function' ? next(latest.current) : next;
    setValuesState(latest.current);
  };
  const initialKey = JSON.stringify(initial);
  // Once a save lands the row is read again; what it now holds is the new starting point.
  useEffect(() => {
    latest.current = JSON.parse(initialKey) as QuickValues;
    setValuesState(latest.current);
  }, [initialKey]);
  const dirty = !same(values, initial);
  // The desk records a row once its date, amount and Paid with read; no category files it under Uncategorised.
  const { needs } = readQuick(values, accounts, today, baseCurrency, { categoryLater: !!desk });
  const busy = handlers.busy === row.id;

  const save = () => {
    if (isDraft) void handlers.saveDraft(row.id, values, needs.length === 0);
    else if (dirty && needs.length === 0) void handlers.saveRecorded(row.id, values);
  };

  return (
    <div
      data-testid={isDraft ? 'not-recorded-row' : 'table-row'}
      data-row-id={desk ? row.id : undefined}
      data-selected={desk?.selected || undefined}
      className={cx(
        desk
          ? // The desk draws a waiting row as a recorded one (option E): no amber, the zebra, the accent once picked.
            cx(
              desk.selected && !macV2
                ? // Pale blue, as a picked recorded row in the v1 look (owner, 2026-11-24).
                  'rounded-[10px] bg-[var(--mk-sel)] text-[var(--ph-ink)]'
                : desk.selected
                ? // White on the accent, as a picked recorded row; the category's mark on white, or it sinks into the blue.
                  'bg-[var(--mac-accent)] text-white [&_[data-tick]>span]:border-white [&_[data-tick=on]>span]:bg-white [&_[data-tick=on]>span]:text-[var(--mac-accent)] [&_[data-cell]]:text-white [&_[data-testid=category-mark]]:bg-white! [&_input:focus]:text-[var(--ph-ink)]'
                : cx('text-[var(--ph-ink)]', desk.striped && 'bg-[var(--mac-zebra)]'),
            )
          : cx('border-b border-slate-100', isDraft && 'bg-amber-50/70 shadow-[inset_3px_0_0_#f59e0b]', !isDraft && dirty && 'bg-indigo-50/60 shadow-[inset_3px_0_0_#6366f1]'),
      )}
      onMouseDown={
        desk
          ? (event) => {
              // A press the blue cells took (⇧-click stretching a range already two cells long) is theirs alone.
              if (event.button !== 0 || event.defaultPrevented || (event.target as HTMLElement).closest('button')) return;
              if (event.metaKey || event.ctrlKey || event.shiftKey) {
                // ⌘-click and ⇧-click pick rows (Record N), as on a recorded row: the cell is not typed in.
                event.preventDefault();
                (document.activeElement as HTMLElement | null)?.blur?.();
                desk.onPick?.({ metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey });
              } else desk.onPress?.();
            }
          : undefined
      }
      onBlur={(event) => {
        // A draft keeps what was typed as soon as the row is left, the way a sheet does.
        if (!isDraft || event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        if (!same(latest.current, initial)) void handlers.saveDraft(row.id, latest.current, false);
      }}
    >
      <QuickRowEditor
        layout={desk ? 'desk' : 'row'}
        categoryGuessed={guess && values.categoryId === guess.categoryId ? guess.hint : null}
        paidGuessed={paidGuess && paymentKey(values.accountId, values.cardId) === paidGuess.key ? paidGuess.hint : null}
        paidPending={values.accountId ? null : paidPending}
        cellRow={desk ? row.id : undefined}
        pickedCell={pickedCell}
        lead={
          isDraft && desk?.tick ? (
            <TickButton ready={needs.length === 0 && !busy} on={!desk.tick.off} needs={needs} description={values.description} onToggle={desk.tick.onToggle} />
          ) : undefined
        }
        values={values}
        onChange={(patch) => setValues((v) => ({ ...v, ...patch }))}
        needs={isDraft || dirty ? needs : []}
        options={options}
        currency={currencyOf(values, accounts, baseCurrency)}
        className={desk ? 'px-0.5' : 'p-0.5'}
        onSubmit={save}
        onCancel={() => setValues(initial)}
        actions={
          isDraft ? (
            // The desk's waiting row has no buttons of its own (option A): its circle and the header's Record N, Return,
            // and ⌫ on the row picked.
            desk ? null : (
              <>
                <Button className="px-2.5 py-1.5" disabled={needs.length > 0 || busy} title={needs.length ? `Needs ${needWords(needs)}` : 'Record this row'} aria-label={`Record ${values.description || 'row'}`} onClick={() => void handlers.saveDraft(row.id, values, true)}>
                  Record
                </Button>
                <TwoTap busy={busy} label="Discard" onConfirm={() => void handlers.dismissDraft(row.id)} />
              </>
            )
          ) : dirty ? (
            <>
              <Button className="px-2.5 py-1.5" disabled={needs.length > 0 || busy} title={needs.length ? `Needs ${needWords(needs)}` : 'Save the change'} onClick={save}>
                Save
              </Button>
              <Button variant="ghost" className="px-2 py-1.5" aria-label="Undo changes" title="Undo changes" onClick={() => setValues(initial)}>
                <RotateCcw size={15} aria-hidden />
              </Button>
            </>
          ) : (
            <>
              <ReceiptLink transactionId={row.id} description={row.description} />
              <TwoTap busy={busy} label="Delete" onConfirm={() => void handlers.deleteRecorded(row.id)} />
            </>
          )
        }
      />
    </div>
  );
}

function LockedRow({ row, today, handlers }: { row: ListRow; today: string; handlers: TableHandlers }) {
  const [form, setForm] = useState(false);
  const tx = row.tx!;
  // Money back on a purchase reads as money in.
  const sign = row.refund ? '+' : row.type === 'expense' ? '−' : row.type === 'income' ? '+' : '';
  // A holding owned before the app is bought against Opening Balances, but it is a purchase, not an account's first balance.
  const pastPurchase = row.type === 'opening' && handlers.tradeHoldings.has(tx.id);
  const kind = pastPurchase
    ? 'Past purchase'
    : { debt: 'Lend & borrow', transfer: row.transferName ?? 'Transfer', opening: 'Opening balance', correction: 'Balance correction' }[row.type as 'debt' | 'transfer' | 'opening' | 'correction'];
  const why = row.refund ? 'a refund' : row.type === 'expense' ? 'split or priced in another currency' : row.type === 'income' ? 'income' : 'money moving between accounts';
  // Only a row that could be edited at all is sent off to another workspace to do it.
  const elsewhere = row.deleted || !isEditable(tx) ? null : handlers.elsewhereOf(tx.id);
  // The form behind "Open in form" saves like any other edit, so it waits for the filing too.
  const editable = !row.deleted && isEditable(tx) && handlers.filingKnown;
  return (
    <div data-testid="table-row" className={cx('border-b border-slate-100', row.deleted && 'opacity-50')}>
      <div className={cx(ROW_GRID, 'p-0.5 text-sm', row.deleted && 'line-through')}>
        <span className="tabular truncate px-2 text-slate-500">{shortDate(row.date, today)}</span>
        <span className="truncate px-2">
          {row.description}
        </span>
        <span className={cx('tabular truncate px-2 text-right font-medium', (row.type === 'income' || row.refund) && 'text-[var(--ph-up-tone)]', kind && 'text-slate-500')}>
          {sign}
          {formatMinor(Math.abs(row.amountMinor), row.currency)}
        </span>
        <span className="truncate px-2 text-slate-600">
          {handlers.payerOf?.(tx) ? (
            payerLine(handlers.payerOf(tx)!)
          ) : // A transfer to a partner names both sides ("BCA → Dewi"), as the list's row does.
          !showsPaidWith(row, handlers.paidByOther?.(tx) ?? false) ? null : (
            <>
              {row.accountLabel}
              {row.last4 && <span className="tabular ml-1 text-xs">{row.last4}</span>}
            </>
          )}
        </span>
        <span className="truncate px-2 text-slate-600">{kind ? <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-500">{kind}</span> : row.categoryName && row.moreCounted ? `${row.categoryName} +${row.moreCounted}` : row.categoryName}</span>
        <span className="flex items-center justify-end gap-1 pl-1">
          <ReceiptLink transactionId={tx.id} description={row.description} />
          {/* A trade is edited on its holding's page, reached from its receipt's Open holding: no link on the row. */}
          {handlers.tradeHoldings.has(tx.id) ? null : elsewhere ? (
            <SwitchToEdit book={elsewhere} className="px-2 text-right" />
          ) : (
            editable && (
              <button type="button" onClick={() => setForm((open) => !open)} title={`Edited in the form: ${why}`} className="inline-flex items-center gap-1 px-2 text-xs text-slate-500 underline underline-offset-2 hover:text-slate-900">
                <Lock size={12} aria-hidden />
                Open in form
              </button>
            )
          )}
        </span>
      </div>
      {form && (
        <div className="space-y-1 px-2 pb-3">
          {handlers.renderForm(tx, () => setForm(false))}
          <div className="flex justify-end gap-1">
            {!handlers.tradeHoldings.has(tx.id) && handlers.canDuplicate(tx) && (
              <button type="button" onClick={() => handlers.duplicate(tx.id)} className="rounded-lg px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100">
                Duplicate
              </button>
            )}
            <TwoTap busy={handlers.busy === tx.id} label="Delete" onConfirm={() => void handlers.deleteRecorded(tx.id)} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Every transaction as a sheet: typed into, pasted into, corrected cell by cell. Rows not recorded sit
 * among the rest, told apart by their colour and the Record button at the end.
 */
export function TransactionsTable({
  rows,
  options,
  accounts,
  today,
  baseCurrency,
  handlers,
  empty,
}: {
  rows: readonly ListRow[];
  options: RowOptions;
  accounts: readonly AccountRow[];
  today: string;
  baseCurrency: string;
  handlers: TableHandlers;
  empty: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="min-w-[54rem]">
        <div className={cx(ROW_GRID, 'border-b border-slate-200 px-0.5 py-1.5 text-xs font-medium text-slate-500')}>
          <span className="px-2">Date</span>
          <span className="px-2">Description</span>
          <span className="px-2 text-right">Amount</span>
          <span className="px-2">Payment method</span>
          <span className="px-2">Category</span>
          <span />
        </div>
        <TypingRow options={options} accounts={accounts} today={today} baseCurrency={baseCurrency} handlers={handlers} />
        {rows.length === 0 && <div className="px-3 py-6 text-center text-sm text-slate-500">{empty}</div>}
        {rows.map((row) => {
          const key = row.kind === 'draft' ? `d:${row.id}` : `t:${row.id}`;
          // A row filed in another workspace is shown but not edited: the cells here offer this workspace's
          // categories, so saving one would move it. It waits for its own workspace to be opened.
          // A purchase another member paid for is posted here against their placeholder, which no cell offers: it is
          // corrected in the full form, which keeps them as its payer (household sharing spec §4.4).
          const theirs = row.kind !== 'draft' && (handlers.paidByOther?.(row.tx!) ?? false);
          if (row.kind === 'draft' || (!row.deleted && handlers.filingKnown && !handlers.tradeHoldings.has(row.id) && !handlers.elsewhereOf(row.id) && isQuickEditable(row.tx!) && !theirs)) {
            return <EditableRow key={key} row={row} options={options} accounts={accounts} today={today} baseCurrency={baseCurrency} handlers={handlers} />;
          }
          return <LockedRow key={key} row={row} today={today} handlers={handlers} />;
        })}
      </div>
    </div>
  );
}
