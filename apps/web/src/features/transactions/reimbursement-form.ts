import { isReimbursementKey, reimbursementBookOf } from '@expanses/core';
import type { AccountRow, ReimbursementSource, TransactionView } from '@expanses/db';
import { canTransferWith } from '../../lib/account-types';

/*
 * Money a Business or Work workspace pays back (reimbursement, 0.5.16) on the Add screen: a Transfer whose From is
 * "Reimbursement · <workspace>". The workspace's Reimbursement account is made only by the first save, so the form's
 * From holds a stand-in naming the workspace rather than an account id; `formToPost` turns it into `recordReimbursement`.
 */

/** The stand-in a transfer's From holds while it is a workspace's Reimbursement: never an account id. */
const FROM_PREFIX = '\u0000reimbursement:';

/** From, as the workspace `bookId` paying back. */
export const reimbursementFrom = (bookId: string): string => `${FROM_PREFIX}${bookId}`;

/** The workspace a From pays back from, or null when From is an account (or nothing). */
export function reimbursementBookIn(moneyId: string): string | null {
  return moneyId.startsWith(FROM_PREFIX) ? moneyId.slice(FROM_PREFIX.length) || null : null;
}

/** What a Reimbursement row is called: "Reimbursement · Business". */
export const reimbursementLabel = (bookName: string): string => `Reimbursement · ${bookName}`;

/** The From row's words for a stand-in: the workspace's name, else the plain word while the list is still read. */
export function reimbursementName(moneyId: string, sources: readonly ReimbursementSource[]): string {
  const bookId = reimbursementBookIn(moneyId);
  const source = bookId ? sources.find((s) => s.bookId === bookId) : undefined;
  return source ? reimbursementLabel(source.bookName) : 'Reimbursement';
}

/**
 * Where a reimbursement may land: an account a transfer can name, in the workspace's base currency — the business pays
 * back in that currency alone. `current` is the To already saved, kept so an old row opens as it was.
 */
export function reimbursementLanding<T extends Pick<AccountRow, 'id' | 'kind' | 'subtype' | 'currency'>>(accounts: readonly T[], baseCurrency: string, current = ''): T[] {
  return accounts.filter((a) => a.id === current || (canTransferWith(a) && a.currency === baseCurrency));
}

/** The workspace a saved transaction was paid back from, when it is a reimbursement; null for anything else. */
export function reimbursedFrom(tx: Pick<TransactionView, 'entries'>): string | null {
  const line = tx.entries.find((e) => e.accountKind === 'equity' && isReimbursementKey(e.accountSystemKey));
  return line ? reimbursementBookOf(line.accountSystemKey) : null;
}

/**
 * What a refused save says. A linked device on an older build is named, as every gate names them; anything else keeps
 * the ledger's own words.
 */
export function reimbursementRefusal(error: unknown): unknown {
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'REIMBURSEMENT_DEVICES_BEHIND') {
    const devices = (error as { devices?: string[] }).devices ?? [];
    return new Error(`Update cicis on ${devices.length > 0 ? devices.join(' and ') : 'the other devices'} first: an older version cannot read a reimbursement.`);
  }
  return error;
}
