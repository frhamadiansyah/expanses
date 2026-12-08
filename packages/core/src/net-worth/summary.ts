import type { ItemTax } from './joint-tax';

/**
 * What finer kind an item is, beyond its account subtype, so a partner's phone files it in the same section and drawer
 * its owner's does: an asset's catalogue code (gold leaves Investments for "Intangible and other"), a loan's catalogue
 * item and what it is against. Classification only — never a line, a person or an amount. Absent when the subtype says
 * it all, so such an item's summary is what it always was.
 */
export interface ItemSheetFacts {
  code?: string;
  item?: string;
  icon?: 'home' | 'car' | 'loan';
}
/**
 * What a joint account's card face is drawn from on its holder's phone, so the partner's phone draws the same face.
 * A joint money account (Wallet's `faceOf`): its bank (the tax report's Nama institusi), which of the bank's cards it is
 * (0087), and its number's last four digits (0080) when no card's digits are in the item's `name`. A joint credit card
 * (fix/joint-card-face): its issuer (`bank`) and its catalogue product (`entry`, the shipped catalogue's public id the
 * card's art is drawn from); its card's digits are already in `name`. Each key is absent when unset.
 *
 * Every other shared money account (partner paid-with, 1 Dec 2026) carries `last4` alone, by the same rule — its
 * number's last four when no card's digits are in `name` — so the partner's Paid with lists it by its digits and finds
 * it by them. Never its bank, tier or anything else: those stay joint-only.
 */
export interface ItemFace {
  bank?: string;
  tier?: string;
  last4?: string;
  /** A credit card's catalogue entry id ("bca-sq-krisflyer-visa-signature"), never on money. */
  entry?: string;
}

/** The account a pocket sits in, as a pocket's summary names it (`ItemSummary.pocketOf`). */
export interface ItemPocketOf {
  id: string;
  name: string;
}

/**
 * An item's balance in its owner's base currency, as its owner's phone values it (household same net worth, 8 Dec 2026):
 * the rate its own Net worth converts at — a rate typed by hand wins there and so here — the day that rate is for, and
 * the figure `convertMinor(balanceMinor, currency, base currency, rate)` gives. A partner's phone counts this figure as
 * it is, so both phones add up the same number whatever rate each holds. Only on an item held in another currency than
 * the base, with a rate known; absent otherwise, so a base-currency item's summary is byte-for-byte what it was.
 */
export interface ItemBase {
  /** The owner's base currency, so a phone with another base never takes it. */
  currency: string;
  /** The balance in `currency`. */
  minor: number;
  /** Units of `currency` per 1 major unit of the item's currency. */
  rate: number;
  /** The day the rate is for (YYYY-MM-DD). */
  on: string;
}

/** One owner's item, as sent to the group log (spec §5.2). */
export interface ItemSummary {
  owner: string;
  kind: 'asset' | 'liability';
  subtype: string;
  name: string;
  currency: string;
  balanceMinor: number;
  asOf: string;
  card: { limitMinor: number; cycleStart: string; cycleEnd: string } | null;
  period: { start: string; end: string };
  openingMinor: number;
  householdMinor: number;
  otherUseMinor: number;
  /**
   * The period's transfers between partners on the item (§7.2; wave 4 review): its movements whose transaction is one
   * of this phone's `member_transfer` sides, in the item's currency and sense. Never part of `otherUseMinor`, so the
   * partner's page can list the ones with them without counting them twice. opening + household + otherUse + transfer =
   * balance.
   */
  transferMinor: number;
  /**
   * The transfers `transferMinor` counted (wave 4 review round 2): each `member_transfer`'s group-log id — an id every
   * group member already holds, never a local transaction id — with its part, in the item's currency and sense. They
   * sum to `transferMinor`, so a partner's page can tell exactly which of the transfers it lists the summary holds.
   */
  transfers: { transferId: string; minor: number }[];
  monthEnds: { month: string; balanceMinor: number }[];
  /**
   * Present (true) only while the holder has the account's "Joint account" switch on: the partner's phone lists it in
   * Paid with as joint and shows the account's rows recorded in the shared workspace. Absent = off, so a summary of an
   * account never made joint is byte-for-byte what it was.
   */
  joint?: true;
  /** The finer kind (`ItemSheetFacts`); absent when the subtype says it all, or from a peer before this release. */
  sheet?: ItemSheetFacts;
  /**
   * On a joint money account or joint credit card (`joint`) with something set (`ItemFace`); on any other shared money
   * account only its `last4`, when known (partner paid-with). Absent otherwise. A build before this one keeps it in the
   * summary and draws nothing from it (one before fix/joint-card-face reads a card's `bank` and drops its `entry`, and
   * draws the plain card; one before partner paid-with drops a face that is not joint).
   */
  face?: ItemFace;
  /**
   * Where the account sits in its owner's own lists (`accounts.sort_order`, set by Reorder cards; a pocket's is its
   * account's), so the partner's Paid with lists the owner's rows in the owner's order: placed ones (1, 2, …) first,
   * then the rest by name. Absent when never placed (0). A build before this one ignores it.
   */
  sortOrder?: number;
  /**
   * Present only on a pocket (one currency of an account with pockets): the account it sits in, known by a one-way id
   * (`uuidv5(groupBookId, 'item:' + parentId)`, never the local account id — and never an item's id, since a pocket
   * parent is never an item) and its name, so the partner's phone draws the account as one row, pockets inside, as its
   * owner's phone does. Absent on every other item, and from a peer before this release (its pockets then list one by one).
   */
  pocketOf?: ItemPocketOf;
  /**
   * Only on a joint money account (`joint`, an asset) with something set aside on it: what goals and sinking funds
   * promise of it on its holder's phone (`setAsideViews`' total, as the holder's Wallet takes it off Spending money), in
   * the item's currency. One figure — never a goal's or a bill's name. Absent when nothing is set aside, so every other
   * summary is byte-for-byte what it was; a build before this one sends none, which reads as nothing set aside.
   */
  setAsideMinor?: number;
  /**
   * The balance in the owner's base currency, valued on the owner's phone (`ItemBase`). A build before this one keeps it
   * in the summary and converts the balance at its own rate; one that reads it counts the owner's figure.
   */
  base?: ItemBase;
  /** Only when the group's mode is joint (§8.4): this item's slice of the owner's tax inputs for the latest finished year. */
  tax: ItemTax;
}

