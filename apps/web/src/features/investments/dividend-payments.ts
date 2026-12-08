import { currencyInfo, formatMinor, sumToBase, type YahooDividend } from '@expanses/core';
import { type TradeDraft, typedAmount } from '../networth/trade-form';

/*
 * Passive income's Payments list (owner, 7 Dec 2026, "build d1"; mockups 2026-12-07-dividends-received and
 * -dividends-chart-tap): every dividend and coupon of the year, one row each, oldest first.
 *
 * - Received ✓: a dividend recorded on the holding (share › Dividend, or from a row here), at what was recorded after
 *   tax. Received this year is their sum — what was recorded, no longer the estimate.
 * - Expected: a payment the history says is coming, not yet recorded, at its estimate after tax ("~").
 * - Late: an expected payment whose usual pay day has passed with nothing recorded.
 * Still to come is the expected and late estimates together.
 *
 * Matching: a recorded dividend counts as the share's nearest payment still unrecorded that had gone ex by its date,
 * however long ago — so recording from a late row always ticks it, and never one past a nearer unrecorded payment
 * (coordinator fix, 7 Dec 2026, on the owner's "nearest its date"). Only when none has gone ex may it take one going
 * ex within about two months after it (a coupon recorded a day early). One with neither is a ✓ row of its own. Bonds'
 * coupons follow the same rows, a coupon's day standing in for the ex-date.
 *
 * Months are the month the money arrives (owner, 7 Dec 2026, R2 "B"): a received payment in the month it was paid, an
 * expected or late one in the month it should land (its ex-date and the usual wait). The year is the money arriving
 * in it: a December ex-date paid in January belongs to January's year, and last December's, never recorded, shows late
 * in this January. The hero's bars and the Month by month list both read these months; the ex-date is kept on a row
 * for matching and the form's note only, never shown in the list.
 */

const DAY = 86_400_000;
/**
 * "About two months": how far ahead of a payment going ex a recorded one may still be that payment's, and the longest
 * gap after an ex-date that teaches a share its usual wait.
 */
const MATCH_DAYS = 62;
/** The wait a share with no dividend recorded before is given: four weeks, the top of the usual two to four. */
const DIVIDEND_WAIT_DAYS = 28;
/** A coupon is paid on its day: no wait. */
const COUPON_WAIT_DAYS = 0;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const shiftDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** The same day a year on; 29 February falls back to the 28th. */
const yearOn = (date: string) => {
  const next = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
  return next.endsWith('-02-29') ? next.replace('-02-29', '-02-28') : next;
};

/** One payer the history knows: a listed share (every holding of it together) or a bond with coupon terms. */
export interface PaymentPayer {
  /** The security's id for a share, the bond's account id for a bond. */
  key: string;
  /** The ticker, or the bond's name. */
  title: string;
  currency: string;
  kind: 'dividend' | 'coupon';
  /** The holdings that record its payments: a share at two brokers has two. */
  accountIds: readonly string[];
  /** Units held now, and at the end of a day. */
  unitsMicro: number;
  unitsOn: (date: string) => number;
  /** Ex-dates (a coupon's day) and the amount per unit, oldest first; null when it could not be read. */
  payments: readonly YahooDividend[] | null;
  /** A bond's tax from its terms; null for a share, whose rate is read off its recorded dividends. */
  taxBps: number | null;
}

/** A dividend or coupon recorded on a holding (an `income` trade), in the holding's currency. */
export interface RecordedIncome {
  id: string;
  accountId: string;
  occurredOn: string;
  grossMinor: number;
  taxMinor: number;
  cashAccountId: string | null;
  transactionId: string | null;
}

export type PaymentStatus = 'received' | 'expected' | 'late';

export interface PaymentRow {
  key: string;
  status: PaymentStatus;
  /** `income`: recorded on a holding no history knows (a fund named by hand). */
  kind: 'dividend' | 'coupon' | 'income';
  title: string;
  /** The holding it was recorded on, or the one to record it on. */
  accountId: string;
  exDate: string | null;
  /** The ex-date and the usual wait after it: the day it should have landed by. */
  expectedOn: string | null;
  paidOn: string | null;
  /** 1–12: the month the money arrived, or should arrive. */
  month: number;
  /** In base: what was recorded after tax, or the estimate after tax. */
  amountMinor: number;
  /** Not yet received: the estimate before tax and its tax, in the holding's currency, and where the last one went. */
  estimate: { currency: string; grossMinor: number; taxMinor: number; cashAccountId: string | null } | null;
  recorded: { tradeId: string; transactionId: string | null } | null;
}

