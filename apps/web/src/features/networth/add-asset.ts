import {
  type AssetKind,
  assetItem,
  type CoretaxSection,
  type OwnableItem,
  parseMajor,
  type PlanGroup,
  presetFor,
  type UnitKind,
} from '@expanses/core';
import type { RecordTradeInput } from '@expanses/db';
import { type AcquiredParts, acquiredOn, type DatePrecision, NO_DATE, partsOf } from './acquired';
import { draftToInput } from './trade-form';
import { withCharged } from './trade-money';

/** Paid with's choice for a purchase no account paid for: owned long ago, a gift, an inheritance. */
export const NOT_RECORDED = 'not-recorded';

/**
 * One purchase of a holding, as the one Add asset form asks it (owner, 27 Nov 2026): the day, what paid, how much,
 * what it cost and a fee. Paid with decides the rest — an account pays as Trade's Buy would; dated before that account
 * was added, or "Not recorded", no account's balance moves.
 */
export interface PurchaseDraft {
  /** When it was bought: a year, and a month and day if known; today unless changed. */
  on: AcquiredParts;
  /** Units, grams or par value, as typed; optional for a fund tracked by money. */
  units: string;
  /** What it cost before fees, in the holding's currency. */
  cost: string;
  fee: string;
  /** The account or card that paid, `NOT_RECORDED`, or '' while nothing is chosen. */
  moneyId: string;
  /** A card purchase: the category it counts under for points, and its merchant code. */
  spendCategoryId: string;
  mcc: string;
  /** Which of the card account's cards paid, when it has two or more; empty otherwise. */
  cardId: string;
  /** What left the paying account in its own currency, when that is not the holding's. */
  charged: string;
}

/** A purchase row as first drawn: bought today, paid with what the one above it was paid with (or nothing yet). */
export const emptyPurchase = (today: string, moneyId = ''): PurchaseDraft => ({
  on: partsOf(today, 'day'), units: '', cost: '', fee: '', moneyId, spendCategoryId: '', mcc: '', cardId: '', charged: '',
});

/** Whether Paid with names an account (not "Not recorded", not nothing yet). */
export const paidByAccount = (purchase: Pick<PurchaseDraft, 'moneyId'>): boolean => purchase.moneyId !== '' && purchase.moneyId !== NOT_RECORDED;

export interface NewAssetDraft {
  /** An id from the catalogue — a named item, or an `else:NNNN` code out of "Something else". */
  itemId: string;
  name: string;
  currency: string;
  /**
   * The currency was set by hand, by tapping its symbol: it stays whatever account pays. Left false, a holding's
   * currency follows the account that pays for it (`followPayer`), so a USD account buys a USD holding.
   */
  currencyByHand: boolean;
  /** Holdings: each purchase, the first one always there. Ignored by everything else. */
  purchases: PurchaseDraft[];
  /** Property, vehicles and other assets: when it was acquired and what it cost. */
  acquired: AcquiredParts;
  cost: string;
  /** Optional first estimate of what it is worth now. Always saved as the owner's estimate. */
  estimate: string;
  /** What one unit of the asset's currency was worth in base when it was got. Held in the ledger only. */
  openingRate: string;
  /** Gold jewellery: record what it is worth rather than weigh it. Ignored by everything else. */
  typedInstead: boolean;
  /** A receivable: who owes the money. Empty means "whatever this is called". */
  personName: string;
}

/** A purchase as it will be recorded, and which of the form's purchases it came from. */
export interface PlannedPurchase {
  index: number;
  input: Omit<RecordTradeInput, 'accountId'>;
  /** What the cash side posts in: the paying account's currency when one pays, else the holding's own. */
  cashCurrency: string;
}

export interface NewAssetPlan {
  account: { name: string; kind: 'asset'; subtype: string; currency: string; openingBalanceMinor: number; openedOn: string };
  /**
   * The asset profile to write, or null when the thing chosen is not a holding at all — a receivable is
   * kept by the Lend & borrow ledger, which has its own profile table.
   */
  profile: {
    assetKind: AssetKind;
    planGroup: PlanGroup;
    unitKind: UnitKind | null;
    lotSize: number | null;
    coretaxSection: CoretaxSection;
    coretaxCode: string;
    acquiredYear: number | null;
  } | null;
  /**
   * The day it was acquired and how much of that day was typed, for the asset's page to show as typed. Null when
   * nothing says (a holding with no purchases yet, or money owed).
   */
  acquired: { on: string; precision: DatePrecision } | null;
  /** Set instead of `profile` when the thing chosen is money owed: what to open in the ledger. */
  person: { direction: 'lent' | 'borrowed'; personName: string; coretaxCode: string; balanceMinor: number } | null;
  /**
   * A holding's purchases, each the buy Trade would record (`draftToInput`, `withCharged`) — so adding it this way is
   * the same as adding it empty and buying it from Trade. One no account paid for (Not recorded, or dated before the
   * paying account was added) is against Opening Balances (`cashAccountId: null`), so no balance moves.
   */
  trades: PlannedPurchase[];
  valuation: { asOf: string; valueMinor: number; basis: 'estimate' } | null;
  /**
   * What opens in the asset's own currency and so needs a rate to base: the opening balance; 0 when nothing opens
   * (a holding's purchases take their rates as Trade's buys do, `tradeRatesForSave`). The rate itself is not read here — the form
   * hands `draft.openingRate` to `openingRateFor`, the one reader every form that opens money uses. (This is not
   * the tax report's rate: that one is the KMK figure, entered per year.)
   */
  rateNeededMinor: number;
  /** The day that rate is for: the day the balance opens. */
  rateDate: string;
}

