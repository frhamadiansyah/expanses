import { formatMinor } from '@expanses/core';
import type { BudgetRow, BudgetSheetResult, PlanDebtPayment } from '@expanses/db';
import { CreditCard, Landmark, Plus, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { InsetGroup, InsetRow, Panel } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { useBudgetFold } from './budget-fold';
import { budgetGroups } from './budget-tree';
import type { SpendHistory } from './budget-view';
import { budgetTreeRows } from './BudgetTree';
import { type PlanGoalRow, planBox, planBudgetRows, planBudgetsMinor, planFigureMinor, type PlanPartKey } from './plan-view';

const PART_COLOURS: Record<PlanPartKey, string> = { debt: 'var(--ph-ink-2)', goals: 'var(--ph-info-ink)', budgets: 'var(--ph-up)', unplanned: 'var(--ph-track)' };

/** A row's figure with its unit under it: "5.000.000 / a month". */
function FigureWithUnit({ figure, unit }: { figure: ReactNode; unit: string }) {
  return (
    <span className="block text-right">
      <span className="block text-[var(--ph-ink)]">{figure}</span>
      <span className="block text-[12.5px] leading-[16px] text-[var(--ph-ink-3)]">{unit}</span>
    </span>
  );
}

type Mark = { icon: ReactNode; colour: string };

/** The box's rows by the names the Plan tab's figures always had. */
const ROW_TEST_IDS: Record<PlanPartKey, string> = { debt: 'debt-line', goals: 'goals-line', budgets: 'caps-total', unplanned: 'left-over-plan' };

const DEBT_GLYPH = { loan: Landmark, instalment: CreditCard } as const;

/** Where a debt payment's row goes: the loan's page, or the card's instalment plan. */
function debtLink(opens: PlanDebtPayment['opens']) {
  if (opens.to === 'loan') return { to: '/net-worth/loans/$accountId' as const, params: { accountId: opens.accountId } };
  return { to: '/cards/$cardId/settings/instalments/$planId' as const, params: { cardId: opens.cardId, planId: opens.planId } };
}

/**
 * The Plan tab (owner, 26 Nov 2026), in place of the Edit budgets page: the plan for every month, with no month of its
 * own. The take-home and its four parts, then each part listed — debt payments, goals, budgets — every row opening
 * what it is. ＋ Add sets a budget on any category.
 */
export function PlanTab({
  sheet,
  budgets,
  debts,
  goals,
  history,
  month,
  currency,
  markOf,
  rank,
  onTakeHome,
  onBudget,
  onAdd,
}: {
  /** The current month's sheet: the plan's figures as this month reads them. */
  sheet: BudgetSheetResult;
  budgets: readonly BudgetRow[];
  debts: readonly PlanDebtPayment[];
  goals: readonly PlanGoalRow[];
  history: ReadonlyMap<string, SpendHistory> | null;
  month: string;
  currency: string;
  markOf: (id: string) => Mark;
  /** Where each category stands in the category list: the Budgets tree's order. */
  rank: ReadonlyMap<string, number>;
  onTakeHome: () => void;
  onBudget: (categoryId: string) => void;
  onAdd: () => void;
}) {
  const box = planBox({ takeHomeMinor: sheet.incomePlanMinor, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, budgetsMinor: planBudgetsMinor(sheet.lines, budgets) });
  const rows = planBudgetRows(sheet.lines, budgets, history, month, currency, rank);
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  // Budget tree B (owner, 27 Nov 2026): the Spending tab's tree, its order and its fold, each row the plan's figure.
  const groups = budgetGroups(sheet.lines, (line) => rowOf.has(line.id), rank);
  const folded = useBudgetFold();
  return (
    <>
      <Panel className="space-y-3" testId="take-home-card">
        <div>
          <p className="text-[12px] font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Take-home</p>
          <button type="button" onClick={onTakeHome} aria-label="Take-home" className="ph-focus flex max-w-full flex-col items-start text-left" data-testid="income-line">
            <span className="flex max-w-full items-baseline gap-[6px]">
              <span className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]" data-testid="card-figure">
                {formatMinor(box.takeHomeMinor, currency)}
              </span>
              <span aria-hidden className="shrink-0 text-[20px] leading-none text-[var(--ph-chevron)]">
                {'›'}
              </span>
            </span>
            {sheet.incomeOverridden && <span className="text-[13px] leading-[18px] text-[var(--ph-ink-3)]">Just this month</span>}
            {sheet.incomeFromLastMonth && (
              <span className="text-[13px] leading-[18px] text-[var(--ph-ink-3)]" data-testid="take-home-from-last-month">
                From last month&apos;s income
              </span>
            )}
          </button>
        </div>
        <span aria-hidden data-testid="plan-bar" className="flex h-[8px] w-full gap-[2px] overflow-hidden rounded-full bg-[var(--ph-track)]">
          {box.bar
            .filter((part) => part.share > 0)
            .map((part) => (
              <span key={part.key} className="block h-full" style={{ width: `${part.share * 100}%`, background: PART_COLOURS[part.key] }} />
            ))}
        </span>
        <ul className="divide-y-[0.5px] divide-[var(--ph-hair)]" data-testid="plan-legend">
          {box.rows.map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-3 py-[6px] text-[15px] leading-[20px]" data-testid={ROW_TEST_IDS[row.key]}>
              <span className={cx('flex items-center gap-[8px]', row.warn ? 'text-[var(--ph-warn)]' : 'text-[var(--ph-ink)]')}>
                <span aria-hidden className="block h-2 w-2 rounded-full" style={{ background: PART_COLOURS[row.key] }} />
                {row.label}
              </span>
              <span className={cx('tabular', row.warn ? 'text-[var(--ph-warn)]' : 'text-[var(--ph-ink)]')}>{bareFigure(row.minor, currency)}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <InsetGroup header="Debt payments" info="Loans and instalments are paid first, before anything else." trailing={bareFigure(sheet.debtPaymentsPlanMinor, currency)}>
        {debts.length === 0 ? (
          <InsetRow title="None this month" chevron={false} testId="plan-debt-none" />
        ) : (
          debts.map((debt) => {
            const Glyph = DEBT_GLYPH[debt.opens.to];
            return (
              <InsetRow
                key={debt.key}
                testId={`plan-debt-${debt.name}`}
                icon={<Glyph size={15} strokeWidth={2.2} aria-hidden />}
                iconColour="var(--ph-ink-2)"
                title={debt.name}
                subtitle={debt.line ?? undefined}
                value={<FigureWithUnit figure={bareFigure(debt.minor, currency)} unit="a month" />}
                valueTone="ink"
                {...debtLink(debt.opens)}
              />
            );
          })
        )}
      </InsetGroup>

      {goals.length > 0 && (
        <InsetGroup header="Goals" trailing={bareFigure(sheet.savingsPlanMinor, currency)}>
          {goals.map((goal) => (
            <InsetRow
              key={goal.goalId}
              testId={`savings-${goal.name}`}
              icon={<Target size={15} strokeWidth={2.2} aria-hidden />}
              iconColour="var(--ph-tint)"
              title={goal.name}
              subtitle={goal.line ?? undefined}
              value={<FigureWithUnit figure={bareFigure(goal.monthlyMinor, currency)} unit="a month" />}
              valueTone="ink"
              to="/goals/$goalId"
              params={{ goalId: goal.goalId }}
            />
          ))}
        </InsetGroup>
      )}

      <InsetGroup
        header={`Budgets · ${rows.length}`}
        trailing={
          <button type="button" onClick={onAdd} className="ph-focus inline-flex items-center gap-[3px] text-[15px] font-normal tracking-normal text-[var(--ph-tint)] normal-case" data-testid="add-budget-open">
            <Plus size={15} aria-hidden />
            Add
          </button>
        }
      >
        {rows.length === 0 ? (
          <InsetRow title="Add a budget" action onClick={onAdd} label="Add a budget" />
        ) : (
          budgetTreeRows({
            groups,
            folded,
            markOf,
            rowTestId: (line) => `plan-budget-${line.name}`,
            onOpen: onBudget,
            rowText: (line) => {
              const row = rowOf.get(line.id)!;
              return { title: row.name, figure: row.figure, under: row.line ?? '', aside: row.unit, label: `${row.name}, ${row.figure} ${row.unit}` };
            },
            // Folded: what its outermost budgets come to in a month, and how many budgets it holds.
            foldedText: (group) => {
              const byCategory = new Map(budgets.map((budget) => [budget.categoryAccountId, budget]));
              const figure = bareFigure(
                group.outer.reduce((total, line) => {
                  const budget = byCategory.get(line.id);
                  return total + (budget ? planFigureMinor(budget) : (line.capMinor ?? 0));
                }, 0),
                currency,
              );
              const count = group.lines.length === 1 ? '1 budget' : `${group.lines.length} budgets`;
              return { title: group.root.name, figure, under: count, aside: 'a month', label: `${group.root.name}, ${figure} a month, ${count}` };
            },
          })
        )}
      </InsetGroup>
    </>
  );
}
