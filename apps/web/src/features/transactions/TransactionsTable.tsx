import { formatMinor } from '@expanses/core';
import type { AccountRow, PurchasePayer, TransactionView } from '@expanses/db';
import { Lock, Maximize2, RotateCcw, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, cx } from '../../ui';
import { payerLine } from '../sharing/sharing-copy';
import type { RowBook } from '../workspaces/filing';
import { SwitchToEdit } from '../workspaces/SwitchToEdit';
import type { CellPick } from './cell-look';
import type { ComboAdd } from './CellCombo';
import { isEditable } from './draft';
import { type ListRow, showsPaidWith } from './list-model';
import { QuickRowEditor, ROW_GRID, type RowOptions, useDeskColumns } from './QuickRowEditor';
import { type PasteMark, type PastedRow, pastedCategories, rememberedCategory, rememberedPaid } from './paste-categories';
import { missingCells, pasteColumns } from './paste-sheets';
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
   * The Mac table's paste (owner 2026-12-04, like Sheets): the rows a paste read land at once — each one with a date, an
   * amount and a payment method recorded, the rest waiting in place — with one toast and one ⌘Z for them all. Absent, a
   * paste lands as rows waiting (`keepPasted`).
   */
  landPasted?: (rows: PastedRow[]) => void;
  /** Records drafts a paste made that read whole, together (`onRecorded` hears each draft and its transaction). */
  recordDrafts?: (items: readonly { id: string; values: QuickValues }[], onRecorded: (draftId: string, transactionId: string) => void) => Promise<boolean>;
  /** Takes a paste back whole: what it recorded voided, every row it made let go. */
  takeBackPaste?: (recorded: readonly { draftId: string; transactionId: string }[], draftIds: readonly string[]) => Promise<boolean>;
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

/** Where a new card or account added from a Payment method cell is put once saved: a row waiting, or the typing row. */
export type AddedPaidTarget = { draftId: string; values: QuickValues } | { set: (accountId: string) => void };

