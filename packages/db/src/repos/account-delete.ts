import { and, eq } from 'drizzle-orm';
import type { WorkspaceContext } from '../context';
import type { Database, Db } from '../database';
import { sql } from 'drizzle-orm';
import { accounts, entries, transactions } from '../schema';
import { goalEarmarks } from '../schema-goals';
import { SYSTEM_ACCOUNTS } from '../seed';
import { withCapture } from '../sync/capture';
import { AccountError, archiveAccountTx } from './accounts';
import { eraseVoidTransactionsTx, voidTransactionTx } from './ledger';
import { setAsideTablesExist } from './set-aside-tx';

/** The one entry creation writes for an opening balance, by the words it is posted with. */
const openingDescription = (name: string) => `Opening balance: ${name}`;

/**
 * What else may name an account and is not the account's own: each stops a delete, said in plain words, so nothing
 * left behind points at an account that is gone. `[table, column, words]`.
 */
const USED_BY: readonly (readonly [string, string, string])[] = [
  ['expense_templates', 'money_account_id', 'a bill'],
  ['trade_templates', 'account_id', 'a monthly plan'],
  ['trade_templates', 'cash_account_id', 'a monthly plan'],
  ['draft_transactions', 'account_id', 'an item to review'],
  ['draft_transactions', 'to_account_id', 'an item to review'],
  ['income_sources', 'account_id', 'an income'],
  ['loan_terms', 'asset_account_id', 'a loan'],
  ['bond_coupons', 'cash_account_id', 'a bond’s coupon'],
  ['deposit_automation', 'payout_account_id', 'a deposit'],
  ['holding_links', 'broker_account_id', 'a holding'],
  ['goal_contributions', 'account_id', 'a goal'],
  ['goal_dues', 'account_id', 'a goal'],
  ['goal_dues', 'kept_in_account_id', 'a goal'],
  ['goal_dues', 'to_account_id', 'a goal'],
  ['goal_draws', 'account_id', 'a goal'],
  ['goal_draws', 'to_account_id', 'a goal'],
  ['sinking_funds', 'account_id', 'a sinking fund'],
  ['budget_amounts', 'fund_account_id', 'a budget'],
  ['budget_fund_moves', 'account_id', 'a budget'],
  ['event_books', 'balance_account_id', 'an event'],
  ['loan_items', 'account_id', 'a loan'],
];

/**
 * The account's own settings, which go with it: a card's digits, bank, terms, statement and fee settings and points
 * program; an asset's profile, estimates and prices; a deposit's or a loan's terms. `[table, column]`.
 */
const OWN: readonly (readonly [string, string])[] = [
  ['cards', 'account_id'],
  ['card_identity', 'account_id'],
  ['card_terms', 'account_id'],
  ['card_statement_settings', 'card_account_id'],
  ['card_fee_waivers', 'account_id'],
  ['card_fee_waived_years', 'account_id'],
  ['card_fee_refunds', 'account_id'],
  ['statement_checks', 'card_account_id'],
  ['capture_sources', 'account_id'],
  ['asset_profiles', 'account_id'],
  ['asset_acquired', 'account_id'],
  ['valuations', 'account_id'],
  ['prices', 'account_id'],
  ['deposit_terms', 'account_id'],
  ['deposit_automation', 'account_id'],
  ['deposit_events', 'account_id'],
  ['debt_profiles', 'account_id'],
  ['loan_rate_periods', 'account_id'],
  ['loan_terms', 'account_id'],
  ['broker_fees', 'account_id'],
  ['gold_price_choices', 'account_id'],
  ['bond_coupons', 'account_id'],
  ['holding_links', 'account_id'],
  ['book_accounts', 'account_id'],
  ['tax_year_rows', 'account_id'],
  ['transaction_line_excluded', 'account_id'],
];

/** A card's points program's own rows, by program: they go with the program, and the program with the card. */
const PROGRAM_OWN: readonly string[] = ['earn_rules', 'redemption_options', 'cycle_actuals', 'cycle_bonuses', 'transfer_partners', 'catalog_category_choices', 'earns_into', 'point_snapshots'];

async function tableExists(tx: Db, table: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${table}`)).length > 0;
}

async function columnExists(tx: Db, table: string, column: string): Promise<boolean> {
  return (await tx.values(sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = ${column}`)).length > 0;
}

/**
 * Deletes an account that was only ever opened: nothing has touched it but the opening balance entry creation
 * wrote, and no goal promises money out of it. This is the way out of a card (or any account) opened by mistake.
 * One with transactions of its own is refused: it can only be archived.
 *
 * Deleted is gone (owner, 8 Dec 2026: "remove it, card digits do not stay saved"): the opening, the account's own
 * settings (a card's digits and bank, an asset's profile) and the account itself are erased, so a new card at the
 * same bank may take the same name and digits. A bill, a plan or anything else still naming it stops the delete,
 * said by name. An account an earlier, deleted transaction still points at (its void kept in the ledger) cannot be
 * erased: it is archived as before, its own settings — the digits among them — erased all the same.
 */
