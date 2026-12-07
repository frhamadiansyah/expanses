import { amountAverageMinor, billAsAmount, billsThisPeriod, dueMonthsOfYear, isoDate, monthlyAt, monthPeriod, type PeriodBill, periodMonthOf, roundPlanMinor } from '@expanses/core';
import { eq } from 'drizzle-orm';
import { accounts } from '../schema';
import type { WorkspaceContext } from '../context';
import type { Database } from '../database';
import { bookMoneyFor, type Unconverted } from './book-currency';
import { type BudgetSheetResult, budgetSheetFor } from './budget-sheet';
import { billEstimates, billsDueBetween, listExpenseTemplates } from './expense-templates';
import { listBudgets } from './budgets';
import { sinkingFactsOf, sinkingFundViews } from './sinking-views';
import { setAsideViews } from './set-aside';
import { fundPaidRounds } from './sinking-funds';
import { monthStartFor } from './month-start';

/*
 * The bills a stretch of days has to find money for, as the plan counts them (owner, 27–28 Nov 2026): one reading for
 * Until payday's Automatic pot (a pay period) and the Budget page's Plan tab, its Fixed budget (the workspace's month).
 * The Yearly budget's bills are never among them: they are paid from yearly income (owner, 3 Dec 2026).
 *
 * Sinking funds: a bill saving up is not counted whole in the period it is due — its fund pays it, so it would be counted
 * twice — and every fund, a bill's or a budget's, counts what it sets aside this month: the money that has to go to the
 * fund's account from this take-home ("· reserved"). A funded bill due in the period counts only what its fund does not
 * cover ("· not reserved"). A budget's fund paying this month pays the bills in its category (and under it), up to what
 * it holds: they are not counted again.
 */

/** One bill (or a fund's set-aside) the period counts. */
export interface PlannedBill extends PeriodBill {
  /** The bill it is, or whose fund sets aside: its page. Null for a budget's fund. */
  billId: string | null;
  /** A budget's fund setting aside this month: the pot counts it, the Plan tab's budgets already hold it. */
  budgetFund: boolean;
}

export interface PlannedBillsRead {
  /** Due in the period (skipped and paused ones left out), soonest first, a fund's set-aside this month among them. */
  bills: PlannedBill[];
  minor: number;
  /** The categories whose budget's sinking fund pays this month: their spending is the fund's. */
  fundCategoryIds: string[];
  currency: string;
  missing: Unconverted[];
}

/**
 * The bills due from `from` to `to` (both included) as the plan counts them, `month` being the workspace's month the
 * funds' set-asides are read for (they are marked on its 1st, kept inside the period).
 */
