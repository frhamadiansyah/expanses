import { describe, expect, it } from 'vitest';
import { capsByNeed, debtsSavingsShareMinor, DEFAULT_SPENDING_GUIDE, essentialSplit, gradeSplit, guideLeft, isValidGuide, needsPlan, notSpentYet, readGuide, takeHomeMinor } from '../src/index';

// Invented month: Rp 31.400.000 in, rent and groceries essential, dining lifestyle, one category never marked.
const needs = { rent: 'essential', groceries: 'essential', dining: 'lifestyle', hobbies: 'lifestyle' } as const;

describe('essentialSplit with events kept apart', () => {
  // Invented month: Rp 20.000.000 in, Rp 9.000.000 essential, Rp 5.000.000 lifestyle, a trip paid this month Rp 4.000.000.
  const spending = [
    { accountId: 'rent', amountBaseMinor: 9_000_000 },
    { accountId: 'dining', amountBaseMinor: 5_000_000 },
  ];

  it('takes the events off the income first and shares the rest between the three', () => {
    const split = essentialSplit({ incomeMinor: 20_000_000, spending, needs, apartMinor: 4_000_000 });
    expect(split.incomeMinor).toBe(20_000_000);
    expect(split.apartMinor).toBe(4_000_000);
    expect(split.baseMinor).toBe(16_000_000);
    expect(split.essentialMinor).toBe(9_000_000);
    expect(split.lifestyleMinor).toBe(5_000_000);
    // The trip's money is not read as left over; nothing was put away.
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(2_000_000);
    expect(split.percents).toEqual({ essential: 56, lifestyle: 31, debtsSavings: 0, notSpent: 13 });
    expect(split.bar!.essential + split.bar!.lifestyle + split.bar!.debtsSavings + split.bar!.notSpent).toBeCloseTo(1);
  });

  it('adds the four shares to exactly 100 of what is left', () => {
    const split = essentialSplit({ incomeMinor: 7_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }, { accountId: 'dining', amountBaseMinor: 1_000_000 }], needs, apartMinor: 1_000_000 });
    const { essential, lifestyle, debtsSavings, notSpent } = split.percents!;
    expect(essential + lifestyle + debtsSavings + notSpent).toBe(100);
    expect(split.percents).toEqual({ essential: 17, lifestyle: 17, debtsSavings: 0, notSpent: 66 });
  });

  it('reads exactly as before with nothing kept apart', () => {
    const before = essentialSplit({ incomeMinor: 20_000_000, spending, needs });
    const none = essentialSplit({ incomeMinor: 20_000_000, spending, needs, apartMinor: 0 });
    expect(none).toEqual(before);
    expect(before.baseMinor).toBe(20_000_000);
    expect(before.debtsSavingsMinor).toBe(0);
    expect(before.notSpentMinor).toBe(6_000_000);
    expect(before.percents).toEqual({ essential: 45, lifestyle: 25, debtsSavings: 0, notSpent: 30 });
  });

  it('counts the trip in what was spent past the income, with nothing not spent', () => {
    const split = essentialSplit({ incomeMinor: 16_000_000, spending, needs, apartMinor: 4_000_000 });
    expect(split.notSpentMinor).toBe(-2_000_000);
    expect(split.overspentMinor).toBe(2_000_000);
    expect(split.percents!.debtsSavings).toBe(0);
    expect(split.percents!.notSpent).toBe(0);
    expect(split.bar!.debtsSavings).toBe(0);
    expect(split.bar!.notSpent).toBe(0);
  });

  it('has no shares when the events took the whole income', () => {
    const split = essentialSplit({ incomeMinor: 4_000_000, spending: [], needs, apartMinor: 4_000_000 });
    expect(split.baseMinor).toBe(0);
    expect(split.percents).toBeNull();
    expect(split.bar).toBeNull();
  });
});

