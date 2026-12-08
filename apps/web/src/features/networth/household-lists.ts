import { convertMinor, type RingColour, SHEET_SECTION_LABELS, SHEET_SECTIONS, sheetSectionOf, sumToBase } from '@expanses/core';
import type { AccountSubtype } from '@expanses/db';
import { SUBTYPE_LABELS } from '../../lib/account-types';
import type { AssetProfileRow, AssetValueRow, PersonDebtRow } from '@expanses/db';
import { type AssetDrawer, type AssetGroup, type AssetGrouping, type AssetRow, groupAssets, liveGroups, totalOf } from './asset-rows';
import { type DebtDrawer, type DebtGroup, type DebtInputs, type DebtKind, type DebtRow, DEBT_GROUP_LABELS, type DebtSheet, groupDebts } from './debt-rows';
import { sortByName } from './by-name';
import { type JointStatus, memberName, ownerRing, receivedAmount, receivedBaseMinor, receivedDebtIcon, type ReceivedItem } from './joint-rows';
import { debtKind, type RowKind, rowKindOf } from './sheet-drawers';

/*
 * The household's Assets and Liabilities pages (owner, 12 Nov: "one square per kind"): with one tax ID, the total, the
 * squares and the list count both people — this phone's own accounts as they always were, and every item the other
 * shares, at its shared balance — one list per kind mixing the two, each row knowing whose it is.
 *
 * Given the same rates, both phones draw the same page: only what the group holds counts — this phone's own accounts
 * that were sent (`ownSentAccountIds`) and the other's items — a figure is the same sum of the same per-amount
 * conversions whichever phone adds it, a received item is filed by the facts its owner's phone files it by (its subtype
 * and `sheet`), and rows are put by name, both people's mixed (owner, 8 Dec 2026). A foreign row is counted at the
 * base figure its owner's phone valued it at (`ItemSummary.base`), so a rate that differs between the phones moves
 * nothing; only an owner on an older build leaves the other phone to convert it at its own rate. An own account
 * that was never sent is listed apart, "Only on this phone", and counted in nothing here. Only shared items and their
 * shared balances are read; nothing private of the other's ever reaches this phone. An owner on an older build sends no
 * `sheet`, so their gold or mortgage files by subtype until both phones update.
 */

export interface Household {
  /** This phone's member id. */
  me: string;
  /** The group's members, in the order every phone derives alike. */
  members: readonly string[];
  names: Record<string, string>;
  /** What the other members share (`receivedItems`, the active group's only). */
  received: readonly ReceivedItem[];
  /** Rates for the received items' currencies, as the household's Net worth converts them. */
  ratesToBase: Readonly<Record<string, number>>;
}

/**
 * The household, once everything it needs is in: the joint status, its data, and which own accounts were sent. Anything
 * short of that — no group, loading, failed (offline) — is null, and the page draws this phone's own view as it always
 * did rather than waiting: Assets and Liabilities never hang on the household.
 */
export function householdFrom(
  joint: { status: JointStatus; data: Household | null },
  sentIds: readonly string[] | undefined,
): { household: Household; sent: ReadonlySet<string> } | null {
  if (joint.status !== 'joint' || !joint.data || !sentIds) return null;
  const { me, members, names, received, ratesToBase } = joint.data;
  return { household: { me, members, names, received, ratesToBase }, sent: new Set(sentIds) };
}

/** Whose a row is: the member's name, for a screen reader, and the ring their rows wear (`ownerRing`). */
export interface OwnerMark {
  name: string;
  ring: string | null;
}

/** Whose a row is, as its ring draws it: the member's name and the ring of their colour in `owners.rings`. */
export function ownerMark(owners: { names: Record<string, string>; rings: Readonly<Record<string, RingColour>> }, member: string): OwnerMark {
  return { name: memberName(owners.names, member), ring: ownerRing(owners.rings, member) };
}

/** A total of two parts, or null with every missing rate named, as `totalOf` adds a page's groups. */
function plus(a: { totalMinor: number | null; missing: readonly string[] }, b: { totalMinor: number | null; missing: readonly string[] }): { totalMinor: number | null; missing: string[] } {
  return totalOf([a, b]);
}

/**
 * Rows by name, both people's mixed in one list (owner, 8 Dec 2026): the same order on every phone. Two rows of the very
 * same name are put in the group's member order, then by currency, so even they agree.
 */