export async function deleteUnusedAccount(database: Database, ws: WorkspaceContext, id: string): Promise<void> {
  await database.transaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.workspaceId, ws.workspaceId)));
    if (!account) throw new AccountError('Account not found');
    if (SYSTEM_ACCOUNTS.some((s) => s.key === account.systemKey)) throw new AccountError('System accounts cannot be deleted');

    // Every transaction that has touched the account, by the words it was posted with.
    const posted = await tx
      .selectDistinct({ id: transactions.id, description: transactions.description })
      .from(entries)
      .innerJoin(transactions, eq(entries.transactionId, transactions.id))
      .where(and(eq(entries.accountId, id), eq(transactions.status, 'posted')));
    if (posted.length > 1 || (posted.length === 1 && posted[0]!.description !== openingDescription(account.name))) {
      throw new AccountError(`${account.name} has entries of its own. Move the money out, then archive it.`);
    }

    // A promise on the account is a fact about the same money: it has to be answered before the account goes.
    if (await setAsideTablesExist(tx)) {
      const promised = await tx.select({ goalId: goalEarmarks.goalId }).from(goalEarmarks).where(eq(goalEarmarks.accountId, id)).limit(1);
      if (promised.length > 0) throw new AccountError(`${account.name} has money reserved for a goal. Take it back first.`);
    }
    const pockets = await tx.values(sql`SELECT 1 FROM accounts WHERE parent_id = ${id} LIMIT 1`);
    if (pockets.length > 0) throw new AccountError(`${account.name} has pockets. Delete each pocket first.`);

    for (const [table, column, words] of USED_BY) {
      if (!(await tableExists(tx, table)) || !(await columnExists(tx, table, column))) continue;
      const used = await tx.values(sql`SELECT 1 FROM ${sql.raw(table)} WHERE ${sql.raw(column)} = ${id} LIMIT 1`);
      if (used.length > 0) throw new AccountError(`${account.name} is still used by ${words}. Change it there first.`);
    }
    if (await tableExists(tx, 'reward_programs')) {
      for (const table of ['point_entries', 'transaction_point_actuals']) {
        if (!(await tableExists(tx, table))) continue;
        const kept = await tx.values(sql`SELECT 1 FROM ${sql.raw(table)} t JOIN reward_programs p ON p.id = t.program_id WHERE p.card_account_id = ${id} LIMIT 1`);
        if (kept.length > 0) throw new AccountError(`${account.name} has points recorded. Archive it instead.`);
      }
    }

    // The account's own settings go first, the digits among them: whatever happens to the account row below.
    if (await tableExists(tx, 'reward_programs')) {
      const programs = await tx.values<[string]>(sql`SELECT id FROM reward_programs WHERE card_account_id = ${id}`);
      for (const [programId] of programs) {
        for (const table of PROGRAM_OWN) {
          if (await tableExists(tx, table)) await tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE program_id = ${programId}`);
        }
      }
      await tx.run(sql`DELETE FROM reward_programs WHERE card_account_id = ${id}`);
    }
    for (const [table, column] of OWN) {
      if (!(await tableExists(tx, table)) || !(await columnExists(tx, table, column))) continue;
      await tx.run(sql`DELETE FROM ${sql.raw(table)} WHERE ${sql.raw(column)} = ${id}`);
    }

    // The opening is voided through the ledger's own door, so every guard on it holds (a shared event's record, an
    // asset sale); then erased with the account when nothing else in the ledger points at it. An earlier deleted
    // (voided) transaction on it keeps its lines for the ledger's record, so such an account is archived instead.
    const opening = posted[0]?.id;
    if (opening) await voidTransactionTx(tx, ws, opening);
    const others = await tx.values(
      sql`SELECT 1 FROM entries e WHERE (e.account_id = ${id} OR e.spend_category_id = ${id}) ${opening ? sql`AND e.transaction_id <> ${opening}` : sql``} LIMIT 1`,
    );
    const openingNamed = opening ? await tx.values(sql`SELECT 1 FROM transactions WHERE replaces_transaction_id = ${opening} LIMIT 1`) : [];
    if (others.length === 0 && openingNamed.length === 0) {
      if (opening) await eraseVoidTransactionsTx(tx, ws, sql`${opening}`);
      // As a row entity, so a shared workspace hears it gone, and a shared net-worth item goes out as removed (§9).
      await withCapture(tx, { entity: 'category', id }, () => tx.run(sql`DELETE FROM accounts WHERE id = ${id}`));
      return;
    }
    await archiveAccountTx(tx, ws, id);
  });
}