describe('essentialSplit', () => {
  it('splits spending by each category’s mark and keeps the rest as not spent yet', () => {
    const split = essentialSplit({
      incomeMinor: 31_400_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 9_100_000 },
        { accountId: 'groceries', amountBaseMinor: 4_270_000 },
        { accountId: 'dining', amountBaseMinor: 6_830_000 },
      ],
      needs,
    });
    expect(split.essentialMinor).toBe(13_370_000);
    expect(split.lifestyleMinor).toBe(6_830_000);
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(11_200_000);
    expect(split.overspentMinor).toBe(0);
    expect(split.percents).toEqual({ essential: 42, lifestyle: 22, debtsSavings: 0, notSpent: 36 });
    expect(split.bar!.essential + split.bar!.lifestyle + split.bar!.notSpent).toBeCloseTo(1);
  });

  it('counts an unmarked category as essential', () => {
    const split = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'parking', amountBaseMinor: 730_000 }], needs });
    expect(split.essentialMinor).toBe(730_000);
    expect(split.lifestyleMinor).toBe(0);
  });

  it('nets a refund against its own category', () => {
    const split = essentialSplit({
      incomeMinor: 10_000_000,
      spending: [
        { accountId: 'dining', amountBaseMinor: 2_410_000 },
        { accountId: 'hobbies', amountBaseMinor: -390_000 },
      ],
      needs,
    });
    expect(split.lifestyleMinor).toBe(2_020_000);
    expect(split.notSpentMinor).toBe(7_980_000);
  });

  it('rounds the four shares so they add up to exactly 100', () => {
    const split = essentialSplit({
      incomeMinor: 3_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 1_000_000 },
        { accountId: 'dining', amountBaseMinor: 1_000_000 },
      ],
      needs,
    });
    const { essential, lifestyle, debtsSavings, notSpent } = split.percents!;
    expect(essential + lifestyle + debtsSavings + notSpent).toBe(100);
  });

  it('lets not spent go negative, at 0% of the bar', () => {
    const split = essentialSplit({
      incomeMinor: 8_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 6_500_000 },
        { accountId: 'dining', amountBaseMinor: 3_100_000 },
      ],
      needs,
    });
    expect(split.notSpentMinor).toBe(-1_600_000);
    expect(split.overspentMinor).toBe(1_600_000);
    expect(split.percents).toEqual({ essential: 81, lifestyle: 39, debtsSavings: 0, notSpent: 0 });
    expect(split.bar!.debtsSavings).toBe(0);
    expect(split.bar!.notSpent).toBe(0);
    expect(split.bar!.essential + split.bar!.lifestyle).toBeCloseTo(1);
  });

  it('has amounts only when nothing came in', () => {
    const split = essentialSplit({ incomeMinor: 0, spending: [{ accountId: 'rent', amountBaseMinor: 2_000_000 }], needs });
    expect(split.percents).toBeNull();
    expect(split.bar).toBeNull();
    expect(split.essentialMinor).toBe(2_000_000);
    expect(split.notSpentMinor).toBe(-2_000_000);
  });
});

