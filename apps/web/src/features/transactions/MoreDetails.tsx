import { readReceiptLines, shownRate, typedRate } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { Camera, EyeOff, Hash, Plane, ShoppingCart, Split, Users } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { ratePreview } from '../../lib/rates';
import { useIsBookShared } from '../../lib/queries';
import { InputRow, RowHint } from '../../ui';
import { useEvents } from '../events/queries';
import { useSharedEventSummaries } from '../events/shared-queries';
import { ChannelSheet } from './ChannelSheet';
import { FormRow, FormRows, RowGlyph, SwitchRow } from './FormRow';
import { McSheet } from './McSheet';
import { PhotosSheet, photosSummary } from './PhotosSheet';
import { recognizePhotos } from './receipt-fill';
import { holdForm } from './receipt-split-hold';
import { SplitSheet, splitSummary } from './SplitSheet';
import { EventSheet } from './EventSheet';
import { moveHint } from './shared-move';
import { WithSheet, withSummary } from './WithSheet';
import { excludedWhole, type ExtraRow, extraRowRefusal, extraRows, type FormDraft, postingCurrency, withExcludedWhole } from './tx-form';

/** B3's lead glyph for an extra: a Lucide glyph where the mockup draws an emoji. */
// The circle every row of the add form leads with, so the extras line up with the card above them.
const glyph = (icon: ReactNode) => <RowGlyph>{icon}</RowGlyph>;

/** The pair a rate is missing for, as `resolveRates` reported it, and the day it is wanted for. */
export interface MissingRate {
  from: string;
  to: string;
  onDate: string;
}

/**
 * §4's second card: one row per extra, each showing what it holds and opening its own screen.
 *
 * It takes a draft and gives back a changed one, and knows nothing about where it is drawn — the full card opens
 * it, whether adding or correcting. One implementation: a second copy of these rows is a second place for a
 * field to be dropped, and the four fields this screen holds were dropped in silence once already.
 *
 * Which rows appear is `extraRows`'s decision, not this component's, and every row in that list is drawn here.
 * With and Photos were the last two missing: With replaces the card's old single-person "Someone owes part of
 * this" — which never caught up with the several people `splitBill` has taken since Task 5 — and Photos is the
 * first thing in the app to put a picture on a transaction while it is being recorded.
 */
