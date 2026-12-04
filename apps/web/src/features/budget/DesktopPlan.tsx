import { formatMinor } from '@expanses/core';
import type { AccountRow, BudgetRow, BudgetSheetResult } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { Receipt, Target } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { barRadius, barThickness, pieceGap, swatchRadius, useChartShape } from '../../ui/chart-shape';
import { CARD, CARD_HEAD, CARD_NOTE } from '../../ui/desk';
import { CategoryIcon } from '../categories/CategoryIcon';
import { useGoalPlans } from '../goals/queries';
import { bareFigure } from '../networth/debt-rows';
import { categoryRank, leftFigure } from './budget-tree';
import { FIXED_BUDGET_LABEL, FLEXIBLE_BUDGET_LABEL, GOALS_ROW_LABEL } from './plan-names';
import { fixedBillGroups, fixedBillOver, fixedBillText, flexiblePlan, OTHER_GROUP, planBox, planGoalRows, setAsideBillText } from './plan-view';
import { DEBT_GLYPH, debtLink, PART_COLOURS, ROW_TEST_IDS } from './PlanTab';
import { usePlanBills, usePlanDebtPayments } from './queries';
import { findLine } from './budget-view';
import { fundAccountName } from '../funds/fund-words';
import { flexibleAsides, missingBillsNote, monthlyFixedBills, monthlyPlanBudgets, setAsideRows } from './yearly-view';
import { SET_ASIDE_LABEL } from './plan-view';

/*
 * The plan on the Mac Budget (v1): what the phone's Plan tab holds, in the Mac's soft cards — the take-home and its five
 * parts, Fixed budget (every bill at its usual month, no dates, owner 3 Dec 2026 N1), Flexible budget (the budgets less
 * those bills), Debt payments and Goal funding. One reckoning with the phone: the same reads (`planBillsMonthly`,
 * `flexiblePlan`, `planBox`) and the same row words (`fixedBillText`, the red `fixedBillOver` line, Qb).
 */

/** One row of a plan card: an icon, the name with its small lines under it, the figure (≈ before an average month). */
export function PlanRow({
  testId,
  icon,
  title,
  figure,
  approx = false,
  notes = [],
  label,
  inset = false,
  heading = false,
  aside,
  onOpen,
}: {
  testId: string;
  icon: ReactNode;
  title: string;
  figure: string;
  approx?: boolean;
  notes?: readonly { text: string; over: boolean }[];
  label: string;
  /** A row under a parent heading: drawn in from the card's edge. */
  inset?: boolean;
  /** A parent's heading: bold, and nothing to open. */
  heading?: boolean;
  /** A small line under the figure (the Yearly budget's "Paid 15 Mar" or its month). */
  aside?: ReactNode;
  onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="mt-[1px] shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span data-testid={`${testId}-name`} className={cx('truncate text-[14px] text-[var(--mk-ink)]', heading ? 'font-bold' : 'font-semibold')}>
          {title}
        </span>
        {notes.map((note) => (
          <span
            key={note.text}
            data-testid={`${testId}-${note.over ? 'over' : 'setting'}`}
            className={cx('mt-[1px] truncate text-[12px]', note.over ? 'text-[var(--ph-alarm)]' : 'text-[var(--mk-ink-2)]')}
          >
            {note.text}
          </span>
        ))}
      </span>
      <span className="flex shrink-0 flex-col items-end">
      <span data-testid="budget-figure" className={cx('shrink-0 text-[13.5px] whitespace-nowrap text-[var(--mk-ink)] tabular-nums', heading ? 'font-bold' : 'font-semibold')}>
        {approx && (
          <span aria-hidden data-testid="budget-approx" className="mr-[4px] text-[12px] font-normal text-[var(--mk-ink-2)]">
            ≈
          </span>
        )}
        {figure}
      </span>
      {aside && <span className="mt-[1px] whitespace-nowrap">{aside}</span>}
      </span>
    </>
  );
  const row = cx('flex w-full items-start gap-[10px] border-t border-[var(--mk-line)] py-[9px] text-left first:border-t-0', inset && 'pl-[30px]');
  return onOpen ? (
    <button type="button" data-testid={testId} aria-label={label} onClick={onOpen} className={cx(row, 'hover:bg-[var(--mk-pill)]')}>
      {body}
    </button>
  ) : (
    <div data-testid={testId} aria-label={label} className={row}>
      {body}
    </div>
  );
}

