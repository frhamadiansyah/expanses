import { capsByNeed, DEFAULT_SPENDING_GUIDE, essentialSplit, needsPlan, notSpentYet } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { draftOf, guideText, NOT_SPENT_COLOUR, needsBoxRows, notSpentName, readDraft, signedMoney, splitCard, splitView } from './split-view';

// Invented month: Rp 24.800.000 in.
const needs = { rent: 'essential', dining: 'lifestyle' } as const;
const month = (income: number, rent: number, dining: number, putAwayMinor = 0) =>
  essentialSplit({
    incomeMinor: income,
    spending: [
      { accountId: 'rent', amountBaseMinor: rent },
      { accountId: 'dining', amountBaseMinor: dining },
    ],
    needs,
    putAwayMinor,
  });

describe('Cashflow Income page 2', () => {
  it('lists the three parts and what is not spent yet with their shares, Essential and Lifestyle filtering the list', () => {
    const view = splitView(month(24_800_000, 12_900_000, 7_440_000, 2_480_000), DEFAULT_SPENDING_GUIDE);
    expect(view.rows.map((row) => [row.label, row.percent, row.amountMinor, row.filters])).toEqual([
      ['Essential', '52%', 12_900_000, true],
      ['Lifestyle', '30%', 7_440_000, true],
      ['Debts & savings', '10%', 2_480_000, false],
      ['Not spent yet', '8%', 1_980_000, false],
    ]);
    // Grey, on the row and at the bar's end.
    expect(view.rows[3]!.colour).toBe(NOT_SPENT_COLOUR);
    expect(view.bar!.map((part) => part.key)).toEqual(['essential', 'lifestyle', 'debtsSavings', 'notSpent']);
    expect(view.bar![3]!.colour).toBe(NOT_SPENT_COLOUR);
    expect(view.zones.map((zone) => [zone.key, zone.width])).toEqual([
      ['essential', 50],
      ['lifestyle', 30],
      ['debtsSavings', 20],
    ]);
    expect(view.guide).toBe('50 / 30 / 20');
    expect(view.apart).toBeNull();
    expect(view.overspentMinor).toBe(0);
  });

  it('sizes the zones behind the bar by a changed guide', () => {
    expect(splitView(month(1_000_000, 0, 0), { essential: 60, lifestyle: 25, debtsSavings: 15 }).zones.map((zone) => zone.width)).toEqual([60, 25, 15]);
  });

  it('draws each zone as a pale mix of its part’s colour into the card', () => {
    expect(splitView(month(1_000_000, 0, 0), DEFAULT_SPENDING_GUIDE).zones[0]!.colour).toBe('color-mix(in srgb, var(--chart-essential) 18%, var(--ph-surface))');
  });

  it('names one event on its own row, leading to it, and its shares stay off the bar', () => {
    // Invented: Rp 20.000.000 in, a Bali trip of Rp 4.000.000 taken off first; the three share Rp 16.000.000.
    const split = essentialSplit({ incomeMinor: 20_000_000, spending: [{ accountId: 'rent', amountBaseMinor: 9_000_000 }, { accountId: 'dining', amountBaseMinor: 5_000_000 }], needs, apartMinor: 4_000_000 });
    const view = splitView(split, DEFAULT_SPENDING_GUIDE, [{ eventId: 'ev-1', name: 'Bali trip', amountMinor: 4_000_000 }]);
    expect(view.incomeMinor).toBe(20_000_000);
    expect(view.apart).toEqual({ kind: 'event', eventId: 'ev-1', label: 'Bali trip', amountMinor: 4_000_000 });
    expect(view.rows.map((row) => row.percent)).toEqual(['56%', '31%', '0%', '13%']);
    expect(view.bar!.map((part) => part.key)).toEqual(['essential', 'lifestyle', 'debtsSavings', 'notSpent']);
    expect(view.bar!.reduce((sum, part) => sum + part.width, 0)).toBeCloseTo(100);
  });

  it('gathers two or more events into one row with their total, leading to the events list', () => {
    const split = essentialSplit({ incomeMinor: 20_000_000, spending: [], needs, apartMinor: 5_250_000 });
    const view = splitView(split, DEFAULT_SPENDING_GUIDE, [
      { eventId: 'ev-1', name: 'Bali trip', amountMinor: 4_000_000 },
      { eventId: 'ev-2', name: 'Wedding', amountMinor: 1_250_000 },
    ]);
    expect(view.apart).toEqual({ kind: 'events', label: '2 events', amountMinor: 5_250_000 });
  });

  it('draws no event row when no event spent in the period, and names an event it cannot read plainly', () => {
    expect(splitView(month(1_000_000, 0, 0), DEFAULT_SPENDING_GUIDE, []).apart).toBeNull();
    const withEvent = essentialSplit({ incomeMinor: 1_000_000, spending: [], needs, apartMinor: 10_000 });
    expect(splitView(withEvent, DEFAULT_SPENDING_GUIDE, [{ eventId: 'ev-9', name: null, amountMinor: 10_000 }]).apart).toMatchObject({ kind: 'event', label: 'Event' });
  });

  it('with more spent than came in: the overspend named, Debts & savings at 0%, Not spent yet below nought with no share', () => {
    const view = splitView(month(9_000_000, 7_100_000, 2_650_000), DEFAULT_SPENDING_GUIDE);
    const kept = view.rows[2]!;
    expect(kept.amountMinor).toBe(0);
    expect(kept.percent).toBe('0%');
    expect(view.rows.map((row) => row.key)).toEqual(['essential', 'lifestyle', 'debtsSavings', 'notSpent']);
    expect(view.rows[3]).toMatchObject({ amountMinor: -750_000, percent: null });
    expect(view.bar!.find((part) => part.key === 'debtsSavings')!.width).toBe(0);
    expect(view.bar!.find((part) => part.key === 'notSpent')!.width).toBe(0);
    expect(view.overspentMinor).toBe(750_000);
  });

  it('shows Not spent yet below nought as its own row, a real minus, matching the Budget box (owner review, 1 Dec 2026)', () => {
    // 10.000.000 in, 9.000.000 essential, 3.000.000 put away from earlier money: 2.000.000 below nought.
    const split = month(10_000_000, 9_000_000, 0, 3_000_000);
    const view = splitView(split, DEFAULT_SPENDING_GUIDE);
    const row = view.rows.find((each) => each.key === 'notSpent')!;
    expect(row.amountMinor).toBe(-2_000_000);
    expect(row.amountMinor).toBe(notSpentYet(split, 0));
    expect(row.percent).toBeNull();
    // Nothing at all left: no row.
    expect(splitView(month(10_000_000, 10_000_000, 0), DEFAULT_SPENDING_GUIDE).rows.map((each) => each.key)).not.toContain('notSpent');
  });

  it('names a minus that only putting money away made "From earlier months", in grey, with no share (owner, 7 Dec 2026)', () => {
    // The mockup's month: 20.000.000 in, Essential 10.000.000, Lifestyle 4.000.000, 9.000.000 put away — 3.000.000 of it earlier money.
    const view = splitView(month(20_000_000, 10_000_000, 4_000_000, 9_000_000), DEFAULT_SPENDING_GUIDE, [], 'Not spent yet');
    expect(view.rows.map((row) => [row.label, row.percent, row.amountMinor])).toEqual([
      ['Essential', '50%', 10_000_000],
      ['Lifestyle', '20%', 4_000_000],
      ['Debts & savings', '30%', 9_000_000],
      ['From earlier months', null, -3_000_000],
    ]);
    expect(view.rows[3]).toMatchObject({ muted: true, colour: NOT_SPENT_COLOUR });
    expect(view.overspentMinor).toBe(0);
    // Spent past the pay (Essential + Lifestyle over it): today's name, put away or not.
    for (const putAway of [0, 2_000_000]) {
      const over = splitView(month(9_000_000, 7_100_000, 2_650_000, putAway), DEFAULT_SPENDING_GUIDE, [], 'Not spent');
      expect(over.rows[3]).toMatchObject({ label: 'Not spent', percent: null });
      expect(over.rows[3]!.muted).toBeUndefined();
    }
    // Something left: today's name and share.
    expect(splitView(month(20_000_000, 10_000_000, 4_000_000, 3_000_000), DEFAULT_SPENDING_GUIDE).rows[3]).toMatchObject({ label: 'Not spent yet', percent: '15%' });
  });

  it('never names real overspending "From earlier months", when cashback under a Debts & savings mark nets the spending inside the pay', () => {
    // Invented month: 8.000.000 in, Essential 6.300.000 + Lifestyle 2.150.000 spent past it, 700.000 cashback back on the
    // card (Debts & savings, below nought), 400.000 put away. The net spending fits (7.750.000), nothing reads overspent.
    const split = essentialSplit({
      incomeMinor: 8_000_000,
      spending: [
        { accountId: 'rent', amountBaseMinor: 6_300_000 },
        { accountId: 'dining', amountBaseMinor: 2_150_000 },
        { accountId: 'cashback', amountBaseMinor: -700_000 },
      ],
      needs: { ...needs, cashback: 'debts_savings' },
      putAwayMinor: 400_000,
    });
    expect(split.overspentMinor).toBe(0);
    const row = splitView(split, DEFAULT_SPENDING_GUIDE, [], 'Not spent').rows.find((each) => each.key === 'notSpent')!;
    expect(row).toMatchObject({ label: 'Not spent', amountMinor: -850_000, percent: null });
    expect(row.muted).toBeUndefined();
  });

  it('names the fourth row by the period: Not spent yet while it runs, Not spent once it has ended', () => {
    expect(notSpentName({ from: '2026-12-01', to: '2026-12-31' }, '2026-12-04')).toBe('Not spent yet');
    expect(notSpentName({ from: '2026-11-01', to: '2026-11-30' }, '2026-12-04')).toBe('Not spent');
    expect(splitView(month(1_000_000, 0, 0), DEFAULT_SPENDING_GUIDE, [], 'Not spent').rows[3]!.label).toBe('Not spent');
  });

  it('shows amounts only, with no bar, when nothing came in', () => {
    const view = splitView(month(0, 1_200_000, 0), DEFAULT_SPENDING_GUIDE);
    expect(view.bar).toBeNull();
    expect(view.rows.every((row) => row.percent === null)).toBe(true);
  });
});

