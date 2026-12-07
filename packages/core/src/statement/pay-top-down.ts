/**
 * The statement's Pay with an amount of its own (owner, 7 Dec 2026, option A): one rule for one purchase ticked or
 * several, worked out alike by the Pay screen (what each row says) and the ledger (what it records).
 *
 * Money back ticked with the purchases is taken off first: all of it is used. Then the money pays the purchases in the
 * order given — the statement's, top down. Those it reaches the end of are paid; the one where it runs out is paid in
 * part; the rest are not paid. More than their total pays them all, and the extra is an ordinary card payment.
 */

/** One ticked line: what is left of a purchase to pay, or money back's whole amount, negative. */
export interface PayTopDownLine {
  id: string;
  leftMinor: number;
}

export interface PayTopDownShare {
  id: string;
  /** What the payment pays of it; for money back, its whole (negative) amount. */
  paidMinor: number;
  /** What is left of it to pay afterwards. */
  leftMinor: number;
  outcome: 'paid' | 'part' | 'none' | 'used';
}

export interface PayTopDown {
  shares: PayTopDownShare[];
  /** What is left of the purchases, less the money back: what the amount opens at. */
  totalMinor: number;
  /** Of that, what the payment leaves to pay. */
  leftToPayMinor: number;
  /** What the payment brings beyond it: an ordinary card payment. */
  extraMinor: number;
}

export function payTopDown(lines: readonly PayTopDownLine[], payMinor: number): PayTopDown {
  const moneyBackMinor = -lines.reduce((sum, line) => sum + Math.min(0, line.leftMinor), 0);
  const totalMinor = lines.reduce((sum, line) => sum + line.leftMinor, 0);
  let available = Math.max(0, payMinor) + moneyBackMinor;
  const shares = lines.map((line): PayTopDownShare => {
    if (line.leftMinor < 0) return { id: line.id, paidMinor: line.leftMinor, leftMinor: 0, outcome: 'used' };
    const paidMinor = Math.max(0, Math.min(line.leftMinor, available));
    available -= paidMinor;
    const leftMinor = line.leftMinor - paidMinor;
    return { id: line.id, paidMinor, leftMinor, outcome: leftMinor === 0 ? 'paid' : paidMinor > 0 ? 'part' : 'none' };
  });
  return { shares, totalMinor, leftToPayMinor: Math.max(0, totalMinor - payMinor), extraMinor: Math.max(0, payMinor - totalMinor) };
}
