import { formatUnits, parseMajor, parsePriceMicro, parseUnits, unitsFromLots, unitsValueMinor, UNITS_SCALE } from '@expanses/core';
import type { ListedSecurity } from '@expanses/catalog';
import type { AccountRow, AddHoldingInput, NewSecurity, RecordTradeInput, SecurityRow } from '@expanses/db';
import { type AcquiredParts, acquiredOn, partsOf } from '../networth/acquired';
import { type BuyPayment, movesAccount } from '../networth/add-asset';
import { withCharged } from '../networth/trade-money';
import { asBroker } from '../../lib/account-name';

export type Picked = { kind: 'held'; security: SecurityRow } | { kind: 'listed'; security: ListedSecurity } | { kind: 'named'; security: NewSecurity };

export interface NameDraft {
  ticker: string;
  name: string;
  market: string;
  currency: string;
  lotSize: string;
}

export const NEW_BROKER = 'new';
export const NO_BROKER_CHOICE = 'none';

/**
 * One purchase on Add a holding, as Add asset asks one (owner, 27 Nov 2026): one form, no New / Past purchase tabs.
 * Paid with decides — an account pays; dated before it was added, or "Not recorded", no balance moves.
 */
export interface HoldingPurchase {
  /** When it was bought: a year, and a month and day if known; today unless changed. */
  on: AcquiredParts;
  /** Lots on a lot-sized security, shares otherwise. */
  quantity: string;
  price: string;
  fee: string;
  /** What Paid with says: an account id, `NOT_RECORDED`, or '' for the broker's cash (nothing, with no broker yet). */
  moneyId: string;
  /** What left the paying account in its own currency, when it is not the security's. */
  charged: string;
  /** The goal this buy is for, or ''. */
  goalId: string;
  /** Bought on a credit card: the category it counts under for points, and its merchant code. */
  spendCategoryId: string;
  mcc: string;
  /** Which of the card account's cards paid, when it has two or more; empty otherwise. */
  cardId: string;
}

export interface HoldingDraft {
  /** A broker account id, NEW_BROKER or NO_BROKER_CHOICE. */
  brokerChoice: string;
  brokerName: string;
  brokerCurrency: string;
  /** Each purchase, the first always there. */
  purchases: HoldingPurchase[];
}

/** A purchase as first drawn: bought today, paid with what the one above it was (the broker's cash for the first). */
export const emptyHoldingPurchase = (today: string, moneyId = ''): HoldingPurchase => ({
  on: partsOf(today, 'day'), quantity: '', price: '', fee: '', moneyId, charged: '', goalId: '', spendCategoryId: '', mcc: '', cardId: '',
});

export const emptyHoldingDraft = (today: string, currency: string): HoldingDraft => ({
  brokerChoice: NO_BROKER_CHOICE, brokerName: '', brokerCurrency: currency, purchases: [emptyHoldingPurchase(today)],
});

/**
 * What pays for a purchase: what Paid with says, else the broker's cash — a broker is its cash account — as Trade's Buy
 * chooses a broker's share. A broker not opened yet, or none, has nothing to pay from until one is chosen.
 */
export function holdingPayer(moneyId: string, brokerChoice: string, brokers: readonly { id: string }[]): string {
  if (moneyId) return moneyId;
  return brokers.some((broker) => broker.id === brokerChoice) ? brokerChoice : '';
}

/** The owner's ruling: a broker is its cash account, subtype `fund` — and a pocket's parent, never the pocket. */
export function brokerChoices(accounts: readonly AccountRow[]): AccountRow[] {
  // Named by the broker, never by the custodian bank the same account is shown by among money (`asBroker`).
  return accounts.filter((a) => a.kind === 'asset' && a.subtype === 'fund' && a.parentId === null && a.archivedAt === null).map(asBroker);
}

export function namedSecurity(d: NameDraft): NewSecurity {
  const name = d.name.trim();
  if (!name) throw new Error('Give it a name');
  const ticker = d.ticker.trim().toUpperCase() || null;
  let lotSize: number | null = null;
  if (d.lotSize.trim()) {
    // A count of shares, read the way every typed quantity is read: "1.000" is a thousand.
    const micro = parseUnits(d.lotSize);
    if (micro <= 0 || micro % UNITS_SCALE !== 0) throw new Error('A lot is a whole number of shares');
    lotSize = micro / UNITS_SCALE;
  }
  return { ticker, name, market: d.market.trim().toUpperCase(), currency: d.currency, lotSize: lotSize === 1 ? null : lotSize, kind: ticker ? 'share' : 'other', source: 'owner' };
}

