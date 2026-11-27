import { groupTypedAmount, parseMajor, roundUpToMajor } from '@expanses/core';
import { clearIncomeOverride, saveExpectedIncome, setIncomeOverride } from '@expanses/db';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox, Money } from '../../ui';
import { InsetGroup, InsetRow, SwitchRow, TextRow } from '../../ui/native';
import type { BudgetSheetResult } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';
import { FigureRow } from './budget-rows';
import { type SpendHistory, type SplitSheetKey, splitSheetView } from './budget-view';
import { selectFigure } from '../../lib/caret';
import { KeyboardStrip } from '../../ui/native/KeyboardStrip';
import { SPLIT_COLOURS } from '../essential-split/split-view';

/** The expected take-home: the usual figure, or this month's alone. */
export function TakeHomeSheet({
  sheet,
  month,
  currency,
  ready,
  history,
  onClose,
}: {
  sheet: BudgetSheetResult;
  month: string;
  currency: string;
  ready: boolean;
  /** What came in last month and on average over three; null while those months are still being read. */
  history: SpendHistory | null;
  onClose: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  // Last month's income stands in until a take-home is typed (option A): the field starts empty then, to be typed.
  const [amount, setAmount] = useState(sheet.incomePlanMinor > 0 && !sheet.incomeFromLastMonth ? bareFigure(sheet.incomePlanMinor, currency) : '');
  const [focused, setFocused] = useState(false);
  // Figures to start from, over the keyboard as the budget sheet offers them: last month's income, the 3-month average,
  // and what has come in this month so far (a row of its own under the form until 27 Nov 2026). One that comes to
  // nothing is not offered.
  // This month's first (owner, 27 Nov 2026), then last month's and the average.
  const chips = [
    { key: 'received', label: "This month's income", minor: sheet.incomeActualMinor },
    ...(history
      ? [
          { key: 'last', label: "Last month's income", minor: roundUpToMajor(history.lastMinor, currency) },
          { key: 'average', label: '3-month average', minor: history.averageMinor },
        ]
      : []),
  ].filter((chip) => chip.minor > 0);
  const [thisMonthOnly, setThisMonthOnly] = useState(sheet.incomeOverridden);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function run(write: () => Promise<void>) {
    setError(null);
    if (!ready || busy) return;
    try {
      setBusy(true);
      await write();
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      // The empty box is the one case `parseMajor` has no words of its own for.
      if (!amount.trim()) throw new Error('The take-home is empty — type a figure');
      const minor = parseMajor(amount, currency);
      if (thisMonthOnly) await setIncomeOverride(database, ws, { month, amountMinor: minor });
      else await saveExpectedIncome(database, ws, minor);
    });

  return (
    <Sheet grouped title="Take-home" onClose={onClose} confirm={{ label: 'Save take-home', disabled: !ready || busy, run: () => void save() }}>
      <InsetGroup>
        <TextRow
          label="Take-home"
          value={amount}
          placeholder="Amount"
          inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
          autoFocus
          onFocus={(e) => {
            setFocused(true);
            selectFigure(e.currentTarget);
          }}
          onBlur={() => setFocused(false)}
          onChange={(e) => setAmount(groupTypedAmount(e.target.value, currency, amount))}
        />
        <SwitchRow label="Just this month" checked={thisMonthOnly} onChange={setThisMonthOnly} />
      </InsetGroup>
      {focused && (
        <KeyboardStrip
          label="Figures to use"
          cells={chips.map((chip) => ({
            key: chip.key,
            label: `${chip.label}, ${bareFigure(chip.minor, currency)}`,
            caption: chip.label,
            title: bareFigure(chip.minor, currency),
            onPick: () => setAmount(bareFigure(chip.minor, currency)),
          }))}
        />
      )}
      {/* On a desktop, with no keyboard to ride, the same figures sit under the form. */}
      {chips.length > 0 && (
        <section className="mb-[18px] hidden w-full md:block" data-testid="take-home-chips">
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setAmount(bareFigure(chip.minor, currency))}
                aria-label={`${chip.label}, ${bareFigure(chip.minor, currency)}`}
                className="ph-focus ph-tap flex min-h-[44px] flex-col items-start justify-center rounded-[12px] bg-[var(--ph-surface)] px-[14px] py-[4px] text-left ring-1 ring-[var(--ph-hair)] ring-inset"
              >
                <span className="text-[12px] leading-[16px] text-[var(--ph-ink-3)]">{chip.label}</span>
                <span className="tabular text-[15px] leading-[20px] font-semibold text-[var(--ph-tint)]">{bareFigure(chip.minor, currency)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <ErrorBox error={error} />
      {sheet.incomeOverridden && (
        <InsetGroup>
          <InsetRow
            title="Use the usual take-home"
            action
            onClick={() => void run(() => clearIncomeOverride(database, ws, month))}
            label="Use the usual take-home"
          />
        </InsetGroup>
      )}
    </Sheet>
  );
}

const SPLIT_ROWS: Record<SplitSheetKey, { label: string; info: string; testId: string }> = {
  essential: { label: 'Essential', info: 'Spending in categories marked essential, and in any not marked.', testId: 'essential-spent' },
  lifestyle: { label: 'Lifestyle', info: 'Spending in categories marked lifestyle.', testId: 'lifestyle-spent' },
  debtsSavings: {
    label: 'Debts & savings',
    info: 'Spending in categories marked debts & savings, such as insurance, donations and loan interest.',
    testId: 'debts-savings-spent',
  },
};

/**
 * What the month went on, split into essential, lifestyle and debts & savings: shares of what was bought, with card
 * cashback on its own line beneath them and Spent after it.
 */
export function SplitSheet({ sheet, currency, onClose }: { sheet: BudgetSheetResult; currency: string; onClose: () => void }) {
  const view = splitSheetView(sheet);
  return (
    <Sheet grouped title="Essential and lifestyle" onClose={onClose}>
      <div className="mb-[18px] px-[4px]">
        <span aria-hidden data-testid="split-bar" className="flex h-[6px] w-full overflow-hidden rounded-full bg-[var(--ph-track)]">
          {view.bar && (
            <>
              {/* The three parts in the colours Cashflow's Income page and the Budget box draw them in. */}
              <span className="block h-full" style={{ width: `${view.bar.essential}%`, background: SPLIT_COLOURS.essential }} />
              <span className="block h-full" style={{ width: `${view.bar.lifestyle}%`, background: SPLIT_COLOURS.lifestyle }} />
              <span className="block h-full" style={{ width: `${view.bar.debtsSavings}%`, background: SPLIT_COLOURS.debtsSavings }} />
            </>
          )}
        </span>
      </div>
      <InsetGroup>
        {view.rows.map((row) => (
          <FigureRow
            key={row.key}
            label={SPLIT_ROWS[row.key].label}
            info={SPLIT_ROWS[row.key].info}
            value={
              <>
                <span className="text-[var(--ph-ink-3)]">{row.percent} · </span>
                <Money minor={row.amountMinor} currency={currency} />
              </>
            }
            testId={SPLIT_ROWS[row.key].testId}
          />
        ))}
      </InsetGroup>
      <InsetGroup>
        {view.cashbackMinor !== null && (
          <FigureRow label="Cashback & rewards" value={<Money minor={view.cashbackMinor} currency={currency} />} testId="cashback-total" />
        )}
        <FigureRow label="Spent" value={<Money minor={view.spentMinor} currency={currency} />} dim testId="spent-total" />
      </InsetGroup>
    </Sheet>
  );
}

/** The month as it has gone so far: what came in, what went out, and what is left. */
export function MonthSheet({ sheet, currency, onClose }: { sheet: BudgetSheetResult; currency: string; onClose: () => void }) {
  return (
    <Sheet grouped title="Month so far" onClose={onClose}>
      <InsetGroup>
        <FigureRow label="Take-home received" value={<Money minor={sheet.incomeActualMinor} currency={currency} />} />
        <FigureRow label="Spent" value={<Money minor={sheet.spendingActualMinor} currency={currency} />} testId="month-spent" />
        {sheet.eventSpendingMinor > 0 && !sheet.eventsInCaps && (
          <FigureRow label="Events" value={<Money minor={sheet.eventSpendingMinor} currency={currency} />} testId="event-line" />
        )}
        <FigureRow label="Debt payments" value={<Money minor={sheet.debtPaymentsActualMinor} currency={currency} />} />
        <FigureRow label="Set aside for goals" value={<Money minor={sheet.savingsActualMinor} currency={currency} />} />
      </InsetGroup>
      <InsetGroup>
        <FigureRow
          label="Left over"
          info="Take-home received, less spending, events, debt payments and what was set aside for goals."
          value={<Money minor={sheet.leftOverActualMinor} currency={currency} />}
          testId="left-over-actual"
        />
      </InsetGroup>
    </Sheet>
  );
}
