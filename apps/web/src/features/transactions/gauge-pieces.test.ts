import { describe, expect, it } from 'vitest';
import { gaugeLeft, gaugePieces, gaugeSpent } from './gauge-pieces';

/*
 * The gauge's one arc, V4b (owner, 2 Dec 2026): from the left, green (left to spend), one gap, then the bills still to pay
 * striped, joined straight onto what is spent, solid, which runs to the right end. Over budget (O1): no green; from the
 * left, the part over the budget, a tick at the budget, then what of the budget the bills and the spending fill.
 */

const SPAN = Math.PI;
const look = { gap: 0.15, tick: 0.03, sliver: 0.03 };
const close = (value: number | undefined, expected: number) => expect(value).toBeCloseTo(expected, 6);

describe('the gauge’s pieces (V4b)', () => {
  it('lays out 4.100.000 left, 700.000 of bills to pay and 2.200.000 spent of 7.000.000', () => {
    const pieces = gaugePieces({ capsMinor: 7_000_000, spentMinor: 2_200_000, billsToPayMinor: 700_000 }, look);
    const room = SPAN - look.gap;
    expect(pieces.over).toBe(false);
    close(pieces.left?.from, 0);
    close(pieces.left?.to, (4_100_000 / 7_000_000) * room);
    // One gap after the green, and none between the stripes and the solid grey.
    close(pieces.bills!.from - pieces.left!.to, look.gap);
    close(pieces.bills!.to - pieces.bills!.from, (700_000 / 7_000_000) * room);
    close(pieces.spent!.from, pieces.bills!.to);
    close(pieces.spent!.to, SPAN);
    // The knob is the green's end; there is no budget's tick while under it.
    close(pieces.knob ?? undefined, pieces.left!.to);
    expect(pieces.past).toBeNull();
    expect(pieces.limit).toBeNull();
  });

  it('early in the month is mostly green and the bills’ stripes, with no spent piece when nothing is spent', () => {
    const pieces = gaugePieces({ capsMinor: 7_000_000, spentMinor: 0, billsToPayMinor: 2_000_000 }, look);
    expect(pieces.spent).toBeNull();
    close(pieces.bills!.to, SPAN);
    close(pieces.left!.to, (5 / 7) * (SPAN - look.gap));
  });

  it('with no bills to pay, the green runs to the gap and the spent grey from it', () => {
    const pieces = gaugePieces({ capsMinor: 1_000_000, spentMinor: 250_000 }, look);
    expect(pieces.bills).toBeNull();
    close(pieces.spent!.from - pieces.left!.to, look.gap);
    close(pieces.spent!.to, SPAN);
  });

  it('nothing left at all: no green and no gap, the knob at the left end', () => {
    const pieces = gaugePieces({ capsMinor: 1_000_000, spentMinor: 700_000, billsToPayMinor: 300_000 }, look);
    expect(pieces.left).toBeNull();
    close(pieces.bills!.from, 0);
    close(pieces.spent!.to, SPAN);
    close(pieces.knob ?? undefined, 0);
  });

  it('gives a tiny piece a sliver that can be seen, taken from the others', () => {
    const pieces = gaugePieces({ capsMinor: 10_000_000, spentMinor: 9_999_000, billsToPayMinor: 0 }, look);
    close(pieces.left!.to - pieces.left!.from, look.sliver);
    close(pieces.spent!.to, SPAN);
    const bills = gaugePieces({ capsMinor: 10_000_000, spentMinor: 0, billsToPayMinor: 1_000 }, look);
    close(bills.bills!.to - bills.bills!.from, look.sliver);
  });

  it('over budget (O1): the part over at the left end, a tick at the budget, then the bills and the spending in it', () => {
    // 1.500.000 budgeted, 900.000 spent, 700.000 of bills still to pay: 100.000 over.
    const pieces = gaugePieces({ capsMinor: 1_500_000, spentMinor: 900_000, billsToPayMinor: 700_000 }, look);
    const room = SPAN - look.tick;
    expect(pieces.over).toBe(true);
    expect(pieces.left).toBeNull();
    expect(pieces.knob).toBeNull();
    close(pieces.past!.from, 0);
    close(pieces.past!.to, (100_000 / 1_600_000) * room);
    close(pieces.limit ?? undefined, pieces.past!.to + look.tick / 2);
    // Within the budget: what is spent (from the right end) and the 600.000 of the bills that still fits.
    close(pieces.bills!.from, pieces.past!.to + look.tick);
    close(pieces.bills!.to - pieces.bills!.from, (600_000 / 1_600_000) * room);
    close(pieces.spent!.from, pieces.bills!.to);
    close(pieces.spent!.to, SPAN);
  });

  it('over on spending alone: no bills piece inside the budget', () => {
    const pieces = gaugePieces({ capsMinor: 1_000_000, spentMinor: 1_600_000, billsToPayMinor: 0 }, look);
    expect(pieces.bills).toBeNull();
    close(pieces.past!.to, (600_000 / 1_600_000) * (SPAN - look.tick));
    close(pieces.spent!.to, SPAN);
  });

  it('spending against a budget of nought is all over, with no tick', () => {
    const pieces = gaugePieces({ capsMinor: 0, spentMinor: 50_000 }, look);
    expect(pieces.over).toBe(true);
    close(pieces.past!.to, SPAN);
    expect(pieces.limit).toBeNull();
    expect(pieces.spent).toBeNull();
  });

  it('draws nothing with nothing budgeted and nothing spent', () => {
    expect(gaugePieces({ capsMinor: 0, spentMinor: 0 }, look)).toEqual({ over: false, left: null, bills: null, spent: null, past: null, limit: null, knob: null });
  });

  it('with refunds above spending (Spent below nought) the figure and the arc agree: nothing spent, 100.000 over', () => {
    const figures = { capsMinor: 1_000_000, spentMinor: -200_000, billsToPayMinor: 1_100_000 };
    expect(gaugeLeft(figures)).toBe(-100_000);
    expect(gaugeSpent(figures)).toBe(0);
    const pieces = gaugePieces(figures, look);
    expect(pieces.over).toBe(true);
    expect(pieces.spent).toBeNull();
    close(pieces.past!.to, (100_000 / 1_100_000) * (SPAN - look.tick));
  });
});
