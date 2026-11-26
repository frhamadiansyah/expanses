import { describe, expect, it } from 'vitest';
import {
  automaticPot,
  billsThisPeriod,
  countsAgainstPot,
  isPaydayPotSource,
  isSideIncome,
  lastPayPeriodOf,
  paydayIn,
  type PaydayRow,
  type PaydaySettings,
  payPeriodOf,
  type PeriodBill,
  potSettingsOf,
  stripColumns,
  untilPayday,
  weeklyDueDatesBetween,
  withAddition,
} from '../src/index';

/* Until payday (owner, 26 Nov 2026). Invented figures throughout. */

const SETTINGS: PaydaySettings = { day: 25, weekend: 'before', potMinor: 3_000_000, potSource: 'manual', leaveOutBills: true, leaveOutEvents: true };

const spend = (id: string, on: string, spentMinor: number, more: Partial<PaydayRow> = {}): PaydayRow => ({ id, on, spentMinor, earnedMinor: 0, ...more });
const income = (id: string, on: string, earnedMinor: number, more: Partial<PaydayRow> = {}): PaydayRow => ({ id, on, spentMinor: 0, earnedMinor, ...more });

describe('the payday of a month', () => {
  it('is the day asked for on a weekday', () => {
    // 25 Nov 2026 is a Wednesday.
    expect(paydayIn(2026, 11, 25, 'before')).toBe('2026-11-25');
  });

  it('on a weekend moves to the Friday before, the Monday after, or stays', () => {
    // 25 Oct 2026 is a Sunday; 24 Oct a Saturday.
    expect(paydayIn(2026, 10, 25, 'before')).toBe('2026-10-23');
    expect(paydayIn(2026, 10, 25, 'after')).toBe('2026-10-26');
    expect(paydayIn(2026, 10, 25, 'same')).toBe('2026-10-25');
    expect(paydayIn(2026, 10, 24, 'before')).toBe('2026-10-23');
    expect(paydayIn(2026, 10, 24, 'after')).toBe('2026-10-26');
  });

  it('31 in a 30-day month is its last day, and in February the 28th or 29th', () => {
    // 30 Sep 2026 is a Wednesday; 28 Feb 2027 a Sunday; 29 Feb 2028 a Tuesday.
    expect(paydayIn(2026, 9, 31, 'same')).toBe('2026-09-30');
    expect(paydayIn(2027, 2, 31, 'same')).toBe('2027-02-28');
    expect(paydayIn(2027, 2, 31, 'before')).toBe('2027-02-26');
    expect(paydayIn(2028, 2, 30, 'before')).toBe('2028-02-29');
  });

  it('may move into the next month or the month before', () => {
    // 31 Jan 2027 is a Sunday: the Monday after is 1 Feb. 1 Nov 2026 is a Sunday: the Friday before is 30 Oct.
    expect(paydayIn(2027, 1, 31, 'after')).toBe('2027-02-01');
    expect(paydayIn(2026, 11, 1, 'before')).toBe('2026-10-30');
  });
});

describe('the pay period', () => {
  it('runs from this period’s payday to the day before the next', () => {
    const period = payPeriodOf('2026-12-14', 25, 'before');
    expect([period.from, period.to, period.next]).toEqual(['2026-11-25', '2026-12-24', '2026-12-25']);
    expect(period.days).toHaveLength(30);
  });

  it('starts on payday itself', () => {
    expect(payPeriodOf('2026-11-25', 25, 'before').from).toBe('2026-11-25');
    expect(payPeriodOf('2026-11-24', 25, 'before').from).toBe('2026-10-23');
  });

  it('a payday moved to the Friday before starts the period that day', () => {
    // 25 Oct 2026 is a Sunday, paid on Friday 23 Oct.
    expect(payPeriodOf('2026-10-23', 25, 'before')).toMatchObject({ from: '2026-10-23', to: '2026-11-24' });
    expect(payPeriodOf('2026-10-22', 25, 'before')).toMatchObject({ from: '2026-09-25', to: '2026-10-22' });
    expect(payPeriodOf('2026-10-24', 25, 'after')).toMatchObject({ from: '2026-09-25', to: '2026-10-25', next: '2026-10-26' });
  });

  it('is 28, 30 or 31 days long with the months under it', () => {
    // Payday the 1st, weekends kept: February 2027 has 28 days, April 30, May 31.
    expect(payPeriodOf('2027-02-10', 1, 'same').days).toHaveLength(28);
    expect(payPeriodOf('2027-04-10', 1, 'same').days).toHaveLength(30);
    expect(payPeriodOf('2027-05-10', 1, 'same').days).toHaveLength(31);
  });

  it('payday 31 in a 30-day month ends the period on the 29th', () => {
    // Payday 31st, weekends kept: September 2026 pays on the 30th.
    expect(payPeriodOf('2026-09-15', 31, 'same')).toMatchObject({ from: '2026-08-31', to: '2026-09-29', next: '2026-09-30' });
    expect(payPeriodOf('2026-09-30', 31, 'same')).toMatchObject({ from: '2026-09-30', to: '2026-10-30' });
  });

  it('a payday on the 1st moved back into the month before is found from either side', () => {
    // 1 Nov 2026 is a Sunday, paid Friday 30 Oct.
    expect(payPeriodOf('2026-10-31', 1, 'before')).toMatchObject({ from: '2026-10-30', to: '2026-11-30' });
    expect(payPeriodOf('2026-10-29', 1, 'before')).toMatchObject({ from: '2026-10-01', to: '2026-10-29' });
  });
});

