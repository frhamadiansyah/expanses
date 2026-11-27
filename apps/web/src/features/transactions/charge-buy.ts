import type { ChargeRef, TransactionView } from '@expanses/db';
import { classify } from './classify';
import type { FormDraft, FormMode } from './tx-form';

/*
 * Buy in Review (owner, 28 Nov 2026): a captured card or bank charge — or an expense already recorded from one — that
 * was a bond, a stock or a fund bought is recorded as the buy itself. The Add form's tabs gain Buy there only: a new
 * transaction buys from Net worth, as it has since 24 Oct.
 */

/** An expense that may become a buy: posted, one account paid it, filed in one workspace, not a past purchase. */
export function buyableExpense(tx: Pick<TransactionView, 'status' | 'entries' | 'splitBooks' | 'past'>): boolean {
  if (tx.status !== 'posted' || (tx.splitBooks?.length ?? 0) > 0 || tx.past) return false;
  if (classify(tx as TransactionView).type !== 'expense') return false;
  const money = tx.entries.filter((entry) => entry.accountKind === 'asset' || entry.accountKind === 'liability');
  return money.length > 0 && new Set(money.map((entry) => entry.accountId)).size === 1 && money.every((entry) => entry.amountMinor < 0);
}

/** The charge as Add asset's address carries it, from Buy's ＋ New investment: `draft:<id>` or `tx:<id>`. */
export const chargeParam = (charge: ChargeRef): string => ('draftId' in charge ? `draft:${charge.draftId}` : `tx:${charge.transactionId}`);

/** The charge back from the address; null for anything else. */
export function chargeOfParam(value: unknown): ChargeRef | null {
  if (typeof value !== 'string') return null;
  const [kind, id] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  if (!id || value.indexOf(':') < 0) return null;
  if (kind === 'draft') return { draftId: id };
  if (kind === 'tx') return { transactionId: id };
  return null;
}

/** What a tab held when Buy was chosen: its category, its split and its event (review fix, 28 Nov 2026). */
export type BeforeBuy = Pick<FormDraft, 'mode' | 'categoryId' | 'splits' | 'eventId'>;

/** Leaving Buy for the tab it was chosen from gives that tab back as it was; any other tab starts empty (null). */
export function backFromBuy(saved: BeforeBuy | null, to: FormMode): Pick<FormDraft, 'categoryId' | 'splits' | 'eventId'> | null {
  return saved && saved.mode === to ? { categoryId: saved.categoryId, splits: saved.splits, eventId: saved.eventId } : null;
}