export async function plannedBillsBetween(
  database: Database,
  ws: WorkspaceContext,
  input: { month: string; from: string; to: string; today?: string; sheet?: BudgetSheetResult },
): Promise<PlannedBillsRead> {
  const { month, from, to } = input;
  const today = input.today ?? isoDate();
  const [sheet, due, funds, budgets, views, fundPaid] = await Promise.all([
    input.sheet ?? budgetSheetFor(database, ws, month),
    billsDueBetween(database, ws, from, to, today),
    sinkingFundViews(database, ws, today),
    listBudgets(database, ws, month),
    setAsideViews(database, ws, { date: today }),
    fundPaidRounds(database.db, ws),
  ]);
  const coveredOf = (key: string) => {
    for (const view of Object.values(views)) {
      const share = view.funds.find((fund) => fund.key === key);
      if (share) return share.coveredMinor;
    }
    return 0;
  };
  const first = `${month}-01`;
  const markOn = first < from ? from : first > to ? to : first;
  // A fund in another currency than the workspace's is not counted, and its bill is counted as any bill is.
  const counted = funds.filter((fund) => fund.currency === sheet.currency);
  const funded = new Map(counted.map((fund) => [fund.billId, fund]));
  const marks: PlannedBill[] = [
    ...counted.flatMap((fund) => {
      // What the fund needs this month (owner, 5 Dec 2026, B): this month's figure and every earlier month not really put
      // by, the fund never past its bill — nothing once it holds the whole amount. With every month put by, this month's.
      const minor = fund.dueThisMonthMinor;
      return minor > 0
        ? [{ id: `fund|${fund.billId}`, name: `${fund.name} · reserved`, dueOn: markOn, minor, settled: null, categoryId: fund.categoryAccountId, billId: fund.billId, budgetFund: false }]
        : [];
    }),
    ...budgets.flatMap((row) =>
      row.amounts.flatMap((amount) => {
        const minor = amount.fundRead?.month?.markMinor ?? 0;
        const name = findName(sheet.lines, row.categoryAccountId) ?? 'Budget';
        return minor > 0 ? [{ id: `fund|${amount.id}`, name: `${name} · reserved`, dueOn: markOn, minor, settled: null, billId: null, budgetFund: true }] : [];
      }),
    ),
  ];
  // A bill of the Yearly budget (a yearly budget's, or a split budget's yearly part's) is paid from yearly income: no
  // period's take-home finds money for it (owner, 3 Dec 2026; review finding 3), as the Plan's Fixed budget leaves it out.
  const yearly = new Set(sheet.yearlyBillIds);
  let bills: PlannedBill[] = due.bills.flatMap((bill) => {
    const billId = bill.id.split('|')[0]!;
    if (yearly.has(billId)) return [];
    // Paid by its own fund (review, 4 Dec 2026): the months before set aside what it held, so the period finds no money
    // for that again; what it did not hold keeps counting, '· not reserved', as before the payment (ruling B).
    const round = bill.paid ? fundPaid.get(bill.id) : undefined;
    // A fund in another money than the workspace's is no fund here (review 3), as `counted` leaves it out.
    const held = round && round.currency === sheet.currency ? round.heldMinor : undefined;
    if (held !== undefined) {
      const short = Math.max(0, bill.minor - held);
      return short > 0 ? [{ ...bill, id: `${bill.id}|short`, name: `${bill.name} · not reserved`, minor: short, billId, budgetFund: false }] : [];
    }
    const fund = funded.get(billId);
    if (!fund) return [{ ...bill, billId, budgetFund: false }];
    const short = Math.max(0, bill.minor - coveredOf(fund.billId));
    return short > 0 ? [{ ...bill, id: `${bill.id}|short`, name: `${bill.name} · not reserved`, minor: short, billId, budgetFund: false }] : [];
  });
  const paying = budgets.flatMap((row) =>
    row.amounts.flatMap((amount) => {
      const at = amount.fundRead?.month;
      return at && at.dueMonth === month ? [{ under: subtreeOf(sheet.lines, row.categoryAccountId), left: at.heldMinor + at.paidMinor }] : [];
    }),
  );
  if (paying.length > 0) {
    bills = [...bills]
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name))
      .flatMap((bill) => {
        let minor = bill.minor;
        for (const fund of paying) {
          if (!bill.categoryId || !fund.under.has(bill.categoryId) || fund.left <= 0) continue;
          const take = Math.min(fund.left, minor);
          fund.left -= take;
          minor -= take;
        }
        return minor > 0 ? [{ ...bill, minor }] : [];
      });
  }
  const fundCategoryIds = budgets.filter((row) => row.amounts.some((amount) => amount.fundRead?.month?.dueMonth === month)).map((row) => row.categoryAccountId);
  const inPeriod = billsThisPeriod([...bills, ...marks], { from, to });
  return { bills: inPeriod.bills, minor: inPeriod.minor, fundCategoryIds, currency: sheet.currency, missing: [...due.missing] };
}

/**
 * The Plan tab's Fixed budget (owner, 28 Nov 2026): every bill due in the workspace's month holding `today` (or
 * `month`), counted as the pot counts a pay period's — less the budgets' own funds, which its budgets already hold.
 */
export async function planBillsFor(
  database: Database,
  ws: WorkspaceContext,
  /** `sheet`: the month's sheet when the caller has read it already (Left to spend), so it is not read a second time. */
  input: { month?: string; today?: string; sheet?: BudgetSheetResult } = {},
): Promise<PlannedBillsRead> {
  const today = input.today ?? isoDate();
  const start = await monthStartFor(database, ws);
  const month = input.month ?? periodMonthOf(today, start);
  const read = await plannedBillsBetween(database, ws, { month, ...monthPeriod(month, start), today, ...(input.sheet ? { sheet: input.sheet } : {}) });
  const bills = read.bills.filter((bill) => !bill.budgetFund);
  return { ...read, bills, minor: bills.reduce((sum, bill) => sum + bill.minor, 0) };
}

