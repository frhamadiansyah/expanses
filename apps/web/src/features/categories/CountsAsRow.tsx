import type { CountsAs } from '@expanses/core';
import type { StoredCountsAs } from '@expanses/db';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { type GroupChild, ROW_PAD_X, ROW_PAD_Y, TAP } from '../../ui/native';

const COUNTS_AS_EXPLAINED = "COGS: cost of what was sold. OPEX: running costs. Tax: taken from profit. Pass-through: client money, not the business's.";

export const COUNTS_AS_LABELS: Record<CountsAs, string> = { cogs: 'COGS', opex: 'OPEX', tax: 'Tax', pass_through: 'Pass-through' };

/** The select's value for "counts as nothing", which only an income category may answer: saved as 'none'. */
const NONE = 'none';

/**
 * "Counts as" in a Business workspace's profit (COGS, OPEX, Tax or Pass-through), drawn as `NeedRow` is: an ⓘ beside
 * the title, the answer and › over a real select so the phone opens its own native menu. An expense is always one of
 * the four; an income is nothing or Pass-through (client money), and None hands back 'none', saved as the income's own
 * choice so a Pass-through default (Client payments) does not come back.
 */
export function CountsAsRow({
  name,
  kind,
  countsAs,
  onChoose,
  position,
}: GroupChild & { name: string; kind: 'expense' | 'income'; countsAs: CountsAs | null; onChoose: (countsAs: StoredCountsAs) => void }) {
  const [explained, setExplained] = useState(false);
  const income = kind === 'income';
  const value = countsAs ?? (income ? NONE : 'opex');
  const shown = countsAs ? COUNTS_AS_LABELS[countsAs] : income ? 'None' : COUNTS_AS_LABELS.opex;
  return (
    <div className="relative" data-testid="counts-as">
      {position?.separator && <span aria-hidden className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: ROW_PAD_X, right: ROW_PAD_X }} />}
      <div className="flex items-center gap-3" style={{ minHeight: TAP, padding: `${ROW_PAD_Y}px ${ROW_PAD_X}px` }}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-[6px]">
            <span className="text-subheadline leading-[20px] text-[var(--ph-ink)]">Counts as</span>
            <button
              type="button"
              aria-label="About Counts as"
              aria-expanded={explained}
              onClick={() => setExplained((was) => !was)}
              className="ph-focus ph-tap flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[var(--ph-ink-3)]"
            >
              <Info size={16} aria-hidden />
            </button>
          </span>
        </span>
        <span className="ph-focus-within relative flex shrink-0 items-center gap-[4px] text-subheadline leading-[20px] text-[var(--ph-ink-2)] md:text-subheadline">
          <span aria-hidden data-testid="counts-as-value">{shown}</span>
          <span aria-hidden className="text-body leading-none text-[var(--ph-chevron)]">{'›'}</span>
          <select
            aria-label={`Counts as for ${name}`}
            value={value}
            onChange={(e) => {
              if (e.target.value !== value) onChoose(e.target.value as StoredCountsAs);
            }}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0"
          >
            {income ? (
              <>
                <option value={NONE}>None</option>
                <option value="pass_through">Pass-through</option>
              </>
            ) : (
              <>
                <option value="cogs">COGS</option>
                <option value="opex">OPEX</option>
                <option value="tax">Tax</option>
                <option value="pass_through">Pass-through</option>
              </>
            )}
          </select>
        </span>
      </div>
      {explained && <p className="px-[13px] pb-[8px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">{COUNTS_AS_EXPLAINED}</p>}
    </div>
  );
}