export interface PaymentMonth {
  month: number;
  /** Its payments, oldest first. */
  rows: PaymentRow[];
  /** Everything in it, received and estimated. In base. */
  totalMinor: number;
  /** Some of the total is an estimate: written with "~". */
  estimate: boolean;
  /** Who pays in it, each once, in the order they pay. */
  titles: string[];
  /** Received: the recorded figures, after tax. In base. */
  paidMinor: number;
  /** Expected and late: the estimates, after tax. In base. */
  toComeMinor: number;
}

export interface PaymentsYear {
  year: string;
  rows: PaymentRow[];
  receivedMinor: number;
  toComeMinor: number;
  receivedCount: number;
  months: PaymentMonth[];
}

/** A payment the history expects: one it shows, or last year's carried a year on. */
interface Expected {
  exDate: string;
  perShare: number;
  projected: boolean;
}

const bpsOf = (tax: number, gross: number) => (gross > 0 ? Math.round((tax * 10_000) / gross) : 0);
const taxAt = (grossMinor: number, bps: number) => Math.min(grossMinor, Math.round((grossMinor * bps) / 10_000));
const latestFirst = (a: RecordedIncome, b: RecordedIncome) => b.occurredOn.localeCompare(a.occurredOn) || b.id.localeCompare(a.id);

/**
 * The history's payments for a payer, with this year's still to come: last year's that this year has not matched yet,
 * a year on, as the hero's Still to come has always read them (`dividendView`).
 */
function expectedOf(payments: readonly YahooDividend[], year: string): Expected[] {
  const lastYear = String(Number(year) - 1);
  const thisYears = payments.filter((p) => p.exDate.startsWith(year));
  const carried = payments
    .filter((p) => p.exDate.startsWith(lastYear))
    .slice(thisYears.length)
    .map((p) => ({ exDate: yearOn(p.exDate), perShare: p.perShare, projected: true }));
  return [...payments.map((p) => ({ exDate: p.exDate, perShare: p.perShare, projected: false })), ...carried];
}

/**
 * Pairs each recorded payment with the payer's nearest payment still unrecorded that had gone ex by its date, however
 * long before (a dividend is paid after its ex-date, and a late one may be recorded months on); with none, the
 * nearest going ex within about two months after it (a coupon recorded a day early). Each expected payment is taken
 * once, in the order the payments were recorded, so a record never passes over a nearer unrecorded payment.
 */
function matchPayments(expected: readonly Expected[], recorded: readonly RecordedIncome[]): Map<RecordedIncome, Expected> {
  const taken = new Set<Expected>();
  const out = new Map<RecordedIncome, Expected>();
  const ordered = [...recorded].sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id.localeCompare(b.id));
  for (const r of ordered) {
    const open = expected.filter((e) => !taken.has(e));
    const nearest = (list: Expected[]) => list.sort((a, b) => Math.abs(daysBetween(a.exDate, r.occurredOn)) - Math.abs(daysBetween(b.exDate, r.occurredOn)))[0];
    const pick =
      nearest(open.filter((e) => e.exDate <= r.occurredOn)) ?? nearest(open.filter((e) => e.exDate > r.occurredOn && daysBetween(r.occurredOn, e.exDate) <= MATCH_DAYS));
    if (!pick) continue;
    taken.add(pick);
    out.set(r, pick);
  }
  return out;
}