describe('what counts against the pot', () => {
  it('leaves out bills and trips while their switches are on', () => {
    const bill = spend('b', '2026-12-01', 500_000, { bill: true });
    const trip = spend('t', '2026-12-01', 200_000, { event: true });
    expect(countsAgainstPot(bill, SETTINGS)).toBe(false);
    expect(countsAgainstPot(trip, SETTINGS)).toBe(false);
    expect(countsAgainstPot(bill, { ...SETTINGS, leaveOutBills: false })).toBe(true);
    expect(countsAgainstPot(trip, { ...SETTINGS, leaveOutEvents: false })).toBe(true);
    expect(countsAgainstPot(income('i', '2026-12-01', 100_000), SETTINGS)).toBe(false);
  });

  it('side income is income other than the salary', () => {
    expect(isSideIncome(income('s', '2026-11-25', 9_000_000, { salary: true }))).toBe(false);
    expect(isSideIncome(income('f', '2026-12-03', 750_000))).toBe(true);
    expect(isSideIncome(spend('x', '2026-12-03', 10_000))).toBe(false);
  });
});

describe('left, the day’s amount and the day colours', () => {
  // Period 25 Nov – 24 Dec 2026 (30 days); today 27 Nov, day 3.
  const today = '2026-11-27';
  const rows = [
    spend('a', '2026-11-25', 60_000),
    spend('b', '2026-11-26', 250_000),
    spend('c', '2026-11-27', 40_000),
    spend('bill', '2026-11-26', 900_000, { bill: true }),
    spend('trip', '2026-11-26', 300_000, { event: true }),
    // Outside the period, and after today: neither counts.
    spend('old', '2026-11-24', 999_000),
    spend('later', '2026-11-30', 70_000),
    income('salary', '2026-11-25', 9_000_000, { salary: true }),
  ];

  it('left is the pot less what was spent so far, today included', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows, added: [] });
    expect(read.daysLeft).toBe(28);
    expect(read.spentMinor).toBe(350_000);
    expect(read.leftMinor).toBe(2_650_000);
    expect(read.counted.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('the day’s amount is what was left at the start of today over the days left, today included, and keeps all day', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows, added: [] });
    // 3.000.000 − 60.000 − 250.000 = 2.690.000 left at the start of the 27th, over 28 days.
    expect(read.dailyMinor).toBe(Math.floor(2_690_000 / 28));
    const later = untilPayday({ today, settings: SETTINGS, rows: [...rows, spend('d', today, 500_000)], added: [] });
    expect(later.dailyMinor).toBe(read.dailyMinor);
  });

  it('a past day is green under its own share and red over it; days to come are grey; today is marked', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows, added: [] });
    // 25 Nov: share 3.000.000 / 30 = 100.000, spent 60.000. 26 Nov: share 2.940.000 / 29 = 101.379, spent 250.000.
    expect(read.days[0]).toMatchObject({ on: '2026-11-25', allowanceMinor: 100_000, spentMinor: 60_000, state: 'under', today: false });
    expect(read.days[1]).toMatchObject({ on: '2026-11-26', allowanceMinor: 101_379, spentMinor: 250_000, state: 'over' });
    expect(read.days[2]).toMatchObject({ on: today, state: 'under', today: true });
    expect(read.days.slice(3).every((day) => day.state === 'ahead')).toBe(true);
    expect(read.days).toHaveLength(30);
  });

  it('a day with nothing spent is under', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows: [], added: [] });
    expect(read.days.slice(0, 3).map((day) => day.state)).toEqual(['under', 'under', 'under']);
    expect(read.leftMinor).toBe(3_000_000);
  });

  it('bills and trips count once their switches are off', () => {
    const read = untilPayday({ today, settings: { ...SETTINGS, leaveOutBills: false, leaveOutEvents: false }, rows, added: [] });
    expect(read.spentMinor).toBe(350_000 + 900_000 + 300_000);
  });

  it('over the pot, left goes below nothing and the day’s amount is nothing', () => {
    const read = untilPayday({ today, settings: { ...SETTINGS, potMinor: 200_000 }, rows, added: [] });
    expect(read.leftMinor).toBe(-150_000);
    expect(read.dailyMinor).toBe(0);
  });
});

