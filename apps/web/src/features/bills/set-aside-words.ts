import { dayMonth, monthName } from '@expanses/core';
import type { SetAsideMonth, SetAsideBillChoice, SetAsideTransfer } from '@expanses/db';
import { bareFigure } from '../networth/debt-rows';

/*
 * The words of a set-aside month and its links (owner, 5 Dec 2026, H5 and option c; mockups
 * 2026-12-05-set-aside-s2.html and 2026-12-05-reserved-no-transfer.html). Pure, so they are tested apart.
 */

/**
 * A month on the bill's page: "Not reserved yet" / "Reserved · already in the account" / "Reserved · 3 Dec transfer"
 * (several: "3 Dec, 9 Dec transfers"); part of it: "100.000 reserved · 3 Dec transfer". Then "200.000 left".
 */
export function setAsideMonthWords(month: SetAsideMonth, currency: string): { status: string; left: string } {
  const left = `${bareFigure(month.leftMinor, currency)} left`;
  // b1 (owner, 5 Dec 2026): a month begun before the update counts by itself; one taken back says so.
  if (month.before) return { status: 'Reserved · before the update', left };
  if (month.reservedMinor <= 0) return { status: month.takenBack ? 'Not reserved' : 'Not reserved yet', left };
  const how = [month.held ? 'already in the account' : null, month.transferDays.length > 0 ? `${month.transferDays.map(dayMonth).join(', ')} ${month.transferDays.length === 1 ? 'transfer' : 'transfers'}` : null]
    .filter(Boolean)
    .join(' · ');
  const head = month.leftMinor > 0 ? `${bareFigure(month.reservedMinor, currency)} reserved` : 'Reserved';
  return { status: how ? `${head} · ${how}` : head, left };
}

/** Under a transfer on a month's page: "Not linked", or what it is linked to — "Health insurance · November". */
export function setAsideTransferLine(transfer: SetAsideTransfer, billId: string, month: string, currency: string): string {
  const others = transfer.linked.filter((link) => !(link.billId === billId && link.month === month));
  if (transfer.linked.length === 0) return 'Not linked';
  if (others.length === 0) return 'Linked';
  const named = others.map((link) => `${link.billName} · ${monthName(link.month, 'long')}`).join(', ');
  return transfer.freeMinor > 0 ? `${named} · ${bareFigure(transfer.freeMinor, currency)} free` : named;
}

/** A bill on a transfer's Bill picker: "December · set aside · 100.000 left". */
export function transferChoiceWords(choice: SetAsideBillChoice, currency: string): { line: string; label: string } {
  const line = `${monthName(choice.month, 'long')} · set aside · ${bareFigure(choice.leftMinor, currency)} left`;
  return { line, label: `${choice.name}, ${line}${choice.linkedMinor > 0 ? `, ${bareFigure(choice.linkedMinor, currency)} linked` : ''}` };
}

/** The transfer's Bill row: "Car tax · December · set aside", "2 bills", or "None". */
export function transferBillValue(linked: SetAsideTransfer['linked']): string {
  if (linked.length === 0) return 'None';
  if (linked.length > 1) return `${linked.length} bills`;
  return `${linked[0]!.billName} · ${monthName(linked[0]!.month, 'long')} · set aside`;
}

/**
 * Which page `/bills/$billId/link` opens (review fix 1): a set-aside month only when the bill page's month row asked for
 * it (`aside`) on a bill saving up; every other way in — Pay's "Link a purchase", Earlier months — links a purchase.
 */
export function linkPageOf(input: { hasFund: boolean; aside: boolean }): 'set-aside' | 'purchase' {
  return input.hasFund && input.aside ? 'set-aside' : 'purchase';
}
