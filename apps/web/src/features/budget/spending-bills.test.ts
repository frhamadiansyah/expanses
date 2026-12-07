import type { BudgetLine } from '@expanses/core';
import type { BudgetAmountRow, BudgetRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { leftToSpend } from './left-to-spend';
import { budgetFundsToReserve, type MonthBillItem, spendingBills } from './spending-bills';

/*
 * Bills and set-asides in Spending (owner, 5 Dec 2026, Option 1): the seven cases of mockup
 * 2026-12-05-option1-existing-budgets.html, its invented figures, and Q1 i of 2026-12-05-set-aside-last-two.html.
 */

const line = (over: Partial<BudgetLine> & { id: string }): BudgetLine => ({ name: over.id, ownMinor: 0, totalMinor: 0, capMinor: null, overMinor: 0, children: [], ...over });

const bill = (over: Partial<MonthBillItem> & { billId: string; categoryId: string; minor: number }): MonthBillItem => ({
  key: `${over.billId}|bill`,
  name: over.billId,
  kind: 'bill',
  dueOn: '2026-12-20',
  paid: false,
  paidMinor: {},
  reservedMinor: 0,
  month: '2026-12',
  ...over,
});

const aside = (over: Partial<MonthBillItem> & { billId: string; categoryId: string; minor: number }): MonthBillItem => ({
  key: `${over.billId}|aside`,
  name: over.billId,
  kind: 'aside',
  dueOn: null,
  paid: false,
  paidMinor: {},
  reservedMinor: 0,
  month: '2026-12',
  ...over,
});

describe('Spending bills (Option 1)', () => {
  it('1: a budget the size of its bill holds it: 400.000 of 400.000, bill due 20 Dec, nothing else', () => {
    const lines = [line({ id: 'internet', capMinor: 400_000 })];
    const read = spendingBills(lines, [bill({ billId: 'net', categoryId: 'internet', minor: 400_000 })]);
    expect(read.own).toEqual([]);
    expect(read.lines.get('internet')).toMatchObject({ capMinor: 400_000, leftMinor: 400_000, dueOn: '2026-12-20' });
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
  });

  it('2: a budget bigger than its bill shares it: 20.000 left of 200.000 once paid with top-ups', () => {
    const lines = [line({ id: 'phone', capMinor: 200_000, totalMinor: 180_000 })];
    const read = spendingBills(lines, [bill({ billId: 'ph', categoryId: 'phone', minor: 150_000, paid: true, paidMinor: { phone: 150_000 } })]);
    // Paid inside a budget: nothing of its own, the budget's line as it was.
    expect(read.lines.get('phone')).toBeUndefined();
    expect(read.own).toEqual([]);
  });

  it('3 (P2): one line, left to spend + left to reserve: 130.000 of 300.000', () => {
    const lines = [line({ id: 'phone', capMinor: 200_000, totalMinor: 120_000 })];
    const read = spendingBills(lines, [aside({ billId: 'plan', categoryId: 'phone', minor: 100_000, reservedMinor: 50_000 })], { followed: new Set(['plan']) });
    expect(read.lines.get('phone')).toMatchObject({ capMinor: 300_000, spentMinor: 120_000, reservedMinor: 50_000, asideMinor: 100_000, leftMinor: 130_000 });
    // Budgeted 200.000 + 100.000, Spent 120.000 + 50.000, still to reserve 50.000: Left to spend as before, 80.000.
    const reading = leftToSpend(lines, [], undefined, undefined, read.gauge);
    expect(reading).toMatchObject({ capsMinor: 300_000, spentMinor: 170_000, billsToPayMinor: 50_000, leftMinor: 80_000 });
  });

  it('Q1 i: the spending part over is the figure: 250.000 spent of 200.000, 50.000 of 100.000 reserved ⇒ −50.000', () => {
    const lines = [line({ id: 'phone', capMinor: 200_000, totalMinor: 250_000 })];
    const read = spendingBills(lines, [aside({ billId: 'plan', categoryId: 'phone', minor: 100_000, reservedMinor: 50_000 })], { followed: new Set(['plan']) });
    expect(read.lines.get('phone')?.leftMinor).toBe(-50_000);
  });

  it('4: a budget smaller than its bill: 300.000 left and no grey "above budget" line (owner, 5 Dec 2026); paid, −100.000', () => {
    // A bill still to pay is a guess (a lesson can be skipped): only real spending over the budget reads as over.
    const before = spendingBills([line({ id: 'internet', capMinor: 300_000 })], [bill({ billId: 'net', categoryId: 'internet', minor: 400_000 })]);
    expect(before.lines.get('internet')).toMatchObject({ leftMinor: 300_000, pendingMinor: 400_000, dueOn: '2026-12-20' });
    expect(before.lines.get('internet')).not.toHaveProperty('above');
    // The gauge still takes the bill off (J2): 300.000 − 400.000 still to pay.
    expect(leftToSpend([line({ id: 'internet', capMinor: 300_000 })], [{ categoryId: 'internet', minor: 400_000, dueOn: '2026-12-20' }]).leftMinor).toBe(-100_000);
    const after = spendingBills([line({ id: 'internet', capMinor: 300_000, totalMinor: 400_000 })], [bill({ billId: 'net', categoryId: 'internet', minor: 400_000, paid: true, paidMinor: { internet: 400_000 } })]);
    expect(after.lines.get('internet')).toBeUndefined();
  });

  it('5: a budget with no bill is untouched', () => {
    const read = spendingBills([line({ id: 'food', capMinor: 3_000_000, totalMinor: 1_200_000 })], []);
    expect(read.lines.size).toBe(0);
    expect(read.own).toEqual([]);
  });

  it('6: a monthly bill with no budget is its own line, 600.000 to pay; paid, 0 and a full bar, its payment off No budget yet', () => {
    const lines = [line({ id: 'utilities', children: [line({ id: 'electricity' })] })];
    const before = spendingBills(lines, [bill({ billId: 'pln', name: 'Electricity', categoryId: 'electricity', minor: 600_000, dueOn: '2026-12-22' })]);
    expect(before.own).toEqual([
      { key: 'pln|bill', billId: 'pln', kind: 'bill', name: 'Electricity', categoryId: 'electricity', monthMinor: 600_000, usedMinor: 0, leftMinor: 600_000, share: 0, dueOn: '2026-12-22' },
    ]);
    // Left to spend unchanged: Budgeted + 600.000, still to pay + 600.000.
    expect(before.gauge).toEqual({ capsMinor: 600_000, spentMinor: 0, toPayMinor: 600_000 });
    const paidLines = [line({ id: 'utilities', totalMinor: 620_000, children: [line({ id: 'electricity', ownMinor: 620_000, totalMinor: 620_000 })] })];
    const after = spendingBills(paidLines, [bill({ billId: 'pln', categoryId: 'electricity', minor: 600_000, paid: true, paidMinor: { electricity: 620_000 } })]);
    expect(after.own[0]).toMatchObject({ monthMinor: 620_000, usedMinor: 620_000, leftMinor: 0, share: 1 });
    expect(after.gauge).toEqual({ capsMinor: 620_000, spentMinor: 620_000, toPayMinor: 0 });
    expect(after.billSpent.get('electricity')).toBe(620_000);
  });

  it('6: part paid fills its bar part way', () => {
    const lines = [line({ id: 'electricity' })];
    const read = spendingBills(lines, [bill({ billId: 'pln', categoryId: 'electricity', minor: 600_000, paidMinor: { electricity: 150_000 } })]);
    expect(read.own[0]).toMatchObject({ monthMinor: 600_000, usedMinor: 150_000, leftMinor: 450_000, share: 0.25 });
  });

  it('7: a funded yearly bill with no budget is a striped line of its own: 100.000 to reserve beside Fuel', () => {
    const lines = [line({ id: 'transport', children: [line({ id: 'fuel', capMinor: 1_000_000, totalMinor: 360_000 }), line({ id: 'cartax' })] })];
    const read = spendingBills(lines, [aside({ billId: 'tax', name: 'Car tax', categoryId: 'cartax', minor: 200_000, reservedMinor: 100_000 })]);
    expect(read.own).toEqual([{ key: 'tax|aside', billId: 'tax', kind: 'aside', name: 'Car tax', categoryId: 'cartax', monthMinor: 200_000, usedMinor: 100_000, leftMinor: 100_000, share: 0.5, dueOn: null }]);
    expect(read.lines.get('fuel')).toBeUndefined();
    // Left to spend for Fuel unchanged: 1.000.000 − 360.000 = 640.000.
    expect(leftToSpend(lines, [], undefined, undefined, read.gauge).leftMinor).toBe(640_000);
  });

  it('a set-aside fully reserved reads 0 and is full', () => {
    const read = spendingBills([line({ id: 'health' })], [aside({ billId: 'hi', categoryId: 'health', minor: 233_334, reservedMinor: 233_334 })]);
    expect(read.own[0]).toMatchObject({ leftMinor: 0, share: 1 });
  });

  it('more linked than the month counts only the month', () => {
    const read = spendingBills([line({ id: 'health' })], [aside({ billId: 'hi', categoryId: 'health', minor: 200_000, reservedMinor: 300_000 })]);
    expect(read.own[0]).toMatchObject({ monthMinor: 200_000, usedMinor: 200_000, leftMinor: 0 });
    expect(read.gauge).toEqual({ capsMinor: 200_000, spentMinor: 200_000, toPayMinor: 0 });
  });

  it('a set-aside inside a budget no amount follows is part of that budget: its month comes off what is left', () => {
    // Transport 1.000.000 covers Car tax (200.000 a month, 100.000 reserved) and Fuel spent 360.000.
    const lines = [line({ id: 'transport', capMinor: 1_000_000, totalMinor: 360_000, children: [line({ id: 'fuel', ownMinor: 360_000, totalMinor: 360_000 }), line({ id: 'cartax' })] })];
    const read = spendingBills(lines, [aside({ billId: 'tax', categoryId: 'cartax', minor: 200_000, reservedMinor: 100_000 })]);
    expect(read.lines.get('transport')).toMatchObject({ capMinor: 1_000_000, leftMinor: 540_000 });
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 100_000, toPayMinor: 100_000 });
    expect(leftToSpend(lines, [], undefined, undefined, read.gauge)).toMatchObject({ capsMinor: 1_000_000, spentMinor: 460_000, billsToPayMinor: 100_000, leftMinor: 440_000 });
  });

  it('every budget above a bill holds it, and the gauge counts it once', () => {
    const lines = [line({ id: 'home', capMinor: 2_000_000, children: [line({ id: 'internet', capMinor: 400_000 })] })];
    const read = spendingBills(lines, [aside({ billId: 'x', categoryId: 'internet', minor: 100_000 })], { followed: new Set(['x']) });
    expect(read.lines.get('home')?.capMinor).toBe(2_100_000);
    expect(read.lines.get('internet')?.capMinor).toBe(500_000);
    expect(read.gauge).toEqual({ capsMinor: 100_000, spentMinor: 0, toPayMinor: 100_000 });
  });

  it('a month already over shows only what was paid or reserved, and counts nothing still to come', () => {
    const lines = [line({ id: 'electricity' }), line({ id: 'water' }), line({ id: 'health' })];
    const read = spendingBills(
      lines,
      [
        bill({ billId: 'pln', categoryId: 'electricity', minor: 600_000, paid: true, paidMinor: { electricity: 600_000 } }),
        bill({ billId: 'pdam', categoryId: 'water', minor: 100_000 }),
        aside({ billId: 'hi', categoryId: 'health', minor: 200_000, reservedMinor: 50_000 }),
      ],
      { past: true },
    );
    expect(read.own.map((row) => [row.billId, row.monthMinor, row.leftMinor])).toEqual([
      ['pln', 600_000, 0],
      ['hi', 50_000, 0],
    ]);
    expect(read.gauge).toEqual({ capsMinor: 650_000, spentMinor: 650_000, toPayMinor: 0 });
  });

  it('a bill or set-aside no tree holds is never dropped: a line of its own (the boxes put it under Other)', () => {
    const read = spendingBills([line({ id: 'food' })], [bill({ billId: 'x', categoryId: 'gone', minor: 100 }), aside({ billId: 'y', categoryId: 'gone', minor: 100 })]);
    expect(read.own.map((row) => [row.billId, row.kind, row.categoryId, row.leftMinor])).toEqual([
      ['x', 'bill', 'gone', 100],
      ['y', 'aside', 'gone', 100],
    ]);
    // Each adds its month to Budgeted and comes off it again: Left to spend as it was.
    expect(read.gauge).toEqual({ capsMinor: 200, spentMinor: 0, toPayMinor: 200 });
  });

  it('a set-aside whose category is on the Yearly budget is its own line in its parent box, the Yearly budget never holds it', () => {
    // Car tax has a yearly budget (out of the monthly tree); its bill saves up in its own fund, so it is the Monthly
    // budget's (5A). Transport's monthly budget does not cover Car tax: the category is the Yearly budget's.
    const lines = [line({ id: 'transport', capMinor: 1_500_000, totalMinor: 360_000, children: [line({ id: 'fuel', ownMinor: 360_000, totalMinor: 360_000 })] })];
    const read = spendingBills(lines, [aside({ billId: 'tax', name: 'Car tax', categoryId: 'cartax', minor: 200_000, reservedMinor: 50_000 })]);
    expect(read.own).toEqual([{ key: 'tax|aside', billId: 'tax', kind: 'aside', name: 'Car tax', categoryId: 'cartax', monthMinor: 200_000, usedMinor: 50_000, leftMinor: 150_000, share: 0.25, dueOn: null }]);
    expect(read.lines.get('transport')).toBeUndefined();
    expect(read.gauge).toEqual({ capsMinor: 200_000, spentMinor: 50_000, toPayMinor: 150_000 });
    // Left to spend unchanged by it: 1.500.000 − 360.000.
    expect(leftToSpend(lines, [], undefined, undefined, read.gauge).leftMinor).toBe(1_140_000);
  });

  it('a bill with no category is a line of its own, paid from where no budget covers it', () => {
    const lines = [line({ id: 'misc' }), line({ id: 'food', capMinor: 1_000_000 })];
    const read = spendingBills(lines, [bill({ billId: 'rent', categoryId: null as unknown as string, minor: 500_000, paidMinor: { misc: 200_000, food: 10_000 } })]);
    expect(read.own).toEqual([{ key: 'rent|bill', billId: 'rent', kind: 'bill', name: 'rent', categoryId: null, monthMinor: 500_000, usedMinor: 200_000, leftMinor: 300_000, share: 0.4, dueOn: '2026-12-20' }]);
    expect(read.gauge).toEqual({ capsMinor: 500_000, spentMinor: 200_000, toPayMinor: 300_000 });
  });

  it('a bill paid into a covered category is that budget’s, not its own line’s', () => {
    const lines = [line({ id: 'utilities', children: [line({ id: 'electricity' }), line({ id: 'phone', capMinor: 100_000, totalMinor: 30_000 })] })];
    const read = spendingBills(lines, [bill({ billId: 'pln', categoryId: 'electricity', minor: 600_000, paidMinor: { electricity: 200_000, phone: 30_000 } })]);
    expect(read.own[0]).toMatchObject({ usedMinor: 200_000, leftMinor: 400_000 });
    expect([...read.billSpent]).toEqual([['electricity', 200_000]]);
  });
  it('a budget’s own old sinking fund reads like a set-aside inside its line: Reserved, striped, the figure and the gauge as they were', () => {
    // Land tax 300.000 a month, all of it its fund's (the sheet counts the month's mark, 300.000, as used); 20.000 spent.
    const lines = [line({ id: 'land', capMinor: 300_000, ownMinor: 320_000, totalMinor: 320_000, setAsideMinor: 300_000 })];
    const read = spendingBills(lines, []);
    expect(read.lines.get('land')).toMatchObject({ capMinor: 300_000, spentMinor: 20_000, reservedMinor: 300_000, asideMinor: 300_000, leftMinor: -20_000, pendingMinor: 0 });
    // The mark is in the sheet's Spent already: nothing more for the gauge.
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
  });

  it('a budget’s old fund under a parent budget is the parent’s too, and sits beside a bill’s set-aside in the same line', () => {
    const lines = [
      line({ id: 'home', capMinor: 2_000_000, totalMinor: 700_000, children: [line({ id: 'land', capMinor: 300_000, ownMinor: 300_000, totalMinor: 300_000, setAsideMinor: 300_000 }), line({ id: 'repairs', ownMinor: 400_000, totalMinor: 400_000 })] }),
    ];
    const read = spendingBills(lines, [aside({ billId: 'roof', categoryId: 'repairs', minor: 100_000, reservedMinor: 40_000 })]);
    expect(read.lines.get('home')).toMatchObject({ capMinor: 2_000_000, spentMinor: 400_000, reservedMinor: 340_000, asideMinor: 400_000, leftMinor: 1_260_000 });
    expect(read.lines.get('land')).toMatchObject({ spentMinor: 0, reservedMinor: 300_000, leftMinor: 0 });
    // Only the bill's set-aside reaches the gauge.
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 40_000, toPayMinor: 60_000 });
  });

  describe('a budget’s own old fund in a month it marks nothing yet (fix, 5 Dec 2026)', () => {
    const fund = (categoryId: string, minor: number) => ({ key: `budget-fund|${categoryId}`, categoryId, name: categoryId, minor });

    it('its month is the Plan’s figure inside its budget’s line: Reserved 0, Left all of it, in Budgeted and still to reserve', () => {
      // Motor tax under Government & taxes: its budget's month is 0 (no mark yet), the Plan says 624.000.
      const lines = [line({ id: 'government', children: [line({ id: 'motor', capMinor: 0 })] })];
      const read = spendingBills(lines, [], { funds: [fund('motor', 624_000)] });
      expect(read.lines.get('motor')).toMatchObject({ capMinor: 624_000, spentMinor: 0, reservedMinor: 0, asideMinor: 624_000, leftMinor: 624_000, pendingMinor: 624_000 });
      expect(read.lines.has('government')).toBe(false);
      expect(read.own).toEqual([]);
      // Budgeted and still to reserve both: Left to spend as it was.
      expect(read.gauge).toEqual({ capsMinor: 624_000, spentMinor: 0, toPayMinor: 624_000 });
      expect(leftToSpend(lines, [], undefined, undefined, read.gauge)).toMatchObject({ capsMinor: 624_000, billsToPayMinor: 624_000, leftMinor: 0 });
    });

    it('beside a monthly amount and under a parent budget: each budget above holds it, the gauge counts it once', () => {
      const lines = [line({ id: 'education', capMinor: 2_000_000, totalMinor: 500_000, ownMinor: 500_000, children: [line({ id: 'tuition', capMinor: 1_500_000 })] })];
      const read = spendingBills(lines, [], { funds: [fund('education', 300_000), fund('tuition', 100_000)] });
      expect(read.lines.get('education')).toMatchObject({ capMinor: 2_400_000, spentMinor: 500_000, reservedMinor: 0, asideMinor: 400_000, leftMinor: 1_900_000 });
      expect(read.lines.get('tuition')).toMatchObject({ capMinor: 1_600_000, asideMinor: 100_000, leftMinor: 1_600_000 });
      expect(read.gauge).toEqual({ capsMinor: 400_000, spentMinor: 0, toPayMinor: 400_000 });
    });

    it('with no budget line over it, a striped line of its own that opens its budget', () => {
      const read = spendingBills([line({ id: 'government', children: [line({ id: 'motor' })] })], [], { funds: [fund('motor', 624_000)] });
      expect(read.own).toEqual([{ key: 'budget-fund|motor', billId: '', budgetCategoryId: 'motor', kind: 'aside', name: 'motor', categoryId: 'motor', monthMinor: 624_000, usedMinor: 0, leftMinor: 624_000, share: 0, dueOn: null }]);
      expect(read.gauge).toEqual({ capsMinor: 624_000, spentMinor: 0, toPayMinor: 624_000 });
    });

    it('a month already over counts none of it', () => {
      const read = spendingBills([line({ id: 'motor', capMinor: 0 })], [], { funds: [fund('motor', 624_000)], past: true });
      expect(read.lines.size).toBe(0);
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
    });

    it('only a running fund marking nothing this month, never one following a bill or one already marking', () => {
      const amount = (patch: Partial<BudgetAmountRow>): BudgetAmountRow => ({ id: 'a', amountMinor: 3_120_000, share: null, frequency: 'months', every: 12, startsOn: null, startsIn: '2027-05', copiedFromTemplateId: null, monthMinor: 0, fund: { accountId: 'savings', startedMonth: '2026-12', openingMinor: 0 }, fundPins: {}, fundRead: null, ...patch });
      const read = (planMinor: number, month: { markMinor: number } | null) => ({ month: month ? { month: '2026-12', markMinor: month.markMinor, paidMinor: 0, heldMinor: 0, dueMonth: '2027-05' } : null, planMinor, line: null, paidInMonth: '2027-05', heldMinor: 0, waiting: true });
      const row = (categoryAccountId: string, amounts: BudgetAmountRow[]): BudgetRow => ({ id: categoryAccountId, categoryAccountId, planMinor: 0, amountMinor: 0, overridden: false, frequency: 'monthly', amountAsSetMinor: 0, everyWeeks: null, startsOn: null, share: null, amounts, averageMinor: 0, setAsideMinor: 0, fundPaidMinor: 0 });
      const budgets = [
        row('motor', [amount({ id: 'm', fundRead: read(624_000, null) })]),
        row('land', [amount({ id: 'l', fundRead: read(120_000, { markMinor: 120_000 }) })]),
        row('school', [amount({ id: 's', fund: null, billFund: true, fundBillId: 'fee', fundRead: null })]),
        row('ended', [amount({ id: 'e', fund: null, fundRead: read(80_000, null) })]),
        row('food', [amount({ id: 'f', frequency: 'monthly', every: null, startsIn: null, fund: null, monthMinor: 3_000_000 })]),
      ];
      expect(budgetFundsToReserve(budgets, (id) => `${id} name`)).toEqual([{ key: 'budget-fund|m', categoryId: 'motor', name: 'motor name', minor: 624_000 }]);
    });
  });

  describe('A1 (owner, 5 Dec 2026): a fund line says what is left to reserve, never minus, never over', () => {
    const fund = (categoryId: string, minor: number, fullySavedMinor?: number) => ({ key: `budget-fund|${categoryId}`, categoryId, name: categoryId, minor, ...(fullySavedMinor ? { fullySavedMinor } : {}) });

    it('1 · a normal month: 287.200 left of 587.200, its bar 51% reserved', () => {
      const lines = [line({ id: 'government', children: [line({ id: 'motor' })] })];
      const read = spendingBills(lines, [aside({ billId: 'mvt', name: 'Motor vehicle tax', categoryId: 'motor', minor: 587_200, reservedMinor: 300_000 })]);
      expect(read.own).toEqual([{ key: 'mvt|aside', billId: 'mvt', kind: 'aside', name: 'Motor vehicle tax', categoryId: 'motor', monthMinor: 587_200, usedMinor: 300_000, leftMinor: 287_200, share: 300_000 / 587_200, dueOn: null }]);
      expect(Math.round(read.own[0]!.share * 100)).toBe(51);
      expect(read.gauge).toEqual({ capsMinor: 587_200, spentMinor: 300_000, toPayMinor: 287_200 });
    });

    it('2 · reserved more than its month (1.000.000 of 587.200): 0 left, full, the gauge as at exactly 100%', () => {
      const lines = [line({ id: 'government', children: [line({ id: 'motor' })] })];
      const over = spendingBills(lines, [aside({ billId: 'mvt', categoryId: 'motor', minor: 587_200, reservedMinor: 1_000_000 })]);
      const exact = spendingBills(lines, [aside({ billId: 'mvt', categoryId: 'motor', minor: 587_200, reservedMinor: 587_200 })]);
      expect(over.own[0]).toMatchObject({ monthMinor: 587_200, usedMinor: 587_200, leftMinor: 0, share: 1 });
      expect(over.gauge).toEqual(exact.gauge);
      expect(over.gauge).toEqual({ capsMinor: 587_200, spentMinor: 587_200, toPayMinor: 0 });
      expect(leftToSpend(lines, [], undefined, undefined, over.gauge).leftMinor).toBe(0);
    });

    it('2 · reserved more inside a budget, followed or not: the line and the gauge as at exactly 100%, never over', () => {
      const lines = [line({ id: 'government', capMinor: 1_000_000, totalMinor: 200_000, children: [line({ id: 'motor' }), line({ id: 'fees', ownMinor: 200_000, totalMinor: 200_000 })] })];
      for (const followed of [new Set<string>(), new Set(['mvt'])]) {
        const over = spendingBills(lines, [aside({ billId: 'mvt', categoryId: 'motor', minor: 587_200, reservedMinor: 1_000_000 })], { followed });
        const exact = spendingBills(lines, [aside({ billId: 'mvt', categoryId: 'motor', minor: 587_200, reservedMinor: 587_200 })], { followed });
        expect(over.lines.get('government')).toEqual(exact.lines.get('government'));
        expect(over.lines.get('government')).toMatchObject({ reservedMinor: 587_200, pendingMinor: 0 });
        expect(over.lines.get('government')!.leftMinor).toBeGreaterThanOrEqual(0);
        expect(over.gauge).toEqual(exact.gauge);
        const reading = leftToSpend(lines, [], undefined, undefined, over.gauge);
        expect(reading).toEqual(leftToSpend(lines, [], undefined, undefined, exact.gauge));
        expect(reading.leftMinor).toBeGreaterThanOrEqual(0);
      }
    });

    it('3 · a bill’s fund fully saved, no budget over it: 0 of the round’s 1.200.000, full; nothing on the gauge', () => {
      const lines = [line({ id: 'protection', children: [line({ id: 'health' })] })];
      const read = spendingBills(lines, [aside({ billId: 'hi', name: 'Health insurance', categoryId: 'health', minor: 0, fullySavedMinor: 1_200_000 })]);
      expect(read.own).toEqual([{ key: 'hi|aside', billId: 'hi', kind: 'aside', name: 'Health insurance', categoryId: 'health', monthMinor: 1_200_000, usedMinor: 1_200_000, leftMinor: 0, share: 1, dueOn: null }]);
      // Saved in earlier months: this month's Budgeted, Spent and still to reserve gain nothing.
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
    });

    it('3 · a bill’s fund fully saved inside a budget: its target in the line’s "of" and Reserved, Left and the gauge as they were', () => {
      const lines = [line({ id: 'transport', capMinor: 1_000_000, totalMinor: 360_000, children: [line({ id: 'fuel', ownMinor: 360_000, totalMinor: 360_000 }), line({ id: 'cartax' })] })];
      for (const followed of [new Set<string>(), new Set(['tax'])]) {
        const read = spendingBills(lines, [aside({ billId: 'tax', categoryId: 'cartax', minor: 0, fullySavedMinor: 1_200_000 })], { followed });
        expect(read.lines.get('transport')).toMatchObject({ capMinor: 2_200_000, spentMinor: 360_000, reservedMinor: 1_200_000, asideMinor: 1_200_000, leftMinor: 640_000, pendingMinor: 0 });
        expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
        expect(leftToSpend(lines, [], undefined, undefined, read.gauge).leftMinor).toBe(640_000);
      }
    });

    it('3 · a budget’s old fund fully saved: "0 of 1.200.000", all reserved, not "0 of 0"; nothing on the gauge', () => {
      const lines = [line({ id: 'protection', children: [line({ id: 'health', capMinor: 0 })] })];
      const read = spendingBills(lines, [], { funds: [fund('health', 0, 1_200_000)] });
      expect(read.lines.get('health')).toMatchObject({ capMinor: 1_200_000, spentMinor: 0, reservedMinor: 1_200_000, asideMinor: 1_200_000, leftMinor: 0, pendingMinor: 0 });
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
      expect(leftToSpend(lines, [], undefined, undefined, read.gauge)).toMatchObject({ capsMinor: 0, spentMinor: 0, billsToPayMinor: 0, leftMinor: 0 });
    });

    it('3 · a budget’s old fund fully saved beside a monthly amount: Left as it was', () => {
      const lines = [line({ id: 'education', capMinor: 2_000_000, totalMinor: 500_000, ownMinor: 500_000 })];
      const read = spendingBills(lines, [], { funds: [fund('education', 0, 1_800_000)] });
      expect(read.lines.get('education')).toMatchObject({ capMinor: 3_800_000, spentMinor: 500_000, reservedMinor: 1_800_000, leftMinor: 1_500_000 });
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
    });

    it('3 · a budget’s old fund fully saved with no budget line over it: its own line, full, opening its budget', () => {
      const read = spendingBills([line({ id: 'protection', children: [line({ id: 'health' })] })], [], { funds: [fund('health', 0, 1_200_000)] });
      expect(read.own).toEqual([{ key: 'budget-fund|health', billId: '', budgetCategoryId: 'health', kind: 'aside', name: 'health', categoryId: 'health', monthMinor: 1_200_000, usedMinor: 1_200_000, leftMinor: 0, share: 1, dueOn: null }]);
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
    });

    it('3 · a month already over still reads a budget’s fully saved fund as all reserved (nothing still to come)', () => {
      const read = spendingBills([line({ id: 'health', capMinor: 0 })], [], { funds: [fund('health', 0, 1_200_000)], past: true });
      expect(read.lines.get('health')).toMatchObject({ capMinor: 1_200_000, reservedMinor: 1_200_000, leftMinor: 0, pendingMinor: 0 });
      expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
    });

    it('budgetFundsToReserve: a fund marking nothing because it holds the whole round is fully saved, at the round’s amount', () => {
      const amount = (patch: Partial<BudgetAmountRow>): BudgetAmountRow => ({ id: 'a', amountMinor: 1_200_000, share: null, frequency: 'months', every: 12, startsOn: null, startsIn: '2027-03', copiedFromTemplateId: null, monthMinor: 0, fund: { accountId: 'savings', startedMonth: '2026-11', openingMinor: 1_200_000 }, fundPins: {}, fundRead: null, ...patch });
      const read = (planMinor: number, heldMinor: number, month: { markMinor: number; paidMinor?: number } | null) => ({
        month: month ? { month: '2026-12', markMinor: month.markMinor, paidMinor: month.paidMinor ?? 0, heldMinor, dueMonth: '2027-03' } : null,
        planMinor,
        line: null,
        paidInMonth: '2027-03',
        heldMinor,
        waiting: false,
      });
      const row = (categoryAccountId: string, amounts: BudgetAmountRow[]): BudgetRow => ({ id: categoryAccountId, categoryAccountId, planMinor: 0, amountMinor: 0, overridden: false, frequency: 'monthly', amountAsSetMinor: 0, everyWeeks: null, startsOn: null, share: null, amounts, averageMinor: 0, setAsideMinor: 0, fundPaidMinor: 0 });
      const budgets = [
        // Marking, all held: mark 0.
        row('health', [amount({ id: 'h', fundRead: read(0, 1_200_000, { markMinor: 0 }) })]),
        // The month it was set up in, all already saved: its first mark is 0.
        row('life', [amount({ id: 'l', amountMinor: 600_000, fundRead: read(0, 600_000, null) })]),
        // Its due month, paid from the fund: held 0 after paying, all of it paid.
        row('auto', [amount({ id: 'u', amountMinor: 900_000, fundRead: read(0, 0, { markMinor: 0, paidMinor: 900_000 }) })]),
        // A kept month of nothing, the fund not full: no line.
        row('critical', [amount({ id: 'c', amountMinor: 900_000, fundRead: read(0, 300_000, { markMinor: 0 }) })]),
      ];
      expect(budgetFundsToReserve(budgets, (id) => id)).toEqual([
        { key: 'budget-fund|h', categoryId: 'health', name: 'health', minor: 0, fullySavedMinor: 1_200_000 },
        { key: 'budget-fund|l', categoryId: 'life', name: 'life', minor: 0, fullySavedMinor: 600_000 },
        { key: 'budget-fund|u', categoryId: 'auto', name: 'auto', minor: 0, fullySavedMinor: 900_000 },
      ]);
    });
  });

  it('a bill in another money keeps its own figure for the line to show beside ≈', () => {
    const read = spendingBills([line({ id: 'sports' })], [bill({ billId: 'gym', categoryId: 'sports', minor: 1_762_500, original: { minor: 15_000, currency: 'SGD' } })]);
    expect(read.own[0]).toMatchObject({ leftMinor: 1_762_500, original: { minor: 15_000, currency: 'SGD' } });
  });
});

