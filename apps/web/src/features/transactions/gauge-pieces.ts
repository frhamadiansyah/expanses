/*
 * Where each piece of the gauge's arc goes, V4b (owner, 2 Dec 2026), worked out apart from the drawing so it is tested on
 * its own. Angles run from 0 at the arc's left end to `span` at its right end.
 *
 * Under budget: green (left to spend) from the left end, then one gap, then the bills still to pay (striped) joined
 * straight onto what is spent (solid), which runs to the right end. The knob sits at the green's end.
 *
 * Over budget (O1, 1 Dec 2026): no green and no knob. The arc is everything going out (spent and bills still to pay);
 * from the right end, what is spent and then the bills fill the budget; past it, at the left end, the part over — a tick
 * at the budget between the two. Against a budget of nought all of it is over, with no tick.
 *
 * A piece that is there at all is never thinner than `sliver`; what it needs is taken from the others in proportion.
 */

export interface GaugeFigures {
  capsMinor: number;
  spentMinor: number;
  billsToPayMinor?: number;
}

/**
 * What the gauge counts as spent: never below nought. Refunds above the month's spending are nothing spent, not money
 * added to the budget, so the figure under the arc, the figure in its bow and the arc itself all read the same.
 */
export const gaugeSpent = (figures: Pick<GaugeFigures, 'spentMinor'>): number => Math.max(0, figures.spentMinor);

/** What the gauge says is left: what was set less what is spent (`gaugeSpent`) and the bills still to pay. */
export const gaugeLeft = (figures: GaugeFigures): number => figures.capsMinor - gaugeSpent(figures) - (figures.billsToPayMinor ?? 0);

export interface GaugePiece {
  from: number;
  to: number;
}

export interface GaugePieces {
  over: boolean;
  left: GaugePiece | null;
  bills: GaugePiece | null;
  spent: GaugePiece | null;
  /** Over budget: the part past the budget. */
  past: GaugePiece | null;
  /** Over budget: the middle of the tick at the budget. */
  limit: number | null;
  /** The green's end; null when over, or when there is nothing to measure. */
  knob: number | null;
}

export interface GaugeLook {
  /** The arc's whole angle. */
  span?: number;
  /** The air after the green. */
  gap: number;
  /** The tick at the budget, over budget. */
  tick: number;
  /** The least a piece that is there is drawn. */
  sliver: number;
}

/** `room` shared by `values` in proportion, every value above nought given at least `sliver`. */
function shares(values: readonly number[], room: number, sliver: number): number[] {
  const out = values.map(() => 0);
  let open = values.flatMap((value, index) => (value > 0 ? [index] : []));
  let left = room;
  for (;;) {
    const total = open.reduce((sum, index) => sum + values[index]!, 0);
    if (total <= 0) break;
    const tiny = open.filter((index) => (values[index]! / total) * left < sliver);
    if (tiny.length === 0 || tiny.length === open.length) {
      for (const index of open) out[index] = (values[index]! / total) * left;
      break;
    }
    for (const index of tiny) out[index] = sliver;
    left -= sliver * tiny.length;
    open = open.filter((index) => !tiny.includes(index));
  }
  return out;
}

export function gaugePieces(figures: GaugeFigures, look: GaugeLook): GaugePieces {
  const span = look.span ?? Math.PI;
  const budget = Math.max(0, figures.capsMinor);
  const spent = gaugeSpent(figures);
  const bills = Math.max(0, figures.billsToPayMinor ?? 0);
  const out = spent + bills;
  const none: GaugePieces = { over: false, left: null, bills: null, spent: null, past: null, limit: null, knob: null };
  if (budget === 0 && out === 0) return none;

  if (out <= budget) {
    const left = budget - out;
    const gap = left > 0 && out > 0 ? look.gap : 0;
    const [l, b, s] = shares([left, bills, spent], span - gap, look.sliver) as [number, number, number];
    const billsFrom = l + gap;
    return {
      ...none,
      left: left > 0 ? { from: 0, to: l } : null,
      bills: bills > 0 ? { from: billsFrom, to: billsFrom + b } : null,
      spent: spent > 0 ? { from: billsFrom + b, to: billsFrom + b + s } : null,
      knob: l,
    };
  }

  // Over: what is spent fills the budget first, from the right end, then the bills; the rest is past it.
  const spentIn = Math.min(spent, budget);
  const billsIn = Math.min(bills, budget - spentIn);
  const past = out - spentIn - billsIn;
  const tick = budget > 0 ? look.tick : 0;
  const [p, b, s] = shares([past, billsIn, spentIn], span - tick, look.sliver) as [number, number, number];
  const inFrom = p + tick;
  return {
    ...none,
    over: true,
    past: { from: 0, to: p },
    limit: budget > 0 ? p + tick / 2 : null,
    bills: billsIn > 0 ? { from: inFrom, to: inFrom + b } : null,
    spent: spentIn > 0 ? { from: inFrom + b, to: inFrom + b + s } : null,
  };
}
