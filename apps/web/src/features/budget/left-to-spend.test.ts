import type { BudgetLine } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { leftToSpend, monthlyBillsToPay, type MonthBill } from './left-to-spend';

/*
 * Left to spend, J2 (owner, 2 Dec 2026): Budgeted − Spent − Bills still to pay. Budgeted is every budget the month has
 * (bills inside them included), Spent is what those budgets saw go out (bills already paid included), and Bills still to
 * pay is the planned amount of the month's bills not paid yet. A bill that came in cheaper simply leaves its difference
 * in Left to spend. Invented month: December 2026, everyday 5.000.000 and Utilities 2.000.000 (electricity 1.000.000,
 * phone 300.000, internet 700.000).
 */

const line = (over: Partial<BudgetLine> & { id: string }): BudgetLine => ({
  name: over.id,
  ownMinor: 0,
  totalMinor: 0,
  capMinor: null,
  overMinor: 0,
  children: [],
  ...over,
});

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

const bill = (over: Partial<MonthBill> & { categoryId: string; minor: number }): MonthBill => ({ dueOn: '2026-12-15', paid: false, ...over });

/** The month in the mockups: groceries 1.000.000 spent, electricity paid 1.000.000, the phone paid `phonePaid` (or not yet). */
function december(phonePaid: number | null) {
  const utilitiesSpent = 1_000_000 + (phonePaid ?? 0);
  const lines = [
    line({ id: 'food', capMinor: 5_000_000, totalMinor: 1_000_000, children: [line({ id: 'groceries', ownMinor: 1_000_000, totalMinor: 1_000_000 })] }),
    line({
      id: 'utilities',
      capMinor: 2_000_000,
      totalMinor: utilitiesSpent,
      children: [
        line({ id: 'electricity', ownMinor: 1_000_000, totalMinor: 1_000_000 }),
        line({ id: 'phone', ownMinor: phonePaid ?? 0, totalMinor: phonePaid ?? 0 }),
        line({ id: 'internet' }),
      ],
    }),
  ];
  const bills = [
    bill({ categoryId: 'electricity', minor: 1_000_000, dueOn: '2026-12-03', paid: true }),
    bill({ categoryId: 'phone', minor: 300_000, dueOn: '2026-12-08', paid: phonePaid !== null }),
    bill({ categoryId: 'internet', minor: 700_000, dueOn: '2026-12-18' }),
  ];
  return { lines, bills };
}

