import { parseGroupedMajor } from '@expanses/core';

/** What the Reinvested sheet has typed and picked, read against the payment it is about. */
export interface ReinvestDraft {
  /** The amount as typed, grouped ("47.250"); empty is nothing reinvested. */
  amount: string;
  /** The holding it went into; empty is none named. */
  into: string;
}

/**
 * Whether the Reinvested sheet's ✓ can save, and what: an amount that reads as money, no more than the payment was
 * worth before tax (`declareReinvestment` refuses more), and something changed from what is saved. An empty amount is
 * nothing reinvested, which takes a marker off: that saves only when there was one.
 */
export function reinvestSave(
  draft: ReinvestDraft,
  saved: { reinvestedMinor?: number | null; reinvestedIntoAccountId?: string | null },
  grossMinor: number,
  currency: string,
): { ready: false } | { ready: true; amountMinor: number; intoAccountId: string | null } {
  let amountMinor = 0;
  if (draft.amount.trim() !== '') {
    try {
      amountMinor = parseGroupedMajor(draft.amount, currency);
    } catch {
      return { ready: false };
    }
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || amountMinor > grossMinor) return { ready: false };
  const intoAccountId = draft.into || null;
  const was = saved.reinvestedMinor ?? 0;
  // Nothing reinvested keeps no holding (the repo clears it), so with nought only the amount counts as a change.
  const changed = amountMinor !== was || (amountMinor > 0 && intoAccountId !== (saved.reinvestedIntoAccountId ?? null));
  return changed ? { ready: true, amountMinor, intoAccountId } : { ready: false };
}
