import { sql } from 'drizzle-orm';
import type { Database, Db, Tx } from '../database';
import { asResentTx, captureConfigOf, rowResendTx, rowUpsertsTx, type SharedBook, writeChangeSetsTx } from './capture';
import { isPrivateFundAccount, privateFundAccount, privateFundMember } from './private-fund';
import type { Op } from './types';

/*
 * A bill's sinking fund in a shared workspace (owner, 5 Dec 2026, "Family A"; design note
 * docs/superpowers/notes/2026-12-05-family-bill-funds.md). The bill_fund and bill_fund_entry entities carry the fund and
 * its entries to the partner's phone. What is here:
 *
 * - The fund's account, which is one person's own (joint-net-worth §10): it goes out as `private:<member>` with the
 *   account's name and money (`billFundAccountOut`), and the other phone keeps the marker, the name and the money
 *   (`billFundAccountIn`, migration 0150). A marker of this phone's own member never replaces the account it holds.
 * - R17 (`resendBillFundsTx`): the funds and entries held back while a phone in the book could not read them, sent once
 *   every phone can — rows from before 0.5.21, which no clock knows, at a fresh one.
 * - Two funds made for one bill on two phones before either saw the other's (`billFundClashTx`): the one made first stays
 *   the bill's on both phones, the other is put aside — never both counted.
 */

export interface BillFundAccount {
  accountId: string;
  label: string | null;
  currency: string | null;
}

/** The fund's account as it travels: an account held here as whose it is, with its name and money; else as stored. */
export async function billFundAccountOut(tx: Db, values: readonly unknown[], memberId: string): Promise<BillFundAccount | null> {
  const [accountId, label, currency] = values as [string | null, string | null, string | null];
  if (!accountId) return null;
  if (isPrivateFundAccount(accountId)) return { accountId, label: label ?? null, currency: currency ?? null };
  const [held] = await tx.values<[string, string | null, string, string | null]>(sql`
    SELECT a.name, a.currency, w.base_currency, (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = a.id LIMIT 1)
    FROM accounts a JOIN workspaces w ON w.id = a.workspace_id WHERE a.id = ${accountId}`);
  // An id this phone cannot find (a build's leftover): its name and money as kept, never a guess.
  if (!held) return { accountId, label: label ?? null, currency: currency ?? null };
  return { accountId: privateFundAccount(held[3] ?? memberId), label: held[0], currency: held[1] ?? held[2] };
}