describe('Left to spend (J2)', () => {
  it('is Budgeted − Spent − Bills still to pay: 7.000.000 − 2.200.000 − 700.000 = 4.100.000', () => {
    // The phone paid only 200.000 of its 300.000: the 100.000 joins Left to spend.
    const { lines, bills } = december(200_000);
    expect(leftToSpend(lines, bills, DECEMBER)).toMatchObject({ capsMinor: 7_000_000, spentMinor: 2_200_000, billsToPayMinor: 700_000, leftMinor: 4_100_000, any: true });
  });

  it('counts a bill not paid yet at its planned amount, and a paid one at what it really cost', () => {
    // Phone not paid yet: 7.000.000 − 2.000.000 − (300.000 + 700.000) = 4.000.000.
    const before = december(null);
    expect(leftToSpend(before.lines, before.bills, DECEMBER)).toMatchObject({ spentMinor: 2_000_000, billsToPayMinor: 1_000_000, leftMinor: 4_000_000 });
    // Paid at what was planned: nothing changes but where the 300.000 sits.
    const exact = december(300_000);
    expect(leftToSpend(exact.lines, exact.bills, DECEMBER)).toMatchObject({ spentMinor: 2_300_000, billsToPayMinor: 700_000, leftMinor: 4_000_000 });
  });

  it('lets a bill that cost less leave its difference in Left to spend, with nothing shown apart', () => {
    const { lines, bills } = december(200_000);
    const reading = leftToSpend(lines, bills, DECEMBER);
    expect(reading.leftMinor - 4_000_000).toBe(100_000);
    expect(Object.keys(reading).sort()).toEqual(['any', 'billsToPayMinor', 'capsMinor', 'leftMinor', 'overCount', 'spentMinor']);
  });

  it('takes a bill that cost more out of Left to spend', () => {
    const { lines, bills } = december(450_000);
    expect(leftToSpend(lines, bills, DECEMBER)).toMatchObject({ spentMinor: 2_450_000, billsToPayMinor: 700_000, leftMinor: 3_850_000 });
  });

  it('counts a bill due later this month, and not one due after the month', () => {
    const { lines } = december(null);
    const later = [bill({ categoryId: 'internet', minor: 700_000, dueOn: '2026-12-31' })];
    expect(leftToSpend(lines, later, DECEMBER).billsToPayMinor).toBe(700_000);
    const nextMonth = [bill({ categoryId: 'internet', minor: 700_000, dueOn: '2027-01-02' })];
    expect(leftToSpend(lines, nextMonth, DECEMBER).billsToPayMinor).toBe(0);
    // Overdue and still unpaid (due on the 3rd, read on the 20th) is still to pay.
    const overdue = [bill({ categoryId: 'internet', minor: 700_000, dueOn: '2026-12-03' })];
    expect(leftToSpend(lines, overdue, DECEMBER).billsToPayMinor).toBe(700_000);
  });

  it('leaves out a skipped or paused bill', () => {
    const { lines } = december(null);
    const bills = [bill({ categoryId: 'internet', minor: 700_000, settled: 'skipped' }), bill({ categoryId: 'phone', minor: 300_000, settled: 'paused' })];
    expect(leftToSpend(lines, bills, DECEMBER).billsToPayMinor).toBe(0);
  });

  it('with no bills is the budgets less what they saw spent', () => {
    const { lines } = december(null);
    expect(leftToSpend(lines, [], DECEMBER)).toMatchObject({ capsMinor: 7_000_000, spentMinor: 2_000_000, billsToPayMinor: 0, leftMinor: 5_000_000 });
  });

  it('goes below nought when spending and the bills still to pay pass the budgets', () => {
    const lines = [
      line({ id: 'food', capMinor: 1_000_000, totalMinor: 900_000, children: [line({ id: 'groceries', ownMinor: 900_000, totalMinor: 900_000 })] }),
      line({ id: 'utilities', capMinor: 500_000, totalMinor: 0, children: [line({ id: 'internet' })] }),
    ];
    // Under budget on spending alone (100.000 + 500.000 left), over once the internet's 700.000 is counted.
    const reading = leftToSpend(lines, [bill({ categoryId: 'internet', minor: 700_000 })], DECEMBER);
    expect(reading).toMatchObject({ capsMinor: 1_500_000, spentMinor: 900_000, billsToPayMinor: 700_000, leftMinor: -100_000 });
    // Over on spending alone too.
    const spent = [line({ id: 'food', capMinor: 1_000_000, totalMinor: 1_600_000, overMinor: 600_000 })];
    expect(leftToSpend(spent, [], DECEMBER)).toMatchObject({ leftMinor: -600_000, overCount: 1 });
  });

  it('counts a bill under a budget inside a budget once, and a share-of-take-home budget at its figure for the month', () => {
    // Household 3.000.000 (a share of take-home, already read as a figure) holds Utilities 1.000.000, which holds the bill.
    const lines = [
      line({
        id: 'household',
        capMinor: 3_000_000,
        totalMinor: 400_000,
        children: [line({ id: 'utilities', capMinor: 1_000_000, totalMinor: 400_000, children: [line({ id: 'water', ownMinor: 400_000, totalMinor: 400_000 })] })],
      }),
    ];
    const bills = [bill({ categoryId: 'water', minor: 400_000, paid: true }), bill({ categoryId: 'utilities', minor: 250_000 })];
    expect(leftToSpend(lines, bills, DECEMBER)).toMatchObject({ capsMinor: 3_000_000, spentMinor: 400_000, billsToPayMinor: 250_000, leftMinor: 2_350_000 });
  });

  it('leaves out a bill no budget covers: it is in neither Budgeted nor Spent, so not in Bills still to pay', () => {
    const lines = [
      line({ id: 'food', capMinor: 5_000_000, totalMinor: 1_000_000 }),
      // No budget on Insurance or above it.
      line({ id: 'insurance', totalMinor: 0, children: [line({ id: 'health-cover' })] }),
    ];
    const bills = [bill({ categoryId: 'health-cover', minor: 900_000 }), { dueOn: '2026-12-10', minor: 50_000, paid: false }];
    expect(leftToSpend(lines, bills, DECEMBER)).toMatchObject({ capsMinor: 5_000_000, spentMinor: 1_000_000, billsToPayMinor: 0, leftMinor: 4_000_000 });
  });

  it('with no budgets at all has nothing to measure', () => {
    expect(leftToSpend([line({ id: 'food', totalMinor: 100_000 })], [], DECEMBER)).toMatchObject({ capsMinor: 0, spentMinor: 0, billsToPayMinor: 0, leftMinor: 0, any: false });
  });

  it('reads refunds above spending as nothing spent, so Left to spend is Budgeted − 0 − Bills still to pay', () => {
    const lines = [line({ id: 'utilities', capMinor: 1_000_000, totalMinor: -200_000, children: [line({ id: 'internet' })] })];
    expect(leftToSpend(lines, [bill({ categoryId: 'internet', minor: 1_100_000 })], DECEMBER)).toMatchObject({ spentMinor: 0, billsToPayMinor: 1_100_000, leftMinor: -100_000 });
  });

  it('counts no bills to pay in a month already over: a past month is Budgeted − Spent', () => {
    const { lines, bills } = december(null);
    // Read on 5 January: December is past, its unpaid bills are not taken off.
    expect(leftToSpend(lines, bills, DECEMBER, '2027-01-05')).toMatchObject({ billsToPayMinor: 0, leftMinor: 7_000_000 - 2_000_000 });
    // On December's last day it is still this month; before December it is a month to come. Both keep their bills.
    expect(leftToSpend(lines, bills, DECEMBER, '2026-12-31').billsToPayMinor).toBe(1_000_000);
    expect(leftToSpend(lines, bills, DECEMBER, '2026-11-20').billsToPayMinor).toBe(1_000_000);
  });
});

describe('the monthly gauge leaves the Yearly budget out (owner, 3 Dec 2026)', () => {
  it('takes off no bill of a yearly budget, and no fund’s set-aside', () => {
    const bills = [
      { id: 'electricity|2027-04', billId: 'electricity' },
      { id: 'insurance|2027-04', billId: 'insurance' },
      { id: 'fund|car-tax', billId: 'car-tax' },
    ];
    expect(monthlyBillsToPay(bills, ['insurance']).map((bill) => bill.billId)).toEqual(['electricity']);
  });
});