describe('side income and Add to the pot', () => {
  const today = '2026-12-14';
  const rows = [spend('a', '2026-11-26', 1_200_000), income('free', '2026-12-03', 600_000), income('gift', '2026-12-14', 100_000), income('pay', '2026-11-25', 9_000_000, { salary: true })];

  it('side income is kept apart until added', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows, added: [] });
    expect(read.sideIncome.map((row) => [row.id, row.added])).toEqual([
      ['free', false],
      ['gift', false],
    ]);
    expect(read.potMinor).toBe(3_000_000);
    expect(read.leftMinor).toBe(1_800_000);
  });

  it('added, it raises the pot, what is left and the day’s amount', () => {
    const before = untilPayday({ today, settings: SETTINGS, rows, added: [] });
    const after = untilPayday({ today, settings: SETTINGS, rows, added: [{ id: 'free', on: '2026-12-03' }] });
    expect(after.addedMinor).toBe(600_000);
    expect(after.potMinor).toBe(3_600_000);
    expect(after.leftMinor).toBe(2_400_000);
    // 11 days left, today included: 14 – 24 Dec.
    expect(after.daysLeft).toBe(11);
    expect(before.dailyMinor).toBe(Math.floor(1_800_000 / 11));
    expect(after.dailyMinor).toBe(Math.floor(2_400_000 / 11));
  });

  it('one that came in today raises today’s amount at once', () => {
    const after = untilPayday({ today, settings: SETTINGS, rows, added: [{ id: 'gift', on: today }] });
    expect(after.dailyMinor).toBe(Math.floor(1_900_000 / 11));
  });

  it('an addition from another period adds nothing to this one', () => {
    const read = untilPayday({ today, settings: SETTINGS, rows: [...rows, income('nov', '2026-11-20', 500_000)], added: [{ id: 'nov', on: '2026-11-20' }] });
    expect(read.addedMinor).toBe(0);
  });

  it('adding and taking out keep only this period’s additions', () => {
    const start = [{ id: 'old', on: '2026-11-10' }];
    const added = withAddition(start, '2026-11-25', { id: 'free', on: '2026-12-03', add: true });
    expect(added).toEqual([{ id: 'free', on: '2026-12-03' }]);
    expect(withAddition(added, '2026-11-25', { id: 'free', on: '2026-12-03', add: true })).toEqual([{ id: 'free', on: '2026-12-03' }]);
    expect(withAddition(added, '2026-11-25', { id: 'free', on: '2026-12-03', add: false })).toEqual([]);
  });
});

describe('the day strip', () => {
  it('lays the days in three rows', () => {
    expect([stripColumns(28), stripColumns(29), stripColumns(30), stripColumns(31)]).toEqual([10, 10, 10, 11]);
  });
});

