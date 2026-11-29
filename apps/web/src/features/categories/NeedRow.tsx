import { type CategoryNeed, type ResolvedNeed } from '@expanses/core';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { type GroupChild, ROW_PAD_X, ROW_PAD_Y, TAP } from '../../ui/native';

const NEED_EXPLAINED =
  'Sets the emergency fund size and the Budget split. Debts & savings is for donations and loan interest: it counts with what was kept, and the emergency fund still covers it. Left unset, it follows its parent, then the built-in mark, or is essential.';

const NEED_LABELS: Record<CategoryNeed, string> = { essential: 'Essential', lifestyle: 'Lifestyle', debts_savings: 'Debts & savings' };

/**
 * "Spending" (essential, lifestyle or debts & savings), answered by the native pop-up menu: the answer is always one of
 * three, and the row shows which even when it is inherited or built in. Choosing one makes the mark the category's own.
 */
export function NeedRow({ name, need, caption, onChoose, position }: GroupChild & { name: string; need: ResolvedNeed; caption?: string; onChoose: (need: CategoryNeed) => void }) {
  const [explained, setExplained] = useState(false);
  return (
    <div className="relative">
      {position?.separator && <span aria-hidden className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: ROW_PAD_X, right: ROW_PAD_X }} />}
      <div className="flex items-center gap-3" style={{ minHeight: TAP, padding: `${ROW_PAD_Y}px ${ROW_PAD_X}px` }}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-[6px]">
            <span className="text-subheadline leading-[20px] text-[var(--ph-ink)]">Spending</span>
            {/* The why of the answer, the way a form row's ⓘ opens its own: under the row, until tapped again. */}
            <button
              type="button"
              aria-label="About Spending"
              aria-expanded={explained}
              onClick={() => setExplained((was) => !was)}
              className="ph-focus ph-tap flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[var(--ph-ink-3)]"
            >
              <Info size={16} aria-hidden />
            </button>
          </span>
          {caption && (
            <span data-testid="need-source" className="mt-[2px] block text-footnote leading-[16px] text-[var(--ph-ink-3)]">
              {caption}
            </span>
          )}
        </span>
        {/* The answer and ›, drawn as every other row's, over a real select so the phone opens its own native menu. */}
        <span className="ph-focus-within relative flex shrink-0 items-center gap-[4px] text-subheadline leading-[20px] text-[var(--ph-ink-2)] md:text-subheadline">
          <span aria-hidden>{NEED_LABELS[need.need]}</span>
          <span aria-hidden className="text-body leading-none text-[var(--ph-chevron)]">{'›'}</span>
          <select
            aria-label={`Spending for ${name}`}
            value={need.need}
            onChange={(e) => {
              const key = e.target.value as CategoryNeed;
              if (key !== need.need || need.source !== 'yours') onChoose(key);
            }}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0"
          >
            <option value="essential">Essential</option>
            <option value="lifestyle">Lifestyle</option>
            <option value="debts_savings">Debts &amp; savings</option>
          </select>
        </span>
      </div>
      {explained && <p className="px-[13px] pb-[8px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">{NEED_EXPLAINED}</p>}
    </div>
  );
}