/** A plan card: its heading with the part's figure on the right, its rows under it. */
export function PlanCard({ title, figure, testId, info, footer, children }: { title: string; figure: string; testId: string; info?: string; footer?: ReactNode; children: ReactNode }) {
  return (
    <section className={cx(CARD, 'min-w-0 pb-[8px]')} aria-label={title} data-testid={testId}>
      <h2 className={CARD_HEAD}>
        <span className="min-w-0 truncate">{title}</span>
        <span className={cx(CARD_NOTE, 'text-[13.5px] text-[var(--mk-ink)] tabular-nums')} data-testid={`${testId}-figure`}>
          {figure}
        </span>
      </h2>
      {info && <p className="-mt-[6px] px-[20px] pb-[6px] text-[12px] text-[var(--mk-ink-2)]">{info}</p>}
      <div className="px-[20px]">{children}</div>
      {footer && <p className="px-[20px] pt-[4px] text-[12px] text-[var(--mk-ink-2)]">{footer}</p>}
    </section>
  );
}

const NOTE_ROW = 'py-[9px] text-[13px] text-[var(--mk-ink-2)]';

/**
 * The Plan under the Mac Budget's month (v1), or under v2's Plan boxes (`withTakeHome` false there: v2 draws its own
 * take-home box). Read as the phone's Plan reads it: this month's sheet, the plan from now on.
 */