function byName<T extends { owner?: string; name: string; currency: string }>(members: readonly string[], rows: readonly T[]): T[] {
  const place = (row: T) => {
    const index = members.indexOf(row.owner ?? '');
    return index < 0 ? members.length : index;
  };
  return sortByName(rows, (a, b) => place(a) - place(b) || (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0));
}

/** A received row as one amount of a `sumToBase`: its owner's base figure when it carries one, else its own balance. */
const amountOf = (row: { valueMinor: number; currency: string; ownerBaseMinor?: number }, baseCurrency: string) =>
  row.ownerBaseMinor !== undefined ? { minor: row.ownerBaseMinor, currency: baseCurrency } : { minor: row.valueMinor, currency: row.currency };

const KNOWN_SUBTYPE = (subtype: string): AccountSubtype | undefined => (subtype in SUBTYPE_LABELS ? (subtype as AccountSubtype) : undefined);

/** A received asset as an Assets row: filed by the same two facts its owner's phone files it by. */
function receivedAssetRow(item: ReceivedItem, baseCurrency: string): AssetRow & { kind: RowKind } {
  const code = item.sheet?.code ?? null;
  const section = sheetSectionOf({ code, subtype: item.subtype });
  const counted = receivedAmount(item, baseCurrency);
  return {
    // Its owner's base figure, when it carries one: what every total over it counts (`amountOf`).
    ...(counted.currency !== item.currency ? { ownerBaseMinor: counted.minor } : {}),
    accountId: item.itemId,
    name: item.name,
    planGroup: 'liquid',
    valueMinor: item.balanceMinor,
    currency: item.currency,
    method: '',
    coretax: '',
    stale: false,
    sold: false,
    due: false,
    pockets: null,
    missing: [],
    converted: false,
    kind: rowKindOf(section, { accountId: item.itemId, code }, () => KNOWN_SUBTYPE(item.subtype)),
    section,
    person: null,
    owner: item.owner,
    received: true,
  };
}

type ReceivedAssetRow = AssetRow & { kind: RowKind; pocketOf?: ReceivedItem['pocketOf'] };

/**
 * A received account with pockets as one row, as its owner's phone draws it (`groupAssets`): each pocket is an item of
 * its own, and every pocket of one account names it (`pocketOf`), so the pockets of one owner's account filed in one
 * drawer become one row — the account's name, their total in the base currency (each pocket converted on its own, a
 * missing rate named), known by the account's one-way id, which opens the pockets read-only. A pocket from an owner on
 * an older build names no account and stays a row of its own.
 */
function foldReceivedPockets(rows: readonly ReceivedAssetRow[], baseCurrency: string, ratesToBase: Readonly<Record<string, number>>): ReceivedAssetRow[] {
  const keyOf = (row: ReceivedAssetRow) => (row.pocketOf ? `${row.owner}\u0000${row.pocketOf.id}\u0000${row.kind.key}` : null);
  const pocketsOf = new Map<string, ReceivedAssetRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key) pocketsOf.set(key, [...(pocketsOf.get(key) ?? []), row]);
  }
  const out: ReceivedAssetRow[] = [];
  const done = new Set<string>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) {
      out.push(row);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const pockets = pocketsOf.get(key)!;
    const total = sumToBase({ amounts: pockets.map((p) => amountOf(p, baseCurrency)), baseCurrency, ratesToBase });
    const { ownerBaseMinor: _ownerBaseMinor, ...account } = row;
    out.push({
      ...account,
      accountId: row.pocketOf!.id,
      name: row.pocketOf!.name,
      valueMinor: total.totalMinor ?? 0,
      currency: baseCurrency,
      method: 'Pockets',
      coretax: 'Each pocket files its own row',
      pockets: pockets.length,
      missing: total.missing,
      converted: pockets.some((pocket) => pocket.currency !== baseCurrency),
    });
  }
  return out;
}

/**
 * The Assets page's groups for the household: `own` (this phone's live groups, as `groupAssets` read them) with every
 * shared asset of the other members filed into the same sections and drawers. A section or drawer's figure is its own
 * part as before plus the received items in it, converted at `ratesToBase`; a missing rate blanks it and is named. An
 * account of theirs with pockets is one row (`foldReceivedPockets`), its figures still added up a pocket at a time.
 */