/** How a bill is set, for the Plan tab's grey line: its amount in its own money, and how often it comes. */
export interface PlanBillSetting {
  amountMinor: number;
  currency: string;
  repeat: 'monthly' | 'yearly' | 'months' | 'weeks';
  /** Months apart (12 for a year, 1 for monthly), or weeks apart for a bill by weeks (1 = every week). */
  every: number;
  /** P4: 'monthly' for a bill picked as "every N months". */
  side?: 'monthly' | null;
}

/** One bill of the Plan tab's Fixed budget, at its usual month. */
export interface PlanMonthlyBill {
  /** The bill's id: one row a bill. */
  id: string;
  billId: string;
  name: string;
  /** The figure shown and added: a monthly bill exactly, any other's average month rounded as a budget's is. */
  minor: number;
  /** The average month before rounding. */
  exactMinor: number;
  categoryId: string;
  setting: PlanBillSetting;
  /** A ≈ before the figure: a bill by weeks (months are not whole weeks), or one whose figure the rounding changed. */
  approx: boolean;
}

/** A bill saving up in its sinking fund, under the Plan tab's Set aside: what the fund puts aside this month. */
export interface PlanSetAsideBill extends PlanMonthlyBill {
  /** The account the fund keeps its money in. */
  accountName: string;
  /** The months of the year it is paid in, 1–12 (from the month it is next due, every `setting.every` months). */
  months: number[];
}

export interface PlanMonthlyBillsRead {
  /** Every active bill of the open book with no sinking fund, by name: Fixed budget. */
  bills: PlanMonthlyBill[];
  /**
   * Bills in a money no rate reaches (owner, 5 Dec 2026): listed with their own figure alone, never added — `missing`
   * names their money under the list.
   */
  noRate: PlanMonthlyBill[];
  minor: number;
  /** Every bill saving up in a sinking fund, by name: Set aside (owner, 4 Dec 2026, 2A). */
  setAside: PlanSetAsideBill[];
  setAsideMinor: number;
  currency: string;
  /** Bills in a currency no rate reaches, left out. */
  missing: Unconverted[];
}

/**
 * The Plan tab's Fixed budget without dates (owner, 3 Dec 2026, N1: "the plan should ignore the dates. its only to plan
 * which fixed which not"): every active bill of the open book at its usual month, the same in every month — monthly as
 * it is, every N months ÷ N (a year ÷ 12), every N weeks × 52 ÷ (12·N) — averaged as a budget set the same way is
 * (`billAsAmount`, `amountAverageMinor`) and, when not monthly, rounded as the Plan rounds a budget (`roundPlanMinor`),
 * so a bill and its budget leave nothing between them. A skipped or paused month changes nothing. A bill with no amount
 * counts what it came to last time, or is left out; one in another currency is converted at today's rate, or left out
 * and named in `missing`.
 *
 * A bill saving up in a sinking fund (owner, 4 Dec 2026, 2A) is not ÷ N: it is listed apart, under Set aside, at what its
 * fund really puts aside this month — the "· reserved" figure the dated reading (`planBillsFor`) counts in Left to
 * spend, so the Plan, Left to spend and the account say the same (1.200.000 a year, 500.000 reserved, due March, in
 * December: 233.334). A fund in another money than the workspace's is read as a bill without one, as the dated reading
 * does. Left to spend, Until payday and Cashflow keep the dated reading.
 */
