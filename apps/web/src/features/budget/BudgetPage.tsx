import { addMonths, formatMinor, isoDate, periodMonthOf } from '@expanses/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { BudgetLine } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';
import { useApp } from '../../app/context';
import { useAccounts } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, LargeTitle, Panel, SCREEN, SegmentedControl } from '../../ui/native';
import { useBooks, useMonthStart, useOpenBook } from '../workspaces/queries';
import { Unconverted } from '../workspaces/Unconverted';
import { bareFigure } from '../networth/debt-rows';
import { NO_CATEGORY, useCategoryMarks } from './budget-rows';
import { toggleNoBudgetOpen, useBudgetFold, useNoBudgetOpen } from './budget-fold';
import { budgetGroups, type BudgetSums, categoryRank, leftFigure, noBudgetGroups } from './budget-tree';
import { findLine } from './budget-view';
import { BudgetHeading, BudgetTreeRow, type TreeRowText } from './BudgetTree';
import { BudgetBoxes } from './BudgetBoxes';
import { TakeHomeSheet } from './BudgetSheets';
import { MonthSoFar } from './MonthSoFar';
import { type CapMonth, CapSheet } from './CapSheet';
import { dependantsOf, shareBaseOf } from './share-form';
import { useBudgets, useBudgetSheet, useIncomeHistory, useMonthSpending, useMonthSpendingLines, usePlanDebtPayments, useSpendingHistory, useYearlyBudget } from './queries';
import { boxOfLine, boxSums, lineSums, OTHER_BOX, type SpendingBox, spendingBoxes } from './budget-boxes';
import type { LineFigures, OwnLine } from './spending-bills';
import { BillLineSheet } from './BillLineSheet';
import { dayMonth } from './yearly-view';
import { setBudgetPage, useBudgetPage } from './budget-page-pref';
import { CalendarGlyph, SetAsideBox, YearlyIncomeSheet, YearlyPlan, YearlySpending } from './YearlyBudget';
import { lastSpentOn, setAsideRows, subtreeIds } from './yearly-view';
import { fundAccountName } from '../funds/fund-words';
import { useBillTemplates } from '../bills/queries';
import { type BillSuggestion, billSuggestionsOf } from './cap-sheet-state';
import { isYearlyUnit } from './frequency-form';
import type { LeftToSpend } from './left-to-spend';
import { BudgetGauge } from '../transactions/BudgetGauge';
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
/** A budget's sheet opened from the Yearly budget: adding a yearly amount (from a bill, or a year in the month on screen). */
type YearlyOpen = { add: boolean; bill: BillSuggestion | null };
type Open = { kind: 'cap'; id: string; yearly?: YearlyOpen } | { kind: 'bill-line'; row: OwnLine } | { kind: 'take-home' } | { kind: 'add'; yearly?: boolean } | { kind: 'yearly-income' } | null;