export function householdAssetGroups(own: readonly AssetGroup[], household: Household, baseCurrency: string): AssetGroup[] {
  const received: ReceivedAssetRow[] = household.received
    .filter((item) => item.kind === 'asset' && household.members.includes(item.owner))
    .map((item) => ({ ...receivedAssetRow(item, baseCurrency), ...(item.pocketOf ? { pocketOf: item.pocketOf } : {}) }));
  const sumOf = (rows: readonly AssetRow[]) => sumToBase({ amounts: rows.map((row) => amountOf(row, baseCurrency)), baseCurrency, ratesToBase: household.ratesToBase });
  return SHEET_SECTIONS.flatMap((section): AssetGroup[] => {
    const mine = own.find((group) => group.group === section);
    const theirs = received.filter((row) => row.section === section);
    if (!mine && theirs.length === 0) return [];
    const shown = foldReceivedPockets(theirs, baseCurrency, household.ratesToBase).map(({ pocketOf: _pocketOf, ...row }) => row);
    const rows = byName(household.members, [...(mine?.rows ?? []).map((row) => ({ ...row, owner: household.me })), ...shown]);
    const drawers = new Map<string, AssetDrawer>();
    for (const row of rows) {
      const drawer = drawers.get(row.kind.key) ?? { key: row.kind.key, label: row.kind.label, rows: [], totalMinor: 0, missing: [] };
      drawer.rows.push(row);
      drawers.set(row.kind.key, drawer);
    }
    const nothing = { totalMinor: 0, missing: [] };
    const folded = [...drawers.values()].map((drawer) => {
      const ownPart = mine?.drawers.find((each) => each.key === drawer.key) ?? nothing;
      // Each received item on its own — a pocket at its own currency, never its account's rounded total.
      return { ...drawer, ...plus(ownPart, sumOf(theirs.filter((row) => row.kind.key === drawer.key))) };
    });
    return [{ group: section, label: mine?.label ?? SHEET_SECTION_LABELS[section], ...plus(mine ?? nothing, sumOf(theirs)), rows, drawers: folded }];
  });
}

const DEBT_ORDER: DebtKind[] = ['loan', 'card', 'person'];
const debtKindOf = (subtype: string): DebtKind => (subtype === 'credit_card' ? 'card' : subtype === 'payable' ? 'person' : 'loan');

/** A received debt as a Liabilities row, in its own currency and the base; one owing nothing is left out, as an own one is. */
function receivedDebtRow(item: ReceivedItem, baseCurrency: string, ratesToBase: Readonly<Record<string, number>>): DebtRow | null {
  if (item.balanceMinor <= 0) return null;
  // Its owner's own base figure and rate, when it carries them: both phones show and count the same.
  const carried = item.currency !== baseCurrency && item.base?.currency === baseCurrency ? item.base : null;
  const rate = item.currency === baseCurrency ? null : (carried?.rate ?? ratesToBase[item.currency] ?? null);
  const known = item.currency === baseCurrency || (rate !== null && rate > 0);
  return {
    key: item.itemId,
    kind: debtKindOf(item.subtype),
    accountId: item.itemId,
    personName: null,
    name: item.name,
    detail: '',
    icon: receivedDebtIcon(item),
    last4: null,
    minor: item.balanceMinor,
    currency: item.currency,
    baseMinor: item.currency === baseCurrency ? item.balanceMinor : carried ? receivedBaseMinor(item, baseCurrency, ratesToBase) : known ? convertMinor(item.balanceMinor, item.currency, baseCurrency, rate!) : null,
    missing: known ? null : item.currency,
    rate: known ? rate : null,
    owner: item.owner,
    received: true,
  };
}

/**
 * The Liabilities page's sheet for the household: `own` (as `groupDebts` read it) with every shared debt of the other
 * members in the same groups and drawers. `items` is this phone's own loans' catalogue items, by account; a received
 * loan brings its own. What falls due within a year stays this phone's own reading: a summary carries no schedule.
 */