/**
 * The catalogue item behind a draft, with gold jewellery's "I'd rather type what it is worth" already
 * applied: the same code and the same table, recorded as a thing with a value rather than a weight
 * priced per gram. Everything downstream reads the item, so the swap only has to happen here.
 */
export function chosenItem(itemId: string, typedInstead = false): OwnableItem {
  const item = assetItem(itemId);
  const { behaviour } = item;
  if (behaviour.opens === 'holding' && behaviour.orTyped && typedInstead) {
    return { ...item, behaviour: { ...behaviour, assetKind: 'other', unitKind: null, valuedBy: 'value' } };
  }
  return item;
}

/** Anything counted out in units, shares, grams or face value is entered as past purchases. */
export const needsPurchases = (itemId: string, typedInstead = false): boolean => {
  const { behaviour } = chosenItem(itemId, typedInstead);
  return behaviour.opens === 'holding' && (behaviour.valuedBy === 'units' || behaviour.valuedBy === 'face' || behaviour.valuedBy === 'grams');
};

/**
 * A holding tracked by money (a mutual fund, spec 2026-10-19-fund-by-amount): its purchases are amounts, units only if
 * the owner knows them, and what it is worth now is typed from the fund app.
 */
export const byMoneyItem = (itemId: string, typedInstead = false): boolean => {
  const { behaviour } = chosenItem(itemId, typedInstead);
  return behaviour.opens === 'holding' && presetFor(behaviour.assetKind).valuationMode === 'amount';
};

/** Anything the owner puts a value on — property, a car, a patent — is estimated instead. */
export const needsEstimate = (itemId: string, typedInstead = false): boolean => {
  const { behaviour } = chosenItem(itemId, typedInstead);
  return behaviour.opens === 'holding' && behaviour.valuedBy === 'value';
};

export function emptyDraft(itemId: string, currency: string, today: string, typedInstead = false): NewAssetDraft {
  return {
    itemId,
    name: '',
    currency,
    currencyByHand: false,
    purchases: needsPurchases(itemId, typedInstead) ? [emptyPurchase(today)] : [],
    acquired: NO_DATE,
    cost: '',
    estimate: '',
    openingRate: '',
    typedInstead,
    personName: '',
  };
}

/**
 * A holding's currency follows the account that pays for it (owner, 27 Nov 2026): a USD account buys a USD holding,
 * its par value, purchase value and fee all in USD, with no "Charged in" row. A currency set by hand stays, and then
 * "Charged in" asks what left the account when the two differ. A draft that already agrees is returned as it came.
 */
export function followPayer(draft: NewAssetDraft, payerCurrency: string | null | undefined): NewAssetDraft {
  if (draft.currencyByHand || !payerCurrency || draft.currency === payerCurrency) return draft;
  return { ...draft, currency: payerCurrency, purchases: draft.purchases.map((purchase) => ({ ...purchase, charged: '' })) };
}

/** What a purchase needs to know about the account that paid: its currency, whether it is a card, and whether it is past. */
export interface BuyPayment {
  cashCurrency: string;
  isCard: boolean;
  /**
   * Dated before the day the paying account is counted from (`isPastDefault`, the rule past purchases follow
   * everywhere): it was bought before the account was added, so its balance does not move.
   */
  past?: boolean;
  /**
   * The goal whose money waits in the paying account (its Kept in, or reserved there for it alone): the buy is tagged
   * to it, so the reserved money becomes the holding (owner, 28 Nov 2026). Paid with says so under the row.
   */
  goalId?: string | null;
}

/** Whether a purchase takes its money from the account it names: an account, and not dated before it was added. */
export const movesAccount = (purchase: Pick<PurchaseDraft, 'moneyId'>, pay: BuyPayment | undefined): boolean => paidByAccount(purchase) && !pay?.past;

const isBlank = (purchase: PurchaseDraft) => [purchase.units, purchase.cost, purchase.fee].every((typed) => typed.trim() === '');

/**
 * One purchase, by Trade's rules: `draftToInput` for the figures and the card's facts, `withCharged` for another
 * currency. Null for a purchase that records nothing: a later one left as it was drawn, or one no account paid for
 * with nothing typed. Throws with a message meant for the screen.
 */