/*
 * C2 (owner, 7 Dec 2026, mockup 2026-12-07-c-sinking-fund-flow.html, step 5): PBB's fund moved from its budget to the
 * bill on 4 Dec; the bill's own months start in January, December already reserved by what the budget's fund carried
 * over. December keeps the line, done: 0, the bar full in stripes — no ✓, no words. Invented figures.
 */
describe('C2 · a month the moved fund already covers', () => {
  it('its own line: 0 left, full stripes at the usual 118.500, nothing on the gauge', () => {
    const lines = [line({ id: 'home', capMinor: 2_150_000 }), line({ id: 'pbb' })];
    const read = spendingBills(lines, [aside({ billId: 'pbb-bill', name: 'PBB', categoryId: 'pbb', minor: 0, coveredMinor: 118_500 })]);
    expect(read.own).toEqual([{ key: 'pbb-bill|aside', billId: 'pbb-bill', kind: 'aside', name: 'PBB', categoryId: 'pbb', monthMinor: 118_500, usedMinor: 118_500, leftMinor: 0, share: 1, dueOn: null }]);
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
  });

  it('inside a budget: its month in the "of" and Reserved, what is left as it was', () => {
    const lines = [line({ id: 'home', capMinor: 2_150_000, totalMinor: 150_000, children: [line({ id: 'pbb' })] })];
    const read = spendingBills(lines, [aside({ billId: 'pbb-bill', categoryId: 'pbb', minor: 0, coveredMinor: 118_500 })]);
    expect(read.lines.get('home')).toMatchObject({ capMinor: 2_268_500, reservedMinor: 118_500, leftMinor: 2_000_000, pendingMinor: 0 });
    expect(read.gauge).toEqual({ capsMinor: 0, spentMinor: 0, toPayMinor: 0 });
  });

  it('a month already over shows it the same: it was reserved', () => {
    const lines = [line({ id: 'pbb' })];
    const read = spendingBills(lines, [aside({ billId: 'pbb-bill', categoryId: 'pbb', minor: 0, coveredMinor: 118_500 })], { past: true });
    expect(read.own).toMatchObject([{ leftMinor: 0, share: 1 }]);
  });
});
