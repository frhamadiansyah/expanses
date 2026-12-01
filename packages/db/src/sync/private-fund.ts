import { sql } from 'drizzle-orm';
import type { Db } from '../database';

/*
 * A budget's sinking fund kept in a private account (owner, 1 Dec 2026, mockup "two questions" Q2, option a). A budget
 * of a shared workspace can have its fund's money kept in one of its owner's own accounts — accounts never travel, so its
 * id means nothing on the partner's phone and must never leave hers (joint-net-worth §10). In a shared book's log the
 * fund's account is said as `private:<member id>`: kept in that member's own account, which one not said. The fund's
 * other parts — its start, what it carried over, the months kept — travel as before, so both phones read the same plan
 * and the same money set aside.
 *
 * - Capture (`capture.ts`, `budgetFundField`): an account held here goes out as the marker of its owner — this member,
 *   or the member a placeholder stands for. Anything else (a marker, an id from a build before this) goes as it is.
 * - Apply (`apply.ts`): a marker naming this phone's own member never overwrites the own account the row holds here, so
 *   a partner's edit of the budget (its figure, its months) keeps her account on her side. A marker naming anyone else
 *   is stored as it is: the partner's phone holds the marker, never her id.
 * - Her own devices (link my devices) copy her rows whole, the real account with them: that channel never reads this.
 * - A build from before this stores the marker as the account, as it stored her real id before: a fund in an account it
 *   does not hold ("Another account"), read and counted the same. No gate is needed.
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

/**
 * The account a fund's field carries out of this phone: an account held here as its owner's marker — the member a
 * placeholder stands for, else `memberId` (this phone's member in the book) — anything else as it is.
 */
export async function fundAccountOut(tx: Db, accountId: string | null, memberId: string): Promise<string | null> {
  if (!accountId || isPrivateFundAccount(accountId)) return accountId;
  const [held] = await tx.values<[string, string | null]>(sql`
    SELECT a.id, (SELECT m.member_id FROM book_member_accounts m WHERE m.account_id = a.id LIMIT 1) FROM accounts a WHERE a.id = ${accountId}`);
  if (!held) return accountId;
  return privateFundAccount(held[1] ?? memberId);
}

/**
 * The account a fund received is kept in here: a marker naming this phone's own member keeps the own account the row
 * already holds (`stored`); anything else is written as it came.
 */
export async function fundAccountIn(tx: Db, incoming: string | null, stored: string | null, memberId: string): Promise<string | null> {
  if (!isPrivateFundAccount(incoming) || privateFundMember(incoming) !== memberId) return incoming;
  if (!stored || isPrivateFundAccount(stored)) return incoming;
  const [held] = await tx.values<[number]>(sql`SELECT 1 FROM accounts WHERE id = ${stored} AND id NOT IN (SELECT account_id FROM book_member_accounts)`);
  return held ? stored : incoming;
}
