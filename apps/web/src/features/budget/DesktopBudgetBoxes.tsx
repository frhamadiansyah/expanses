import { type EssentialSplit, formatMinor } from '@expanses/core';
import type { AccountRow, BudgetSheetResult } from '@expanses/db';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { barThickness, cornerFor, pieceGap, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { CategoryIcon } from '../categories/CategoryIcon';
import { NOT_SPENT_COLOUR, signedMoney, SPLIT_COLOURS, SPLIT_TITLE } from '../essential-split/split-view';
import { BOX, BoxHead } from '../transactions/CashflowBoxes';
import { BudgetGauge } from '../transactions/BudgetGauge';
import type { DeskGauge, LookLine } from './budget-desk-model';
import { planSplit } from './budget-view';
import { type SplitSheetKey, splitSheetView } from './split-sheet-view';

/*
 * The boxes along the top of the wide screen's Budget (Mac Budget, the list version): the month's gauge, the
 * Essential · Lifestyle split and what needs a look on Spending; the take-home's plan, goals and the month so far on
 * Plan. Drawn from the sheet the page has read, each figure the phone's own.
 */

/** A label and a figure on one line of a box, a hairline between lines. */
function Line({ label, value, tone, testId, onClick }: { label: ReactNode; value: ReactNode; tone?: string; testId?: string; onClick?: () => void }) {
  const inner = (
    <>
      <span className="min-w-0 flex-1 truncate text-left text-[var(--ph-ink)]">{label}</span>
      <span className={cx('shrink-0 tabular-nums', tone ?? 'text-[var(--ph-ink)]')}>
        {value}
      </span>
    </>
  );
  const row = 'flex w-full items-center gap-3 border-t border-[var(--ph-hair)] px-[14px] py-[7px] text-[13px] first:border-t-0';
  return onClick ? (
    <button type="button" data-testid={testId} onClick={onClick} className={cx(row, 'hover:bg-[var(--ph-fill)]')}>
      {inner}
    </button>
  ) : (
    <div data-testid={testId} className={row}>
      {inner}
    </div>
  );
}

/**
 * This month's budget: the phone's gauge drawn plain, on the table's Total budgeted row (`gaugeOf`) — its Spent, its
 * Budget and Left = Budget − Spent — and what the categories with no budget spent.
 */
export function MonthBudgetBox({ title, gauge, currency, month, today, monthStart, daysNote }: {
  title: string;
  gauge: DeskGauge;
  currency: string;
  month: string;
  today: string;
  monthStart: number;
  daysNote: string | null;
}) {
  return (
    <section className={BOX} aria-label={title} data-testid="left-to-spend">
      <BoxHead title={title} note={daysNote ?? undefined} />
      {/* Too narrow for both side by side, the figures go under the gauge rather than be cut. */}
      <div className="flex flex-wrap items-center gap-[12px] px-[14px] pb-[10px]">
        <div className="w-[184px] shrink-0">
          <BudgetGauge progress={{ capsMinor: gauge.budgetedMinor, spentMinor: gauge.spentMinor, overCount: 0, any: gauge.budgetedMinor > 0 }} currency={currency} month={month} today={today} monthStart={monthStart} plain />
        </div>
        <div className="min-w-[180px] flex-1 text-[12.5px]">
          {[
            ['Spent', gauge.spentMinor, 'spent-of-budget'],
            ['Budgeted', gauge.budgetedMinor, 'budgeted-total'],
            ['Not budgeted', gauge.notBudgetedMinor, 'not-budgeted'],
          ].map(([label, minor, testId]) => (
            <div key={label as string} className="flex justify-between gap-3 border-t border-[var(--ph-hair)] py-[5px] first:border-t-0">
              <span className="whitespace-nowrap text-[var(--ph-ink-3)]">{label}</span>
              <span data-testid={testId as string} className="whitespace-nowrap text-[var(--ph-ink)] tabular-nums">
                {formatMinor(minor as number, currency)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const SPLIT_WORDS: Record<Exclude<SplitSheetKey, 'notSpent'>, { label: string; testId: string }> = {
  essential: { label: 'Essential', testId: 'essential-spent' },
  lifestyle: { label: 'Lifestyle', testId: 'lifestyle-spent' },
  debtsSavings: { label: 'Debts & savings', testId: 'debts-savings-spent' },
};
const SPLIT_PARTS: readonly SplitSheetKey[] = ['essential', 'lifestyle', 'debtsSavings', 'notSpent'];
const partColour = (key: SplitSheetKey) => (key === 'notSpent' ? NOT_SPENT_COLOUR : SPLIT_COLOURS[key]);

/**
 * Where the month's take-home went, as the phone's box and Cashflow's Income page 2 read it (owner, 1 Dec 2026, D1): the
 * one split — Debts & savings what was put away or paid on debts, Not spent yet the rest in grey, below nought with a
 * real minus in plain ink. The month's cashback beneath, on a line of its own.
 */
export function SplitBox({ split, cashbackMinor, notSpentLabel, currency }: { split: EssentialSplit; cashbackMinor: number; notSpentLabel: string; currency: string }) {
  const view = splitSheetView(split, cashbackMinor);
  const money = (minor: number) => signedMoney(minor, (value) => formatMinor(value, currency));
  // The device's chart shape: the bar and its key's swatches follow it.
  const shape = useChartShape();
  return (
    <section className={BOX} aria-label={SPLIT_TITLE} data-testid="split-box">
      <BoxHead title={SPLIT_TITLE} />
      <span
        aria-hidden
        data-testid="split-bar"
        data-shape={shape}
        className="mx-[14px] mt-[4px] mb-[8px] flex overflow-hidden bg-[var(--ph-track)]"
        style={{ height: barThickness(shape, 8), borderRadius: cornerFor(shape, 4) }}
      >
        {view.bar && SPLIT_PARTS.map((key) => <span key={key} className="block h-full" style={{ width: `${view.bar![key]}%`, background: partColour(key) }} />)}
      </span>
      <div>
        {view.rows.map((row) => (
          <Line
            key={row.key}
            label={
              <span className="inline-flex items-center gap-[7px]">
                <i aria-hidden className="block h-[8px] w-[8px]" style={{ background: partColour(row.key), borderRadius: cornerFor(shape, 2) }} />
                {row.key === 'notSpent' ? notSpentLabel : SPLIT_WORDS[row.key].label}
              </span>
            }
            value={
              <>
                <span className="text-[var(--ph-ink-3)]">{row.percent} · </span>
                {money(row.amountMinor)}
              </>
            }
            testId={row.key === 'notSpent' ? 'not-spent-yet' : SPLIT_WORDS[row.key].testId}
          />
        ))}
        {view.cashbackMinor !== null && <Line label="Cashback & rewards" value={money(view.cashbackMinor)} tone="text-[var(--ph-ink-3)]" testId="cashback-total" />}
      </div>
    </section>
  );
}

/** Needs a look: the categories over, those nearly there with the days left, and how many spent with no budget. */
export function LookBox({ lines, currency, daysNote, accounts, onOpen, onSet }: {
  lines: readonly LookLine[];
  currency: string;
  daysNote: string | null;
  accounts: readonly AccountRow[];
  onOpen: (categoryId: string) => void;
  onSet: () => void;
}) {
  return (
    <section className={BOX} aria-label="Needs a look" data-testid="needs-a-look">
      <BoxHead title="Needs a look" />
      <div>
        {lines.length === 0 && <p className="px-[14px] pt-[2px] pb-[10px] text-[12.5px] text-[var(--ph-ink-3)]">Every budget is under 85%.</p>}
        {lines.map((line) => {
          if (line.kind === 'unbudgeted') {
            return (
              <Line
                key="unbudgeted"
                label={line.count === 1 ? '1 category without a budget' : `${line.count} categories without a budget`}
                value="Set…"
                tone="text-[var(--mac-accent)]"
                onClick={onSet}
              />
            );
          }
          const name = (
            <span className="inline-flex min-w-0 items-center gap-[7px]">
              <CategoryIcon categoryId={line.categoryId} accounts={accounts} size="xs" />
              <span className="truncate">{line.kind === 'over' ? `${line.name} over` : `${line.name} at ${line.percent}%`}</span>
            </span>
          );
          return line.kind === 'over' ? (
            // Over in plain ink with a real minus, never red (owner, 1 Dec 2026, O1).
            <Line key={line.categoryId} label={name} value={`−${formatMinor(line.overMinor, currency)}`} onClick={() => onOpen(line.categoryId)} />
          ) : (
            // Nearly there: the days left in the quiet grey, not the over orange (O1).
            <Line key={line.categoryId} label={name} value={daysNote ?? ''} tone="text-[var(--ph-ink-3)]" onClick={() => onOpen(line.categoryId)} />
          );
        })}
      </div>
    </section>
  );
}

const PLAN_COLOURS = { debt: 'var(--ph-ink-2)', goals: 'var(--ph-info-ink)', budgeted: 'var(--ph-up)', unplanned: 'var(--ph-track)' } as const;

/** The take-home and how it divides: debt first, then goals and budgets, and what nothing is planned for. */
export function TakeHomeBox({ sheet, currency, onTakeHome }: { sheet: BudgetSheetResult; currency: string; onTakeHome: () => void }) {
  const split = planSplit({ incomeMinor: sheet.incomePlanMinor, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, budgetedMinor: sheet.capsTotalMinor });
  // The device's chart shape: the take-home bar and its key's dots follow it, as on the phone's Plan.
  const shape = useChartShape();
  return (
    <section className={BOX} aria-label="Take-home" data-testid="take-home-card">
      <BoxHead title="Take-home" note={sheet.incomeOverridden ? 'Just this month' : undefined} />
      <span
        aria-hidden
        data-shape={shape}
        className="mx-[14px] mt-[4px] mb-[6px] flex overflow-hidden bg-[var(--ph-track)]"
        style={{ height: barThickness(shape, 8), gap: pieceGap(shape, 2), borderRadius: cornerFor(shape, 4) }}
      >
        {split.scaleMinor > 0 &&
          split.parts
            .filter((part) => part.minor > 0)
            .map((part) => <span key={part.key} className="block h-full" style={{ width: `${(part.minor / split.scaleMinor) * 100}%`, background: PLAN_COLOURS[part.key] }} />)}
      </span>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 px-[14px] pb-[6px] text-[11.5px] text-[var(--ph-ink-3)]" data-testid="plan-legend">
        {split.parts.map((part) => (
          <li key={part.key} className="flex items-center gap-[5px]">
            <span aria-hidden className="block h-2 w-2" style={{ background: PLAN_COLOURS[part.key], borderRadius: swatchRadius(shape, 8) }} />
            {part.label} {part.percent === null ? '—' : `${part.percent}%`}
          </li>
        ))}
      </ul>
      <div>
        <Line label={sheet.incomeOverridden ? 'Take-home · Just this month' : 'Take-home'} value={formatMinor(sheet.incomePlanMinor, currency)} testId="income-line" onClick={onTakeHome} />
        <Line label="Debt payments" value={formatMinor(sheet.debtPaymentsPlanMinor, currency)} testId="debt-line" />
        <Line label="Budgeted" value={formatMinor(sheet.capsTotalMinor, currency)} testId="caps-total" />
        <Line label="Unplanned" value={formatMinor(sheet.leftOverPlanMinor, currency)} tone="text-[var(--ph-ink-3)]" testId="left-over-plan" />
        {sheet.eventSpendingMinor > 0 && (
          <Line label={sheet.eventsInCaps ? 'Events (inside the budgets)' : 'Events (outside the budgets)'} value={formatMinor(sheet.eventSpendingMinor, currency)} testId="event-line" />
        )}
      </div>
    </section>
  );
}

/** Each goal with what it needs a month and what was set aside for it this month. */
export function GoalsBox({ sheet, currency }: { sheet: BudgetSheetResult; currency: string }) {
  return (
    <section className={BOX} aria-label="Goals">
      <BoxHead title="Goals" note={sheet.savings.length > 0 ? 'reserved this month' : undefined} />
      <div>
        {sheet.savings.length === 0 && <p className="px-[14px] pt-[2px] pb-[10px] text-[12.5px] text-[var(--ph-ink-3)]">No goals ask for money this month.</p>}
        {sheet.savings.map((row) => (
          <div key={row.goalId} data-testid={`savings-${row.name}`} className="border-t border-[var(--ph-hair)] px-[14px] py-[6px] text-[13px] first:border-t-0">
            <div className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate text-[var(--ph-ink)]">{row.name}</span>
              <span className="shrink-0 text-[var(--ph-ink)] tabular-nums">{formatMinor(row.actualMinor, currency)}</span>
            </div>
            <div className="text-[11.5px] text-[var(--ph-ink-3)] tabular-nums">needs {formatMinor(row.planMinor, currency)} a month</div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The month as it has gone so far (⋯ Month so far on the phone): in, out, and what is left over. */
export function MonthSoFarBox({ sheet, currency }: { sheet: BudgetSheetResult; currency: string }) {
  return (
    <section className={BOX} aria-label="Month so far">
      <BoxHead title="Month so far" />
      <div>
        <Line label="Take-home received" value={formatMinor(sheet.incomeActualMinor, currency)} tone="text-[var(--ph-up)]" />
        <Line label="Spent" value={formatMinor(sheet.spendingActualMinor, currency)} testId="month-spent" />
        {sheet.eventSpendingMinor > 0 && !sheet.eventsInCaps && <Line label="Events" value={formatMinor(sheet.eventSpendingMinor, currency)} />}
        <Line label="Debt payments" value={formatMinor(sheet.debtPaymentsActualMinor, currency)} />
        <Line label="Reserved for goals" value={formatMinor(sheet.savingsActualMinor, currency)} />
        <Line label="Left over" value={formatMinor(sheet.leftOverActualMinor, currency)} tone={sheet.leftOverActualMinor < 0 ? 'text-[var(--ph-alarm)]' : undefined} testId="left-over-actual" />
      </div>
    </section>
  );
}