/** ‹ October 2026 ›, as Cashflow steps its months: at the top of the Left to spend card (owner, 2 Dec 2026, M2). */
function MonthPicker({ month, onMonth }: { month: string; onMonth: (month: string) => void }) {
  const arrow = 'ph-focus flex h-11 w-11 items-center justify-center rounded-full text-[var(--ph-ink-2)]';
  return (
    <div className="relative z-10 -mx-2 -mt-2 flex items-center justify-between" data-testid="budget-month-picker">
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
 * The head of Spending (owner, 2 Dec 2026): ‹ month › at the top of the card (M2), then the Left to spend gauge — the
 * one Cashflow's Against budget draws, J2's figures in V4b's look. A tap on the gauge opens Month so far inside the card
 * under it, and a second tap closes it (owner, 28 Nov 2026).
 */
function LeftToSpendCard({
  month,
  onMonth,
  reading,
  currency,
  today,
  monthStart,
  more,
}: {
  month: string;
  onMonth: (month: string) => void;
  reading: LeftToSpend;
  currency: string;
  today: string;
  monthStart: number;
  more: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Panel testId="left-to-spend">
      <MonthPicker month={month} onMonth={onMonth} />
      {/* Drawn up under the month by the arc's own empty top, the month's buttons kept above it. */}
      <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)} className="ph-focus ph-tap relative -mt-5 block w-full text-left" data-testid="left-to-spend-toggle">
        <span className="sr-only">Month so far, </span>
        <BudgetGauge progress={reading} currency={currency} month={month} today={today} monthStart={monthStart} />
      </button>
      {open && <div className="mt-3">{more}</div>}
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
  // Monthly budget or Yearly budget (owner, 3 Dec 2026): the monthly one until the round button picks the other, then
  // the last one picked, on this device.
  const page = useBudgetPage();
  const yearly = page === 'yearly';
  const thisYear = thisMonth.slice(0, 4);
  const [pickedYear, setYear] = useState<string | null>(null);
  // The Plan plans the year holding today; Spending reads the year picked.
  const year = tab === 'plan' ? thisYear : (pickedYear ?? thisYear);
  const yearlyQuery = useYearlyBudget(year, yearly);
  const yearRead = yearlyQuery.data;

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

  const history = useSpendingHistory(month, currency);
  const incomeHistory = useIncomeHistory(month, currency);
  const debts = usePlanDebtPayments(thisMonth).data ?? [];
  const goalPlans = useGoalPlans().data?.plans ?? [];
  const openCap = (id: string) => setOpen({ kind: 'cap', id });
  // From the Yearly budget a budget's sheet offers only the bills every few months or a year.
  const openYearlyCap = (id: string) => setOpen({ kind: 'cap', id, yearly: { add: false, bill: null } });
  const allBills = useBillTemplates().data ?? [];
  const currencyOfAccount = (id: string) => accounts.find((account) => account.id === id)?.currency ?? null;
  // ＋ Add budget on the Yearly budget offers the open workspace's bills every few months or a year, to copy (as the
  // budget sheet copies one): its amount, its repeat and its month.
  const yearlyBills = allBills.flatMap((bill) => {
    const [suggestion] = billSuggestionsOf([bill], bill.categoryAccountId, planCurrency, currencyOfAccount, new Set(), thisMonth);
    return suggestion && isYearlyUnit(suggestion.unit) ? [{ suggestion, categoryId: bill.categoryAccountId }] : [];
  });
  // Spending's Set aside box: each sinking fund, and the day it paid in the month on screen (read only when one did).
  const nameOf = (id: string) => findLine(sheet?.allLines ?? [], id)?.name ?? 'Budget';
  const asides = setAsideRows(budgets, nameOf, (id) => fundAccountName(accounts, id), currency);
  const spentLines = useMonthSpendingLines(month, !yearly && tab === 'spending' && asides.some((row) => row.paidMinor > 0)).data ?? [];
  const close = () => setOpen(null);

  // Budget tree B (owner, 27 Nov 2026): the budgets in the category list's order, under their parents, on both tabs.
  const rank = categoryRank(accounts);
  const groups = sheet ? budgetGroups(sheet.lines, (line) => line.capMinor !== null, rank) : [];
  const folded = useBudgetFold();
  const noBudgetOpen = useNoBudgetOpen();
  // Bills and set-asides by themselves (owner, 5 Dec 2026, Option 1): inside their budgets, or lines of their own whose
  // payments leave "No budget yet".
  const spending = useMonthSpending(month, sheetQuery, !yearly);
  const reading = tab === 'spending' ? (spending?.reading ?? null) : null;
  const placed = spending?.bills;
  const inside: ReadonlyMap<string, LineFigures> = placed?.lines ?? new Map();
  // A line whose category is a Yearly budget's sits in its parent's box from the whole tree; one with none, under Other.
  const boxes = sheet ? spendingBoxes(groups, placed?.own ?? [], sheet.lines, rank, sheet.allLines) : [];
  const boxMarkOf = (id: string) => (id === OTHER_BOX.id ? NO_CATEGORY : markOf(id));
  const noBudget = sheet ? noBudgetGroups(sheet.lines, rank, placed?.billSpent) : [];
  const bare = (minor: number) => bareFigure(minor, currency);
  // A row, or a folded parent: the figure alone (no "left" or "over" on screen, a "−" when over), then spent and its share.
  const spendingText = (name: string, sums: BudgetSums, extra?: string | null, setAsideMinor = 0, reservedMinor = 0): TreeRowText => {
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
    // P2 (owner, 5 Dec 2026): one figure, left to spend and to reserve; what is reserved said apart.
    const spent = sums.spentMinor - reservedMinor;
    return {
      title: name,
      figure: leftFigure(sums.leftMinor, bare),
      extra,
      under: reservedMinor > 0 ? `Spent ${bare(spent)} · Reserved ${bare(reservedMinor)}` : `Spent ${bare(sums.spentMinor)}`,
      aside: `${sums.percent}% of ${bare(sums.capMinor)}`,
      label: `${name}, ${bare(Math.abs(sums.leftMinor))} ${sums.leftMinor < 0 ? 'over' : 'left'}, ${bare(spent)}${reservedMinor > 0 ? ` spent and ${bare(reservedMinor)} reserved` : ''} of ${bare(sums.capMinor)}`,
    };
  };
  /** A budget line as Spending reads it: with the bills and set-asides inside it. */
  const lineText = (line: BudgetLine): TreeRowText => {
    const sums = lineSums(line, inside.get(line.id));
    return spendingText(line.name, sums, undefined, line.setAsideMinor ?? 0, sums.reservedMinor);
  };
  /** A bill or set-aside with no budget (cases 6 and 7): what is left to pay or to reserve. */
  const ownText = (row: OwnLine): TreeRowText => {
    // A bill in another money (owner, 5 Dec 2026): ≈ in the workspace's money while some is left, its own figure under it.
    const figure = `${row.original && row.leftMinor > 0 ? '≈ ' : ''}${bare(row.leftMinor)}`;
    const label =
      row.kind === 'aside'
        ? `${row.name}, set aside, ${figure} left to reserve of ${bare(row.monthMinor)}`
        : `${row.name}, bill, ${row.leftMinor > 0 ? `${figure} to pay${row.dueOn ? `, due ${dayMonth(row.dueOn)}` : ''}` : 'paid'}`;
    return { title: row.name, figure, under: '', aside: '', label, notes: row.original ? [{ text: formatMinor(row.original.minor, row.original.currency), over: false }] : undefined };
  };
  /** A budget's sheet's This month (T4): the month's Spent, Reserved (P2) and Left, as its line reads. */
  const capMonthOf = (id: string): CapMonth | null => {
    const line = sheet ? findLine(sheet.lines, id) : undefined;
    if (!line || line.capMinor === null) return null;
    const held = inside.get(id);
    const sums = lineSums(line, held);
    const funded = held && held.asideMinor > 0 ? held : null;
    return {
      spentMinor: sums.realSpentMinor,
      reserved: funded ? { minor: funded.reservedMinor, ofMinor: funded.asideMinor } : null,
      spendOfMinor: funded ? Math.max(0, funded.capMinor - funded.asideMinor) : null,
      leftMinor: sums.leftMinor,
    };
  };
  /** A box: its own budget's figures, else its budgets' and its own lines' added. */
  const boxText = (box: SpendingBox): TreeRowText => {
    if (box.group?.own) return lineText(box.root);
    const sums = boxSums(box, inside);
    return { title: box.root.name, figure: leftFigure(sums.leftMinor, bare), under: '', aside: '', label: `${box.root.name}, ${bare(Math.abs(sums.leftMinor))} ${sums.leftMinor < 0 ? 'over' : 'left'} of ${bare(sums.capMinor)}` };
  };

  // Left to spend, J2: Budgeted − Spent − Bills still to pay, as Cashflow's Against budget reads it.
  // Null until the sheet and its bills are both read: Spending waits for both, as it always waited for the sheet.

  return (
    <div className={SCREEN} data-testid="budget-page">
      {/* No ⋯ (owner, 28 Nov 2026): Month so far opens in the Left to spend card, and the box under it opens Cashflow. */}
      {/* The round button switches between the two pages (owner, 3 Dec 2026, I2c): a calendar reading 1 or 12, grey. */}
      <LargeTitle
        title={yearly ? 'Yearly budget' : 'Monthly budget'}
        actions={[
          {
            key: 'page',
            label: yearly ? 'Monthly budget' : 'Yearly budget',
            glyph: <CalendarGlyph figure={yearly ? '12' : '1'} />,
            grey: true,
            testId: 'budget-page-switch',
            run: () => setBudgetPage(yearly ? 'monthly' : 'yearly'),
          },
        ]}
      />
      {/* The tabs, then on Spending the card with the month at its top (M2): the month belongs to Spending alone. */}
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

      <ErrorBox error={yearly ? yearlyQuery.error : sheetQuery.error} />
      <Unconverted missing={(yearly ? yearRead?.missing : sheet?.unconverted) ?? []} currency={yearly ? (yearRead?.currency ?? currency) : currency} />

      {yearly && yearRead && tab === 'spending' && (
        <YearlySpending read={yearRead} year={year} onYear={setYear} currency={yearRead.currency} markOf={markOf} onBudget={openYearlyCap} />
      )}
      {yearly && yearRead && tab === 'plan' && (
        <YearlyPlan
          read={yearRead}
          currency={yearRead.currency}
          markOf={markOf}
          rank={rank}
          onIncome={() => setOpen({ kind: 'yearly-income' })}
          onBudget={openYearlyCap}
          onAdd={() => setOpen({ kind: 'add', yearly: true })}
        />
      )}

      {!yearly && sheet && reading && tab === 'spending' && (
        <>
          <LeftToSpendCard
            month={month}
            onMonth={setMonth}
            reading={reading}
            currency={currency}
            today={today}
            monthStart={monthStart}
            more={<MonthSoFar sheet={sheet} currency={currency} />}
          />

          {/* Each sinking fund, under the gauge (owner, 3 Dec 2026): what it holds, when it is due, where it is kept. */}
          <SetAsideBox
            rows={asides}
            currency={currency}
            markOf={markOf}
            keptIn={(row) => (row.accountId ? `Kept in ${fundAccountName(accounts, row.accountId)}` : null)}
            paidOn={(row) => (row.paidMinor > 0 ? lastSpentOn(spentLines, subtreeIds(sheet.allLines, row.categoryId)) : null)}
            onBudget={openCap}
          />

          {/* The Essential · Lifestyle · Debts & savings box is not on Spending (owner, 2 Dec 2026): it stays on Cashflow ›
              Income's second page and on Health. */}

          {/* One box per parent, two to a row, in the category list's order (owner, 28 Nov 2026, C6e): the parent's
              strip folds its budget lines away, and the fold is Plan's too. */}
          {boxes.length === 0 ? (
            <InsetGroup header="Budgeted">
              <InsetRow title="Set budgets" action onClick={() => setOpen({ kind: 'add' })} label="Set budgets" />
            </InsetGroup>
          ) : (
            <BudgetBoxes
              boxes={boxes}
              folded={folded}
              markOf={boxMarkOf}
              format={bare}
              inside={inside}
              onOpen={openCap}
              onOwn={(row) => setOpen({ kind: 'bill-line', row })}
              rowText={lineText}
              groupText={boxText}
              ownText={ownText}
              ofLine={(box, figure) => boxOfLine(box, figure, inside, dayMonth)}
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

      {!yearly && sheet && tab === 'plan' && (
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

      {open?.kind === 'add' && sheet && !open.yearly && (
        <AddBudgetSheet lines={sheet.allLines} budgets={budgets} history={history} currency={planCurrency} accounts={accounts} onPick={openCap} onClose={close} />
      )}
      {open?.kind === 'add' && sheet && open.yearly && (
        <AddBudgetSheet
          title="Add a yearly budget"
          lines={yearRead?.lines ?? sheet.allLines}
          budgets={budgets}
          history={history}
          currency={planCurrency}
          accounts={accounts}
          bills={yearlyBills}
          onPickBill={(bill) => setOpen({ kind: 'cap', id: bill.categoryId, yearly: { add: true, bill: bill.suggestion } })}
          onPick={(id) => setOpen({ kind: 'cap', id, yearly: { add: true, bill: null } })}
          onClose={close}
        />
      )}
      {open?.kind === 'cap' && sheet && (
        <CapSheet
          // Opened again on the budget as stored: a read that lands after the sheet opened (a save just made, a sync)
          // starts it over rather than leaving it on the figures before.
          key={`${open.id}|${budgetSignature(budgets.find((row) => row.categoryAccountId === open.id))}`}
          categoryId={open.id}
          name={findLine(sheet.allLines, open.id)?.name ?? 'Budget'}
          yearly={open.yearly}
          history={history?.get(open.id) ?? null}
          base={shareBaseOf(sheet.lines, open.id, sheet.incomePlanMinor, budgets.find((row) => row.categoryAccountId === open.id)?.share ?? null, sheet.incomeFromLastMonth)}
          dependants={dependantsOf(sheet.lines, budgets, open.id)}
          month={month}
          currency={planCurrency}
          ready={planReady}
          lineOf={(id) => findLine(sheet.allLines, id)}
          rowOf={(id) => budgets.find((row) => row.categoryAccountId === id)}
          thisMonth={open.yearly ? null : capMonthOf(open.id)}
          onClose={close}
        />
      )}
      {open?.kind === 'bill-line' && <BillLineSheet row={open.row} month={month} currency={currency} onClose={close} />}
      {open?.kind === 'yearly-income' && yearRead && <YearlyIncomeSheet read={yearRead} currency={planCurrency} ready={planReady} onClose={close} />}
      {open?.kind === 'take-home' && sheet && <TakeHomeSheet sheet={sheet} month={month} currency={planCurrency} ready={planReady} history={incomeHistory} onClose={close} />}
    </div>
  );
}
