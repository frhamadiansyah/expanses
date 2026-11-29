import type { BudgetSheetResult } from '@expanses/db';
import { type ReactNode, useState } from 'react';
import { cx, Money } from '../../ui';
import { InfoButton } from './budget-rows';

function Row({ label, value, info, bold = false, testId }: { label: string; value: ReactNode; info?: string; bold?: boolean; testId?: string }) {
  const [explained, setExplained] = useState(false);
  const tone = cx('text-subheadline leading-[20px] text-[var(--ph-ink)]', bold && 'font-semibold');
  return (
    <div className="border-t-[0.5px] border-[var(--ph-hair)]">
      <div className="flex min-h-[36px] items-center justify-between gap-3 py-[8px]">
        <span className="flex min-w-0 items-center gap-[6px]">
          <span className={tone}>{label}</span>
          {info && <InfoButton label={label} open={explained} onToggle={() => setExplained((was) => !was)} />}
        </span>
        <span className={cx('tabular shrink-0 whitespace-nowrap', tone)} data-testid={testId}>
          {value}
        </span>
      </div>
      {info && explained && <p className="pb-[8px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">{info}</p>}
    </div>
  );
}

/**
 * The month as it has gone so far, under the Left to spend figure once the card is tapped (owner, 28 Nov 2026, A and B
 * mixed): what came in, what went out, and what is left. It was the ⋯ menu's Month so far sheet.
 */
export function MonthSoFar({ sheet, currency }: { sheet: BudgetSheetResult; currency: string }) {
  return (
    <div data-testid="month-so-far">
      <Row label="Take-home received" value={<Money minor={sheet.incomeActualMinor} currency={currency} />} />
      <Row label="Spent" value={<Money minor={sheet.spendingActualMinor} currency={currency} />} testId="month-spent" />
      {sheet.eventSpendingMinor > 0 && !sheet.eventsInCaps && <Row label="Events" value={<Money minor={sheet.eventSpendingMinor} currency={currency} />} testId="event-line" />}
      <Row label="Debt payments" value={<Money minor={sheet.debtPaymentsActualMinor} currency={currency} />} />
      <Row label="Reserved for goals" value={<Money minor={sheet.savingsActualMinor} currency={currency} />} />
      <Row
        label="Left over"
        bold
        info="Take-home received, less spending, events, debt payments and what was reserved for goals."
        value={<Money minor={sheet.leftOverActualMinor} currency={currency} />}
        testId="left-over-actual"
      />
    </div>
  );
}