export function dividendPayments(o: {
  payers: readonly PaymentPayer[];
  /** Every payment recorded on a holding, any year: last year's teach each share its pay gap, tax and account. */
  recorded: readonly RecordedIncome[];
  /** A holding no payer covers, for a payment recorded on it: its name and currency; undefined leaves it out. */
  holdingOf: (accountId: string) => { title: string; currency: string } | undefined;
  today: string;
  baseCurrency: string;
  ratesToBase: Readonly<Record<string, number>>;
}): PaymentsYear {
  const year = o.today.slice(0, 4);
  const toBase = (minor: number, currency: string) => sumToBase({ amounts: [{ minor, currency }], baseCurrency: o.baseCurrency, ratesToBase: o.ratesToBase }).totalMinor;
  const rows: PaymentRow[] = [];
  const covered = new Set<string>();
  const recordedOn = (accountIds: readonly string[]) => o.recorded.filter((r) => accountIds.includes(r.accountId));

  // A share with no dividend of its own recorded is taxed at the rate the last dividend on any share was.
  const dividendAccounts = o.payers.filter((p) => p.kind === 'dividend').flatMap((p) => p.accountIds);
  const lastAnyShare = recordedOn(dividendAccounts).filter((r) => r.grossMinor > 0).sort(latestFirst)[0];
  const anyShareBps = lastAnyShare ? bpsOf(lastAnyShare.taxMinor, lastAnyShare.grossMinor) : 0;

  for (const payer of o.payers) {
    for (const id of payer.accountIds) covered.add(id);
    const own = recordedOn(payer.accountIds);
    if (payer.payments === null || toBase(1_000_000, payer.currency) === null) {
      // No history (or no rate): what was recorded still counts, each as its own row.
      for (const r of own.filter((r) => r.occurredOn.startsWith(year))) pushRecorded(r, payer.title, payer.kind, payer.currency, null);
      continue;
    }
    const expected = expectedOf(payer.payments, year);
    const matched = matchPayments(expected, own);
    const paidFor = new Map([...matched].map(([r, e]) => [e, r]));

    // The usual wait: the longest the share has taken to pay after its ex-date, so a normal wait never shows late. A
    // payment recorded more than about two months on was late, not usual, and teaches nothing.
    const gaps = [...matched]
      .filter(([r, e]) => !e.projected && r.occurredOn >= e.exDate)
      .map(([r, e]) => daysBetween(e.exDate, r.occurredOn))
      .filter((gap) => gap <= MATCH_DAYS);
    const wait = gaps.length > 0 ? Math.max(...gaps) : payer.kind === 'coupon' ? COUPON_WAIT_DAYS : DIVIDEND_WAIT_DAYS;
    const last = [...own].sort(latestFirst)[0];
    const lastPaid = own.filter((r) => r.grossMinor > 0).sort(latestFirst)[0];
    const taxBps = payer.taxBps ?? (lastPaid ? bpsOf(lastPaid.taxMinor, lastPaid.grossMinor) : anyShareBps);
    const lastInto = [...own].sort(latestFirst).find((r) => r.cashAccountId !== null)?.cashAccountId ?? null;

    for (const r of own.filter((r) => r.occurredOn.startsWith(year))) pushRecorded(r, payer.title, payer.kind, payer.currency, matched.get(r)?.exDate ?? null);

    for (const e of expected) {
      const expectedOn = shiftDays(e.exDate, wait);
      if (!expectedOn.startsWith(year) || paidFor.has(e)) continue;
      // Shares held the day before the ex-date qualify; one still to come is paid on the shares held now.
      const units = e.projected || e.exDate > o.today ? payer.unitsMicro : payer.unitsOn(shiftDays(e.exDate, -1));
      const grossMinor = Math.round((units / 1_000_000) * e.perShare * 10 ** currencyInfo(payer.currency).exponent);
      if (grossMinor <= 0) continue;
      const taxMinor = taxAt(grossMinor, taxBps);
      rows.push({
        key: `${payer.key}:${e.exDate}`,
        status: o.today > expectedOn ? 'late' : 'expected',
        kind: payer.kind,
        title: payer.title,
        accountId: last?.accountId ?? payer.accountIds[0]!,
        exDate: e.exDate,
        expectedOn,
        paidOn: null,
        month: Number(expectedOn.slice(5, 7)),
        amountMinor: toBase(grossMinor - taxMinor, payer.currency) ?? 0,
        estimate: { currency: payer.currency, grossMinor, taxMinor, cashAccountId: lastInto },
        recorded: null,
      });
    }
  }

  // Recorded on a holding no history knows: a ✓ row of its own.
  for (const r of o.recorded) {
    if (covered.has(r.accountId) || !r.occurredOn.startsWith(year)) continue;
    const holding = o.holdingOf(r.accountId);
    if (holding) pushRecorded(r, holding.title, 'income', holding.currency, null);
  }

  function pushRecorded(r: RecordedIncome, title: string, kind: PaymentRow['kind'], currency: string, exDate: string | null) {
    const amountMinor = toBase(r.grossMinor - r.taxMinor, currency);
    if (amountMinor === null) return;
    rows.push({
      key: `trade:${r.id}`,
      status: 'received',
      kind,
      title,
      accountId: r.accountId,
      exDate,
      expectedOn: null,
      paidOn: r.occurredOn,
      month: Number(r.occurredOn.slice(5, 7)),
      amountMinor,
      estimate: null,
      recorded: { tradeId: r.id, transactionId: r.transactionId },
    });
  }

  const arrives = (r: PaymentRow) => r.paidOn ?? r.expectedOn ?? '';
  rows.sort((a, b) => arrives(a).localeCompare(arrives(b)) || a.title.localeCompare(b.title));
  const months: PaymentMonth[] = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, rows: [], totalMinor: 0, estimate: false, titles: [], paidMinor: 0, toComeMinor: 0 }));
  let receivedMinor = 0;
  let toComeMinor = 0;
  for (const row of rows) {
    const at = months[row.month - 1]!;
    at.rows.push(row);
    at.totalMinor += row.amountMinor;
    if (!at.titles.includes(row.title)) at.titles.push(row.title);
    if (row.status === 'received') {
      receivedMinor += row.amountMinor;
      at.paidMinor += row.amountMinor;
    } else {
      toComeMinor += row.amountMinor;
      at.toComeMinor += row.amountMinor;
      at.estimate = true;
    }
  }
  return { year, rows, receivedMinor, toComeMinor, receivedCount: rows.filter((r) => r.status === 'received').length, months };
}