export function planPurchase(draft: NewAssetDraft, index: number, today: string, pay: BuyPayment | undefined): PlannedPurchase | null {
  const purchase = draft.purchases[index];
  if (!purchase) return null;
  const blank = isBlank(purchase);
  // A purchase added and left untouched is not one; the first always asks what paid, so a save says where it came from.
  if (blank && index > 0 && purchase.moneyId === '') return null;
  if (purchase.moneyId === '') throw new Error('Choose what paid for it');
  const moves = movesAccount(purchase, pay);
  // A holding with nothing bought yet: owned, but no purchase to record.
  if (blank && !moves) return null;
  const bought = acquiredOn(purchase.on, today);
  const byMoney = byMoneyItem(draft.itemId, draft.typedInstead);
  const card = moves && (pay?.isCard ?? false);
  const input = draftToInput(
    {
      kind: 'buy',
      // Not opened yet: the save puts the new holding's id on it.
      accountId: 'new',
      occurredOn: bought.on,
      units: purchase.units,
      gross: purchase.cost,
      fee: purchase.fee,
      tax: '',
      cashAccountId: moves ? purchase.moneyId : '',
      goalId: moves ? (pay?.goalId ?? '') : '',
      parts: [],
      spendCategoryId: purchase.spendCategoryId,
      mcc: purchase.mcc,
      cardId: purchase.cardId,
    },
    draft.currency,
    today,
    byMoney,
    card,
  );
  const cashCurrency = moves ? (pay?.cashCurrency ?? draft.currency) : draft.currency;
  const { accountId: _new, ...rest } = moves ? withCharged(input, purchase.charged, draft.currency, cashCurrency) : input;
  return { index, input: rest, cashCurrency };
}

/**
 * Turns what the owner typed into the account, profile, purchases and first estimate to write. `pays` says, purchase
 * by purchase, what the account that paid is (`BuyPayment`). Throws with a message meant for the screen.
 */
export function planNewAsset(draft: NewAssetDraft, today: string, pays: readonly (BuyPayment | undefined)[] = []): NewAssetPlan {
  const item = chosenItem(draft.itemId, draft.typedInstead);
  const { behaviour } = item;
  const holding = behaviour.opens === 'holding' ? behaviour : null;
  const name = draft.name.trim();
  if (!name) throw new Error('Give this asset a name');

  const trades: NewAssetPlan['trades'] = [];
  let openingBalanceMinor = 0;
  let openedOn = today;
  let acquired: NewAssetPlan['acquired'] = null;

  if (needsPurchases(draft.itemId, draft.typedInstead)) {
    for (let index = 0; index < draft.purchases.length; index += 1) {
      const planned = planPurchase(draft, index, today, pays[index]);
      if (!planned) continue;
      trades.push(planned);
      // The holding was acquired with its earliest purchase, at the precision that purchase was typed.
      const bought = acquiredOn(draft.purchases[index]!.on, today);
      if (!acquired || bought.on < acquired.on) acquired = bought;
    }
  } else if (behaviour.opens === 'person') {
    // Money owed has no date row: it is owed from today, whatever it is.
    if (draft.cost.trim() !== '') openingBalanceMinor = parseMajor(draft.cost, draft.currency);
    if (openingBalanceMinor < 0) throw new Error('A cost cannot be negative');
  } else {
    // The year is always asked, so the tax report has one even before a cost is known.
    acquired = acquiredOn(draft.acquired, today);
    if (draft.cost.trim() !== '') {
      openingBalanceMinor = parseMajor(draft.cost, draft.currency);
      if (openingBalanceMinor < 0) throw new Error('A cost cannot be negative');
      openedOn = acquired.on;
    }
  }

  let valuation: NewAssetPlan['valuation'] = null;
  if ((needsEstimate(draft.itemId, draft.typedInstead) || byMoneyItem(draft.itemId, draft.typedInstead)) && draft.estimate.trim() !== '') {
    valuation = { asOf: today, valueMinor: parseMajor(draft.estimate, draft.currency), basis: 'estimate' };
    if (valuation.valueMinor < 0) throw new Error('An estimate cannot be negative');
  }

  // The ledger names the account after the person, so "Who" left empty simply means what this is called.
  const personName = draft.personName.trim() || name;

  return {
    account: { name, kind: 'asset', subtype: holding ? holding.subtype : 'receivable', currency: draft.currency, openingBalanceMinor, openedOn },
    profile: holding
      ? {
          assetKind: holding.assetKind,
          planGroup: holding.planGroup,
          unitKind: holding.unitKind,
          lotSize: holding.lotSize,
          // Every asset item files under a table; only a debt's section is null, and no debt reaches here.
          coretaxSection: item.section ?? 'lainnya',
          coretaxCode: item.code,
          acquiredYear: acquired ? Number(acquired.on.slice(0, 4)) : null,
        }
      : null,
    acquired: holding ? acquired : null,
    person: behaviour.opens === 'person' ? { direction: behaviour.direction, personName, coretaxCode: item.code, balanceMinor: openingBalanceMinor } : null,
    trades,
    valuation,
    rateNeededMinor: openingBalanceMinor,
    rateDate: openedOn,
  };
}