export function householdDebtSheet(own: DebtSheet, household: Household, baseCurrency: string, items: Readonly<Record<string, string>> = {}): DebtSheet {
  const received = household.received
    .filter((item) => item.kind === 'liability' && household.members.includes(item.owner))
    .flatMap((item) => receivedDebtRow(item, baseCurrency, household.ratesToBase) ?? []);
  const itemOf = new Map<string, string | null>(household.received.map((item) => [item.itemId, item.sheet?.item ?? null]));
  // A received debt counts its base figure (its owner's, when carried); one with no rate is left to name the rate.
  const sumOf = (rows: readonly DebtRow[]) =>
    sumToBase({ amounts: rows.map((row) => (row.baseMinor !== null ? { minor: row.baseMinor, currency: baseCurrency } : { minor: row.minor, currency: row.currency })), baseCurrency, ratesToBase: household.ratesToBase });
  const nothing = { totalMinor: 0, missing: [] };
  const groups = DEBT_ORDER.flatMap((kind): DebtGroup[] => {
    const mine = own.groups.find((group) => group.kind === kind);
    const theirs = received.filter((row) => row.kind === kind);
    if (!mine && theirs.length === 0) return [];
    const rows = byName(household.members, [...(mine?.rows ?? []).map((row) => ({ ...row, owner: household.me })), ...theirs]);
    const drawers = new Map<string, DebtDrawer>();
    for (const row of rows) {
      const found = debtKind(row.received ? (itemOf.get(row.key) ?? null) : (items[row.accountId ?? ''] ?? null), row.icon);
      const drawer = drawers.get(found.key) ?? { key: found.key, label: found.label, rows: [], totalMinor: 0, missing: [] };
      drawer.rows.push(row);
      drawers.set(found.key, drawer);
    }
    const folded = [...drawers.values()].map((drawer) => {
      const ownPart = mine?.drawers.find((each) => each.key === drawer.key) ?? nothing;
      return { ...drawer, ...plus(ownPart, sumOf(drawer.rows.filter((row) => row.received))) };
    });
    return [{ kind, label: mine?.label ?? DEBT_GROUP_LABELS[kind], ...plus(mine ?? nothing, sumOf(theirs)), rows, drawers: folded }];
  });
  return { ...own, groups, total: totalOf(groups) };
}

/**
 * The household's Assets page from this phone's own values: the own accounts that were sent, merged with the other's
 * items (`householdAssetGroups`), and — apart, counted in nothing — the own accounts that were not. An account with
 * pockets is one row on both phones: here as `groupAssets` folds it, there as `foldReceivedPockets` does.
 */
export function householdAssetPage(
  values: readonly AssetValueRow[],
  profiles: readonly AssetProfileRow[],
  grouping: AssetGrouping,
  household: Household,
  sent: ReadonlySet<string>,
): { live: AssetGroup[]; total: { totalMinor: number | null; missing: string[] }; onlyHere: AssetRow[] } {
  const shared = liveGroups(groupAssets(values.filter((value) => sent.has(value.accountId)), [...profiles], grouping));
  const live = householdAssetGroups(shared, household, grouping.baseCurrency);
  const kept = liveGroups(groupAssets(values.filter((value) => !sent.has(value.accountId)), [...profiles], grouping));
  return { live, total: totalOf(live), onlyHere: kept.flatMap((group) => group.rows).map((row) => ({ ...row, owner: household.me })) };
}

/** A person's debts split by which of their accounts were sent, each part's total its own loans' balances. */
function splitPeople(people: readonly PersonDebtRow[], keep: (accountId: string) => boolean): PersonDebtRow[] {
  return people.flatMap((person) => {
    const loans = person.loans.filter((loan) => keep(loan.accountId));
    if (loans.length === 0) return [];
    if (loans.length === person.loans.length) return [person];
    return [{ ...person, loans, totalMinor: loans.reduce((sum, loan) => sum + loan.balanceMinor, 0) }];
  });
}

/**
 * The household's Liabilities page from this phone's own inputs: the own debts that were sent, merged with the other's
 * (`householdDebtSheet`), and — apart, counted in nothing — the own debts that were not. Paid-off loans and the due
 * split stay this phone's own reading of all its debts.
 */
export function householdDebtPage(input: DebtInputs, household: Household, sent: ReadonlySet<string>, today?: string): { sheet: DebtSheet; onlyHere: DebtRow[] } {
  const only = (keep: boolean) => ({
    ...input,
    // Assets stay in: a loan's asset is looked up among them. Only the liabilities are split.
    accounts: input.accounts.filter((account) => account.kind !== 'liability' || sent.has(account.id) === keep),
    people: splitPeople(input.people, (accountId) => sent.has(accountId) === keep),
  });
  const all = groupDebts(input, today);
  const shared = groupDebts(only(true), today);
  const kept = groupDebts(only(false), today);
  return {
    sheet: { ...householdDebtSheet(shared, household, input.baseCurrency, input.items ?? {}), cleared: all.cleared, due: all.due },
    onlyHere: kept.groups.flatMap((group) => group.rows).map((row) => ({ ...row, owner: household.me })),
  };
}
