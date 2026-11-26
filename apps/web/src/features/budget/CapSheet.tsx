import { type BudgetLine, formatMinor, groupTypedAmount, isCountedRepeat, parsePercentBp, roundUpToMajor, shareOfMinor } from '@expanses/core';
import { type BudgetRow, clearBudgetOverride, followedBill, removeBudget, saveBudget, setBudgetOverride } from '@expanses/db';
import { useState } from 'react';
import { selectFigure } from '../../lib/caret';
import { KeyboardStrip } from '../../ui/native/KeyboardStrip';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, ReadOnlyRow, SegmentedControl, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { BUDGET_UNITS, type BudgetUnit, isWeeksUnit, perMonthPreview, repeatOfUnit, unitWord } from './frequency-form';
import type { SpendHistory } from './budget-view';
import { openForm, savedOf, setStart, setUnit, switchMode, switchMonth, takeFigure, typeFigure } from './cap-sheet-state';
import { useBudgetMonth } from './queries';
import { type Dependant, keptWarning, type ShareBase } from './share-form';

/**
 * The cap of one category: ✕ · its name · ✓. The cap, the unit it was typed in, and whether it is this month's alone;
 * then a way to take it off.
 *
 * Always opened for a known category, from its row. The Cap row has focus with its figure selected, so typing replaces it; figures to
 * start from — last month, the average, the month so far — ride over the keyboard on a phone (as Paid with's banks do)
 * and sit under the form on a desktop, a tap each (owner, 26 Nov 2026).
 */