export function DesktopPlan({
  sheet,
  budgets,
  month,
  currency,
  accounts,
  withTakeHome,
  onTakeHome,
  onBudget,
  onPlan,
}: {
  /** This month's sheet: the plan's figures as this month reads them. */
  sheet: BudgetSheetResult;
  budgets: readonly BudgetRow[];
  month: string;
  currency: string;
  accounts: readonly AccountRow[];
  withTakeHome: boolean;
  onTakeHome: () => void;
  onBudget: (categoryId: string) => void;
  onPlan: () => void;
}) {
  const navigate = useNavigate();
  const shape = useChartShape();
  const fixed = usePlanBills().data;
  const debts = usePlanDebtPayments(month).data ?? [];
  const goals = planGoalRows(sheet.savings, useGoalPlans().data?.plans ?? []);
  const rank = categoryRank(accounts);
  // The monthly rule (owner, 3 Dec 2026), as the phone's Plan: a yearly budget's bills and a bill a fund pays are not in
  // Fixed budget; a yearly amount and a fund's are not in Flexible budget; the funds' monthly amounts are Set aside.
  const bills = monthlyFixedBills(fixed?.bills ?? [], sheet);
  const fixedMinor = bills.reduce((sum, bill) => sum + bill.minor, 0);
  // Bills saving up in their own sinking fund (owner, 4 Dec 2026, 2A/5A), as the phone's Plan: under Set aside at what
  // each fund puts aside this month; a budget is less every bill in it, unless one of its amounts follows that bill.
  const billAsides = fixed?.setAside ?? [];
  const monthly = monthlyPlanBudgets(budgets);
  const flexible = flexiblePlan(sheet.lines, monthly, currency, [...bills, ...flexibleAsides(billAsides, budgets)], rank);
  const asides = setAsideRows(budgets, (id) => findLine(sheet.allLines, id)?.name ?? 'Budget', (id) => fundAccountName(accounts, id), currency);
  const setAsideMinor = asides.reduce((sum, row) => sum + row.monthlyMinor, 0) + (fixed?.setAsideMinor ?? 0);
  const missingNote = missingBillsNote(fixed?.missing ?? [], currency);
  const box = planBox({ takeHomeMinor: sheet.incomePlanMinor, debtMinor: sheet.debtPaymentsPlanMinor, goalsMinor: sheet.savingsPlanMinor, fixedMinor, budgetsMinor: flexible.minor, setAsideMinor });
  const rowOf = new Map(flexible.rows.map((row) => [row.id, row]));
  const billGroups = fixedBillGroups(bills, sheet.lines, rank);
  // A bill above its budget says so in red (Qb): the last of a budget's bills in the list's order, as on the phone.
  const over = fixedBillOver(
    billGroups.flatMap((group) => group.bills),
    sheet.lines,
    monthly,
    currency,
  );
  const icon = (categoryId: string | null) => <CategoryIcon categoryId={categoryId} accounts={accounts} size="sm" />;
  const noCategory = (
    <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full bg-[var(--mk-pill)] text-[var(--mk-ink-2)]">
      <Receipt size={13} strokeWidth={2.2} aria-hidden />
    </span>
  );
  const bare = (minor: number) => bareFigure(minor, currency);
  const budgetRow = (id: string, inset: boolean) => {
    const row = rowOf.get(id);
    if (!row) return null;
    return <PlanRow key={id} testId={`plan-budget-${row.name}`} icon={icon(id)} title={row.name} figure={row.figure} approx={row.approx} label={row.label} inset={inset} onOpen={() => onBudget(id)} />;
  };

  return (
    <section aria-label="Plan" data-testid="budget-plan" className="space-y-[12px] pt-[6px]">
      <div>
        <h2 className="text-[22px] leading-[28px] font-extrabold tracking-[-0.2px] text-[var(--mk-ink)]">Plan</h2>
        <p className="mt-[2px] text-[13.5px] text-[var(--mk-ink-2)]">Every month from now on · bills at their usual month</p>
      </div>
      <div className="grid grid-cols-1 items-start gap-[16px] @min-[700px]:grid-cols-2 @min-[1040px]:grid-cols-3">
        {withTakeHome && (
          <section className={cx(CARD, 'min-w-0 px-[20px] pt-[16px] pb-[10px]')} aria-label="Take-home" data-testid="take-home-card">
            <p className="text-[12px] font-bold tracking-[0.06em] text-[var(--mk-ink-2)] uppercase">Take-home</p>
            <button type="button" onClick={onTakeHome} aria-label="Take-home" data-testid="income-line" className="flex max-w-full flex-col items-start text-left">
              <span className="flex max-w-full items-baseline gap-[6px]">
                <span data-testid="card-figure" className="truncate text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-[var(--mk-ink)] tabular-nums">
                  {formatMinor(box.takeHomeMinor, currency)}
                </span>
                <span aria-hidden className="text-[18px] leading-none text-[var(--mk-ink-2)]">
                  {'›'}
                </span>
              </span>
              {sheet.incomeOverridden && <span className="text-[12px] text-[var(--mk-ink-2)]">Just this month</span>}
              {sheet.incomeFromLastMonth && (
                <span className="text-[12px] text-[var(--mk-ink-2)]" data-testid="take-home-from-last-month">
                  From last month&apos;s income
                </span>
              )}
            </button>
            <span
              aria-hidden
              data-testid="plan-bar"
              data-shape={shape}
              className="mt-[10px] mb-[6px] flex w-full overflow-hidden bg-[var(--ph-track)]"
              style={{ height: barThickness(shape, 8), gap: pieceGap(shape, 2), borderRadius: barRadius(shape, 99) }}
            >
              {box.bar
                .filter((part) => part.share > 0)
                .map((part) => (
                  <span key={part.key} className="block h-full" style={{ width: `${part.share * 100}%`, background: PART_COLOURS[part.key] }} />
                ))}
            </span>
            <ul data-testid="plan-legend">
              {box.rows.map((row) => (
                <li key={row.key} data-testid={ROW_TEST_IDS[row.key]} className="flex items-center justify-between gap-3 border-t border-[var(--mk-line)] py-[6px] text-[13px] first:border-t-0">
                  <span className="flex items-center gap-[8px] text-[var(--mk-ink)]">
                    <span aria-hidden className="block h-2 w-2" style={{ background: PART_COLOURS[row.key], borderRadius: swatchRadius(shape, 8) }} />
                    {row.label}
                  </span>
                  <span className="text-[var(--mk-ink)] tabular-nums">{leftFigure(row.minor, bare)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <PlanCard title={FIXED_BUDGET_LABEL} figure={bare(fixedMinor)} testId="plan-fixed" footer={missingNote ? <span data-testid="plan-fixed-missing">{missingNote}</span> : undefined}>
          {bills.length === 0 ? (
            <p className={NOTE_ROW} data-testid="plan-fixed-none">
              No bills
            </p>
          ) : (
            billGroups.flatMap((group) => {
              const figure = bare(group.minor);
              const other = group.id === OTHER_GROUP.id;
              return [
                <PlanRow
                  key={`fixed-${group.id}`}
                  heading
                  testId={`plan-fixed-group-${group.name}`}
                  icon={other ? noCategory : icon(group.id)}
                  title={group.name}
                  figure={figure}
                  label={`${group.name}, ${figure} of bills`}
                />,
                ...group.bills.map((bill) => {
                  const text = fixedBillText(bill, currency, over.get(bill.id) ?? null);
                  return (
                    <PlanRow
                      key={bill.id}
                      inset
                      testId={`plan-bill-${text.title}`}
                      icon={bill.categoryId ? icon(bill.categoryId) : noCategory}
                      title={text.title}
                      figure={text.figure}
                      approx={text.approx}
                      notes={text.notes}
                      label={text.label}
                      onOpen={() => void navigate({ to: '/bills/$billId', params: { billId: bill.billId } })}
                    />
                  );
                }),
              ];
            })
          )}
        </PlanCard>

        {asides.length + billAsides.length > 0 && (
          <PlanCard title={SET_ASIDE_LABEL} figure={bare(setAsideMinor)} testId="plan-set-aside" info="Sinking funds: what each sets aside a month.">
            {asides.map((row) => {
              const figure = bare(row.monthlyMinor);
              return (
                <PlanRow
                  key={row.amountId}
                  testId={`plan-set-aside-${row.name}`}
                  icon={icon(row.categoryId)}
                  title={row.name}
                  figure={figure}
                  notes={[{ text: row.planLine, over: false }]}
                  label={`${row.name}, ${row.planLine}, ${figure} a month`}
                  onOpen={() => onBudget(row.categoryId)}
                />
              );
            })}
            {billAsides.map((bill) => {
              const text = setAsideBillText(bill, currency);
              return (
                <PlanRow
                  key={bill.id}
                  testId={`plan-set-aside-${text.title}`}
                  icon={bill.categoryId ? icon(bill.categoryId) : noCategory}
                  title={text.title}
                  figure={text.figure}
                  notes={text.notes}
                  label={text.label}
                  onOpen={() => void navigate({ to: '/bills/$billId', params: { billId: bill.billId } })}
                />
              );
            })}
          </PlanCard>
        )}

        <PlanCard title={FLEXIBLE_BUDGET_LABEL} figure={bare(flexible.minor)} testId="plan-flexible" info="Budgets less the bills already in Fixed budget.">
          {flexible.groups.flatMap((group) => {
            const { root } = group;
            if (group.single) return [budgetRow(root.id, false)];
            if (group.own) return [budgetRow(root.id, false), ...group.lines.slice(1).map((line) => budgetRow(line.id, true))];
            const figure = bare(flexible.groupMinor(group));
            return [
              <PlanRow key={`group-${root.id}`} heading testId={`plan-flexible-group-${root.name}`} icon={icon(root.id)} title={root.name} figure={figure} label={`${root.name}, ${figure} a month`} />,
              ...group.lines.map((line) => budgetRow(line.id, true)),
            ];
          })}
          <button type="button" onClick={onPlan} className="block w-full border-t border-[var(--mk-line)] py-[9px] text-left text-[13px] font-semibold text-[var(--mk-blue)] first:border-t-0 hover:underline">
            Edit plan
          </button>
        </PlanCard>

        <PlanCard title="Debt payments" figure={bare(sheet.debtPaymentsPlanMinor)} testId="plan-debts" info="Loans and instalments are paid first, before anything else.">
          {debts.length === 0 ? (
            <p className={NOTE_ROW} data-testid="plan-debt-none">
              None this month
            </p>
          ) : (
            debts.map((debt) => {
              const Glyph = DEBT_GLYPH[debt.opens.to];
              const figure = bare(debt.minor);
              return (
                <PlanRow
                  key={debt.key}
                  testId={`plan-debt-${debt.name}`}
                  icon={
                    <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full bg-[var(--mk-pill)] text-[var(--mk-ink-2)]">
                      <Glyph size={13} strokeWidth={2.2} aria-hidden />
                    </span>
                  }
                  title={debt.name}
                  figure={figure}
                  label={`${debt.name}, ${figure} a month`}
                  onOpen={() => void navigate(debtLink(debt.opens))}
                />
              );
            })
          )}
        </PlanCard>

        {goals.length > 0 && (
          <PlanCard title={GOALS_ROW_LABEL} figure={bare(sheet.savingsPlanMinor)} testId="plan-goals">
            {goals.map((goal) => {
              const figure = bare(goal.monthlyMinor);
              return (
                <PlanRow
                  key={goal.goalId}
                  testId={`plan-goal-${goal.name}`}
                  icon={
                    <span className="flex h-[24px] w-[24px] items-center justify-center rounded-full bg-[var(--mk-pill)] text-[var(--mk-blue)]">
                      <Target size={13} strokeWidth={2.2} aria-hidden />
                    </span>
                  }
                  title={goal.name}
                  figure={figure}
                  notes={goal.line ? [{ text: goal.line, over: false }] : []}
                  label={`${goal.name}, ${figure} a month`}
                  onOpen={() => void navigate({ to: '/goals/$goalId', params: { goalId: goal.goalId } })}
                />
              );
            })}
          </PlanCard>
        )}
      </div>
    </section>
  );
}
