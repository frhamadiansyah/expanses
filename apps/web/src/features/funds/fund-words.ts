import { dayMonth, type FundLine, monthName, parseMajor } from '@expanses/core';
import { type AccountRow, isPrivateFundAccount } from '@expanses/db';
import { SPENDABLE_SUBTYPES } from '../../lib/account-types';
import { moneyHolders } from '../../lib/queries';
import { bareFigure } from '../networth/debt-rows';

/*
 * A sinking fund as every screen says it (owner, 27 Nov 2026, mockup "Sinking funds"): one row "Sinking fund · None or
 * an account ›" with a grey line under it, the same on a budget's sheet and a bill's settings; and on a fund's own row
 * (the account page, a bill's page) "X of Y · paid in Month" under a bar. Pure, so the words are tested on their own.
 */

/** "750.000 a month until January, then 250.000 a month", or "250.000 a month · paid in January". */
export function fundLineWords(line: FundLine, currency: string): string {
  if (line.kind === 'catch-up') {
    return `${bareFigure(line.monthlyMinor, currency)} a month until ${monthName(line.untilMonth, 'long')}, then ${bareFigure(line.thenMinor, currency)} a month`;
  }
  return `${bareFigure(line.monthlyMinor, currency)} a month · paid in ${monthName(line.dueMonth, 'long')}`;
}

/**
 * A budget's fund that has reserved nothing yet (option 1, owner 3 Dec 2026): "Starts 25 Dec · 400.000 a month · paid in
 * March", in place of an empty "0 of 1.200.000" bar until its first mark.
 */
export function fundStartsWords(startsOn: string, monthlyMinor: number, dueMonth: string, currency: string): string {
  return `Starts ${dayMonth(startsOn)} · ${bareFigure(monthlyMinor, currency)} a month · paid in ${monthName(dueMonth, 'long')}`;
}

/** The grey line under a budget's Sinking fund row, with "Starts 25 Dec · " before it while the fund waits for its first mark. */
export function fundSheetLine(line: FundLine, currency: string, startsOn: string | null): string {
  const words = fundLineWords(line, currency);
  return startsOn ? `Starts ${dayMonth(startsOn)} · ${words}` : words;
}

/** Reserved as typed under a Sinking fund row, as a figure: empty is nothing; throws, in words, when it cannot be read. */
export function reservedOf(typed: string, currency: string): number {
  const figure = typed.trim();
  if (!figure) return 0;
  try {
    return parseMajor(figure, currency);
  } catch {
    throw new Error('Reserved cannot be read — type a figure');
  }
}

/** Reserved's grey hint: where the money is, and that no month's budget counts it. */
export const reservedHint = (accountName: string): string => `In ${accountName} now · not counted in a budget.`;

/**
 * The grey line under a bill's Sinking fund row (owner, 4 Dec 2026, 5A, mockup frame 9): which budget page the bill is
 * on, so it is never a guess. With a fund (`line`): "233.334 a month until March · on the Monthly budget"; with None:
 * "Paid whole in March · on the Yearly budget".
 */
export function billPageWords(line: FundLine | null, dueMonth: string, currency: string): string {
  if (!line) return `Paid whole in ${monthName(dueMonth, 'long')} · on the Yearly budget`;
  return `${bareFigure(line.monthlyMinor, currency)} a month until ${monthName(dueMonth, 'long')} · on the Monthly budget`;
}

/** A bill's fund: "375.000 a month · paid in June". */
export function billFundWords(monthlyMinor: number, dueMonth: string, currency: string): string {
  return `${bareFigure(monthlyMinor, currency)} a month · paid in ${monthName(dueMonth, 'long')}`;
}

/** "1.875.000 of 4.500.000 · paid in June", with the monthly figure between when given (a bill's page). */
export function fundProgressWords(savedMinor: number, targetMinor: number, dueMonth: string | null, currency: string, monthlyMinor?: number | null): string {
  const parts = [`${bareFigure(savedMinor, currency)} of ${bareFigure(targetMinor, currency)}`];
  if (monthlyMinor != null && monthlyMinor > 0) parts.push(`${bareFigure(monthlyMinor, currency)} a month`);
  if (dueMonth) parts.push(`paid in ${monthName(dueMonth, 'long')}`);
  return parts.join(' · ');
}

/**
 * The name of the account a fund is kept in, as this phone can say it: the account's own name when it is held here; a
 * partner's own account in a shared workspace, which never leaves their phones, by the name its holder's phone sent with
 * whose it is — a bill's fund, "Tabungan Tagihan · Wife’s" (`sent`, 0150) — else "Private account" (Q2 option a); an id
 * from before that, which this phone cannot look up, "Another account".
 */
export function fundAccountName(accounts: readonly Pick<AccountRow, 'id' | 'name'>[], accountId: string, sent?: string | null): string {
  return accounts.find((account) => account.id === accountId)?.name ?? (sent || (isPrivateFundAccount(accountId) ? 'Private account' : 'Another account'));
}

/** Whether a fund's account is one held on this phone: only then can it be opened or changed from here. */
export function fundAccountHeld(accounts: readonly Pick<AccountRow, 'id'>[], accountId: string | null): boolean {
  return accountId === null || accounts.some((account) => account.id === accountId);
}

/** The accounts a fund can be set aside in: money held for spending or saving (no card, no loan), in `currency`. */
export function fundAccountsOf(accounts: readonly AccountRow[], currency: string, keep: string | null = null): AccountRow[] {
  return moneyHolders(accounts).filter(
    (account) => account.id === keep || (account.kind === 'asset' && SPENDABLE_SUBTYPES.includes(account.subtype) && (account.currency ?? currency) === currency),
  );
}

/** The letters an account's mark shows: "BCA" for BCA Tahapan's first word when short and upper case, else initials. */
export function accountLetters(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  if (first.length <= 4 && first === first.toUpperCase() && /[A-Z]/.test(first)) return first;
  return words
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
}

/** The bar's parts, each a share of the target: green what is saved and held, red what the account is missing. */
export function fundBarParts(coveredMinor: number, shortMinor: number, targetMinor: number): { saved: number; missing: number } {
  if (targetMinor <= 0) return { saved: 0, missing: 0 };
  const saved = Math.min(1, Math.max(0, coveredMinor) / targetMinor);
  const missing = Math.min(1 - saved, Math.max(0, shortMinor) / targetMinor);
  return { saved, missing };
}
