import { formatMinor } from '@expanses/core';
import { paidBack } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '../../app/context';
import { Card } from '../../ui';
import { bareFigure } from '../networth/debt-rows';
import { useOpenBook } from '../workspaces/queries';
import { barLook, useChartShape } from '../../ui/chart-shape';

/**
 * A Work workspace's Cashflow (owner, 30 Nov 2026, 3h): no chart and no tabs, only what is still owed over all months —
 * a bar filled by the share paid back, Paid back X on the left and of Y spent on the right — and then the list. None
 * for a workspace that reads in another currency than the owner's base (`paidBack`'s `reimbursable`).
 */
export function PaidBackCard() {
  const paidBar = barLook(useChartShape(), 10);
  const { database, ws } = useApp();
  const book = useOpenBook();
  const bookId = ws.bookId ?? null;
  const reading = useQuery({
    queryKey: ['paid-back', ws.workspaceId, bookId],
    enabled: bookId !== null,
    queryFn: () => paidBack(database, ws, bookId!),
  });
  // A workspace that reads in another currency than the owner's pays nothing back (no conversion yet): no card at all.
  if (reading.data && !reading.data.reimbursable) return null;
  const currency = book?.baseCurrency ?? ws.baseCurrency;
  const paid = reading.data?.paidBackMinor ?? 0;
  const spent = reading.data?.spentMinor ?? 0;
  const owed = Math.max(0, spent - paid);
  const share = spent > 0 ? Math.min(100, Math.round((paid * 100) / spent)) : paid > 0 ? 100 : 0;
  return (
    <div data-testid="paid-back">
      <Card>
        <div className="text-footnote text-[var(--ph-ink-3)]" data-testid="paid-back-title">
          Still owed
        </div>
        <div className="tabular -mt-0.5 mb-1 text-[28px] font-bold text-[var(--ph-ink)]" data-testid="paid-back-owed">
          {formatMinor(owed, currency)}
        </div>
        <div className="overflow-hidden bg-[var(--ph-fill)]" style={paidBar.track} role="img" aria-label={`Paid back ${share}%`} data-testid="paid-back-bar">
          <div className="h-full bg-[var(--biz-reimbursement)]" style={{ width: `${share}%`, ...paidBar.fill }} />
        </div>
        <div className="mt-1.5 flex justify-between gap-3 text-footnote text-[var(--ph-ink-3)]">
          <span className="tabular" data-testid="paid-back-paid">
            Paid back {bareFigure(paid, currency)}
          </span>
          <span className="tabular" data-testid="paid-back-spent">
            of {bareFigure(spent, currency)} spent
          </span>
        </div>
      </Card>
    </div>
  );
}