describe('the guide', () => {
  it('is valid only as three whole percents adding up to 100', () => {
    expect(isValidGuide(DEFAULT_SPENDING_GUIDE)).toBe(true);
    expect(isValidGuide({ essential: 60, lifestyle: 25, debtsSavings: 15 })).toBe(true);
    expect(isValidGuide({ essential: 60, lifestyle: 30, debtsSavings: 20 })).toBe(false);
    expect(isValidGuide({ essential: 50.5, lifestyle: 29.5, debtsSavings: 20 })).toBe(false);
    expect(isValidGuide({ essential: 110, lifestyle: -10, debtsSavings: 0 })).toBe(false);
    expect(guideLeft({ essential: 45, lifestyle: 30, debtsSavings: 15 })).toBe(10);
  });

  it('reads anything broken back as 50 / 30 / 20', () => {
    expect(readGuide(null)).toEqual(DEFAULT_SPENDING_GUIDE);
    expect(readGuide({ essential: 70, lifestyle: 70, debtsSavings: 0 })).toEqual(DEFAULT_SPENDING_GUIDE);
    expect(readGuide({ essential: 55, lifestyle: 25, debtsSavings: 20 })).toEqual({ essential: 55, lifestyle: 25, debtsSavings: 20 });
  });

  it('grades what was put away or paid on debts against the guide, with the ratios’ watch band', () => {
    const at = (kept: number) => essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 5_000_000 }], needs, putAwayMinor: kept });
    expect(gradeSplit(at(2_000_000), DEFAULT_SPENDING_GUIDE)).toBe('good');
    expect(gradeSplit(at(1_700_000), DEFAULT_SPENDING_GUIDE)).toBe('watch');
    expect(gradeSplit(at(1_500_000), DEFAULT_SPENDING_GUIDE)).toBe('act');
    expect(gradeSplit(at(1_500_000), { essential: 55, lifestyle: 30, debtsSavings: 15 })).toBe('good');
    // Left unspent is not put away: half the income not spent yet, nothing put away, still Act now.
    expect(gradeSplit(at(0), DEFAULT_SPENDING_GUIDE)).toBe('act');
    // Money of earlier months put away now counts only up to what this month left.
    const over = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 9_000_000 }], needs, putAwayMinor: 5_000_000 });
    expect(debtsSavingsShareMinor(over)).toBe(1_000_000);
    expect(gradeSplit(over, DEFAULT_SPENDING_GUIDE)).toBe('act');
    expect(gradeSplit(essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 10_500_000 }], needs }), DEFAULT_SPENDING_GUIDE)).toBe('act');
    expect(gradeSplit(essentialSplit({ incomeMinor: 0, spending: [], needs }), DEFAULT_SPENDING_GUIDE)).toBe('unknown');
  });
});