/** Whether `accountId` is one of this phone's own accounts (held here, and no placeholder of another member). */
async function ownAccountTx(tx: Db, accountId: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM accounts WHERE id = ${accountId} AND id NOT IN (SELECT account_id FROM book_member_accounts)`)).length > 0;
}

/**
 * The columns an arriving `account` writes here. A marker of this phone's own member keeps the own account the row
 * already holds (the name and money are its own then); anything else is stored as it came, with its name and money.
 * `account_id` is never empty (NOT NULL): a marker of this phone's own member with no own account here is kept as the
 * marker, which reads as an account this phone does not hold, its owner can pick it again.
 */
export async function billFundAccountIn(tx: Db, incoming: BillFundAccount | null, stored: string | null): Promise<[string, unknown][]> {
  if (!incoming?.accountId) return [];
  const member = privateFundMember(incoming.accountId);
  if (member !== null && stored && !isPrivateFundAccount(stored) && (await ownAccountTx(tx, stored))) {
    const own = (await tx.values(sql`SELECT 1 FROM shared_books WHERE member_id = ${member} LIMIT 1`)).length > 0;
    if (own) return [['account_id', stored], ['account_label', null], ['account_currency', null]];
  }
  return [['account_id', incoming.accountId], ['account_label', incoming.label ?? null], ['account_currency', incoming.currency ?? null]];
}

/**
 * The account this phone keeps a bill's fund in, for a round of it put aside on the other phone (`archivedBillId`): the
 * bill's running fund's, else the latest round's put aside here — an account held here, never a marker. Null when none.
 */
export async function heldFundAccountOfBillTx(tx: Db, archivedBillId: unknown): Promise<string | null> {
  if (typeof archivedBillId !== 'string' || archivedBillId === '') return null;
  const [row] = await tx.values<[string]>(sql`
    SELECT account_id FROM sinking_funds WHERE (bill_id = ${archivedBillId} OR archived_bill_id = ${archivedBillId}) AND account_id IS NOT NULL AND account_id NOT LIKE 'private:%'
    ORDER BY CASE WHEN bill_id = ${archivedBillId} THEN 0 ELSE 1 END, archived_at DESC LIMIT 1`);
  return row?.[0] ?? null;
}

/**
 * The round a bill's fund made at `createdAt` became when it was put aside as ended (Stop this bill): where an entry
 * left under the bill's key goes — on the phone that meets the end with such an entry not yet sent, and on the phone
 * that ended it when that entry arrives — so it is kept on both, with the fund it was put in. Null when there is none.
 */
export async function endedRoundOfTx(tx: Db, billId: string, createdAt: unknown): Promise<string | null> {
  if (typeof createdAt !== 'string') return null;
  const [row] = await tx.values<[string]>(sql`
    SELECT bill_id FROM sinking_funds WHERE archived_bill_id = ${billId} AND archived_reason = 'ended' AND created_at = ${createdAt} ORDER BY archived_at DESC, bill_id LIMIT 1`);
  return row?.[0] ?? null;
}

/**
 * Whether a fund's account is another member's own, kept on their phones only (a marker naming someone else): then the
 * account is never changed, nor the fund ended, from this phone. A marker of this phone's own member is not — its owner
 * can always pick the account again.
 */
export async function partnersFundAccountTx(tx: Db, accountId: string | null | undefined): Promise<boolean> {
  const member = privateFundMember(accountId);
  if (member === null) return false;
  return (await tx.values(sql`SELECT 1 FROM shared_books WHERE member_id = ${member} LIMIT 1`).catch(() => [] as unknown[])).length === 0;
}

/** The words a refused change of a partner's fund account says. */
export const PARTNER_FUND_WORDS = "This sinking fund is kept in another person's own account: only they can move it or set it to None";

/* ------------------------------------------------------------------------------------------------ R17 */

/**
 * R17's sending: every fund of the book (funds first, so a receiver never meets an entry before its fund), then every
 * entry; what it removed while held goes by itself (held-removals.ts). A field with a clock goes at it (none `changed`, so a later word
 * still wins); a field with none — a row from before 0.5.21, never sent — goes at a fresh one. Returns how many ops.
 */
export async function resendBillFundsTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const ops: Op[] = [];
  // Each as a resend sends a row (`asResentTx`): one from the log is not sent again; the rest exist from their own clock.
  const resend = await rowResendTx(tx, book);
  for (const entity of ['bill_fund', 'bill_fund_entry'] as const) {
    for (const op of await rowUpsertsTx(tx, book, entity)) {
      if (op.op !== 'upsert') continue;
      const clocks = Object.fromEntries(
        await tx.values<[string, string]>(sql`SELECT field, hlc FROM sync_field_clocks WHERE book_id = ${book.bookId} AND entity = ${entity} AND id = ${op.id}`),
      ) as Record<string, string>;
      const held = Object.fromEntries(Object.entries(clocks).filter(([field]) => field in op.fields));
      const fresh = Object.keys(op.fields).filter((field) => !(field in held));
      const resent = await asResentTx(tx, resend, { ...op, changed: fresh, ...(Object.keys(held).length > 0 ? { clocks: held } : {}) });
      if (resent) ops.push(resent);
    }
  }
  // A removal held goes once, at the clock it was taken back at (held-removals.ts, released by R17): never again here at
  // a fresh clock, which would beat a later re-make of the round or entry by anyone (review, fix/standby-version).
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  return ops.length;
}

/* ------------------------------------------------------------------------------------------- a clash */

/** Where a phone keeps the funds it put aside in a clash, to send at its next repairs pass ('sync.' keys stay here). */
const clashKey = (bookId: string) => `sync.bill-fund-clash.${bookId}`;

/** The key a fund put aside in a clash is kept under: the same on both phones, from the fund's own `created_at`. */
export const clashKeyOf = (billId: string, createdAt: string) => `${billId}~clash~${createdAt}`;

/** Whether a clock of this fund came from another member's device: then the two phones have met over it. */
async function metTx(tx: Db, bookId: string, memberId: string, billId: string): Promise<boolean> {
  const rows = await tx.values<[number]>(sql`
    SELECT 1 FROM sync_field_clocks c JOIN book_devices d ON d.book_id = c.book_id AND d.device_id = substr(c.hlc, 18)
    WHERE c.book_id = ${bookId} AND c.entity = 'bill_fund' AND c.id = ${billId} AND d.member_id <> ${memberId} LIMIT 1`);
  return rows.length > 0;
}

/**
 * Whether this phone's running fund of a bill (made at `createdAt`) is one the other phone put aside: a round of the
 * bill set aside there (`'<bill>~paid~…'`, `'<bill>~clash~…'`) with this fund's own `created_at`, arriving in the same
 * change-set, or already here from that same phone (a change-set split in two) — a round this phone put aside itself
 * (the same round paid twice here starts the next one on the same day) says nothing of what the sender knew. Any order
 * of the ops gives the same answer.
 */
async function putAsideThereTx(tx: Db, billId: string, createdAt: string, arriving: readonly Op[], authorDevice: string | null): Promise<boolean> {
  const prefix = `${billId}~`;
  if (arriving.some((op) => op.entity === 'bill_fund' && op.op === 'upsert' && op.id.startsWith(prefix) && op.fields.createdAt === createdAt)) return true;
  if (authorDevice === null) return false;
  const kept = await tx.values(sql`
    SELECT 1 FROM sinking_funds f JOIN sync_field_clocks c ON c.entity = 'bill_fund' AND c.id = f.bill_id AND c.field = 'createdAt'
    WHERE f.archived_bill_id = ${billId} AND f.archived_at IS NOT NULL AND f.created_at = ${createdAt} AND substr(c.hlc, 18) = ${authorDevice} LIMIT 1`);
  return kept.length > 0;
}

/** Whether a fund starting at `createdAt` is a round of the bill this phone already holds put aside. */
async function roundPutAsideHereTx(tx: Db, billId: string, createdAt: string): Promise<boolean> {
  const rows = await tx.values(sql`SELECT 1 FROM sinking_funds WHERE archived_bill_id = ${billId} AND archived_at IS NOT NULL AND created_at = ${createdAt} LIMIT 1`);
  return rows.length > 0;
}

/**
 * Two funds made for one bill on two phones before either saw the other's (a fund set on a Family bill on each phone
 * before 0.5.21, or on both at once offline): merged field by field, both Reserveds would count. The one made first
 * (`created_at`; a tie, the lower member id) stays the bill's on both phones; the other is put aside under
 * `clashKeyOf(bill, its created_at)`, its entries with it, nothing deleted. Asked by apply for an arriving full upsert
 * of a bill's running fund. Answers 'apply' (go on: nothing clashed, or this phone's fund lost and is put aside here)
 * or 'skip' (this phone's fund stays; the arriving one is put aside on its own phone, which sends that here).
 */
export async function billFundClashTx(
  tx: Db,
  ctx: { bookId: string; memberId: string },
  billId: string,
  fields: Record<string, unknown>,
  authorMember: string | null,
  arriving: readonly Op[] = [],
  authorDevice: string | null = null,
): Promise<'apply' | 'skip'> {
  if (billId.includes('~') || typeof fields.createdAt !== 'string' || fields.archivedAt) return 'apply';
  const [here] = await tx.values<[string, string | null]>(sql`SELECT created_at, archived_at FROM sinking_funds WHERE bill_id = ${billId}`);
  if (!here || here[1] !== null || here[0] === fields.createdAt) return 'apply';
  // The arriving fund is a round this phone already put aside (an edit made there before this phone's payment reached
  // it): the same fund, merged field by field — its start carried at its old clock, so this phone's next round stays.
  if (await roundPutAsideHereTx(tx, billId, fields.createdAt)) return 'apply';
  // The sending phone put this phone's running fund aside (its round paid there, or lost in a clash there) and started
  // the bill's next one: it knew this fund, so this is the same fund going on — never a second one made apart.
  if (await putAsideThereTx(tx, billId, here[0], arriving, authorDevice)) return 'apply';
  if (await metTx(tx, ctx.bookId, ctx.memberId, billId)) return 'apply';
  const theirs = fields.createdAt;
  const ours = here[0];
  const oursFirst = ours < theirs || (ours === theirs && ctx.memberId < (authorMember ?? ''));
  if (oursFirst) return 'skip';
  // This phone's fund was made later: put aside here, entries with it, and sent at the next repairs pass.
  const key = clashKeyOf(billId, ours);
  const at = new Date().toISOString();
  await tx.run(sql`UPDATE sinking_funds SET bill_id = ${key}, archived_at = ${at}, archived_reason = 'clash', archived_bill_id = ${billId} WHERE bill_id = ${billId}`);
  await tx.run(sql`UPDATE sinking_fund_entries SET bill_id = ${key} WHERE bill_id = ${billId}`);
  const [list] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${clashKey(ctx.bookId)}`);
  const keys = new Set<string>(list ? (JSON.parse(list[0]) as string[]) : []);
  keys.add(key);
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${clashKey(ctx.bookId)}, ${JSON.stringify([...keys].sort())}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  return 'apply';
}

