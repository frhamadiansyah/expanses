import { formatMinor } from '@expanses/core';
import type { BudgetRow, BudgetSheetResult, PlanDebtPayment } from '@expanses/db';
import { CreditCard, Landmark, Receipt, Target } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { InsetGroup, Panel } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { useBudgetFold } from './budget-fold';
import { budgetGroups, leftFigure } from './budget-tree';
import type { SpendHistory } from './budget-view';
import { budgetTreeRows, PlanAddRow, PlanLineRow, PlanNoteRow } from './BudgetTree';
import { fixedBillTitle, flexibleBudgetMinor, type PlanGoalRow, planBox, planBudgetRows, type PlanPartKey, planSumMinor } from './plan-view';
import { FIXED_BUDGET_LABEL, FLEXIBLE_BUDGET_LABEL, GOALS_ROW_LABEL } from './plan-names';
import { usePlanBills } from './queries';

// In the chosen palette (owner, 28 Nov 2026): Debt payments a quiet grey, Goal funding the goals' colour, Flexible
// budget the main colour and Fixed budget its lighter partner; what is unplanned is the track.
const PART_COLOURS: Record<PlanPartKey, string> = { debt: 'var(--chart-debt-payments)', goals: 'var(--chart-goal)', fixed: 'var(--chart-main-light)', budgets: 'var(--chart-main)', unplanned: 'var(--ph-track)' };

type Mark = { icon: ReactNode; colour: string };

/** The box's rows by the names the Plan tab's figures always had. */
const ROW_TEST_IDS: Record<PlanPartKey, string> = { debt: 'debt-line', goals: 'goals-line', fixed: 'fixed-line', budgets: 'caps-total', unplanned: 'left-over-plan' };

const DEBT_GLYPH = { loan: Landmark, instalment: CreditCard } as const;

/** Where a debt payment's row goes: the loan's page, or the card's instalment plan. */
function debtLink(opens: PlanDebtPayment['opens']) {
  if (opens.to === 'loan') return { to: '/net-worth/loans/$accountId' as const, params: { accountId: opens.accountId } };
  return { to: '/cards/$cardId/settings/instalments/$planId' as const, params: { cardId: opens.cardId, planId: opens.planId } };
}

