import { type AccountRow, addSharedItemPurchase, editSharedExpense, ownerScope, recordSharedExpense, type SharedEventView, sharedEventView } from '@expanses/db';
import { useEffect, useRef } from 'react';
import { useApp } from '../../app/context';
import { useInvalidateAll, useResolveRates, useStoredRates } from '../../lib/queries';
import { type SharedExpenseDraft, sharedDraftToInput, sharedDraftToPatch, suggestedRate } from './shared-expense-form';

/*
 * A shared expense's save and its rate, in one place for both screens that write one: the Add form with a shared event
 * picked (owner, 26 Nov 2026) and the shared card an existing expense is edited on.
 */

/** Whether Save would send the draft as it stands: the same question Save asks, asked early. */
export function sharedDraftReady(draft: SharedExpenseDraft, view: SharedEventView, accounts: readonly AccountRow[], expenseId?: string): boolean {
  try {
    if (expenseId) sharedDraftToPatch(draft, view, expenseId, accounts);
    else sharedDraftToInput(draft, view, accounts);
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves a shared expense: a new one (and, for the plan's "Buy it now", the item's purchase), or an edit of `expenseId`.
 * The day's rates to the base currency are fetched first, so this phone posts its share at once (§5). Throws what the
 * draft cannot be sent as, in the words the screen shows.
 */
export function useSaveSharedExpense() {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  return async (view: SharedEventView, draft: SharedExpenseDraft, accounts: readonly AccountRow[], options: { expenseId?: string; itemId?: string } = {}) => {
    const account = accounts.find((a) => a.id === draft.accountId);
    await resolveRates([...new Set([draft.currency, view.currency, ...(account?.currency ? [account.currency] : [])])], draft.occurredOn).catch(() => undefined);
    if (options.expenseId) {
      await editSharedExpense(database, ownerScope(ws), view.eventId, options.expenseId, sharedDraftToPatch(draft, view, options.expenseId, accounts));
    } else {
      const id = await recordSharedExpense(database, ownerScope(ws), view.eventId, sharedDraftToInput(draft, view, accounts));
      // Buy it now: the expense is a payment towards the item, the whole of it its share (D7). It adds to what the item
      // already holds, and the item stays open until it is marked done.
      if (options.itemId) {
        const fresh = await sharedEventView(database, ownerScope(ws), view.eventId);
        const share = fresh?.expenses.find((e) => e.expenseId === id)?.eventAmountMinor;
        if (share) await addSharedItemPurchase(database, ownerScope(ws), view.eventId, options.itemId, { expenseId: id, shareMinor: share });
      }
    }
    await invalidate();
  };
}

/**
 * The rate to the event currency follows the currency on the flag: picking one suggests the day's rate through the
 * base currency — what this phone stored first, then what the rate service says — and the row stays editable. A rate
 * typed by hand is kept until the currency changes again. `opensOn` is the currency the rate already answers when the
 * event is first read: the event's own for a new expense, the expense's for one opened to be edited, which keeps its
 * own rate. `event` null (no shared event on the form) starts afresh the next time one is picked.
 */
export function useEventRate({
  event,
  currency,
  occurredOn,
  opensOn,
  setRate,
  fillRate,
}: {
  event: { eventId: string; currency: string } | null;
  currency: string;
  occurredOn: string;
  opensOn: string;
  /** Sets the rate now: '1' in the event currency, empty while a suggestion is looked up. */
  setRate: (rate: string) => void;
  /** The suggestion, for `forCurrency`: taken only if the draft is still in it and no rate was typed meanwhile. */
  fillRate: (forCurrency: string, rate: string) => void;
}) {
  const { ws } = useApp();
  const resolveRates = useResolveRates();
  const storedRates = useStoredRates();
  const last = useRef<{ eventId: string | null; currency: string | null }>({ eventId: null, currency: null });
  const eventId = event?.eventId ?? null;
  const eventCurrency = event?.currency ?? null;
  useEffect(() => {
    if (!eventId || !eventCurrency) {
      last.current = { eventId: null, currency: null };
      return;
    }
    if (last.current.eventId !== eventId) last.current = { eventId, currency: opensOn };
    if (currency === last.current.currency) return;
    last.current.currency = currency;
    if (currency === eventCurrency) {
      setRate('1');
      return;
    }
    setRate('');
    // No staleness flag: `fillRate` takes the answer only while the draft is still in this currency with no rate typed,
    // which is the whole question — and a flag set by a cleanup would drop it on a remount (StrictMode).
    void (async () => {
      const wanted = [currency, eventCurrency];
      const stored = await storedRates(wanted, occurredOn).catch(() => ({ rates: {} as Record<string, number> }));
      let suggested = suggestedRate(currency, eventCurrency, ws.baseCurrency, stored.rates);
      if (!suggested) {
        const fetched = await resolveRates(wanted, occurredOn).catch(() => ({ rates: {} as Record<string, number> }));
        suggested = suggestedRate(currency, eventCurrency, ws.baseCurrency, fetched.rates);
      }
      if (suggested) fillRate(currency, suggested);
    })();
  }, [eventId, eventCurrency, currency]);
}
