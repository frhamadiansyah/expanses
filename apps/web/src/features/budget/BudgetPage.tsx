import { addMonths, formatMinor, isoDate, periodMonthOf } from '@expanses/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { BudgetRow } from '@expanses/db';
import { useApp } from '../../app/context';
import { useAccounts } from '../../lib/queries';
import { ErrorBox, Money } from '../../ui';
import { InsetGroup, InsetRow, LargeTitle, Panel, SCREEN, SegmentedControl } from '../../ui/native';
import { useBooks, useMonthStart, useOpenBook } from '../workspaces/queries';
import { Unconverted } from '../workspaces/Unconverted';
import { NeedsBox } from '../essential-split/NeedsBox';
import { bareFigure } from '../networth/debt-rows';
import { UseBar, useCategoryMarks } from './budget-rows';
import { toggleNoBudgetOpen, useBudgetFold, useNoBudgetOpen } from './budget-fold';
import { budgetGroups, type BudgetSums, categoryRank, leftFigure, noBudgetGroups, sumsOf } from './budget-tree';
import { daysLeft, findLine, spendingView } from './budget-view';
import { BudgetHeading, BudgetTreeRow, type TreeRowText } from './BudgetTree';
import { BudgetBoxes } from './BudgetBoxes';
import { TakeHomeSheet } from './BudgetSheets';
import { MonthSoFar } from './MonthSoFar';
import { CapSheet } from './CapSheet';
import { dependantsOf, shareBaseOf } from './share-form';
import { useBudgets, useBudgetSheet, useIncomeHistory, usePlanDebtPayments, useSpendingHistory } from './queries';
import { AddBudgetSheet } from './AddBudgetSheet';
import { PlanTab } from './PlanTab';
import { planGoalRows } from './plan-view';
import { useGoalPlans } from '../goals/queries';

/** What a budget's sheet opens on, as one string: its amounts, its shares and whether this month has its own figure. */
function budgetSignature(row: BudgetRow | undefined): string {
  if (!row) return 'none';
  return `${row.overridden ? row.amountMinor : '-'}:${row.amounts.map((a) => `${a.id}/${a.amountMinor}/${a.frequency}/${a.every ?? ''}/${a.startsIn ?? ''}/${a.startsOn ?? ''}/${a.share?.basis ?? ''}${a.share?.bp ?? ''}`).join(',')}`;
}

function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

type Tab = 'spending' | 'plan';
type Open = { kind: 'cap'; id: string } | { kind: 'take-home' } | { kind: 'add' } | null;

/** ‹ October 2026 ›, as Cashflow steps its months. */
function MonthPicker({ month, onMonth }: { month: string; onMonth: (month: string) => void }) {
  const arrow = 'ph-focus flex h-11 w-11 items-center justify-center rounded-full text-[var(--ph-ink-2)]';
  return (
    <div className="mb-3 flex w-full items-center justify-between md:max-w-2xl">
      <button type="button" className={arrow} aria-label="Previous month" onClick={() => onMonth(addMonths(month, -1))}>
        <ChevronLeft size={20} aria-hidden />
      </button>
      <span className="inline-flex min-h-9 items-center rounded-full bg-[var(--ph-fill)] px-4 text-subheadline font-semibold text-[var(--ph-ink)]" data-testid="budget-month">
        {monthLabel(month)}
      </span>
      <button type="button" className={arrow} aria-label="Next month" onClick={() => onMonth(addMonths(month, 1))}>
        <ChevronRight size={20} aria-hidden />
      </button>
    </div>
  );
}

/**
 * The figure card at the head of Spending: a small label, one large figure, and what explains it under that. A tap opens
 * `more` inside the card under the figure, and a second tap closes it (owner, 28 Nov 2026): the › turns ⌄ while open.
 */