describe('the Financial health card', () => {
  it('reads three shares, the guide, and on track once what was put away reaches it', () => {
    const card = splitCard(month(20_000_000, 11_000_000, 5_000_000, 4_000_000), DEFAULT_SPENDING_GUIDE);
    expect(card.value).toBe('55 · 25 · 20');
    expect(card.benchmark).toBe('50 · 30 · 20');
    expect(card.statusLabel).toBe('On track');
  });

  it('grades on what was put away, not on what was left: the mockup month is Act now, its not spent yet grey on the bar', () => {
    // 15.000.000 take-home; Essential 1.750.000, Lifestyle 280.000; 1.500.000 put away or paid.
    const card = splitCard(month(15_000_000, 1_750_000, 280_000, 1_500_000), DEFAULT_SPENDING_GUIDE);
    expect(card.value).toBe('12 · 2 · 10');
    expect(card.statusLabel).toBe('Act now');
    expect(card.bar!.map((part) => [part.key, Math.round(part.width)])).toEqual([
      ['essential', 12],
      ['lifestyle', 2],
      ['debtsSavings', 10],
      ['notSpent', 76],
    ]);
    expect(card.explanation).not.toMatch(/\byou(r)?\b/i);
  });

  it('follows a changed guide for its grade and its guide line', () => {
    const split = month(20_000_000, 12_000_000, 5_000_000, 3_000_000);
    expect(splitCard(split, DEFAULT_SPENDING_GUIDE).statusLabel).toBe('Act now');
    const card = splitCard(split, { essential: 60, lifestyle: 25, debtsSavings: 15 });
    expect(card.statusLabel).toBe('On track');
    expect(card.benchmark).toBe('60 · 25 · 15');
  });

  it('says there is not enough data with no income or while it is read', () => {
    expect(splitCard(undefined, DEFAULT_SPENDING_GUIDE)).toMatchObject({ value: '—', statusLabel: 'Not enough data' });
    expect(splitCard(month(0, 500_000, 0), DEFAULT_SPENDING_GUIDE)).toMatchObject({ value: '—', statusLabel: 'Not enough data' });
  });
});

