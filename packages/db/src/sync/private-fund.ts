import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../database';
import { meetsVersion, PRIVATE_FUND_MIN_APP_VERSION } from './events/version';

/*
 * A budget's sinking fund kept in a private account (owner, 1 Dec 2026, mockup "two questions" Q2, option a). A budget
 * of a shared workspace can have its fund's money kept in one of its owner's own accounts — accounts never travel, so its
 * id means nothing on the partner's phone and must never leave hers (joint-net-worth §10). In a shared book's log the
 * fund's account is said as `private:<member id>`: kept in that member's own account, which one not said. The fund's
 * other parts — its start, what it carried over, the months kept — travel as before, so both phones read the same plan
 * and the same money set aside.
 *
 * - Capture (`capture.ts`): an account held here goes out as the marker of its owner — this member, or the member a
 *   placeholder stands for. Anything else (a marker, an id from a build before this) goes as it is. Only while every
 *   linked device of this owner reads markers (PRIVATE_FUND_MIN_APP_VERSION): an older one would store her own marker
 *   over her real account and copy it to her other devices, so until then the account goes out as it always did.
 * - Apply (`apply.ts`) and Link my devices (`self/channel.ts`): a marker naming one of this phone's own members never
 *   replaces the own account a row holds here, and is never stored — with no own account here it is written as no
 *   account (the fund reads as none on this phone, and its owner picks the account again). A marker naming anyone else
 *   is stored as it is: the partner's phone holds the marker, never her id.
 * - Readers (`budget-funds.ts`, `books.ts`): a marker of this phone's own member, from wherever it came, reads as no
 *   account, so the owner's own sheet offers the account again rather than locking the row.
 * - A build from before this stores the marker as the account, as it stored her real id before: a fund in an account it
 *   does not hold ("Another account"), read and counted the same.
 * - R14 (repairs.ts): once per shared book, each fund kept in one of this phone's own accounts is sent again in this
 *   form, so an id sent before this build is replaced on the partner's phone.
 */

const PREFIX = 'private:';

/** The account a fund is said to be kept in when it is `memberId`'s own: never an account id. */
export const privateFundAccount = (memberId: string): string => `${PREFIX}${memberId}`;

/** Whether a fund's account is the marker of a member's own account, not an account that can be looked up. */
export const isPrivateFundAccount = (accountId: string | null | undefined): accountId is string => typeof accountId === 'string' && accountId.startsWith(PREFIX);

/** The member whose own account a marker names; null for an account id. */
export const privateFundMember = (accountId: string | null | undefined): string | null => (isPrivateFundAccount(accountId) ? accountId.slice(PREFIX.length) : null);

/** SQL: true when `column` holds the marker of one of this phone's own members (in any shared book here). */
export const ownFundMarker = (column: SQL): SQL => sql`(${column} LIKE 'private:%' AND substr(${column}, 9) IN (SELECT member_id FROM shared_books))`;

/** SQL: a fund's account column as this phone reads it — a marker of its own member is no account. */
export const fundAccountRead = (column: SQL): SQL => sql`(CASE WHEN ${ownFundMarker(column)} THEN NULL ELSE ${column} END)`;

/**
 * The owner's other linked devices on a build before PRIVATE_FUND_MIN_APP_VERSION, by name: while any is, no fund's
 * account is withheld. Empty with no devices linked. A device that has never said its version counts as one of them.
 */
export async function devicesBehindPrivateFund(db: Db): Promise<string[]> {
  const tables = await db.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'self_group'`);
  if (tables.length === 0) return [];
  const [group] = await db.values<[string, string]>(sql`SELECT device_id, state FROM self_group WHERE id = 1`);
  if (!group || group[1] !== 'active') return [];
  const rows = await db.values<[string, string, string | null]>(sql`
    SELECT device_id, name, app_version FROM self_devices WHERE removed_at IS NULL ORDER BY name, device_id`);
  return rows.filter(([id, , version]) => id !== group[0] && !meetsVersion(version, PRIVATE_FUND_MIN_APP_VERSION)).map(([, name]) => name || 'another device');
}

/** Whether this phone's own member ids include `memberId` (a member of any shared book here). */
async function ownMemberTx(tx: Db, memberId: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM shared_books WHERE member_id = ${memberId} LIMIT 1`)).length > 0;
}

/** Whether `accountId` is one of this phone's own accounts (held here, and no placeholder of another member). */
async function ownAccountTx(tx: Db, accountId: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM accounts WHERE id = ${accountId} AND id NOT IN (SELECT account_id FROM book_member_accounts)`)).length > 0;
}

/**
 * The account a fund's field carries out of this phone: an account held here as its owner's marker — the member a
 * placeholder stands for, else `memberId` (this phone's member in the book) — anything else as it is. While a linked
 * device of this owner is on an older build, everything as it is.
 */
export async function fundAccountOut(tx: Db, accountId: string | null, memberId: string): Promise<string | null> {
  if (!accountId || isPrivateFundAccount(accountId)) return accountId;
  const [held] = await tx.values<[string, string | null]>(sql`
    SELECT a.id, (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = a.id LIMIT 1) FROM accounts a WHERE a.id = ${accountId}`);
  if (!held) return accountId;
  if ((await devicesBehindPrivateFund(tx)).length > 0) return accountId;
  return privateFundAccount(held[1] ?? memberId);
}

/**
 * The account a fund received is kept in here: a marker naming one of this phone's own members keeps the own account
 * the row already holds (`stored`), else is written as no account — never stored. Anything else is written as it came.
 */
export async function fundAccountIn(tx: Db, incoming: string | null, stored: string | null): Promise<string | null> {
  const member = privateFundMember(incoming);
  if (member === null || !(await ownMemberTx(tx, member))) return incoming;
  if (stored && !isPrivateFundAccount(stored) && (await ownAccountTx(tx, stored))) return stored;
  return null;
}

/**
 * Link my devices (self channel): the fund columns a row from another of the owner's devices would write, as this phone
 * keeps them. A marker of this phone's own member is never stored (`fundAccountIn`); nor does a row that would leave the
 * fund running with no account (the start month kept, the account gone — what a phone that met her own marker without
 * her account writes) take away the own account this row holds. An end of the fund (account and start month both gone)
 * and a move to another account are written as they came.
 */
export async function keepOwnFundAccountTx(tx: Db, values: Record<string, unknown>, row: Record<string, unknown> | null): Promise<void> {
  if (!('fund_account_id' in values)) return;
  const incoming = (values.fund_account_id ?? null) as string | null;
  const stored = (row?.fund_account_id ?? null) as string | null;
  if (isPrivateFundAccount(incoming)) {
    const kept = await fundAccountIn(tx, incoming, stored);
    if (kept === stored && row) delete values.fund_account_id;
    else values.fund_account_id = kept;
    return;
  }
  if (incoming !== null || !row || !stored || isPrivateFundAccount(stored)) return;
  const startedAfter = 'fund_started_month' in values ? values.fund_started_month : row.fund_started_month;
  if (startedAfter != null && (await ownAccountTx(tx, stored))) delete values.fund_account_id;
}
