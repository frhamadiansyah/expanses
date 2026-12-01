import { CASH_ITEMS, type MoneyAccountSubtype } from '@expanses/core';
import { ownerScope, type SharedEventView, voidSharedExpense } from '@expanses/db';
import { Check, CreditCard, Percent, Plane, Tag, Split, Users } from 'lucide-react';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { canPayWith } from '../../lib/account-types';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { ErrorBox, RowHint } from '../../ui';
import { PushedTitle } from '../../ui/native';
import { useCards } from '../cards/card-queries';
import { useEventColourOf } from '../events/event-colours';
import { moneyAccounts } from '../events/shared-view';
import { AmountRow } from './AmountRow';
import { DateRow, NoteRow } from './CardRows';
import { CategoryPicker, EventCategoryGlyph } from './CategoryPicker';
import { FieldRow, FormRow, FormRows, RowGlyph } from './FormRow';
import { PaymentSheet, usePaymentDigits } from './PaymentSheet';
import { paymentOptions } from './quick-row';
import { draftFromExpense, moneyLocked, type SharedExpenseDraft, splitSummary } from './shared-expense-form';
import { ShareSplitSheet } from './ShareSplitSheet';
import { emptyForm, type FormDraft } from './tx-form';
import { TwoTapDelete } from './TwoTapDelete';
import { sharedDraftReady, useEventRate, useSaveSharedExpense } from './use-shared-expense';
import { plainFace, typedRate } from '../../lib/grouped-field';

/**
 * A shared event's expense, opened to be changed (shared events §6): who paid (fixed once recorded, R11/R13), the
 * account this person paid from, the amount with what a card in another currency was charged, the rate to the event
 * currency, the event's categories, the note, the date and Split. The money of what another member paid is greyed,
 * saying whose it is (D8). The event itself is fixed: changing it would change every other person's copy too.
 *
 * A new shared expense is not recorded here: the Add form records it, with the shared event picked on its own rows
 * (owner, 26 Nov 2026). Both save through `useSaveSharedExpense`, so what is written is decided in one place.
 *
 * R14's ruling: it is the Add screen, not a form of its own. It is drawn from the workspace card's own pieces — the
 * bar with ‹ and ✓, `AmountRow` with its keypad and currency sheet (so the "," key and the rounding of cents on a
 * whole-unit currency work as they do there), `FormRow`s, `CategoryPicker` (fed the event's categories), the Note and
 * Date rows — in the card's order: Paid by where Paid with sits, the amount, Category, Note, Date, then a second group
 * where Add more details opens, holding the Event and Split where the Event and With rows sit. Only the rows that are
 * a shared event's own (Paid by, the rate, Split) are new.
 *
 * `AmountRow` reads a `FormDraft`. Rather than teach it a second shape, the card hands it one made from this draft
 * (`amountForm`) and maps what it writes back: the amount, the currency and the charged figure, nothing else.
 */