describe('the last pay period', () => {
  it('is the period before the one today is in', () => {
    expect(lastPayPeriodOf('2026-12-14', 25, 'before')).toMatchObject({ from: '2026-10-23', to: '2026-11-24' });
    expect(lastPayPeriodOf('2026-11-25', 25, 'before')).toMatchObject({ from: '2026-10-23', to: '2026-11-24' });
  });

  it('holds one payday where its calendar month holds two', () => {
    // Paid on the 1st, the Friday before a weekend: 1 Oct 2026 is a Thursday, 1 Nov a Sunday (paid Friday 30 Oct), so
    // October holds two paydays and November none.
    expect([paydayIn(2026, 10, 1, 'before'), paydayIn(2026, 11, 1, 'before'), paydayIn(2026, 12, 1, 'before')]).toEqual(['2026-10-01', '2026-10-30', '2026-12-01']);
    const salaries = ['2026-10-01', '2026-10-30', '2026-12-01'];
    // From 15 Nov the last period is 1–29 Oct: the first salary only, where October as a month holds both.
    const last = lastPayPeriodOf('2026-11-15', 1, 'before');
    expect([last.from, last.to]).toEqual(['2026-10-01', '2026-10-29']);
    expect(salaries.filter((on) => on >= last.from && on <= last.to)).toEqual(['2026-10-01']);
    expect(salaries.filter((on) => on.startsWith('2026-10'))).toHaveLength(2);
  });

  it('holds one payday where its calendar month holds none', () => {
    const salaries = ['2026-10-01', '2026-10-30', '2026-12-01'];
    // From 10 Dec the last period is 30 Oct – 30 Nov: the salary paid early for November, where November as a month holds none.
    const last = lastPayPeriodOf('2026-12-10', 1, 'before');
    expect([last.from, last.to]).toEqual(['2026-10-30', '2026-11-30']);
    expect(salaries.filter((on) => on >= last.from && on <= last.to)).toEqual(['2026-10-30']);
    expect(salaries.filter((on) => on.startsWith('2026-11'))).toHaveLength(0);
  });
});

describe('an automatic pot', () => {
  const period = payPeriodOf('2026-12-01', 25, 'before'); // 25 Nov – 24 Dec

  it('is the take-home less debt payments, goals and the bills due this period', () => {
    const bills: PeriodBill[] = [
      { id: 'net', name: 'Internet', dueOn: '2026-12-05', minor: 350_000 },
      { id: 'rent', name: 'Rent', dueOn: '2026-12-25', minor: 2_000_000 }, // the next period's
      { id: 'water', name: 'Water', dueOn: '2026-11-20', minor: 90_000 }, // the last period's
      { id: 'gym', name: 'Gym', dueOn: '2026-12-10', minor: 250_000, settled: 'skipped' },
      { id: 'phone', name: 'Phone', dueOn: '2026-11-25', minor: 120_000 },
    ];
    const due = billsThisPeriod(bills, period);
    expect(due.bills.map((bill) => bill.id)).toEqual(['phone', 'net']);
    expect(due.minor).toBe(470_000);
    expect(automaticPot({ takeHomeMinor: 9_000_000, debtMinor: 1_500_000, goalsMinor: 1_000_000, billsMinor: due.minor })).toBe(6_030_000);
  });

  it('counts a bill by weeks once for each top-up due in the period', () => {
    // A token every 2 weeks, last topped up 21 Nov: due 5 and 19 Dec inside 25 Nov – 24 Dec.
    const dates = weeklyDueDatesBetween({ startOn: '2026-10-10', everyWeeks: 2, paidOn: ['2026-11-07', '2026-11-21'] }, period.from, period.to);
    expect(dates).toEqual(['2026-12-05', '2026-12-19']);
    const bills = dates.map((dueOn) => ({ id: 'token', name: 'Electricity token', dueOn, minor: 200_000 }));
    expect(billsThisPeriod(bills, period).minor).toBe(400_000);
  });

  it('may come out below nothing, and is not held at nought', () => {
    expect(automaticPot({ takeHomeMinor: 2_000_000, debtMinor: 1_800_000, goalsMinor: 500_000, billsMinor: 300_000 })).toBe(-600_000);
    const settings = potSettingsOf({ ...SETTINGS, potSource: 'automatic' }, -600_000);
    const read = untilPayday({ today: '2026-12-01', settings, rows: [spend('a', '2026-11-28', 50_000)], added: [] });
    expect(read.leftMinor).toBe(-650_000);
    expect(read.dailyMinor).toBe(0);
  });

  it('leaves bills out of what is taken from it, and is the kept pot when Manual', () => {
    const automatic = potSettingsOf({ ...SETTINGS, potSource: 'automatic', leaveOutBills: false }, 4_000_000);
    expect(automatic).toMatchObject({ potMinor: 4_000_000, leaveOutBills: true });
    expect(potSettingsOf({ ...SETTINGS, leaveOutBills: false }, 4_000_000)).toMatchObject({ potMinor: 3_000_000, leaveOutBills: false });
    expect(potSettingsOf({ ...SETTINGS, potSource: 'automatic' }, null).potMinor).toBe(0);
  });

  it('reads Manual and Automatic only', () => {
    expect(isPaydayPotSource('manual')).toBe(true);
    expect(isPaydayPotSource('automatic')).toBe(true);
    expect(isPaydayPotSource('typed')).toBe(false);
  });
});
