import { transferLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, essentialSplitIn, inBook, personalBook, postTransaction, recordTrade, saveAssetProfile, savedAndInvestedIn } from '../../src/index';
import { type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A broker's cash in a shared Family workspace (owner, 7 Dec 2026, option 1): her move into the RDN is put away the month
 * it moves and her buy from it counts nothing — read the same on both phones, from her put_away rows (a savings row for
 * the move, none at all for the buy), never from his ledger. Invented: 3.000.000 moved in December, 3.000.000 of shares
 * bought from it in February.
 */

const BUILD = '0.5.23';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("her RDN in Family, on both phones", () => {
  it('the move is Savings the month it moves; the buy from it is neither Savings nor Investments', async () => {
    const home = new Household();
    const wife = await home.device('Wife', undefined, 'IDR', BUILD);
    const husband = await home.device('Husband', undefined, 'IDR', BUILD);
    const personal = (await personalBook(wife.database, wife.ws)).id;
    const family = await createBook(wife.database, wife.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
    const { relayBookId } = await wife.engine.shareBook(family, { memberId: wife.memberId, memberName: 'Wife', deviceName: 'Wife’s phone' });
    home.bookId = family;
    home.relayBookId = relayBookId;
    await home.join(husband, wife);
    await home.settle();
    const fam = (d: Device) => inBook(d.ws, family);
    const rdn = (await createAccount(wife.database, fam(wife), { name: 'Sekuritas Dua Belas', kind: 'asset', subtype: 'fund', currency: 'IDR' })).id;
    const shares = (await createAccount(wife.database, fam(wife), { name: 'Saham Tiga Belas', kind: 'asset', subtype: 'investment', currency: 'IDR' })).id;
    await saveAssetProfile(wife.database, fam(wife), { accountId: shares, assetKind: 'bond' });

    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
    await postTransaction(wife.database, fam(wife), { occurredOn: '2026-12-10', description: 'To the RDN', fileTransfer: true, lines: transferLines({ fromAccountId: wife.bank, toAccountId: rdn, amountMinor: 3_000_000, currency: 'IDR' }) });
    vi.setSystemTime(new Date('2027-02-12T09:00:00Z'));
    await recordTrade(wife.database, fam(wife), { accountId: shares, kind: 'buy', occurredOn: '2027-02-12', unitsMicro: 3_000_000, grossMinor: 3_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: rdn });
    await home.settle();
    await home.settle();
    expect(await skipsOf(husband.database)).toEqual([]);

    // Her rows: the move alone, as savings; nothing for the buy.
    const rows = (d: Device) => d.database.db.values(sql`SELECT kind, amount_minor FROM shared_put_away WHERE void = 0 AND kind IN ('savings', 'investment') ORDER BY occurred_on`);
    expect(await rows(wife)).toEqual([['savings', 3_000_000]]);
    expect(await rows(husband)).toEqual(await rows(wife));

    const figures = async (d: Device, from: string, to: string) => {
      const saved = await savedAndInvestedIn(d.database, fam(d), { from, to });
      const split = await essentialSplitIn(d.database, fam(d), from, to, { excludeEvents: true });
      return { savingsMinor: saved.savingsMinor, investmentsMinor: saved.investmentsMinor, putAway: split.putAway };
    };
    for (const [from, to, savingsMinor] of [['2026-12-01', '2026-12-31', 3_000_000], ['2027-02-01', '2027-02-28', 0]] as const) {
      const hers = await figures(wife, from, to);
      expect(hers).toEqual({ savingsMinor, investmentsMinor: 0, putAway: { savingsMinor, investmentsMinor: 0 } });
      expect(await figures(husband, from, to)).toEqual(hers);
    }
  });
});