describe('the budget box', () => {
  const lines = [
    { id: 'home', capMinor: 9_500_000, children: [{ id: 'rent', capMinor: 9_000_000, children: [] }] },
    { id: 'fun', capMinor: null, children: [{ id: 'dining', capMinor: 3_000_000, children: [] }, { id: 'hobbies', capMinor: 800_000, children: [] }] },
    { id: 'gadgets', capMinor: null, children: [] },
  ];
  const marks = { home: 'essential', rent: 'essential', fun: 'lifestyle', dining: 'lifestyle', hobbies: 'lifestyle' } as const;

  it('adds up only the outermost caps, by their mark', () => {
    expect(capsByNeed(lines, marks)).toEqual({ essentialMinor: 9_500_000, lifestyleMinor: 3_800_000, debtsSavingsMinor: 0, any: true, capped: { essential: true, lifestyle: true, debtsSavings: false } });
    expect(capsByNeed([{ id: 'x', capMinor: null, children: [] }], marks).any).toBe(false);
  });

  it('plans debts & savings as the take-home less both plans, and flags what ran over', () => {
    const split = essentialSplit({
      incomeMinor: 12_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 9_800_000 },
        { accountId: 'dining', amountBaseMinor: 1_100_000 },
      ],
      needs: marks,
      putAwayMinor: 600_000,
    });
    const rows = needsPlan(split, capsByNeed(lines, marks), 16_000_000);
    expect(rows.map((row) => [row.key, row.usedMinor, row.plannedMinor, row.warn])).toEqual([
      ['essential', 9_800_000, 9_500_000, true],
      ['lifestyle', 1_100_000, 3_800_000, false],
      ['debtsSavings', 600_000, 2_700_000, false],
    ]);
    // What came in less the three.
    expect(notSpentYet(split, 16_000_000)).toBe(500_000);
  });

  it('falls back to the income so far when no take-home is planned, and shows amounts only with no caps', () => {
    const split = essentialSplit({ incomeMinor: 5_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 6_000_000 }], needs: marks });
    const planned = needsPlan(split, { essentialMinor: 4_000_000, lifestyleMinor: 0, any: true }, 0);
    expect(planned[2]!.plannedMinor).toBe(1_000_000);
    // Spending past the income is not Debts & savings over its plan (O1): it is Not spent yet below nought.
    expect(planned[2]!.warn).toBe(false);
    expect(notSpentYet(split, 0)).toBe(-1_000_000);
    // A part is over only past its own plan, one rule for all three.
    const saved = essentialSplit({ incomeMinor: 5_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }], needs: marks, putAwayMinor: 1_500_000 });
    expect(needsPlan(saved, { essentialMinor: 4_000_000, lifestyleMinor: 0, any: true }, 0)[2]).toMatchObject({ usedMinor: 1_500_000, plannedMinor: 1_000_000, warn: true, fill: 1 });
    const bare = needsPlan(split, { essentialMinor: 0, lifestyleMinor: 0, any: false }, 0);
    expect(bare.map((row) => row.plannedMinor)).toEqual([null, null, null]);
  });

  it('before any income this month, reads Not spent yet from the planned take-home rather than from nought', () => {
    const split = essentialSplit({ incomeMinor: 0, spending: [{ accountId: 'rent', amountBaseMinor: 1_250_000 }, { accountId: 'dining', amountBaseMinor: 450_000 }], needs: marks, putAwayMinor: 300_000 });
    const rows = needsPlan(split, capsByNeed(lines, marks), 26_500_000);
    // What was put away so far, of 26,5 jt less both caps; not flagged before payday.
    expect(rows[2]).toMatchObject({ usedMinor: 300_000, plannedMinor: 13_200_000, warn: false });
    // 26,5 jt less what Essential, Lifestyle and Debts & savings used so far.
    expect(notSpentYet(split, 26_500_000)).toBe(24_500_000);
    // With no take-home either: no plan, no flag, and no Not spent yet to show.
    expect(needsPlan(split, capsByNeed(lines, marks), 0)[2]).toEqual({ key: 'debtsSavings', usedMinor: 300_000, plannedMinor: null, warn: false, fill: 0 });
    expect(notSpentYet(split, 0)).toBeNull();
    // Once income has come in, the month's own income is read, as before.
    const paid = essentialSplit({ incomeMinor: 5_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_250_000 }], needs: marks });
    expect(notSpentYet(paid, 26_500_000)).toBe(3_750_000);
    expect(notSpentYet(paid, 26_500_000)).toBe(paid.notSpentMinor);
  });

  it('before any take-home (none typed, nothing in), plans no Debts & savings while Essential and Lifestyle keep their caps', () => {
    const split = essentialSplit({ incomeMinor: 0, spending: [{ accountId: 'rent', amountBaseMinor: 2_150_000 }], needs: marks });
    const rows = needsPlan(split, capsByNeed(lines, marks), 0);
    expect(rows.map((row) => [row.key, row.plannedMinor])).toEqual([
      ['essential', 9_500_000],
      ['lifestyle', 3_800_000],
      ['debtsSavings', null],
    ]);
    // A take-home typed (or last month's standing in) plans it again.
    expect(needsPlan(split, capsByNeed(lines, marks), 14_000_000)[2]!.plannedMinor).toBe(700_000);
  });

  it('counts a cap on a Debts & savings category inside that side’s plan, neither adding to nor taking from it', () => {
    const withCover = [...lines, { id: 'cover', capMinor: 1_200_000, children: [] }];
    const both = { ...marks, cover: 'debts_savings' } as const;
    const caps = capsByNeed(withCover, both);
    expect(caps).toEqual({ essentialMinor: 9_500_000, lifestyleMinor: 3_800_000, debtsSavingsMinor: 1_200_000, any: true, capped: { essential: true, lifestyle: true, debtsSavings: true } });
    const split = essentialSplit({
      incomeMinor: 12_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 9_800_000 },
        { accountId: 'cover', amountBaseMinor: 1_150_000 },
      ],
      needs: both,
    });
    const rows = needsPlan(split, caps, 16_000_000);
    expect(rows.map((row) => [row.key, row.usedMinor, row.plannedMinor])).toEqual([
      ['essential', 9_800_000, 9_500_000],
      ['lifestyle', 0, 3_800_000],
      // 16 jt less the essential and lifestyle caps; the premium is what is used here.
      ['debtsSavings', 1_150_000, 2_700_000],
    ]);
  });
});