describe('the Budget box', () => {
  it('reads used of planned, warn colour past the plan', () => {
    const lines = [
      { id: 'rent', capMinor: 12_000_000, children: [] },
      { id: 'dining', capMinor: 8_000_000, children: [] },
    ];
    const rows = needsBoxRows(needsPlan(month(22_000_000, 12_900_000, 6_000_000, 1_000_000), capsByNeed(lines, needs), 25_000_000));
    expect(rows.map((row) => [row.label, row.usedMinor, row.plannedMinor, row.warn])).toEqual([
      ['Essential', 12_900_000, 12_000_000, true],
      ['Lifestyle', 6_000_000, 8_000_000, false],
      ['Debts & savings', 1_000_000, 5_000_000, false],
    ]);
    // Over keeps the part's own colour (O1, never orange); the bar's limit sits at 12.000.000 of 12.900.000.
    expect(rows[0]!.colour).toBe('var(--chart-essential)');
    expect(rows[0]!.overShare).toBeCloseTo(12_900_000 / 12_000_000);
    expect(rows[1]!.overShare).toBeNull();
    // Past a plan of nought: all of the bar is the part over (owner review, 1 Dec 2026).
    const nothing = needsBoxRows(needsPlan(month(22_000_000, 0, 400_000), capsByNeed([{ id: 'dining', capMinor: 0, children: [] }], needs), 25_000_000));
    expect(nothing[1]!.overShare).toBe(Number.POSITIVE_INFINITY);
    expect(rows[1]!.fill).toBe(75);
  });

  it('writes a figure below nought with a real minus', () => {
    const plain = (minor: number) => `Rp ${minor}`;
    expect(signedMoney(-1_800_000, plain)).toBe('−Rp 1800000');
    expect(signedMoney(4_400_000, plain)).toBe('Rp 4400000');
  });
});

describe('the Guide sheet', () => {
  it('saves only three whole percents adding up to 100, and says what is left', () => {
    expect(readDraft(draftOf(DEFAULT_SPENDING_GUIDE))).toEqual({ guide: DEFAULT_SPENDING_GUIDE, footer: 'Adds up to 100%.' });
    expect(readDraft({ essential: '50', lifestyle: '30', debtsSavings: '10' })).toEqual({ guide: null, footer: '10% left to place.' });
    expect(readDraft({ essential: '60', lifestyle: '30', debtsSavings: '20' })).toEqual({ guide: null, footer: '10% over 100.' });
    expect(readDraft({ essential: '', lifestyle: '30', debtsSavings: '20' }).guide).toBeNull();
    expect(readDraft({ essential: '55', lifestyle: '25', debtsSavings: '20' }).guide).toEqual({ essential: 55, lifestyle: 25, debtsSavings: 20 });
  });

  it('writes a guide the two ways it is shown', () => {
    expect(guideText(DEFAULT_SPENDING_GUIDE)).toBe('50 / 30 / 20');
    expect(guideText(DEFAULT_SPENDING_GUIDE, ' · ')).toBe('50 · 30 · 20');
  });
});
