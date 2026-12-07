import { FROM_BUDGET } from '../../app/from-search';
import { formatMinor } from '@expanses/core';
import type { BudgetRow, BudgetSheetResult, PlanDebtPayment } from '@expanses/db';
import { CreditCard, Landmark, Target } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { barRadius, barThickness, pieceGap, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { InsetGroup, Panel } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { NO_CATEGORY } from './budget-rows';
import { sinkingFoldKey, toggleFixedFold, useBudgetFold, useFixedFold } from './budget-fold';
import { leftFigure } from './budget-tree';
import type { SpendHistory } from './budget-view';
import { BudgetHeading, BudgetTreeRow, budgetTreeRows, PlanAddRow, PlanLineRow, PlanNoteRow } from './BudgetTree';
import { fixedBillGroups, fixedBillOver, fixedBillText, flexiblePlan, OTHER_GROUP, type PlanGoalRow, planBox, type PlanPartKey } from './plan-view';
import { FIXED_BUDGET_LABEL, FLEXIBLE_BUDGET_LABEL, GOALS_ROW_LABEL } from './plan-names';
import { usePlanBills } from './queries';
import { findLine } from './budget-view';
import { useAccounts } from '../../lib/queries';
import { fundAccountName } from '../funds/fund-words';
import { flexibleAsides, missingBillsNote, monthlyFixedBills, monthlyPlanBudgets, setAsideRows, sinkingFundGroups, sinkingFundRows, sinkingFundText } from './yearly-view';
import { SET_ASIDE_LABEL } from './plan-view';

// In the chosen palette (owner, 28 Nov 2026): Debt payments a quiet grey, Goal funds the goals' colour, Flexible
// budget the main colour and Fixed budget its lighter partner; what is unplanned is the track.
// Set aside (owner, 3 Dec 2026): the sinking funds' monthly amounts, in the palette's savings colour.
const PART_COLOURS: Record<PlanPartKey, string> = {
  debt: 'var(--chart-debt-payments)',
  goals: 'var(--chart-goal)',
  fixed: 'var(--chart-main-light)',
  budgets: 'var(--chart-main)',
  setaside: 'var(--chart-savings)',
  unplanned: 'var(--ph-track)',
};

type Mark = { icon: ReactNode; colour: string };

/** The box's rows by the names the Plan tab's figures always had. */
const ROW_TEST_IDS: Record<PlanPartKey, string> = { debt: 'debt-line', goals: 'goals-line', fixed: 'fixed-line', budgets: 'caps-total', setaside: 'set-aside-line', unplanned: 'left-over-plan' };

const DEBT_GLYPH = { loan: Landmark, instalment: CreditCard } as const;

/** Where a debt payment's row goes: the loan's page, or the card's instalment plan. */
function debtLink(opens: PlanDebtPayment['opens']) {
  if (opens.to === 'loan') return { to: '/net-worth/loans/$accountId' as const, params: { accountId: opens.accountId } };
  return { to: '/cards/$cardId/settings/instalments/$planId' as const, params: { cardId: opens.cardId, planId: opens.planId } };
}

/**
 * The Plan tab (owner, 26 Nov 2026), in place of the Edit budgets page: the plan for every month, with no month of its
 * own. The take-home and its five parts, then each part listed — debt payments, goals, every bill at its usual month (Fixed budget),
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
  // Fixed budget without dates (owner, 3 Dec 2026, N1): every bill at its usual month, the same in every month; Flexible
  // budget is the budgets less what those bills take of them — its rows and its figure one reckoning (owner, 1 Dec 2026, 1a).
  const fixed = usePlanBills().data;
  // The device's chart shape: the take-home bar and its key's dots follow it.
  const shape = useChartShape();
  // The Yearly budget (owner, 3 Dec 2026): a yearly budget's bills are paid from yearly income, and a bill a fund pays
  // is counted once, as Set aside — neither is in Fixed budget; nor is a yearly amount or a fund's in Flexible budget.
  const bills = monthlyFixedBills(fixed?.bills ?? [], sheet);
  const fixedMinor = bills.reduce((sum, bill) => sum + bill.minor, 0);
  // Bills saving up in their own sinking fund (owner, 4 Dec 2026, 2A/5A): on the Monthly budget under Set aside, at
  // what each fund puts aside this month; a budget is less every bill in it, saving up or not — unless one of its
  // amounts follows that bill, which is already off its monthly part (review 2).
  const billAsides = fixed?.setAside ?? [];
  const monthly = monthlyPlanBudgets(budgets);
  const flexible = flexiblePlan(sheet.lines, monthly, currency, [...bills, ...flexibleAsides(billAsides, budgets)], rank);
  const flexibleMinor = flexible.minor;
  const accounts = useAccounts().data ?? [];
  const asides = setAsideRows(budgets, (id) => findLine(sheet.allLines, id)?.name ?? 'Budget', (id) => fundAccountName(accounts, id), currency);
  const setAsideMinor = asides.reduce((sum, row) => sum + row.monthlyMinor, 0) + (fixed?.setAsideMinor ?? 0);
  // Sinking funds under their parents from the whole tree: a fund whose category has a yearly budget keeps its parent.
  const sinkingGroups = sinkingFundGroups(sinkingFundRows(asides, billAsides), sheet.allLines, rank);
  const missingNote = missingBillsNote(fixed?.missing ?? [], currency);
  const box = planBox({ takeHomeMinor: sheet.incomePlanMinor, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, fixedMinor, budgetsMinor: flexibleMinor, setAsideMinor });
  const rows = flexible.rows;
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  // Budget tree B (owner, 27 Nov 2026): the Spending tab's tree, its order and its fold, each row the plan's figure.
  const groups = flexible.groups;
  const folded = useBudgetFold();
  // Fixed budget grouped like "No budget yet" (owner, 1 Dec 2026, 2a): under each parent category, Other last.
  // Bills no rate reaches are listed with their own figure, never added (owner, 5 Dec 2026).
  const noRate = new Set((fixed?.noRate ?? []).map((bill) => bill.id));
  const billGroups = fixedBillGroups([...bills, ...monthlyFixedBills(fixed?.noRate ?? [], sheet)], sheet.lines, rank);
  // A bill above its budget says so in red (owner, 3 Dec 2026, Qb): the last of a budget's bills in the list's order.
  const over = fixedBillOver(
    billGroups.flatMap((group) => group.bills).filter((bill) => !noRate.has(bill.id)),
    sheet.lines,
    monthly,
    currency,
  );
  const fixedFolded = useFixedFold();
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
        <span
          aria-hidden
          data-testid="plan-bar"
          data-shape={shape}
          className="flex w-full overflow-hidden bg-[var(--ph-track)]"
          style={{ height: barThickness(shape, 8), gap: pieceGap(shape, 2), borderRadius: barRadius(shape, 99) }}
        >
          {box.bar
            .filter((part) => part.share > 0)
            .map((part) => (
              <span key={part.key} className="block h-full" style={{ width: `${part.share * 100}%`, background: PART_COLOURS[part.key] }} />
            ))}
        </span>
        <ul className="divide-y-[0.5px] divide-[var(--ph-hair)]" data-testid="plan-legend">
          {box.rows.map((row) => (
            <li key={row.key} className="flex items-center justify-between gap-3 py-[6px] text-subheadline leading-[20px]" data-testid={ROW_TEST_IDS[row.key]}>
              {/* Past the plan is said by the "−" figure in plain ink, never a colour (owner, 1 Dec 2026, O1). */}
              <span className="flex items-center gap-[8px] text-[var(--ph-ink)]" data-over={row.warn || undefined}>
                <span aria-hidden className="block h-2 w-2" style={{ background: PART_COLOURS[row.key], borderRadius: swatchRadius(shape, 8) }} />
                {row.label}
              </span>
              <span className="tabular text-[var(--ph-ink)]">{leftFigure(row.minor, (minor) => bareFigure(minor, currency))}</span>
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

      {/* Plan order c (owner, 5 Dec 2026): Sinking funds after the goals, before the two budgets. Laid out like Fixed budget
          (owner, 5 Dec 2026): under each parent category on tree lines, the parent folding (⌄), Other last; one row per
          fund, a bill's or a budget's old one alike — its name, its figure a month and one grey line, "March · City
          Savings" (the month it is paid · where it is kept) — each opening what it is. */}
      {sinkingGroups.length > 0 && (
        <InsetGroup header={SET_ASIDE_LABEL} trailing={bareFigure(setAsideMinor, currency)}>
          {sinkingGroups.flatMap((group) => {
            const figure = bareFigure(group.minor, currency);
            const shut = fixedFolded.has(sinkingFoldKey(group.id));
            const mark = group.id === OTHER_GROUP.id ? NO_CATEGORY : markOf(group.id);
            return [
              <BudgetHeading
                key={`sinking-${group.id}`}
                oneLine
                root={group}
                mark={mark}
                folded={shut}
                text={{ title: group.name, figure, under: '', aside: '', label: `${group.name}, ${figure} a month set aside` }}
                testId={`plan-sinking-group-${group.name}`}
                onToggle={() => toggleFixedFold(sinkingFoldKey(group.id))}
              />,
              ...(shut
                ? []
                : group.bills.map((row, index) => {
                    const text = sinkingFundText(row, currency);
                    const opens = row.opens;
                    return (
                      <BudgetTreeRow
                        key={row.id}
                        oneLine
                        testId={`plan-set-aside-${row.name}`}
                        mark={row.categoryId ? markOf(row.categoryId) : NO_CATEGORY}
                        text={{ ...text, under: '', aside: '' }}
                        onOpen={() => (opens.to === 'bill' ? void navigate({ to: '/bills/$billId', params: { billId: opens.billId }, search: FROM_BUDGET }) : onBudget(opens.categoryId))}
                        tree={{ first: index === 0, last: index === group.bills.length - 1 }}
                      />
                    );
                  })),
            ];
          })}
        </InsetGroup>
      )}

      <InsetGroup header={FIXED_BUDGET_LABEL} trailing={bareFigure(fixedMinor, currency)} footer={missingNote ? <span data-testid="plan-fixed-missing">{missingNote}</span> : undefined}>
        {/* Every bill at its usual month (owner, 3 Dec 2026, N1): the name alone, a grey line saying how one that is not
            monthly is set, a red one when it is above its budget (Qb), each opening its bill. Under their parent categories
            on tree lines, as "No budget yet" draws them (owner, 1 Dec 2026, 2a). */}
        {billGroups.length === 0 ? (
          <PlanNoteRow text="No bills" testId="plan-fixed-none" />
        ) : (
          billGroups.flatMap((group) => {
            const figure = bareFigure(group.minor, currency);
            const shut = fixedFolded.has(group.id);
            const mark = group.id === OTHER_GROUP.id ? NO_CATEGORY : markOf(group.id);
            return [
              <BudgetHeading
                key={`fixed-${group.id}`}
                oneLine
                root={group}
                mark={mark}
                folded={shut}
                text={{ title: group.name, figure, under: '', aside: '', label: `${group.name}, ${figure} of bills` }}
                testId={`plan-fixed-group-${group.name}`}
                onToggle={() => toggleFixedFold(group.id)}
              />,
              ...(shut
                ? []
                : group.bills.map((bill, index) => {
                    const text = fixedBillText(bill, currency, over.get(bill.id) ?? null, noRate.has(bill.id));
                    const billId = bill.billId;
                    return (
                      <BudgetTreeRow
                        key={bill.id}
                        oneLine
                        testId={`plan-bill-${text.title}`}
                        mark={bill.categoryId ? markOf(bill.categoryId) : NO_CATEGORY}
                        text={{ ...text, under: '', aside: '' }}
                        onOpen={() => void navigate({ to: '/bills/$billId', params: { billId }, search: FROM_BUDGET })}
                        tree={{ first: index === 0, last: index === group.bills.length - 1 }}
                      />
                    );
                  })),
            ];
          })
        )}
      </InsetGroup>

      {/* Each budget less the bills inside it (owner, 1 Dec 2026, 1a); one all in bills is in Fixed budget only. */}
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
              const figure = bareFigure(flexible.groupMinor(group), currency);
              return { title: group.root.name, figure, under: '', aside: '', label: `${group.root.name}, ${figure} a month` };
            },
          })}
        {/* The list's last row, not a word in its header (owner, 27 Nov 2026): alone while there is no budget yet. */}
        <PlanAddRow text="Add budget" label="Add budget" testId="add-budget-open" onClick={onAdd} />
      </InsetGroup>

    </>
  );
}