export async function planBillsMonthly(database: Database, ws: WorkspaceContext, input: { today?: string } = {}): Promise<PlanMonthlyBillsRead> {
  const today = input.today ?? isoDate();
  const templates = (await listExpenseTemplates(database, ws)).filter((template) => template.active);
  const [money, estimates, payerRows, funds] = await Promise.all([
    bookMoneyFor(database, ws, { foreign: true }),
    billEstimates(database, ws, templates),
    database.db.select({ id: accounts.id, currency: accounts.currency }).from(accounts).where(eq(accounts.workspaceId, ws.workspaceId)),
    sinkingFundViews(database, ws, today),
  ]);
  const payers = new Map(payerRows.map((row) => [row.id, row.currency]));
  const fundOf = new Map(funds.filter((fund) => fund.currency === money.currency).map((fund) => [fund.billId, fund]));
  const setAside: PlanSetAsideBill[] = [];
  const noRate: PlanMonthlyBill[] = [];
  const bills = templates.flatMap((template): PlanMonthlyBill[] => {
    const amountMinor = estimates.get(template.id) ?? null;
    if (amountMinor === null) return [];
    const currency = template.currency ?? payers.get(template.moneyAccountId) ?? ws.baseCurrency;
    const convert = template.currency ? (money.convertForeign ?? money.convert) : money.convert;
    const converted = convert(amountMinor, currency, today);
    const every = template.repeat === 'yearly' ? 12 : template.repeat === 'monthly' ? 1 : (template.repeatEvery ?? 1);
    if (converted === null) {
      // No rate: its own figure alone, out of every total (owner, 5 Dec 2026).
      noRate.push({ id: template.id, billId: template.id, name: template.name, minor: 0, exactMinor: 0, categoryId: template.categoryAccountId, setting: { amountMinor, currency, repeat: template.repeat, every, ...(template.repeatSide === 'monthly' ? { side: 'monthly' as const } : {}) }, approx: false });
      return [];
    }
    const exactMinor = amountAverageMinor(billAsAmount({ amountMinor: converted, repeat: template.repeat, every }));
    const monthly = template.repeat === 'monthly' || (template.repeat === 'months' && every === 1);
    const minor = monthly ? exactMinor : roundPlanMinor(exactMinor, money.currency);
    const fund = monthly ? undefined : fundOf.get(template.id);
    if (fund) {
      // What this month adds by the plan, never past the bill. Exact, as the fund marks it. (A month not really put by is
      // carried on Spending, never on the Plan, which plans every month alike.) A fund that has not begun yet — one moved
      // from a budget starts the month after, this month already covered by what it carried over — is planned at its
      // usual monthly figure (owner, 7 Dec 2026, C2; N1, 3 Dec: the Plan has no dates), never 0 for the month covered.
      const mark = fund.months.length === 0 ? monthlyAt(sinkingFactsOf(fund), fund.startedMonth) : Math.max(0, fund.planSavedMinor - Math.min(fund.targetMinor, fund.closedMinor));
      setAside.push({
        id: template.id,
        billId: template.id,
        name: template.name,
        minor: mark,
        exactMinor: mark,
        categoryId: template.categoryAccountId,
        setting: { amountMinor, currency, repeat: template.repeat, every, ...(template.repeatSide === 'monthly' ? { side: 'monthly' as const } : {}) },
        approx: false,
        accountName: fund.accountName,
        months: dueMonthsOfYear(every, fund.dueMonth),
      });
      return [];
    }
    return [
      {
        id: template.id,
        billId: template.id,
        name: template.name,
        minor,
        exactMinor,
        categoryId: template.categoryAccountId,
        setting: { amountMinor, currency, repeat: template.repeat, every, ...(template.repeatSide === 'monthly' ? { side: 'monthly' as const } : {}) },
        approx: template.repeat === 'weeks' || minor !== exactMinor,
      },
    ];
  });
  const byName = (a: PlanMonthlyBill, b: PlanMonthlyBill) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  bills.sort(byName);
  setAside.sort(byName);
  const sum = (list: readonly PlanMonthlyBill[]) => list.reduce((total, bill) => total + bill.minor, 0);
  noRate.sort(byName);
  return { bills, noRate, minor: sum(bills), setAside, setAsideMinor: sum(setAside), currency: money.currency, missing: money.missing() };
}

/** A category's name, from the sheet's tree. */
function findName(lines: readonly { id: string; name: string; children: readonly unknown[] }[], id: string): string | null {
  for (const line of lines) {
    if (line.id === id) return line.name;
    const found = findName(line.children as typeof lines, id);
    if (found) return found;
  }
  return null;
}

/** A category and every category under it, from the sheet's tree. */
function subtreeOf(lines: readonly { id: string; children: readonly unknown[] }[], id: string): Set<string> {
  const out = new Set<string>();
  const collect = (line: { id: string; children: readonly unknown[] }) => {
    out.add(line.id);
    for (const child of line.children as typeof lines) collect(child);
  };
  const find = (rows: typeof lines): boolean => {
    for (const line of rows) {
      if (line.id === id) {
        collect(line);
        return true;
      }
      if (find(line.children as typeof lines)) return true;
    }
    return false;
  };
  if (!find(lines)) out.add(id);
  return out;
}
