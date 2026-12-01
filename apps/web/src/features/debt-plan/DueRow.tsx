import { formatMinor } from '@expanses/core';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { PayLink } from './PayLink';
import { useDueRow } from './queries';

/**
 * Cashflow's line for what is late or due within three days (spec §4.6): the most urgent instalment, statement or bill,
 * what else is waiting, and one tap to its own pay sheet. Drawn like the Recurring and Not recorded lines beside it;
 * nothing when nothing qualifies.
 */
export function DueRow() {
  const row = useDueRow();
  if (!row || !row.item.pay) return null;
  const { item } = row;
  return (
    <PayLink target={item.pay!} className="flex w-full items-center gap-3 py-3 text-left" testId="due-row">
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${row.tone === 'alarm' ? 'bg-[var(--ph-alarm-tone-panel)] text-[var(--ph-alarm-tone)]' : 'bg-[var(--ph-warn-tone-panel)] text-[var(--ph-warn-tone-ink)]'}`}
      >
        <CircleAlert size={18} strokeWidth={2.2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="truncate text-subheadline font-medium">{row.kind}</span>
          {item.minor !== null && <span className="tabular shrink-0 text-subheadline font-semibold">{formatMinor(item.minor, item.currency)}</span>}
        </span>
        <span className="flex items-baseline justify-between gap-3 text-footnote">
          <span className="min-w-0 flex-1 truncate text-slate-500">{row.name}</span>
          <span className={`shrink-0 whitespace-nowrap ${row.tone === 'alarm' && row.item.status === 'late' ? 'text-[var(--ph-alarm-tone)]' : 'text-slate-500'}`}>
            {row.when}
            {row.more && <span className="text-slate-500"> · {row.more}</span>}
          </span>
        </span>
      </span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-slate-300" />
    </PayLink>
  );
}