export interface PeriodMovement {
  transactionId: string;
  amountMinor: number;
  household: boolean;
  /** One side of a transfer between partners (`member_transfer_postings`): counted in `transferMinor`, never elsewhere. */
  transfer?: boolean;
  /** With `transfer`: the `member_transfer`'s group-log id. */
  transferId?: string;
}

/** Splits a period's movements on one item; amounts signed in the item's balance sense (owed for a liability). */
export function splitPeriod(
  openingMinor: number,
  movements: readonly PeriodMovement[],
): { householdMinor: number; otherUseMinor: number; transferMinor: number; transfers: ItemSummary['transfers']; closingMinor: number } {
  let householdMinor = 0;
  let otherUseMinor = 0;
  let transferMinor = 0;
  const byTransfer = new Map<string, number>();
  for (const m of movements) {
    if (m.transfer === true) {
      transferMinor += m.amountMinor;
      const id = m.transferId ?? '';
      byTransfer.set(id, (byTransfer.get(id) ?? 0) + m.amountMinor);
    } else if (m.household) householdMinor += m.amountMinor;
    else otherUseMinor += m.amountMinor;
  }
  const transfers = [...byTransfer].map(([transferId, minor]) => ({ transferId, minor }));
  return { householdMinor, otherUseMinor, transferMinor, transfers, closingMinor: openingMinor + householdMinor + otherUseMinor + transferMinor };
}

/**
 * A card's limit bar (§8.3; final review item 3): "From earlier" (what the cycle opened owing), Household, and other use
 * (with transfers between partners), drawn in that order, then what is available. The three segments fill exactly the
 * balance, clamped to the limit — so the filled width is balance ÷ limit and `availableMinor` = limit − balance.
 *
 * A negative part (a payment, a refund) takes no width of its own: it pays down what was owed from earlier first, then
 * other use, then Household. Each segment is the difference of rounded cumulative boundaries, so rounding never makes
 * the bar overshoot or fall short of the balance.
 */
export function cardBar(
  limitMinor: number,
  s: Pick<ItemSummary, 'openingMinor' | 'householdMinor' | 'otherUseMinor' | 'transferMinor' | 'balanceMinor'>,
): { openingPct: number; householdPct: number; otherPct: number; availableMinor: number } {
  const availableMinor = limitMinor - s.balanceMinor;
  if (limitMinor <= 0) return { openingPct: 0, householdPct: 0, otherPct: 0, availableMinor };
  const parts = { opening: s.openingMinor, household: s.householdMinor, other: s.otherUseMinor + s.transferMinor };
  let credit = 0;
  for (const key of ['opening', 'household', 'other'] as const) {
    if (parts[key] < 0) {
      credit += -parts[key];
      parts[key] = 0;
    }
  }
  for (const key of ['opening', 'other', 'household'] as const) {
    const off = Math.min(parts[key], credit);
    parts[key] -= off;
    credit -= off;
  }
  const cap = Math.max(0, Math.min(limitMinor, s.balanceMinor));
  const edge = (minor: number) => Math.round((Math.min(minor, cap) / limitMinor) * 100);
  const afterOpening = edge(parts.opening);
  const afterHousehold = edge(parts.opening + parts.household);
  const afterOther = edge(parts.opening + parts.household + parts.other);
  return { openingPct: afterOpening, householdPct: afterHousehold - afterOpening, otherPct: afterOther - afterHousehold, availableMinor };
}

/** Stable JSON (sorted keys) of a value, used so key order never changes the hash. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Stable JSON (sorted keys) → string, used to skip unchanged sends. */
export function summaryHash(s: ItemSummary): string {
  return stableStringify(s);
}

/** ['2026-08', ...] the `count` months before `today`'s month, oldest first, excluding the current month. */
export function lastMonthEnds(today: string, count: number): string[] {
  const [yearStr, monthStr] = today.slice(0, 7).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  // Index of the current month, 0-based from an arbitrary epoch (year * 12 + month-1).
  const currentIndex = year * 12 + (month - 1);
  const months: string[] = [];
  for (let i = count; i >= 1; i -= 1) {
    const index = currentIndex - i;
    const y = Math.floor(index / 12);
    const m = index - y * 12;
    months.push(`${y}-${String(m + 1).padStart(2, '0')}`);
  }
  return months;
}