export function unitsOf(quantity: string, lotSize: number | null): number {
  if (quantity.trim() === '') throw new Error(lotSize && lotSize > 1 ? 'Enter how many lots' : 'Enter how many shares');
  const micro = parseUnits(quantity);
  if (micro <= 0) throw new Error('Enter more than zero');
  if (lotSize && lotSize > 1) {
    if (micro % UNITS_SCALE !== 0) throw new Error('Enter whole lots');
    return unitsFromLots(micro / UNITS_SCALE, lotSize);
  }
  return micro;
}

export function totalOf(purchase: Pick<HoldingPurchase, 'quantity' | 'price'>, lotSize: number | null, currency: string): number | null {
  try {
    return unitsValueMinor(unitsOf(purchase.quantity, lotSize), parsePriceMicro(purchase.price, currency));
  } catch {
    return null;
  }
}

const listedToNew = (s: ListedSecurity): NewSecurity => ({ ...s, source: 'catalogue' });
export const securityOf = (picked: Picked) => (picked.kind === 'held' ? picked.security : picked.kind === 'listed' ? listedToNew(picked.security) : picked.security);

/**
 * A stock picked from a list or named by hand that the owner already holds (the same market and ticker) is that
 * security: `ensureSecurityTx` returns the existing row, and the buy lands where a buy of it would. Treating it as held
 * lets the form say which holding it joins, however the owner reached it. Nothing with no ticker ever matches: two
 * of those are always kept apart.
 */
export function asHeld(picked: Picked, held: readonly SecurityRow[]): Picked {
  if (picked.kind === 'held') return picked;
  const ticker = picked.security.ticker?.trim().toUpperCase();
  if (!ticker) return picked;
  const market = picked.security.market.trim().toUpperCase();
  const found = held.find((s) => s.ticker === ticker && s.market === market);
  return found ? { kind: 'held', security: found } : picked;
}

/** A purchase as it will be recorded, which of the form's purchases it came from, and what its cash side posts in. */
export interface PlannedHoldingBuy {
  index: number;
  buy: Omit<RecordTradeInput, 'accountId' | 'kind'>;
  cashCurrency: string;
}

/**
 * One purchase, with the charged amount already on the buy (`withCharged`), so the set-aside door reads what really
 * left the account. `payer` is what pays it (`holdingPayer`); `pay` says that account's currency, whether it is a card
 * and whether the purchase is dated before it was added. Null for a purchase that records nothing: a later one left as
 * drawn, or one no account paid for with nothing typed. Throws with words meant for the screen.
 */
export function planHoldingBuy(picked: Picked, draft: HoldingDraft, index: number, today: string, payer: string, pay: BuyPayment | undefined): PlannedHoldingBuy | null {
  const purchase = draft.purchases[index];
  if (!purchase) return null;
  const security = securityOf(picked);
  const blank = [purchase.quantity, purchase.price, purchase.fee].every((typed) => typed.trim() === '');
  if (blank && index > 0 && purchase.moneyId === '') return null;
  if (payer === '') throw new Error('Choose what paid for it');
  const moves = movesAccount({ moneyId: payer }, pay);
  // Nothing typed and no account paying: the holding alone, its buys recorded on it after.
  if (blank && !moves) return null;
  const occurredOn = acquiredOn(purchase.on, today).on;
  const unitsMicro = unitsOf(purchase.quantity, security.lotSize);
  if (purchase.price.trim() === '') throw new Error('Enter the price per share');
  const grossMinor = unitsValueMinor(unitsMicro, parsePriceMicro(purchase.price, security.currency));
  if (!(grossMinor > 0)) throw new Error('Enter a price greater than zero');
  const feeMinor = purchase.fee.trim() === '' ? 0 : parseMajor(purchase.fee, security.currency);
  if (feeMinor < 0) throw new Error('A fee cannot be negative');
  const cashAccountId = moves ? payer : null;
  // What the points engine needs of a card purchase, as Trade's Buy sends it.
  const cardFacts =
    moves && pay?.isCard ? { spendCategoryId: purchase.spendCategoryId || null, mcc: purchase.mcc.trim() || null, ...(purchase.cardId ? { cardId: purchase.cardId } : {}) } : {};
  const cashCurrency = moves ? (pay?.cashCurrency ?? security.currency) : security.currency;
  const { accountId: _account, kind: _kind, ...buy } = withCharged(
    { accountId: '', kind: 'buy', occurredOn, unitsMicro, grossMinor, feeMinor, taxMinor: 0, cashAccountId, goalId: purchase.goalId || (moves ? pay?.goalId : null) || null, ...cardFacts },
    purchase.charged,
    security.currency,
    cashCurrency,
  );
  return { index, buy, cashCurrency };
}