describe('the third mark', () => {
  it('counts Debts & savings spending in Debts & savings, the rest not spent yet', () => {
    const split = essentialSplit({
      incomeMinor: 20_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 7_000_000 },
        { accountId: 'dining', amountBaseMinor: 3_000_000 },
        { accountId: 'cover', amountBaseMinor: 1_400_000 },
        { accountId: 'zakat', amountBaseMinor: 600_000 },
      ],
      needs: { ...needs, cover: 'debts_savings', zakat: 'debts_savings' },
    });
    expect(split.essentialMinor).toBe(7_000_000);
    expect(split.lifestyleMinor).toBe(3_000_000);
    expect(split.debtsSavingsSpentMinor).toBe(2_000_000);
    expect(split.spendingMinor).toBe(12_000_000);
    expect(split.debtsSavingsMinor).toBe(2_000_000);
    expect(split.notSpentMinor).toBe(8_000_000);
    expect(split.essentialMinor + split.lifestyleMinor + split.debtsSavingsMinor + split.notSpentMinor).toBe(split.incomeMinor);
    expect(split.percents).toEqual({ essential: 35, lifestyle: 15, debtsSavings: 10, notSpent: 40 });
    expect(split.overspentMinor).toBe(0);
  });

  it('says what was spent past the income with Debts & savings spending counted', () => {
    const split = essentialSplit({
      incomeMinor: 5_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 4_000_000 },
        { accountId: 'cover', amountBaseMinor: 1_300_000 },
      ],
      needs: { ...needs, cover: 'debts_savings' },
    });
    expect(split.debtsSavingsMinor).toBe(1_300_000);
    expect(split.notSpentMinor).toBe(-300_000);
    expect(split.overspentMinor).toBe(300_000);
    // Its share is at most what Essential left of the income.
    expect(split.percents).toEqual({ essential: 80, lifestyle: 0, debtsSavings: 20, notSpent: 0 });
    // The bar is what went out: the premium's Rp 1,3 jt on the Debts & savings part.
    expect(split.bar!.essential).toBeCloseTo(4_000_000 / 5_300_000);
    expect(split.bar!.debtsSavings).toBeCloseTo(1_300_000 / 5_300_000);
  });

  it('keeps the bar on the income, what is not spent yet a part of its own', () => {
    const split = essentialSplit({
      incomeMinor: 10_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 6_000_000 },
        { accountId: 'cover', amountBaseMinor: 1_000_000 },
      ],
      needs: { ...needs, cover: 'debts_savings' },
    });
    expect(split.bar).toEqual({ essential: 0.6, lifestyle: 0, debtsSavings: 0.1, notSpent: 0.3 });
  });

  it('plans neither Essential nor Lifestyle at nought when only Debts & savings categories have caps', () => {
    const split = essentialSplit({
      incomeMinor: 12_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 7_000_000 },
        { accountId: 'dining', amountBaseMinor: 1_500_000 },
        { accountId: 'cover', amountBaseMinor: 900_000 },
      ],
      needs: { ...needs, cover: 'debts_savings' },
    });
    const caps = capsByNeed([{ id: 'cover', capMinor: 1_000_000, children: [] }], { ...needs, cover: 'debts_savings' });
    const rows = needsPlan(split, caps, 0);
    expect(rows.map((row) => [row.key, row.plannedMinor, row.warn])).toEqual([
      ['essential', null, false],
      ['lifestyle', null, false],
      ['debtsSavings', 12_000_000, false],
    ]);
    // Caps on lifestyle only: Essential is unplanned too, rather than planned at nought and flagged.
    const lifestyleOnly = needsPlan(split, capsByNeed([{ id: 'dining', capMinor: 2_000_000, children: [] }], needs), 0);
    expect(lifestyleOnly.map((row) => [row.key, row.plannedMinor, row.warn])).toEqual([
      ['essential', null, false],
      ['lifestyle', 2_000_000, false],
      ['debtsSavings', 10_000_000, false],
    ]);
  });
});