/** The wide Cashflow's table (Mac Cashflow D, owner 2026-12-04 like Sheets) draws the typing row and a draft in its own columns. */
interface DeskLayout {
  /** The zebra's second shade, as the recorded row in its place would wear it. */
  striped?: boolean;
  /** Picked with ⌘-click: the accent, as a picked recorded row. */
  selected?: boolean;
  /**
   * A press on the row with ⌘ (Ctrl off a Mac) or ⇧ held: picks it (⌘ adds or takes it out, ⇧ every row from the last
   * one clicked to this one) rather than typing in it.
   */
  onPick?: (keys: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => void;
  /** A plain press on the row: the rows picked step aside while it is typed in, and a ⇧-click reaches from here. */
  onPress?: () => void;
  /** Not recorded: Mail's blue dot in the first column, and what hovering it says ("Not recorded — needs a payment method"). */
  dot?: string | null;
  /** A row typed or pasted into the table: once it has a date, an amount and a payment method, leaving it records it. */
  records?: boolean;
  /** The open icon at the end of the Note cell, shown on hover: the row in the side peek. */
  onOpen?: () => void;
  /** "＋ Add credit card" and "＋ Add account" at the foot of the Payment method list: the new one comes back chosen. */
  addPaid?: (kind: 'card' | 'account', typed: string, target: AddedPaidTarget) => void;
}

/** The two adds every Payment method list ends with on the Mac table, naming what is typed. */
export function paidAdds(typed: string, pick: (kind: 'card' | 'account') => void): ComboAdd[] {
  const named = typed ? ` “${typed}”` : '';
  return [
    { key: 'add-card', label: `＋ Add credit card${named}`, onPick: () => pick('card') },
    { key: 'add-account', label: `＋ Add account${named}`, onPick: () => pick('account') },
  ];
}

/** The open icon (lucide maximize-2, grey, no word, no box) at the right end of a row's Note cell, shown on hover. */
export function OpenRowIcon({ name, onOpen }: { name: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="open-row"
      aria-label={`Open ${name || 'row'}`}
      title="Open"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className="absolute top-1/2 right-[4px] flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-[5px] text-[var(--ph-ink-3)] opacity-0 group-hover:opacity-100 hover:text-[var(--ph-ink-2)] focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--mac-accent)]"
    >
      <Maximize2 size={15} strokeWidth={2} aria-hidden />
    </button>
  );
}

/** Mail's unread dot (about 9 px, the system blue) in a not-recorded row's first column; hovering it says what it needs. */
export function NotRecordedDot({ title }: { title: string }) {
  return (
    <span data-testid="not-recorded-dot" role="img" aria-label={title} title={title} className="flex h-[22px] w-[22px] items-center justify-center">
      <span aria-hidden className="block h-[9px] w-[9px] rounded-full bg-[var(--mk-blue)]" />
    </span>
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
  const columns = useDeskColumns();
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
  const focusDate = () => {
    const date = frame.current?.querySelector<HTMLInputElement>('input[aria-label="Row date"]');
    date?.focus();
    date?.select();
  };
  /*
   * The Mac table (owner 2026-12-04, like Sheets): a row typed here is recorded when it is left — Return, Tab past its
   * last cell, a click on another row — never mid-typing. One with a date, an amount and a payment method is recorded;
   * one missing any of them waits in place, not recorded, with its blue dot. Once only, however it is left.
   */
  const committing = useRef(false);
  const commit = (then: 'next' | 'stay') => {
    if (!touched || busy || committing.current) return false;
    committing.current = true;
    const snapshot = values;
    void (needs.length === 0 ? handlers.recordTyped(snapshot) : handlers.keepTyped(snapshot)).then((ok) => {
      committing.current = false;
      if (!ok) return;
      reset();
      if (then === 'next') focusDate();
    });
    return true;
  };
  // A card or account added from the Payment method list: a row already typed waits for it (and records itself once it
  // is chosen); an empty one simply has it chosen.
  const addPaid = (kind: 'card' | 'account', typed: string) => {
    if (!desk?.addPaid) return;
    if (!touched) {
      desk.addPaid(kind, typed, { set: (accountId) => setValues((v) => ({ ...v, accountId, cardId: '' })) });
      return;
    }
    committing.current = true;
    const snapshot = values;
    void handlers.keepPasted([snapshot]).then((made) => {
      committing.current = false;
      const id = made?.[0];
      if (!id) return;
      reset();
      desk.addPaid?.(kind, typed, { draftId: id, values: snapshot });
    });
  };

  return (
    <div
      ref={frame}
      data-testid="typing-row"
      title={desk ? 'Type a row: Tab moves along, Return records it. Or paste rows from a spreadsheet: they land from the cell clicked, column by column' : undefined}
      className={desk ? 'border-t border-dashed border-[var(--ph-chevron)]' : 'border-b border-slate-200 bg-slate-50/60'}
      onBlur={
        desk
          ? (event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              // The window losing the keyboard leaves the cell focused: that is no leaving of the row.
              window.setTimeout(() => {
                if (frame.current?.contains(document.activeElement)) return;
                commit('stay');
              }, 0);
            }
          : undefined
      }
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
        onSubmit={() => {
          if (desk) commit('next');
          else if (touched && !busy) void record();
        }}
        onReturn={desk ? () => commit('next') || true : undefined}
        onCancel={reset}
        onTabOut={desk ? () => commit('next') : undefined}
        paidTail={desk?.addPaid ? (typed) => paidAdds(typed, (kind) => addPaid(kind, typed)) : undefined}
        onDescriptionBlur={() => {
          const description = values.description.trim();
          if (!description || values.categoryId) return;
          void handlers.guessCategory(description, values.accountId || null).then((categoryId) => {
            if (!categoryId) return;
            setValues((v) => (v.categoryId ? v : { ...v, categoryId }));
            setGuessed(true);
          });
        }}
        onPaste={(text, html, column) => {
          // Notion's whole rows (their page links, no cells) would land as notes: the desk says how to copy cells instead.
          if (desk && isNotionPageLinks(text, html)) {
            setNotice(NOTION_ROWS_LINE);
            return true;
          }
          const rows = parsePastedRows(text);
          if (rows.length === 0) return false;
          setNotice(null);
          // Read in the columns this table shows; a header row (taken, never kept) may name them in any order. The desk's
          // paste lands from the cell clicked, column by column, as a sheet's does (`pasteColumns`).
          const cells = pastedCells(rows, desk ? 'desk' : 'row', desk ? pasteColumns(column, columns) : null);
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
            // The Mac table lands them at once (owner 2026-12-04): recorded where they read whole, the rest waiting.
            if (handlers.landPasted) {
              handlers.landPasted(rows);
              return null;
            }
            return handlers.keepPasted(
              rows.map((row) => row.values),
              rows.map((row) => row.mark),
            );
          });
          // The keyboard leaves the typing row, so ⌘Z next is the table's (the whole paste back), not the cell's.
          if (desk) (document.activeElement as HTMLElement | null)?.blur?.();
          return true;
        }}
        actions={
          // The desk's row has no Record of its own (owner 2026-12-04): leaving it records it.
          desk ? null : (
            <>
              <Button className="px-2.5 py-1.5" disabled={!touched || needs.length > 0 || busy} title={needs.length ? `Needs ${needWords(needs)}` : 'Record this row'} onClick={() => void record()}>
                Record
              </Button>
              <Button variant="ghost" className="px-2 py-1.5 text-xs" disabled={!touched || busy} title="Keep it as not recorded, to finish later" onClick={() => void handlers.keepTyped(values).then((ok) => ok && reset())}>
                Later
              </Button>
            </>
          )
        }
      />
      {/* The desk's typing row is the table's last row and says nothing under it but the guess, or why a paste was not
          taken; how to type and paste is said on its hover. */}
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
  // The Mac table (owner 2026-12-04): a row of its own, left with a date, an amount and a payment method, records itself.
  const recordsNow = (next: QuickValues) => !!desk?.records && readQuick(next, accounts, today, baseCurrency, { categoryLater: true }).needs.length === 0;

  return (
    <div
      data-testid={isDraft ? 'not-recorded-row' : 'table-row'}
      data-row-id={desk ? row.id : undefined}
      data-selected={desk?.selected || undefined}
      className={cx(
        desk && 'group',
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
        if (!same(latest.current, initial)) void handlers.saveDraft(row.id, latest.current, recordsNow(latest.current));
      }}
    >
      <QuickRowEditor
        layout={desk ? 'desk' : 'row'}
        categoryGuessed={guess && values.categoryId === guess.categoryId ? guess.hint : null}
        paidGuessed={paidGuess && paymentKey(values.accountId, values.cardId) === paidGuess.key ? paidGuess.hint : null}
        paidPending={values.accountId ? null : paidPending}
        cellRow={desk ? row.id : undefined}
        pickedCell={pickedCell}
        lead={isDraft && desk?.dot ? <NotRecordedDot title={desk.dot} /> : undefined}
        marks={isDraft && desk ? missingCells(needs) : []}
        noteEnd={desk?.onOpen ? <OpenRowIcon name={values.description} onOpen={desk.onOpen} /> : undefined}
        paidTail={desk?.addPaid ? (typed) => paidAdds(typed, (kind) => desk.addPaid?.(kind, typed, { draftId: row.id, values: latest.current })) : undefined}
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
            // The desk's row has no buttons of its own (owner 2026-12-04): leaving it records it; ⌘Return, ⌫ on the row picked.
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