/**
 * What `addHolding` is handed, before `tradeRatesForSave` adds each buy's rates: the security, the broker, and each
 * purchase planned by `planHoldingBuy`. `payers` and `pays` are per purchase. Throws with words meant for the screen.
 */
export function planAddHolding(
  picked: Picked,
  draft: HoldingDraft,
  today: string,
  payers: readonly string[],
  pays: readonly (BuyPayment | undefined)[],
): { security: AddHoldingInput['security']; broker: AddHoldingInput['broker']; buys: PlannedHoldingBuy[] } {
  const security = securityOf(picked);
  let broker: AddHoldingInput['broker'] = null;
  if (draft.brokerChoice === NEW_BROKER) {
    if (!draft.brokerName.trim()) throw new Error('Name the broker');
    broker = { name: draft.brokerName.trim(), currency: draft.brokerCurrency };
  } else if (draft.brokerChoice !== NO_BROKER_CHOICE) broker = { accountId: draft.brokerChoice };
  const what = picked.kind === 'held' ? { id: picked.security.id } : security;
  const buys: PlannedHoldingBuy[] = [];
  draft.purchases.forEach((_, index) => {
    const planned = planHoldingBuy(picked, draft, index, today, payers[index] ?? '', pays[index]);
    if (planned) buys.push(planned);
  });
  return { security: what, broker, buys };
}

/**
 * A buy with no broker lands on the oldest live holding of that stock with no broker named (`addHolding`, ordered by
 * `brokerlessHoldingsOf`). The form names it — and, when there are several, says which and how to reach the others —
 * so it never picks one silently. `names` are those holdings, oldest first.
 */
const recordedOn = (createdAt: string) =>
  new Date(`${createdAt.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * The names the note gives the broker-less holdings, oldest first. Two holdings with one name are told apart by the
 * shares each holds, and when those match too, by the day each was recorded — never "BBCA" twice (m8).
 */
export function brokerlessNames(ids: readonly string[], accounts: readonly Pick<AccountRow, 'id' | 'name' | 'createdAt'>[], units: Readonly<Record<string, number>>): string[] {
  const rows = ids.map((id) => {
    const account = accounts.find((a) => a.id === id);
    return { name: account?.name ?? 'a holding', createdAt: account?.createdAt ?? '', units: units[id] ?? 0 };
  });
  const count = <T>(key: (row: (typeof rows)[number]) => T, row: (typeof rows)[number]) => rows.filter((r) => key(r) === key(row)).length;
  return rows.map((row) => {
    if (count((r) => r.name, row) === 1) return row.name;
    const shares = `${row.name} (${formatUnits(row.units)} shares`;
    if (count((r) => `${r.name}\u0000${r.units}`, row) === 1 || !row.createdAt) return `${shares})`;
    return `${shares}, recorded ${recordedOn(row.createdAt)})`;
  });
}

export function brokerlessNote(names: readonly string[], label: string): string | null {
  if (names.length === 0) return null;
  const [first, ...rest] = names;
  if (rest.length === 0) return `This adds to ${first}, the ${label} with no broker named.`;
  const times = names.length === 2 ? 'twice' : `${names.length} times`;
  const others = rest.length === 1 ? rest[0] : `${rest.slice(0, -1).join(', ')} or ${rest[rest.length - 1]}`;
  return `Held as ${label} ${times} with no broker named. This adds to ${first}, the first recorded; to add to ${others} instead, record the buy on that holding’s page.`;
}

/**
 * The note under the form: only for a buy with no broker (a buy at a broker lands on that broker's holding, which the
 * broker row already names), naming the broker-less holdings it could land on, told apart (`brokerlessNames`).
 */
export function landsOnNote(
  brokerChoice: string,
  brokerless: readonly string[],
  accounts: readonly Pick<AccountRow, 'id' | 'name' | 'createdAt'>[],
  positions: Readonly<Record<string, { unitsMicro: number }>>,
  label: string,
): string | null {
  if (brokerChoice !== NO_BROKER_CHOICE) return null;
  const units = Object.fromEntries(brokerless.map((id) => [id, positions[id]?.unitsMicro ?? 0]));
  return brokerlessNote(brokerlessNames(brokerless, accounts, units), label);
}