function FigureCard({
  label,
  figure,
  warn = false,
  testId,
  children,
  more,
}: {
  label: string;
  figure: string;
  warn?: boolean;
  testId: string;
  children: ReactNode;
  more: { label: string; content: ReactNode };
}) {
  const [open, setOpen] = useState(false);
  return (
    <Panel testId={testId}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className="ph-focus ph-tap block w-full space-y-3 text-left"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">
              {label}
              <span className="sr-only">, {more.label}</span>
            </span>
            {/* Over is said in plain ink, never in a colour (owner, 1 Dec 2026, O1): "Over by …" and the bar's striped end. */}
            <span className="tabular block truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]" data-testid="card-figure" data-over={warn || undefined}>
              {figure}
            </span>
          </span>
          <span aria-hidden className="shrink-0 pt-[1px] text-[var(--ph-chevron)]" data-testid={`${testId}-chevron`}>
            {open ? <ChevronDown size={17} strokeWidth={2.4} /> : <ChevronRight size={17} strokeWidth={2.4} />}
          </span>
        </span>
        {children}
      </button>
      {open && <div className="mt-3">{more.content}</div>}
    </Panel>
  );
}

export function BudgetPage() {
  const { ws } = useApp();
  const today = isoDate();
  // `?month=` opens Spending on that month, and `?tab=plan` on the Plan tab: back from a goal or a loan lands where it left.
  const asked = useSearch({ strict: false }) as { month?: string; tab?: Tab };
  // The workspace's months ("Month starts on"): until one is picked, the one holding today — from the 25th, on 26 Nov
  // that is December. Read on every render, so it follows the setting once the workspace's row has been read.
  const monthStart = useMonthStart();
  const [picked, setMonth] = useState<string | null>(asked.month ?? null);
  // The Plan tab has no month: it is the plan from now on, read as this month reads it.
  const thisMonth = periodMonthOf(today, monthStart);
  const shown = picked ?? thisMonth;
  const navigate = useNavigate();
  const tab: Tab = asked.tab === 'plan' ? 'plan' : 'spending';
  const setTab = (next: Tab) => void navigate({ to: '/budget', search: { ...(picked ? { month: picked } : {}), ...(next === 'plan' ? { tab: 'plan' } : {}) }, replace: true });
  const month = tab === 'plan' ? thisMonth : shown;
  const [open, setOpen] = useState<Open>(null);

  const accounts = useAccounts().data ?? [];
  const markOf = useCategoryMarks(accounts);
  const sheetQuery = useBudgetSheet(month);
  const sheet = sheetQuery.data;
  const budgets = useBudgets(month).data ?? [];
  // A cap and the take-home are typed in the workspace's own money, read from its own row — and not until that row
  // has been read, or a cap typed in a workspace that reads in dollars would be parsed as rupiah.
  const openBook = useOpenBook();
  const planCurrency = openBook?.baseCurrency ?? ws.baseCurrency;
  const planReady = useBooks().isSuccess;
  const currency = sheet?.currency ?? planCurrency;

  const view = sheet ? spendingView(sheet.lines) : null;
  const history = useSpendingHistory(month, currency);
  const incomeHistory = useIncomeHistory(month, currency);
  const debts = usePlanDebtPayments(thisMonth).data ?? [];
  const goalPlans = useGoalPlans().data?.plans ?? [];
  const openCap = (id: string) => setOpen({ kind: 'cap', id });
  const close = () => setOpen(null);

  // Budget tree B (owner, 27 Nov 2026): the budgets in the category list's order, under their parents, on both tabs.
  const rank = categoryRank(accounts);
  const groups = sheet ? budgetGroups(sheet.lines, (line) => line.capMinor !== null, rank) : [];
  const folded = useBudgetFold();
  const noBudgetOpen = useNoBudgetOpen();
  const noBudget = sheet ? noBudgetGroups(sheet.lines, rank) : [];
  const bare = (minor: number) => bareFigure(minor, currency);
  // A row, or a folded parent: the figure alone (no "left" or "over" on screen, a "−" when over), then spent and its share.
  const spendingText = (name: string, sums: BudgetSums, extra?: string | null, setAsideMinor = 0): TreeRowText => {
    // A budget with a sinking fund (owner, 27 Nov 2026): the month's set-aside is its budget, used — line 2 says so.
    if (setAsideMinor > 0) {
      const other = sums.spentMinor - setAsideMinor;
      const onlyFund = sums.capMinor === setAsideMinor;
      return {
        title: name,
        figure: leftFigure(sums.leftMinor, bare),
        extra,
        under: other !== 0 ? `Spent ${bare(other)} · Reserved ${bare(setAsideMinor)}` : `Reserved ${bare(setAsideMinor)}`,
        aside: onlyFund ? '' : `${sums.percent}% of ${bare(sums.capMinor)}`,
        label: `${name}, ${bare(Math.abs(sums.leftMinor))} ${sums.leftMinor < 0 ? 'over' : 'left'}, ${bare(setAsideMinor)} reserved${other !== 0 ? `, ${bare(other)} spent` : ''}, of ${bare(sums.capMinor)}`,
      };
    }
    return {
      title: name,
      figure: leftFigure(sums.leftMinor, bare),
      extra,
      under: `Spent ${bare(sums.spentMinor)}`,
      aside: `${sums.percent}% of ${bare(sums.capMinor)}`,
      label: `${name}, ${bare(Math.abs(sums.leftMinor))} ${sums.leftMinor < 0 ? 'over' : 'left'}, ${bare(sums.spentMinor)} of ${bare(sums.capMinor)}`,
    };
  };

  const left = sheet && view ? sheet.capsTotalMinor - view.spentMinor : 0;
  const days = daysLeft(month, today, monthStart);

  return (
    <div className={SCREEN} data-testid="budget-page">
      {/* No ⋯ (owner, 28 Nov 2026): Month so far opens in the Left to spend card, and the box under it opens Cashflow. */}
      <LargeTitle title="Budget" />
      {/* The tabs above the month: the month arrows belong to Spending alone (owner, 26 Nov 2026). */}
      <div className="mb-3 w-full md:max-w-2xl">
        <SegmentedControl
          label="Budget view"
          segments={[
            { key: 'spending', label: 'Spending' },
            { key: 'plan', label: 'Plan' },
          ]}
          value={tab}
          onChange={(key) => setTab(key as Tab)}
        />
      </div>
      {tab === 'spending' && <MonthPicker month={month} onMonth={setMonth} />}

      <ErrorBox error={sheetQuery.error} />
      <Unconverted missing={sheet?.unconverted ?? []} currency={currency} />

      {sheet && view && tab === 'spending' && (
        <>
          <FigureCard
            label="Left to spend"
            figure={left < 0 ? `Over by ${formatMinor(-left, currency)}` : formatMinor(left, currency)}
            warn={left < 0}
            testId="left-to-spend"
            more={{ label: 'Month so far', content: <MonthSoFar sheet={sheet} currency={currency} /> }}
          >
            {/* No category, so neutral grey, fine or over (S3c): past the budget the part over darker and striped (O1). */}
            <UseBar share={sheet.capsTotalMinor > 0 ? view.spentMinor / sheet.capsTotalMinor : view.spentMinor > 0 ? 2 : 0} height={6} label="Spent of the budget" colour="var(--ph-ink-3)" />
            <span className="flex items-baseline justify-between gap-3 text-footnote leading-[18px] text-[var(--ph-ink-3)]">
              <span data-testid="spent-of-budget">
                Spent <Money minor={view.spentMinor} currency={currency} /> of <Money minor={sheet.capsTotalMinor} currency={currency} />
              </span>
              {days !== null && <span className="shrink-0">{days === 1 ? '1 day left' : `${days} days left`}</span>}
            </span>
          </FigureCard>

          {/* Essential · Lifestyle · Debts & savings: the month's split against what the caps plan for each. */}
          <NeedsBox sheet={sheet} month={month} />

          {/* One box per parent, two to a row, in the category list's order (owner, 28 Nov 2026, C6e): the parent's
              strip folds its budget lines away, and the fold is Plan's too. */}
          {groups.length === 0 ? (
            <InsetGroup header="Budgeted">
              <InsetRow title="Set budgets" action onClick={() => setOpen({ kind: 'add' })} label="Set budgets" />
            </InsetGroup>
          ) : (
            <BudgetBoxes
              groups={groups}
              folded={folded}
              markOf={markOf}
              format={bare}
              onOpen={openCap}
              rowText={(line) => spendingText(line.name, sumsOf([line]), undefined, line.setAsideMinor ?? 0)}
              // Its own budget when it has one — those under it are inside it — else the sum of its budgets.
              groupText={(group) => (group.own ? spendingText(group.root.name, sumsOf([group.root]), undefined, group.root.setAsideMinor ?? 0) : spendingText(group.root.name, sumsOf(group.outer)))}
            />
          )}

          {noBudget.length > 0 && (
            <InsetGroup
              header="No budget yet"
              trailing={
                <span className="tabular text-footnote text-[var(--ph-ink-3)]" data-testid="no-budget-total">
                  {bare(noBudget.reduce((total, group) => total + group.spentMinor, 0))} spent
                </span>
              }
            >
              {/* The budgeted list's tree, type, one-line headings and tree lines (owner, 27 Nov 2026, mockup section 6; lines
                  28 Nov, section 20), each row one line: what it spent, then ›. Folded until a heading is tapped, a fold
                  of its own. */}
              {noBudget.flatMap((group) => {
                const mark = markOf(group.root.id);
                const figure = bare(group.spentMinor);
                const spentText = (name: string, minor: number): TreeRowText => ({
                  title: name,
                  figure: bare(minor),
                  under: '',
                  aside: '',
                  label: `${name}, ${bare(minor)} spent, no budget yet. Set its budget`,
                });
                if (group.rows.length === 0) {
                  return [
                    <BudgetTreeRow key={group.root.id} oneLine mark={mark} text={spentText(group.root.name, group.spentMinor)} onOpen={() => openCap(group.root.id)} testId={`uncapped-${group.root.name}`} />,
                  ];
                }
                const shut = !noBudgetOpen.has(group.root.id);
                return [
                  <BudgetHeading
                    key={`no-budget-${group.root.id}`}
                    oneLine
                    root={group.root}
                    mark={mark}
                    folded={shut}
                    text={{ title: group.root.name, figure, under: '', aside: '', label: `${group.root.name}, ${figure} spent with no budget` }}
                    testId={`no-budget-group-${group.root.name}`}
                    onToggle={() => toggleNoBudgetOpen(group.root.id)}
                  />,
                  ...(shut
                    ? []
                    : group.rows.map((row, index) => (
                        <BudgetTreeRow
                          key={row.line.id}
                          oneLine
                          text={spentText(row.line.name, row.spentMinor)}
                          mark={markOf(row.line.id)}
                          onOpen={() => openCap(row.line.id)}
                          testId={`uncapped-${row.line.name}`}
                          tree={{ first: index === 0, last: index === group.rows.length - 1 }}
                        />
                      ))),
                ];
              })}
            </InsetGroup>
          )}
        </>
      )}

      {sheet && tab === 'plan' && (
        <PlanTab
          sheet={sheet}
          budgets={budgets}
          debts={debts}
          goals={planGoalRows(sheet.savings, goalPlans)}
          history={history}
          month={month}
          currency={currency}
          markOf={markOf}
          rank={rank}
          onTakeHome={() => setOpen({ kind: 'take-home' })}
          onBudget={openCap}
          onAdd={() => setOpen({ kind: 'add' })}
        />
      )}

      {open?.kind === 'add' && sheet && (
        <AddBudgetSheet lines={sheet.lines} budgets={budgets} history={history} currency={planCurrency} accounts={accounts} onPick={openCap} onClose={close} />
      )}
      {open?.kind === 'cap' && sheet && (
        <CapSheet
          // Opened again on the budget as stored: a read that lands after the sheet opened (a save just made, a sync)
          // starts it over rather than leaving it on the figures before.
          key={`${open.id}|${budgetSignature(budgets.find((row) => row.categoryAccountId === open.id))}`}
          categoryId={open.id}
          name={findLine(sheet.lines, open.id)?.name ?? 'Budget'}
          history={history?.get(open.id) ?? null}
          base={shareBaseOf(sheet.lines, open.id, sheet.incomePlanMinor, budgets.find((row) => row.categoryAccountId === open.id)?.share ?? null, sheet.incomeFromLastMonth)}
          dependants={dependantsOf(sheet.lines, budgets, open.id)}
          month={month}
          currency={planCurrency}
          ready={planReady}
          lineOf={(id) => findLine(sheet.lines, id)}
          rowOf={(id) => budgets.find((row) => row.categoryAccountId === id)}
          onClose={close}
        />
      )}
      {open?.kind === 'take-home' && sheet && <TakeHomeSheet sheet={sheet} month={month} currency={planCurrency} ready={planReady} history={incomeHistory} onClose={close} />}
    </div>
  );
}