export function MoreDetails({
  draft,
  onChange,
  accounts,
  missingRate,
  omit = [],
  opensSharedEvent = true,
  onPickEvent,
  shared,
  onPhotos,
  lead,
  receiptSplit = false,
  openWith = false,
}: {
  draft: FormDraft;
  onChange: (draft: FormDraft) => void;
  accounts: readonly AccountRow[];
  missingRate: MissingRate | null;
  /** Rows the caller cannot carry to the ledger — a captured draft has one category and one payer. */
  omit?: readonly ExtraRow[];
  /**
   * Whether a shared event picked while adding turns the form's rows to the event's (owner, 26 Nov 2026) — the form
   * says so through `shared`. A captured draft being confirmed says no: it is recorded, then moved in, and the Event
   * row says so before anything is saved.
   */
  opensSharedEvent?: boolean;
  /** The Event row's pick, when the form decides what a pick does (a shared event changes more than the row). */
  onPickEvent?: (eventId: string) => void;
  /**
   * A shared event is picked on a new expense: only the rows its save carries are drawn — the Event row, in the event's
   * purple and still a way to another event or None, and Split (when the event splits costs) in With's place.
   */
  shared?: { eventName: string; split: string | null; onSplit: () => void };
  /** Pictures just attached under Photos, for the form to read a receipt off. */
  onPhotos?: (files: readonly File[]) => void;
  /** A row of the caller's own drawn first in the same group — a transfer's For goal — so it reads as one of these. */
  lead?: ReactNode;
  /** Whether With may divide a bill by its photo: the form leaves for the receipt page and comes back, so only a screen of its own can. */
  receiptSplit?: boolean;
  /** Open With at once: the form has just come back from the receipt page. */
  openWith?: boolean;
}) {
  const { ws } = useApp();
  const [sheet, setSheet] = useState<null | 'event' | 'split' | 'with' | 'mcc' | 'channel' | 'photos'>(openWith ? 'with' : null);
  const set = (patch: Partial<FormDraft>) => onChange({ ...draft, ...patch });
  const sharedBook = useIsBookShared();
  const rows = extraRows(draft, accounts, { missingRate, sharedBook }).filter((row) => !omit.includes(row));
  const events = useEvents().data ?? [];
  const eventName = draft.eventId ? (events.find((event) => event.id === draft.eventId)?.name ?? '') : '';
  /*
   * On an edit the purchase already exists: tagging it into a shared event moves it there when it saves (D2), and the
   * row says so before anything is saved.
   */
  const summaries = useSharedEventSummaries().data ?? {};
  const navigate = useNavigate();
  // A captured draft (which opens no shared card) moves on Record too, so it says so the same way.
  const moving = (draft.editing || !opensSharedEvent) && draft.eventId ? summaries[draft.eventId] : undefined;
  // A split posts in the paying account's own currency (a foreign figure on a part is only shown beside it) — so
  // the row's total is read in that one, never in the currency the amount row happens to be showing. Asked of
  // `postingCurrency`, which is `amountFields`' own answer: which currency a figure is read in is decided once,
  // in the kit, and this screen re-deriving it was a second place deciding a money field's scale.
  const currency = postingCurrency(draft, accounts, ws.baseCurrency);
  /*
   * Split by category and With are exclusive, and whichever was set first is the one that stays: the other row
   * is greyed, and the reason stands under the group in the words the save would refuse it with. The rule is
   * `extraRowRefusal`'s alone — this screen only draws what it answers — and the greying is the pattern the
   * card's own Workspace row already uses for an offer that cannot be honoured.
   *
   * Refused *before* Save on purpose: both rows were drawn, both could be set, and the combination then threw
   * the split's categories away and filed their money under one of them without a word.
   */
  // Only said here while the Split row is: drawn on the card instead, its refusal stands in the category picker.
  const splitRefusal = rows.includes('split') ? extraRowRefusal('split', draft) : null;
  const pickEvent = (eventId: string) => (onPickEvent ? onPickEvent(eventId) : set({ eventId }));
  const withRefusal = extraRowRefusal('with', draft);

  // With → By receipt: the photo is read here, then the form waits while the receipt page divides the bill.
  const byReceipt = receiptSplit
    ? {
        read: async (files: File[]): Promise<string | null> => {
          const lines = await recognizePhotos(files);
          if (!lines) return 'That photo could not be read';
          const reading = readReceiptLines(lines, currency);
          if (reading.items.length === 0 && reading.total === null) return 'Nothing could be read from that photo';
          holdForm({ draft, currency, reading });
          await navigate({ to: '/transactions/receipt-split' });
          return null;
        },
        edit: () => {
          holdForm({ draft, currency, reading: null });
          void navigate({ to: '/transactions/receipt-split' });
        },
      }
    : undefined;

  if (shared) {
    return (
      <>
        <FormRows>
          <FormRow
            icon={<RowGlyph tone="trip"><Plane size={15} /></RowGlyph>}
            label="Event"
            value={<span className="text-[var(--ph-trip)]">{shared.eventName}</span>}
            onClick={() => setSheet('event')}
          />
          {shared.split !== null && (
            <FormRow icon={<RowGlyph tone="trip"><Split size={15} /></RowGlyph>} label="Split" value={<span className="text-[var(--ph-trip)]">{shared.split}</span>} onClick={shared.onSplit} />
          )}
        </FormRows>
        {sheet === 'event' && <EventSheet value={draft.eventId} sharedOnly={sharedBook} onPick={pickEvent} onClose={() => setSheet(null)} />}
      </>
    );
  }

  // The details, the refusal under them and the missing rate sit the form's 10 px apart (owner, 1 Dec 2026).
  return (
    <div className="flex flex-col gap-[10px]">
      <FormRows>
        {lead}
        {rows.includes('event') && <FormRow icon={glyph(<Plane size={15} />)} label="Event" value={eventName} onClick={() => setSheet('event')} />}
        {rows.includes('event') && moving ? (
          <p className="px-[16px] pb-[8px] text-footnote leading-[16px] text-[var(--ph-ink-3)]" data-testid="moves-hint">
            {moveHint(eventName || 'the event', moving.sharedWith)}
          </p>
        ) : null}
        {rows.includes('split') && (
          <FormRow icon={glyph(<Split size={15} />)} label="Split categories" value={splitSummary(draft.splits)} disabled={!!splitRefusal} onClick={() => setSheet('split')} />
        )}
        {rows.includes('with') && (
          <FormRow icon={glyph(<Users size={15} />)} label="With" value={withSummary(draft, accounts, currency)} disabled={!!withRefusal} onClick={() => setSheet('with')} />
        )}
        {rows.includes('mcc') && <FormRow icon={glyph(<Hash size={15} />)} label="MCC" value={draft.mcc} onClick={() => setSheet('mcc')} />}
        {rows.includes('channel') && (
          <FormRow icon={glyph(<ShoppingCart size={15} />)} label="Channel" tone={draft.channel ? 'plain' : 'muted'} value={draft.channel === 'online' ? 'Online' : draft.channel === 'offline' ? 'Offline' : ''} onClick={() => setSheet('channel')} />
        )}
        {rows.includes('photos') && <FormRow icon={glyph(<Camera size={15} />)} label="Photos" value={photosSummary(draft)} onClick={() => setSheet('photos')} />}
        {rows.includes('exclude') && (
          <SwitchRow
            icon={glyph(<EyeOff size={15} />)}
            label="Exclude from report"
            info="Out of the chart and the budgets. Still counted in balances, statements, points and net worth."
            // On a split, read off its parts and switching them all (0090); each part has its own on the Split sheet.
            checked={excludedWhole(draft)}
            onChange={(excluded) => onChange(withExcludedWhole(draft, excluded))}
          />
        )}
      </FormRows>

      {/* The words themselves, under the group the greyed row is in — drawn the way the rate row's hint is. */}
      {(splitRefusal ?? withRefusal) && (
        <div>
          <RowHint>{splitRefusal ?? withRefusal}</RowHint>
        </div>
      )}

      {/*
        §3.3: the manual rate lives here and only here, and only when `resolveRates` came back without one for the
        workspace's own currency. `checkManualRate` still runs on Save, where it always has.
      */}
      {missingRate && (
        <div className="space-y-1">
          <FormRows>
            <InputRow
              label={`Rate: ${missingRate.to} per 1 ${missingRate.from}`}
              // Shown grouped ("16.250,5"), kept plain ("16250.5") for every rate reader.
              value={shownRate(draft.manualRate)}
              inputMode="decimal"
              onChange={(e) => set({ manualRate: typedRate(e.target.value, draft.manualRate) })}
            />
          </FormRows>
          <RowHint>{ratePreview(draft.manualRate, missingRate.from, missingRate.to) ?? `Type the rate the bank used for ${missingRate.onDate}.`}</RowHint>
        </div>
      )}

      {sheet === 'event' && (
        <EventSheet
          value={draft.eventId}
          sharedOnly={sharedBook}
          onPick={pickEvent}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'split' && <SplitSheet draft={draft} onChange={onChange} accounts={accounts} currency={currency} onClose={() => setSheet(null)} />}
      {sheet === 'with' && <WithSheet draft={draft} onChange={onChange} accounts={accounts} currency={currency} onClose={() => setSheet(null)} {...(byReceipt ? { receipt: byReceipt } : {})} />}
      {sheet === 'photos' && <PhotosSheet draft={draft} onChange={onChange} onClose={() => setSheet(null)} onAttached={onPhotos} />}
      {sheet === 'mcc' && <McSheet draft={draft} onChange={onChange} accounts={accounts} onClose={() => setSheet(null)} />}
      {sheet === 'channel' && <ChannelSheet value={draft.channel} onPick={(channel) => set({ channel })} onClose={() => setSheet(null)} />}
    </div>
  );
}
