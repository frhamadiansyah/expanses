import { formatMinor } from '@expanses/core';
import type { AccountRow, CaptureSource, DraftRow } from '@expanses/db';
import { Card, cx } from '../../ui';
import { type SwipeAction, type SwipeHint, SwipeRow } from '../../ui/SwipeRow';
import { CategoryIcon, UnknownCategoryMark } from '../categories/CategoryIcon';
import { DayHeader } from '../transactions/DayHeader';
import { CaptureTypeMark } from './CaptureTypeMark';
import { captureRowView, draftDays, effectiveCategory } from './capture-view';
import { draftShowsEvent } from '../events/event-mode';
import { RowEventBadge } from '../events/EventMode';
import { useSharedEventSummaries } from '../events/shared-queries';
import { useIsBookShared } from '../../lib/queries';
import { PaidWith, useEventName } from '../transactions/TransactionRow';
import { type PaidWithReader, paidWithReader } from '../transactions/list-model';
import { useCardsWithArchived, useRowDigits } from '../cards/card-queries';
import { useMemo } from 'react';

/**
 * The phone's queue, drawn the way Cashflow draws what is already recorded: a card per day headed by the day and
 * what it came to, and in it one row per capture — the category's circle, the category as the title, where it
 * came from and which account underneath, the figure on the right.
 *
 * What a capture still has to be told is said in the warning tone where the answer would stand: a yellow "?" and
 * "Choose category" for the category, "Which account?" for the account. The gestures are the queue's own: right to
 * record, left for Discard, a tap into the Add-style screen.
 */
export function DraftDays({
  drafts,
  accounts,
  sourceOf,
  busy,
  onOpen,
  onSwipeRight,
  discardActions,
  recordHint,
  guesses,
}: {
  drafts: readonly DraftRow[];
  accounts: readonly AccountRow[];
  sourceOf: (draft: DraftRow) => CaptureSource | null;
  /** The draft whose write is going out, drawn faded. */
  busy: string | null;
  onOpen: (draft: DraftRow) => void;
  onSwipeRight: (draft: DraftRow) => void;
  /** What stands behind the row once it is dragged left. */
  discardActions: (draft: DraftRow) => readonly SwipeAction[];
  /** What the ground under a right drag shows. */
  recordHint: SwipeHint;
  /** What the history of a merchant guesses for drafts with no category, by draft id: shown as if set. */
  guesses?: Readonly<Record<string, string | null>>;
}) {
  // What paid is named as Cashflow names it: a card or a numbered account by its digits (`paidWithReader`).
  const cards = useCardsWithArchived().data;
  const digits = useRowDigits();
  const reader = useMemo(() => paidWithReader(accounts, cards ?? [], digits), [accounts, cards, digits]);
  return (
    <>
      {draftDays(drafts).map((day) => (
        <Card key={day.date} className="mb-3">
          <DayHeader date={day.date} net={day.net} currency={day.currency} />
          <ul className="divide-y divide-slate-100">
            {day.drafts.map((draft) => (
              <li key={draft.id} className={cx('list-none', busy === draft.id && 'opacity-50')}>
                <SwipeRow
                  enabled
                  testId="draft-row"
                  onSwipeRight={() => onSwipeRight(draft)}
                  rightHint={recordHint}
                  actions={discardActions(draft)}
                >
                  {(suppressClick) => (
                    <button
                      type="button"
                      onClick={() => {
                        if (suppressClick()) return;
                        onOpen(draft);
                      }}
                      className="block w-full bg-[var(--ph-surface)] text-left focus-visible:outline-2 focus-visible:outline-slate-900"
                    >
                      <DraftFace draft={draft} accounts={accounts} reader={reader} source={sourceOf(draft)} categoryId={effectiveCategory(draft, guesses)} />
                    </button>
                  )}
                </SwipeRow>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </>
  );
}

/** One capture's face: `TransactionRow`'s layout, with the questions still open said where their answers go. */
function DraftFace({
  draft,
  accounts,
  reader,
  source,
  categoryId,
}: {
  draft: DraftRow;
  accounts: readonly AccountRow[];
  reader: PaidWithReader;
  source: CaptureSource | null;
  categoryId: string | null;
}) {
  const view = captureRowView(draft, source);
  const transfer = draft.kind === 'transfer';
  const category = categoryId ? accounts.find((account) => account.id === categoryId) : undefined;
  const known = (id: string | null) => (id ? accounts.find((account) => account.id === id) : undefined);
  const from = known(draft.accountId);
  const to = known(draft.toAccountId);
  const warn = (text: string) => <span>{text}</span>;
  // Captured in event mode (screen 4): the event it will be recorded in puts its plane on the icon, as on every list.
  const sharedEvents = useSharedEventSummaries().data ?? {};
  const bookShared = useIsBookShared();
  const eventName = useEventName(draftShowsEvent(draft.eventId, sharedEvents, bookShared) ? (draft.eventId ?? null) : null);

  return (
    <span className="flex items-center gap-3 py-2">
      <span className="relative inline-flex shrink-0">
        {transfer || category ? (
          <CategoryIcon categoryId={category?.id ?? null} accounts={accounts} transfer={transfer} />
        ) : (
          <UnknownCategoryMark />
        )}
        {eventName && <RowEventBadge name={eventName} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-subheadline font-medium">
          {transfer ? 'Transfer' : category ? category.name : warn('Choose category')}
        </span>
        <span className="block truncate text-footnote text-slate-500">
          {view.type && <CaptureTypeMark type={view.type} />}
          {draft.description}
          {' · '}
          {/* Named as a Cashflow row names it: "4417" for a card, "4821 → 5521" for a transfer between numbered accounts. */}
          {transfer ? (
            <>
              {from ? reader.sideText(from.id, from.name, draft.cardId) : warn('Which account?')}
              {' → '}
              {to ? reader.sideText(to.id, to.name, draft.cardId) : warn('To which account?')}
            </>
          ) : from ? (
            <PaidWith row={reader.one(from.id, draft.cardId)} />
          ) : (
            warn('Which account?')
          )}
          {view.merged && ` · ${view.merged.toLowerCase()}`}
        </span>
      </span>
      <span
        className={cx(
          'tabular shrink-0 text-subheadline font-semibold whitespace-nowrap',
          draft.kind === 'expense' && 'text-[var(--ph-alarm-tone)]',
          draft.kind === 'income' && 'text-[var(--ph-up-tone)]',
        )}
      >
        {formatMinor(Math.abs(draft.amountMinor), draft.currency)}
      </span>
    </span>
  );
}