export function CapSheet({
  categoryId,
  name,
  history,
  base,
  dependants,
  month,
  currency,
  ready,
  lineOf,
  rowOf,
  onClose,
}: {
  categoryId: string;
  /** The category's name, for the sheet's title. */
  name: string;
  /** What it spent in the months before; null while those are still being read. */
  history: SpendHistory | null;
  /** What a % typed here is of: the parent's budget, or this month's take-home. */
  base: ShareBase;
  /** Children that are a % of this budget: removing it keeps each at its figure, as an amount. */
  dependants: readonly Dependant[];
  month: string;
  /** The open workspace's own currency, which a cap is typed and parsed in. */
  currency: string;
  /** False until the workspace's currency is known: nothing is parsed in a guess. */
  ready: boolean;
  lineOf: (id: string) => BudgetLine | undefined;
  rowOf: (id: string) => BudgetRow | undefined;
  onClose: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const row = rowOf(categoryId);
  const line = lineOf(categoryId);
  const [form, setForm] = useState(() => openForm(row, currency));
  const { mode, amount, frequency, thisMonthOnly } = form;
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // The figures ride the keyboard only while the Cap field has it.
  const [capFocused, setCapFocused] = useState(false);

  // An override is always a month's figure; only the plan is typed in the unit it is thought of in.
  const unit: BudgetUnit = thisMonthOnly ? 'monthly' : frequency;
  // A day or a week is counted in the month on screen (Budget C): its days, Mondays or dates — a week on the dates of
  // the category's bill by the same weeks, when it has one, and then no start of its own is asked for.
  const calendar = useBudgetMonth(month).data ?? null;
  const repeat = repeatOfUnit(unit);
  const counted = isCountedRepeat(repeat);
  const bill = calendar ? followedBill(calendar, categoryId, repeat) : undefined;
  const preview = perMonthPreview(amount, unit, currency, calendar ? { month: calendar, categoryId, startsOn: form.startsOn } : null);
  const monthName = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long' });

  // A % is always the plan's: this month's own figure is an amount.
  const sharing = mode === 'share' && !thisMonthOnly;
  const shareMinor = (() => {
    try {
      return shareOfMinor(base.minor, parsePercentBp(amount), currency);
    } catch {
      return 0;
    }
  })();

  // Figures to start from, each rounded up to a whole unit; one that comes to nothing is not offered.
  const chips = [
    { key: 'last', label: 'Last month', minor: roundUpToMajor(history?.lastMinor ?? 0, currency) },
    { key: 'average', label: '3-month average', minor: history?.averageMinor ?? 0 },
    { key: 'spent', label: 'Spent so far', minor: roundUpToMajor(line?.totalMinor ?? 0, currency) },
  ].filter((chip) => chip.minor > 0);

  async function save() {
    setError(null);
    if (!ready || busy) return;
    try {
      const saving = savedOf(form, base, currency);
      setBusy(true);
      if (saving.kind === 'month') await setBudgetOverride(database, ws, { categoryAccountId: categoryId, month, amountMinor: saving.amountMinor });
      else await saveBudget(database, ws, { categoryAccountId: categoryId, ...saving.plan });
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setError(null);
    // A child that is a % of this budget has nothing to be a share of once it goes: it keeps its figure, as an amount.
    if (dependants.length > 0 && !(thisMonthOnly && row?.overridden)) {
      if (!window.confirm(keptWarning(dependants, currency))) return;
    }
    try {
      setBusy(true);
      // With Just this month on, only this month's own figure goes, and the plan stands.
      if (thisMonthOnly && row?.overridden) await clearBudgetOverride(database, ws, categoryId, month);
      else await removeBudget(database, ws, categoryId, month);
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Sheet grouped title={name} onClose={onClose} confirm={{ label: 'Save budget', disabled: !ready || busy, run: () => void save() }}>
      {!thisMonthOnly && (
        <div className="mb-[12px] w-full">
          <SegmentedControl
            label="Set as"
            segments={[
              { key: 'amount', label: 'Amount' },
              { key: 'share', label: '%' },
            ]}
            value={mode}
            onChange={(key) => setForm((was) => switchMode(was, key as 'amount' | 'share', base, currency))}
          />
        </div>
      )}
      {/* A week budget still counts on its bill's dates when it has one; the sheet no longer says so (owner, 26 Nov 2026). */}
      <InsetGroup>
        {sharing ? (
          <TextRow
            key="share"
            label="Share"
            value={amount}
            placeholder="%"
            inputMode="decimal"
            hint={`= ${formatMinor(shareMinor, currency)} of ${base.label}`}
            autoFocus
            onFocus={(e) => selectFigure(e.currentTarget)}
            onChange={(e) => {
              const typed = e.target.value.replace(/[^\d.,]/g, '');
              setForm((was) => typeFigure(was, typed));
            }}
          />
        ) : (
          <TextRow
            key="cap"
            label="Cap"
            value={amount}
            placeholder="Amount"
            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
            autoFocus
            onFocus={(e) => {
              setCapFocused(true);
              selectFigure(e.currentTarget);
            }}
            onBlur={() => setCapFocused(false)}
            onChange={(e) => {
              const typed = groupTypedAmount(e.target.value, currency);
              setForm((was) => typeFigure(was, typed));
            }}
          />
        )}
        {!thisMonthOnly && !sharing && (
          <SelectRow label="Every" value={frequency} onChange={(e) => setForm(setUnit(form, e.target.value as BudgetUnit))}>
            {BUDGET_UNITS.map((key) => (
              <option key={key} value={key}>
                {unitWord(key)}
              </option>
            ))}
          </SelectRow>
        )}
        {!thisMonthOnly && !sharing && isWeeksUnit(unit) && !bill && (
          <TextRow label="Starts on" type="date" value={form.startsOn} onChange={(e) => setForm((was) => setStart(was, e.target.value))} />
        )}
        {/* A counted budget (day, week, every few weeks) shows no month figure here: the owner reads the month's count as
            misleading beside the repeat (26 Nov 2026). Quarterly and yearly still show what they come to a month. */}
        {unit !== 'monthly' && !counted && <ReadOnlyRow label="Per month" value={preview === null ? null : formatMinor(preview, currency)} />}
        {/* Only a cap that exists can be changed for one month: there is nothing to override before it. */}
        {row && <SwitchRow label="Just this month" checked={thisMonthOnly} onChange={(on) => setForm((was) => switchMonth(was, on, row, base, currency))} />}
      </InsetGroup>

      {capFocused && !sharing && (
        <KeyboardStrip
          label="Figures to use"
          cells={chips.map((chip) => ({
            key: chip.key,
            label: `${chip.label}, ${bareFigure(chip.minor, currency)}`,
            caption: chip.label,
            title: bareFigure(chip.minor, currency),
            onPick: () => setForm((was) => takeFigure(was, chip.minor, currency)),
          }))}
        />
      )}

      {/* On a desktop, with no keyboard to ride, the same figures sit under the form. */}
      {chips.length > 0 && (
        <section className="mb-[18px] hidden w-full md:block" data-testid="cap-chips">
          <p className="mb-[6px] px-[16px] text-[13px] leading-[18px] text-[var(--ph-ink-3)] uppercase">Use a figure</p>
          <div className="flex flex-wrap gap-2">
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setForm((was) => takeFigure(was, chip.minor, currency))}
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

      {row && (
        <InsetGroup>
          <InsetRow title="Remove budget" action onClick={() => void remove()} label="Remove budget" />
        </InsetGroup>
      )}
    </Sheet>
  );
}