/**
 * The Plan tab (owner, 26 Nov 2026), in place of the Edit budgets page: the plan for every month, with no month of its
 * own. The take-home and its five parts, then each part listed — debt payments, goals, the month's bills (Fixed budget),
 * budgets (Flexible budget) — every row opening what it is. ＋ Add sets a budget on any category.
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
  // Fixed budget (owner, 28 Nov 2026): the month's bills, as Until payday's pot counts a pay period's; Flexible budget is
  // the budgets less what those bills take of them.
  const fixed = usePlanBills(month).data;
  const bills = fixed?.bills ?? [];
  const fixedMinor = fixed?.minor ?? 0;
  const flexibleMinor = flexibleBudgetMinor(sheet.lines, budgets, currency, bills);
  const box = planBox({ takeHomeMinor: sheet.incomePlanMinor, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, fixedMinor, budgetsMinor: flexibleMinor });
  const rows = planBudgetRows(sheet.lines, budgets, history, month, currency, rank);
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  // Budget tree B (owner, 27 Nov 2026): the Spending tab's tree, its order and its fold, each row the plan's figure.
  const groups = budgetGroups(sheet.lines, (line) => rowOf.has(line.id), rank);
  const folded = useBudgetFold();
  const navigate = useNavigate();
  return (
    <>
      <Panel className="space-y-3" testId="take-home-card">
        <div>
          <p className="text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Take-home</p>
          <button type="button" onClick={onTakeHome} aria-label="Take-home" className="ph-focus flex max-w-full flex-col items-start text-left" data-testid="income-line">
            <span className="flex max-w-full items-baseline gap-[6px]">
              <span className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]" data-testid="card-figure">
                {formatMinor(box.takeHomeMinor, currency)}
              </span>
              <span aria-hidden className="shrink-0 text-[20px] leading-none text-[var(--ph-chevron)]">
                {'›'}
              </span>
            </span>
            {sheet.incomeOverridden && <span className="text-footnote leading-[18px] text-[var(--ph-ink-3)]">Just this month</span>}
            {sheet.incomeFromLastMonth && (
              <span className="text-footnote leading-[18px] text-[var(--ph-ink-3)]" data-testid="take-home-from-last-month">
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
            <li key={row.key} className="flex items-center justify-between gap-3 py-[6px] text-subheadline leading-[20px]" data-testid={ROW_TEST_IDS[row.key]}>
              <span className={cx('flex items-center gap-[8px]', row.warn ? 'text-[var(--ph-warn-tone)]' : 'text-[var(--ph-ink)]')}>
                <span aria-hidden className="block h-2 w-2 rounded-full" style={{ background: PART_COLOURS[row.key] }} />
                {row.label}
              </span>
              <span className={cx('tabular', row.warn ? 'text-[var(--ph-warn-tone)]' : 'text-[var(--ph-ink)]')}>{leftFigure(row.minor, (minor) => bareFigure(minor, currency))}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <InsetGroup header="Debt payments" info="Loans and instalments are paid first, before anything else." trailing={bareFigure(sheet.debtPaymentsPlanMinor, currency)}>
        {/* Debt payments and goals in the budget rows' shape (owner, 27 Nov 2026): one line, the figure alone, ›. */}
        {debts.length === 0 ? (
          <PlanNoteRow text="None this month" testId="plan-debt-none" />
        ) : (
          debts.map((debt) => {
            const Glyph = DEBT_GLYPH[debt.opens.to];
            const figure = bareFigure(debt.minor, currency);
            return (
              <PlanLineRow
                key={debt.key}
                testId={`plan-debt-${debt.name}`}
                mark={{ icon: <Glyph size={15} strokeWidth={2.2} aria-hidden />, colour: 'var(--ph-ink-2)' }}
                title={debt.name}
                figure={figure}
                label={`${debt.name}, ${figure} a month`}
                onOpen={() => void navigate(debtLink(debt.opens))}
              />
            );
          })
        )}
      </InsetGroup>

      {goals.length > 0 && (
        <InsetGroup header={GOALS_ROW_LABEL} trailing={bareFigure(sheet.savingsPlanMinor, currency)}>
          {goals.map((goal) => {
            const figure = bareFigure(goal.monthlyMinor, currency);
            return (
              <PlanLineRow
                key={goal.goalId}
                testId={`savings-${goal.name}`}
                mark={{ icon: <Target size={15} strokeWidth={2.2} aria-hidden />, colour: 'var(--ph-tint)' }}
                title={goal.name}
                figure={figure}
                label={`${goal.name}, ${figure} a month`}
                onOpen={() => void navigate({ to: '/goals/$goalId', params: { goalId: goal.goalId } })}
              />
            );
          })}
        </InsetGroup>
      )}

      <InsetGroup header={FIXED_BUDGET_LABEL} trailing={bareFigure(fixedMinor, currency)}>
        {/* The month's bills (owner, 28 Nov 2026, 2a): name and due day, a fund's set-aside as "· reserved", each opening its bill. */}
        {bills.length === 0 ? (
          <PlanNoteRow text="None this month" testId="plan-fixed-none" />
        ) : (
          bills.map((bill) => {
            const title = fixedBillTitle(bill);
            const figure = bareFigure(bill.minor, currency);
            const billId = bill.billId;
            return (
              <PlanLineRow
                key={bill.id}
                testId={`plan-bill-${title}`}
                mark={bill.categoryId ? markOf(bill.categoryId) : { icon: <Receipt size={15} strokeWidth={2.2} aria-hidden />, colour: 'var(--ph-ink-2)' }}
                title={title}
                figure={figure}
                label={`${title}, ${figure}`}
                onOpen={() => billId && void navigate({ to: '/bills/$billId', params: { billId } })}
              />
            );
          })
        )}
      </InsetGroup>

      {/* The budgets as set, whole (owner, 28 Nov 2026): only the header's figure is net of the bills in Fixed budget. */}
      <InsetGroup header={FLEXIBLE_BUDGET_LABEL} info="Budgets less the bills already in Fixed budget." trailing={bareFigure(flexibleMinor, currency)}>
        {rows.length > 0 &&
          budgetTreeRows({
            groups,
            folded,
            markOf,
            rowTestId: (line) => `plan-budget-${line.name}`,
            onOpen: onBudget,
            // One line each (owner, 27 Nov 2026, 5.2iii): the name, ≈ for an average month, the figure rounded, ›.
            oneLineHeadings: true,
            oneLineRows: true,
            rowText: (line) => {
              const row = rowOf.get(line.id)!;
              return { title: row.name, figure: row.figure, under: '', aside: '', label: row.label, approx: row.approx };
            },
            // A heading adds the figures shown under it, rounded, so the screen adds up; it carries no mark.
            foldedText: (group) => {
              const figure = bareFigure(planSumMinor(group.outer, budgets, currency), currency);
              return { title: group.root.name, figure, under: '', aside: '', label: `${group.root.name}, ${figure} a month` };
            },
          })}
        {/* The list's last row, not a word in its header (owner, 27 Nov 2026): alone while there is no budget yet. */}
        <PlanAddRow text="Add budget" label="Add budget" testId="add-budget-open" onClick={onAdd} />
      </InsetGroup>
    </>
  );
}
