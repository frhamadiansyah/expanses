import { isoDate } from '@expanses/core';
import { TradeSheet } from '../networth/AssetSheets';
import { useAssetValues } from '../networth/queries';
import { type PaymentRow, paymentPrefill, prefillNote } from './dividend-payments';

/**
 * A late or expected payment, tapped: the holding's own Dividend (or Coupon) form, filled in from the estimate — the day it was expected (today at the latest),
 * the amount before tax, the tax at the usual rate, Deposit method on the account the last one went to — under a grey
 * line saying so (owner, 7 Dec 2026, "build d1", mockup screen 2). Saving records it as share › Dividend would, so the
 * row it came from turns ✓ with the real figure.
 *
 * Kept apart from whatever list opens it: the Payments list's layout is being chosen again (owner, 7 Dec 2026).
 */
export function PaymentRecordSheet({ row, onClose }: { row: PaymentRow; onClose: () => void }) {
  const values = useAssetValues();
  const prefill = paymentPrefill(row, isoDate());
  const holding = (values.data ?? []).find((v) => v.accountId === prefill?.holdingId);
  if (!prefill || !holding) return null;
  return (
    <TradeSheet
      title={`${row.kind === 'coupon' ? 'Coupon' : 'Dividend'} · ${row.title}`}
      holding={{ accountId: holding.accountId, name: holding.name, currency: holding.currency }}
      initial={prefill.initial}
      editing={null}
      note={prefillNote(row)}
      onClose={onClose}
    />
  );
}
