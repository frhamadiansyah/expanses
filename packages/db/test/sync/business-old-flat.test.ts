import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { ensureCategoryKeys, inBook, postTransaction, uncategorisedIdOf } from '../../src/index';
import { Household, skipsOf, type Device } from './household';

/*
 * The old flat Business list going (owner, 30 Nov 2026) in a shared Business book: the owner's phone moves Software's
 * purchase to Uncategorised and deletes Software, and adds the groups parent first; the joined phone gets the move and
 * the groups by sync and never does either itself.
 * Invented figures.
 */

const SOFTWARE_ID = '0190bbbb-0000-7000-8000-00000000c001';

async function sharedOldFlatShop() {
  const home = new Household();
  const fandri = await home.device('Fandri');
  const dewi = await home.device('Dewi');
  const [[bookId]] = (await fandri.database.db.values<[string]>(sql`SELECT id FROM books WHERE kind = 'personal'`)) as [[string]];
  // As the earlier app left a Business workspace: one old flat starter, Software, keyed and at the top.
  await fandri.database.db.run(sql`UPDATE books SET kind = 'business' WHERE id = ${bookId}`);
  await fandri.database.db.run(sql`
    INSERT INTO accounts (id, workspace_id, parent_id, kind, subtype, name, icon, currency, valuation_mode, system_key, sort_order, archived_at, created_at)
    VALUES (${SOFTWARE_ID}, ${fandri.ws.workspaceId}, NULL, 'expense', 'category', 'Software', NULL, NULL, 'derived', 'biz.software', 50, NULL, '2026-09-14T00:00:00.000Z')`);
  await fandri.database.db.run(sql`INSERT INTO book_categories (category_account_id, workspace_id, book_id) VALUES (${SOFTWARE_ID}, ${fandri.ws.workspaceId}, ${bookId})`);
  expect(await home.share(fandri)).toBe(bookId);
  await home.join(dewi, fandri);
  await home.settle();
  return { home, fandri, dewi, bookId };
}

const linesOn = async (d: Device, categoryId: string) =>
  Number((await d.database.db.values<[number]>(sql`SELECT count(*) FROM entries e JOIN transactions t ON t.id = e.transaction_id WHERE t.status = 'posted' AND e.account_id = ${categoryId}`))[0]![0]);
const has = async (d: Device, id: string) => (await d.database.db.values(sql`SELECT 1 FROM accounts WHERE id = ${id}`)).length > 0;

describe('the old flat Business list in a shared book', () => {
  it('the owner deletes a used Software, its purchase moved to Uncategorised, and the joined phone follows', async () => {
    const { home, fandri, dewi, bookId } = await sharedOldFlatShop();
    await postTransaction(fandri.database, inBook(fandri.ws, bookId), {
      occurredOn: '2026-10-03',
      description: 'Design tool',
      lines: expenseLines({ categoryAccountId: SOFTWARE_ID, paymentAccountId: fandri.bank, amountMinor: 41_000, currency: 'IDR' }),
    });
    await home.settle();
    expect(await linesOn(dewi, SOFTWARE_ID)).toBe(1);

    await ensureCategoryKeys(fandri.database, fandri.ws);
    await home.settle();
    const uncategorised = await uncategorisedIdOf(bookId, 'expense');
    // The joined phone keeps Software, empty: the purchase reached it as a correction, and its voided first version
    // still names Software (a delete there keeps a category anything names, void transactions included).
    expect(await has(fandri, SOFTWARE_ID)).toBe(false);
    expect(await has(dewi, SOFTWARE_ID)).toBe(true);
    expect(await linesOn(dewi, SOFTWARE_ID)).toBe(0);
    for (const d of [fandri, dewi]) {
      expect(await linesOn(d, uncategorised)).toBe(1);
      const product = await d.database.db.values<[string]>(sql`SELECT id FROM accounts WHERE system_key = 'biz.product_cost'`);
      expect(product).toHaveLength(1);
      expect(Number((await d.database.db.values<[number]>(sql`SELECT count(*) FROM accounts WHERE parent_id = ${product[0]![0]}`))[0]![0])).toBe(6);
    }
    expect((await skipsOf(dewi.database)).map((row) => (row as unknown[])[2])).toEqual([SOFTWARE_ID]);
  });
});