/** Where a phone keeps the entries it re-filed to a round put aside as ended on apply, to send at its next repairs pass. */
const refiledKey = (bookId: string) => `sync.bill-fund-refiled.${bookId}`;

/** Notes entries apply re-filed to an ended round (sync/apply.ts `deleteRow`): sent again by `sendRefiledEntriesTx`. */
export async function noteRefiledEntriesTx(tx: Db, bookId: string, ids: readonly string[]): Promise<void> {
  const [list] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${refiledKey(bookId)}`);
  const all = new Set<string>([...(list ? (JSON.parse(list[0]) as string[]) : []), ...ids]);
  await tx.run(sql`INSERT INTO settings (key, value) VALUES (${refiledKey(bookId)}, ${JSON.stringify([...all].sort())}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
}

/**
 * The entries this phone re-filed to an ended round, sent whole at a fresh clock: a phone that filed one under a fund
 * made again under the bill's key since (it met the entry before the end) takes it to the round as well, last word
 * winning, so both phones hold it in one place. Run with the repairs, after a pull. Returns how many ops.
 */
export async function sendRefiledEntriesTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const [list] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${refiledKey(book.bookId)}`);
  if (!list) return 0;
  const ids = new Set(JSON.parse(list[0]) as string[]);
  const ops = (await rowUpsertsTx(tx, book, 'bill_fund_entry')).filter((op) => op.op === 'upsert' && ids.has(op.id));
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  await tx.run(sql`DELETE FROM settings WHERE key = ${refiledKey(book.bookId)}`);
  return ops.length;
}

/**
 * The funds this phone put aside in a clash, sent with their entries' new key at a fresh clock, so the other phone
 * takes those entries off the bill too. Run with the repairs, after a pull. Returns how many ops.
 */
export async function sendClashedFundsTx(tx: Tx, database: Database, book: SharedBook): Promise<number> {
  const [list] = await tx.values<[string]>(sql`SELECT value FROM settings WHERE key = ${clashKey(book.bookId)}`);
  if (!list) return 0;
  const keys = new Set(JSON.parse(list[0]) as string[]);
  const ops: Op[] = [];
  for (const op of await rowUpsertsTx(tx, book, 'bill_fund')) if (op.op === 'upsert' && keys.has(op.id)) ops.push(op);
  for (const op of await rowUpsertsTx(tx, book, 'bill_fund_entry')) if (op.op === 'upsert' && keys.has(String(op.fields.billId))) ops.push(op);
  await writeChangeSetsTx(tx, captureConfigOf(database), book, ops);
  await tx.run(sql`DELETE FROM settings WHERE key = ${clashKey(book.bookId)}`);
  return ops.length;
}