export function SharedExpenseCard({
  view,
  expenseId,
  onBack,
  onDone,
}: {
  view: SharedEventView;
  expenseId: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const saveShared = useSaveSharedExpense();
  const accounts = useAccounts().data ?? [];
  const cards = useCards().data ?? [];
  // The route sends a deleted expense away before this is drawn, so it is found.
  const editing = view.expenses.find((e) => e.expenseId === expenseId)!;
  const [draft, setDraft] = useState<SharedExpenseDraft>(() => draftFromExpense(view, editing));
  const [sheet, setSheet] = useState<null | 'money' | 'category' | 'split'>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<SharedExpenseDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const locked = moneyLocked(editing);
  const mine = draft.payer === view.me;
  const money = moneyAccounts(accounts);
  const payable = paymentOptions(money, cards);
  const account = accounts.find((a) => a.id === draft.accountId) ?? null;

  // The expense keeps its own rate until its currency changes; another currency is suggested the day's rate.
  useEventRate({
    event: view,
    currency: draft.currency,
    occurredOn: draft.occurredOn,
    opensOn: editing.currency,
    setRate: (rate) => set({ rate }),
    fillRate: (currency, rate) => setDraft((d) => (d.currency === currency && !d.rate ? { ...d, rate } : d)),
  });

  // The workspace card's own draft, as the amount row reads it: the figure, the flag and the account that paid.
  const amountForm = useMemo<FormDraft>(
    () => ({
      ...emptyForm(''),
      mode: 'expense',
      occurredOn: draft.occurredOn,
      moneyId: mine ? draft.accountId : '',
      cardId: draft.cardId,
      amount: draft.amount,
      currency: draft.currency,
      chargedAmount: draft.charged,
      editing: true,
    }),
    [draft.occurredOn, draft.accountId, draft.cardId, draft.amount, draft.currency, draft.charged, mine],
  );
  const setAmount = (patch: Partial<FormDraft>) =>
    set({
      ...(patch.amount !== undefined ? { amount: patch.amount } : {}),
      ...(patch.currency !== undefined ? { currency: patch.currency } : {}),
      ...(patch.chargedAmount !== undefined ? { charged: patch.chargedAmount } : {}),
    });

  // What the bar's ✓ answers: whether Save would send this as it stands — the same question Save asks, asked early.
  const ready = !busy && sharedDraftReady(draft, view, accounts, editing.expenseId);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await saveShared(view, draft, accounts, { expenseId: editing.expenseId });
      onDone();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setError(null);
    setBusy(true);
    try {
      await voidSharedExpense(database, ownerScope(ws), view.eventId, editing.expenseId);
      await invalidate();
      onDone();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  const payerName = view.people.find((p) => p.personId === draft.payer)?.name ?? editing.payerName;
  // An account with one card is one choice, named by the account alone, while the posting names its card: read as it.
  const paying =
    payable.find((option) => option.accountId === draft.accountId && (option.cardId ?? '') === draft.cardId) ??
    payable.find((option) => option.accountId === draft.accountId && option.cardId === null);
  // An account's own number or phone reads as a card's digits do, as the Add form shows it.
  const digitsOf = usePaymentDigits(accounts);
  const payingDigits = paying && !paying.cardId ? digitsOf(paying) : null;
  const category = view.categories.find((c) => c.categoryId === draft.categoryId) ?? null;
  const eventColour = useEventColourOf(view.categories);

  return (
    <>
      <PushedTitle
        title="Edit transaction"
        back="Back"
        onBack={onBack}
        actions={[{ key: 'save', label: 'Save', glyph: <Check size={20} aria-hidden />, disabled: !ready, run: () => formRef.current?.requestSubmit() }]}
      />
      <form ref={formRef} onSubmit={(event) => void save(event)} aria-label="Edit shared spending" data-testid="shared-expense-card" className="flex flex-col gap-[10px]">
        <div className="overflow-hidden rounded-[11px] bg-[var(--ph-surface)]">
          <FormRows className="rounded-none">
            {/* Paid by, where the workspace card's Paid with sits: who paid, and — when it was this person — with what. */}
            <FormRow
              lead="value"
              icon={
                <RowGlyph>
                  <Users size={15} />
                </RowGlyph>
              }
              label="Paid by"
              value={payerName}
              caption="Paid by"
              // R11/R13: who paid an expense is fixed once it is recorded; a wrong payer is deleted and recorded again.
              disabled
              chevron={false}
              onClick={() => undefined}
            />
            {mine && (
              <FormRow
                lead="value"
                icon={
                  <RowGlyph>
                    <CreditCard size={15} />
                  </RowGlyph>
                }
                label="Payment method"
                value={paying?.cardId ? paying.accountName : (account?.name ?? '')}
                caption={paying?.cardId ? `···· ${paying.last4 ?? '????'}` : payingDigits ? `···· ${payingDigits}` : 'Payment method'}
                // What this person paid takes another account or card on an edit as on Add (owner, 22 Nov 2026): the
                // payment moves there on this phone alone, as the account is never shared (R5).
                onClick={() => setSheet('money')}
              />
            )}

            {/* An edit opens on what the bank took; another account picked on it starts its charged row afresh, as Add does. */}
            <AmountRow key={`paid:${draft.accountId}`} draft={amountForm} accounts={accounts} set={setAmount} noRefund locked={!!locked} />

            {draft.currency !== view.currency && (
              <FieldRow
                icon={
                  <RowGlyph>
                    <Percent size={15} />
                  </RowGlyph>
                }
                label={`Rate to ${view.currency}`}
                caption={`${view.currency} per 1 ${draft.currency}`}
                placeholder="Rate"
                inputMode="decimal"
                // Shown grouped, held plain for `parseRate`; this row hands back text, not an event, so the rate is worked here.
                value={plainFace(draft.rate)}
                disabled={!!locked}
                onChange={(typed) => set({ rate: typedRate(typed, plainFace(draft.rate)) })}
              />
            )}

            <FormRow
              lead="value"
              label="Category"
              placeholder="No category"
              icon={
                category ? (
                  <EventCategoryGlyph icon={category.icon} colour={eventColour(category.categoryId)} />
                ) : (
                  <RowGlyph>
                    <Tag size={15} />
                  </RowGlyph>
                )
              }
              value={category?.name ?? ''}
              caption=""
              onClick={() => setSheet('category')}
            />

            <NoteRow value={draft.note} onChange={(note) => set({ note })} />
            <DateRow on={draft.occurredOn} onChange={(occurredOn) => set({ occurredOn })} disabled={!!locked} />
          </FormRows>
        </div>

        {/* Where Add more details opens on the workspace card, open: the Event row, filled in, and Split where With sits. */}
        <section aria-label="More details">
          <FormRows>
            <FormRow
              icon={
                <RowGlyph>
                  <Plane size={15} />
                </RowGlyph>
              }
              label="Event"
              value={view.name}
              chevron={false}
              disabled
              onClick={() => undefined}
            />
            {/* Split costs off: one pot, nothing to split — the row is gone, and the whole of it is the payer's. */}
            {view.splitCosts && (
              <FormRow
                icon={
                  <RowGlyph>
                    <Split size={15} />
                  </RowGlyph>
                }
                label="Split"
                value={splitSummary(draft)}
                onClick={() => setSheet('split')}
              />
            )}
          </FormRows>
        </section>

        {locked && <RowHint>{locked}</RowHint>}
        <ErrorBox error={error} />
        {!locked && <TwoTapDelete busy={busy} onConfirm={() => void remove()} className="self-center" />}
      </form>

      {sheet === 'money' && (
        <PaymentSheet
          title="Payment method"
          options={payable}
          accounts={accounts}
          chosenAccountId={draft.accountId}
          chosenCardId={paying?.cardId ?? draft.cardId}
          cards
          onPick={(option) => set({ accountId: option.accountId, cardId: option.cardId ?? '', charged: '' })}
          onClose={() => setSheet(null)}
          adding={{
            kinds: CASH_ITEMS.map((item) => item.id as MoneyAccountSubtype).filter((subtype) => canPayWith({ id: '', kind: 'asset', subtype }, '')),
            onAdded: (accountId) => set({ accountId, cardId: '', charged: '' }),
          }}
        />
      )}
      {sheet === 'category' && (
        <CategoryPicker kind="expense" value={draft.categoryId} eventCategories={view.categories} onPick={(categoryId) => set({ categoryId })} onClose={() => setSheet(null)} />
      )}
      {sheet === 'split' && view.splitCosts && <ShareSplitSheet view={view} draft={draft} set={set} onClose={() => setSheet(null)} />}
    </>
  );
}
