import { formatMinor } from '@expanses/core';
import type { AccountRow, YearlyBudgetRead } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { cx } from '../../ui';
import { barRadius, barThickness, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { CARD } from '../../ui/desk';
import { CategoryIcon } from '../categories/CategoryIcon';
import { fundBarParts } from '../funds/fund-words';
import { bareFigure } from '../networth/debt-rows';
import { BOX, BoxHead } from '../transactions/CashflowBoxes';
import { BudgetGauge } from '../transactions/BudgetGauge';
import { leftFigure } from './budget-tree';
import { PlanCard, PlanRow } from './DesktopPlan';
import { YEAR_WORDS } from './YearlyBudget';
import { dueMonthsWords, monthsWords, type SetAsideRow, setAsideLine, yearlyIncomeText, yearlyPlanBox, yearlyRowOpens, yearlyRowText } from './yearly-view';

/*
 * The Yearly budget on the Mac (owner, 3 Dec 2026), the phone's page in the Mac's soft cards: the year's box (Y2's
 * gauge against the yearly income, its figures beside it), the yearly budgets paid or due and the yearly income that
 * came in; then its Plan — the yearly income, typed, against the yearly budgets, and ＋ Add budget. Every figure is the
 * phone's own read (`yearlyBudgetFor`), every word its own (`yearly-view`).
 */

/** The year's box: Left after yearly costs, the gauge plain, and the figures it is read from. */
export function DeskYearBox({ read, currency }: { read: YearlyBudgetRead; currency: string }) {
  const { reading } = read;
  return (
    <section className={BOX} aria-label={`Yearly budget ${read.year}`} data-testid="yearly-left-card">
      <BoxHead title={`Yearly budget ${read.year}`} note={`${monthsWords(read.monthsLeft)} left`} />
      <div className="flex flex-wrap items-center gap-[12px] px-[14px] pb-[10px]">
        <div className="w-[184px] shrink-0">
          <BudgetGauge
            progress={{ capsMinor: reading.baseMinor, spentMinor: reading.paidMinor, billsToPayMinor: reading.stillToPayMinor, overCount: 0, any: true }}
            currency={currency}
            month={`${read.year}-01`}
            today={read.to}
            words={YEAR_WORDS}
            last={{ label: 'Left in year', value: monthsWords(read.monthsLeft) }}
            plain
          />
        </div>
        <div className="min-w-[180px] flex-1 text-[12.5px]">
          {(
            [
              ['Yearly income', reading.baseMinor, 'yearly-base'],
              ['Paid', reading.paidMinor, 'yearly-paid'],
              ['Still to pay', reading.stillToPayMinor, 'yearly-still'],
              ['Left after yearly costs', reading.leftMinor, 'yearly-left'],
            ] as const
          ).map(([label, minor, testId]) => (
            <div key={label} className="flex justify-between gap-3 border-t border-[var(--ph-hair)] py-[5px] first:border-t-0">
              <span className="whitespace-nowrap text-[var(--ph-ink-3)]">{label}</span>
              <span data-testid={testId} className="whitespace-nowrap text-[var(--ph-ink)] tabular-nums">
                {leftFigure(minor, (value) => formatMinor(value, currency))}
              </span>
            </div>
          ))}
          {reading.fromReceived && (
            <p className="pt-[4px] text-[12px] text-[var(--ph-ink-3)]" data-testid="yearly-from-received">
              From income received
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The Set aside box beside the month's (owner, 3 Dec 2026): each sinking fund, what it holds of what it saves for, when it
 * is due and where it is kept — or, the month it paid, when it paid from the fund — over its bar.
 */
export function DeskSetAsideBox({
  rows,
  currency,
  accounts,
  keptIn,
  paidOn,
  onOpen,
  className,
}: {
  /** Where it sits in the page's grid (beside the month's box it takes the room left). */
  className?: string;
  rows: readonly SetAsideRow[];
  currency: string;
  accounts: readonly AccountRow[];
  keptIn: (row: SetAsideRow) => string | null;
  paidOn: (row: SetAsideRow) => string | null;
  onOpen: (categoryId: string) => void;
}) {
  if (rows.length === 0) return null;
  const monthly = rows.reduce((sum, row) => sum + row.monthlyMinor, 0);
  return (
    <section className={cx(BOX, className)} aria-label="Set aside" data-testid="desk-set-aside">
      <BoxHead title="Set aside" note={<span data-testid="set-aside-total">{`${bareFigure(monthly, currency)} a month`}</span>} />
      <div className="pb-[8px]">
        {rows.map((row) => {
          const line = setAsideLine(row, currency, keptIn(row), paidOn(row));
          const bar = fundBarParts(row.savedMinor, 0, row.targetMinor);
          return (
            <button
              key={row.amountId}
              type="button"
              data-testid={`set-aside-${row.name}`}
              aria-label={`${row.name}, ${line}`}
              onClick={() => onOpen(row.categoryId)}
              className="block w-full border-t border-[var(--ph-hair)] px-[14px] py-[8px] text-left first:border-t-0 hover:bg-[var(--ph-fill)]"
            >
              <span className="flex items-center gap-[10px]">
                <CategoryIcon categoryId={row.categoryId} accounts={accounts} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold text-[var(--mk-ink)]">{row.name}</span>
                  <span className="block truncate text-[12px] text-[var(--mk-ink-2)]">{line}</span>
                </span>
              </span>
              <span aria-hidden className="mt-[6px] ml-[34px] block h-[5px] overflow-hidden rounded-full bg-[var(--ph-track)]">
                <span className="block h-full rounded-full bg-[var(--mean-good)]" style={{ width: `${bar.saved * 100}%` }} />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The Yearly budget page on the Mac: Spending's boxes and lists, then its Plan. */
export function DeskYearly({
  read,
  currency,
  accounts,
  onBudget,
  onIncome,
  onAdd,
}: {
  read: YearlyBudgetRead;
  currency: string;
  accounts: readonly AccountRow[];
  onBudget: (categoryId: string) => void;
  onIncome: () => void;
  onAdd: () => void;
}) {
  const shape = useChartShape();
  const navigate = useNavigate();
  const bare = (minor: number) => bareFigure(minor, currency);
  const { reading } = read;
  const icon = (categoryId: string) => <CategoryIcon categoryId={categoryId} accounts={accounts} size="sm" />;
  // A bill's row opens its bill (5A: a bill every few months or a year with no fund), a yearly amount's its budget.
  const open = (row: YearlyBudgetRead['rows'][number]) => {
    const to = yearlyRowOpens(row);
    if (to.to === 'bill') void navigate({ to: '/bills/$billId', params: { billId: to.billId } });
    else onBudget(to.categoryId);
  };
  const box = yearlyPlanBox(reading.baseMinor, read.totalMinor);
  return (
    <div className="space-y-[16px]" data-testid="desk-yearly">
      <div className="grid grid-cols-1 items-start gap-[16px] @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3">
        <DeskYearBox read={read} currency={currency} />

        <PlanCard title="Yearly budgets" figure={`${bare(reading.paidMinor)} of ${bare(read.totalMinor)}`} testId="yearly-budgets">
          {read.rows.length === 0 ? (
            <p className="py-[9px] text-[13px] text-[var(--mk-ink-2)]" data-testid="yearly-none">
              No yearly budgets
            </p>
          ) : (
            read.rows.map((row) => {
              const text = yearlyRowText(row, currency);
              return (
                <PlanRow
                  key={row.amountId}
                  testId={`yearly-row-${row.name}`}
                  icon={icon(row.categoryId)}
                  title={text.title}
                  figure={text.figure}
                  notes={[{ text: text.setting, over: false }]}
                  label={text.label}
                  onOpen={() => open(row)}
                  aside={<span className={cx('text-[12px]', text.paid ? 'font-semibold text-[var(--mean-good-ink)]' : 'text-[var(--mk-ink-2)]')}>{text.status}</span>}
                />
              );
            })
          )}
        </PlanCard>

        <PlanCard title="Yearly income" figure={`${bare(read.receivedMinor)} of ${bare(reading.baseMinor)}`} testId="yearly-received">
          {read.income.length === 0 ? (
            <p className="py-[9px] text-[13px] text-[var(--mk-ink-2)]" data-testid="yearly-income-none">
              No income category is marked Yearly income
            </p>
          ) : (
            read.income.map((row) => {
              const text = yearlyIncomeText(row, currency);
              return (
                <PlanRow
                  key={row.categoryId}
                  testId={`yearly-income-${row.name}`}
                  icon={icon(row.categoryId)}
                  title={text.title}
                  figure={text.figure}
                  label={text.label}
                  aside={<span className={cx('text-[12px]', row.lastOn ? 'font-semibold text-[var(--mean-good-ink)]' : 'text-[var(--mk-ink-2)]')}>{text.status}</span>}
                />
              );
            })
          )}
        </PlanCard>
      </div>

      <section aria-label="Yearly plan" data-testid="yearly-plan" className="space-y-[12px] pt-[6px]">
        <div>
          <h2 className="text-[22px] leading-[28px] font-extrabold tracking-[-0.2px] text-[var(--mk-ink)]">Plan</h2>
          <p className="mt-[2px] text-[13.5px] text-[var(--mk-ink-2)]">Every year · paid from yearly income</p>
        </div>
        <div className="grid grid-cols-1 items-start gap-[16px] @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3">
          <section className={cx(CARD, 'min-w-0 px-[20px] pt-[16px] pb-[10px]')} aria-label="Yearly income" data-testid="yearly-income-card">
            <p className="text-[12px] font-bold tracking-[0.06em] text-[var(--mk-ink-2)] uppercase">Yearly income</p>
            <button type="button" onClick={onIncome} aria-label="Yearly income" data-testid="yearly-income-line" className="flex max-w-full flex-col items-start text-left">
              <span className="flex max-w-full items-baseline gap-[6px]">
                <span data-testid="yearly-income-figure" className="truncate text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-[var(--mk-ink)] tabular-nums">
                  {formatMinor(reading.baseMinor, currency)}
                </span>
                <span aria-hidden className="text-[18px] leading-none text-[var(--mk-ink-2)]">
                  {'›'}
                </span>
              </span>
              {reading.fromReceived && <span className="text-[12px] text-[var(--mk-ink-2)]">From income received</span>}
            </button>
            <span aria-hidden data-testid="yearly-plan-bar" className="mt-[10px] mb-[6px] flex w-full overflow-hidden bg-[var(--ph-track)]" style={{ height: barThickness(shape, 8), borderRadius: barRadius(shape, 99) }}>
              {box.share > 0 && <span className="block h-full" style={{ width: `${box.share * 100}%`, background: 'var(--chart-main)' }} />}
            </span>
            <ul data-testid="yearly-plan-legend">
              {[
                { key: 'budgets', label: 'Yearly budgets', minor: read.totalMinor, colour: 'var(--chart-main)' },
                { key: 'unplanned', label: 'Unplanned', minor: box.unplannedMinor, colour: 'var(--ph-track)' },
              ].map((row) => (
                <li key={row.key} data-testid={`yearly-plan-${row.key}`} className="flex items-center justify-between gap-3 border-t border-[var(--mk-line)] py-[6px] text-[13px] first:border-t-0">
                  <span className="flex items-center gap-[8px] text-[var(--mk-ink)]">
                    <span aria-hidden className="block h-2 w-2" style={{ background: row.colour, borderRadius: swatchRadius(shape, 8) }} />
                    {row.label}
                  </span>
                  <span className="text-[var(--mk-ink)] tabular-nums">{leftFigure(row.minor, bare)}</span>
                </li>
              ))}
            </ul>
          </section>

          <PlanCard title="Yearly budgets" figure={bare(read.totalMinor)} testId="yearly-plan-budgets">
            {read.rows.map((row) => {
              const due = row.dueMonths.length > 0 ? dueMonthsWords({ every: row.every, startsIn: row.startsIn }) : '';
              const figure = bare(row.yearMinor);
              return (
                <PlanRow
                  key={row.amountId}
                  testId={`yearly-plan-row-${row.name}`}
                  icon={icon(row.categoryId)}
                  title={row.name}
                  figure={figure}
                  notes={due ? [{ text: due, over: false }] : []}
                  label={`${row.name}, ${due ? `${due}, ` : ''}${figure} a year`}
                  onOpen={() => open(row)}
                />
              );
            })}
            <button
              type="button"
              onClick={onAdd}
              data-testid="yearly-add-budget"
              aria-label="Add a yearly budget"
              className="flex w-full items-center gap-[6px] border-t border-[var(--mk-line)] py-[9px] text-left text-[13px] font-semibold text-[var(--mk-blue)] first:border-t-0 hover:underline"
            >
              <Plus size={14} strokeWidth={2.4} aria-hidden /> Add budget
            </button>
          </PlanCard>
        </div>
      </section>
    </div>
  );
}