const monthWord = (month: number) => new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));
/** "14 Apr": the day in a row's line, no year. */
export const shortDay = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** "January": a month row's name, written in full (owner, 7 Dec 2026). */
export const monthName = monthWord;

/** A payment's grey line: "Paid 14 Apr", "Expected ~ 9 Jan", or, late, "Expected 20 Nov" — the ex-date is not said. */
export function paymentLine(row: PaymentRow): string {
  if (row.status === 'received') return `Paid ${shortDay(row.paidOn ?? '')}`;
  return row.status === 'late' ? `Expected ${shortDay(row.expectedOn ?? '')}` : `Expected ~ ${shortDay(row.expectedOn ?? '')}`;
}

/** A month's figure on its row: "~" before a total that holds an estimate; a month with nothing is a plain 0. */
export const monthTotal = (m: PaymentMonth, currency: string) => `${m.estimate ? '~' : ''}${formatMinor(m.totalMinor, currency)}`;

/** A month row as a screen reader hears it: "April, Rp 587.250, ABCD, opens payments"; an empty month just its 0. */
export function monthLabel(m: PaymentMonth, currency: string): string {
  return m.rows.length === 0 ? `${monthWord(m.month)}, ${monthTotal(m, currency)}` : `${monthWord(m.month)}, ${monthTotal(m, currency)}, ${m.titles.join(', ')}, opens payments`;
}

/**
 * What tapping a late or expected row opens: the Dividend (or Coupon) form on that holding, dated today — a payment
 * is recorded on the day it lands, and the form takes no later day — with the estimate before tax, the tax at the
 * usual rate (the share's last recorded dividend's, a bond's terms'), and Deposit method on the account the last one
 * went to (owner, 7 Dec 2026, mockup screen 2). Null for a row already received.
 */
export function paymentPrefill(row: PaymentRow, today: string): { holdingId: string; initial: Partial<TradeDraft> } | null {
  if (row.status === 'received' || !row.estimate) return null;
  const { currency, grossMinor, taxMinor, cashAccountId } = row.estimate;
  return {
    holdingId: row.accountId,
    initial: {
      kind: 'income',
      // The day it was expected, never later than today (owner, 8 Dec 2026): the picker opens beside it to nudge.
      occurredOn: row.expectedOn && row.expectedOn < today ? row.expectedOn : today,
      gross: typedAmount(grossMinor, currency),
      tax: typedAmount(taxMinor, currency),
      ...(cashAccountId ? { cashAccountId } : {}),
    },
  };
}

/** The short grey line over the filled-in form. */
export function prefillNote(row: PaymentRow): string {
  const from = row.kind === 'coupon' ? `the expected coupon, due ${shortDay(row.exDate ?? '')}` : `the expected payment, ex ${shortDay(row.exDate ?? '')}`;
  return `Filled in from ${from}. Change what the bank actually paid.`;
}