describe('Saved so far (owner, 1 Dec 2026, D1)', () => {
  // The mockup's invented month: Rp 15.000.000 take-home, Essential 1.750.000, Lifestyle 280.000, Rp 1.000.000 moved
  // into a savings account, a Rp 500.000 loan instalment in a category marked Debts & savings.
  const marks = { rent: 'essential', dining: 'lifestyle', loan: 'debts_savings' } as const;
  const month = (putAwayMinor?: number) =>
    essentialSplit({
      incomeMinor: 15_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 1_750_000 },
        { accountId: 'dining', amountBaseMinor: 280_000 },
        { accountId: 'loan', amountBaseMinor: 500_000 },
      ],
      needs: marks,
      putAwayMinor,
    });

  it('counts what was put away and the debt paid, the rest not spent yet', () => {
    const split = month(1_000_000);
    expect(split.putAwayMinor).toBe(1_000_000);
    expect(split.debtsSavingsMinor).toBe(1_500_000);
    expect(split.notSpentMinor).toBe(11_470_000);
    expect(split.percents).toEqual({ essential: 12, lifestyle: 2, debtsSavings: 10, notSpent: 76 });
    expect(split.essentialMinor + split.lifestyleMinor + split.debtsSavingsMinor + split.notSpentMinor).toBe(split.incomeMinor);
    expect(split.bar!.notSpent).toBeCloseTo(11_470_000 / 15_000_000);
    expect(gradeSplit(split, DEFAULT_SPENDING_GUIDE)).toBe('act');
  });

  it('reads the Budget box as the mockup: 1.500.000 of 6.500.000, and 11.470.000 not spent yet', () => {
    const split = month(1_000_000);
    const caps = capsByNeed(
      [
        { id: 'rent', capMinor: 6_800_000, children: [] },
        { id: 'dining', capMinor: 1_700_000, children: [] },
      ],
      marks,
    );
    expect(needsPlan(split, caps, 15_000_000)[2]).toMatchObject({ usedMinor: 1_500_000, plannedMinor: 6_500_000, warn: false });
    expect(notSpentYet(split, 15_000_000)).toBe(11_470_000);
  });

  it('with nothing put away and no Debts & savings spending, Debts & savings is 0 and the rest is not spent yet', () => {
    const split = essentialSplit({ incomeMinor: 15_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_750_000 }, { accountId: 'dining', amountBaseMinor: 280_000 }], needs: marks });
    expect(split.debtsSavingsMinor).toBe(0);
    expect(split.notSpentMinor).toBe(12_970_000);
    expect(split.percents!.debtsSavings).toBe(0);
    expect(split.percents!.notSpent).toBe(86);
  });

  it('reads put away from earlier months whole, with no share past what this month left', () => {
    const split = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 8_000_000 }], needs: marks, putAwayMinor: 3_000_000 });
    expect(split.debtsSavingsMinor).toBe(3_000_000);
    expect(split.notSpentMinor).toBe(-1_000_000);
    expect(split.overspentMinor).toBe(0);
    expect(split.percents).toEqual({ essential: 80, lifestyle: 0, debtsSavings: 20, notSpent: 0 });
  });
});

describe('take-home and a plan below nought (re-review, 1 Dec 2026)', () => {
  it('counts each income category at nought at least: a realized loss is not negative pay', () => {
    expect(takeHomeMinor([10_000_000, -500_000, 1_700_000])).toBe(11_700_000);
    expect(takeHomeMinor([])).toBe(0);
  });

  it('reads a Debts & savings plan below nought as a limit of nought', () => {
    const marks = { rent: 'essential', dining: 'lifestyle' } as const;
    const caps = capsByNeed([{ id: 'rent', capMinor: 8_000_000, children: [] }, { id: 'dining', capMinor: 3_000_000, children: [] }], marks);
    const idle = essentialSplit({ incomeMinor: 10_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 1_000_000 }], needs: marks });
    expect(needsPlan(idle, caps, 10_000_000)[2]).toMatchObject({ plannedMinor: -1_000_000, warn: false, fill: 0 });
    const saved = essentialSplit({ incomeMinor: 10_000_000, spending: [], needs: marks, putAwayMinor: 1 });
    expect(needsPlan(saved, caps, 10_000_000)[2]).toMatchObject({ warn: true, fill: 1 });
  });
});
