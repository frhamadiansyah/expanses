import { afterEach, describe, expect, it } from 'vitest';
import {
  captureDrafts,
  confirmDraft,
  countPendingDrafts,
  createAccount,
  createDraft,
  dismissDraft,
  editDraft,
  existingExternalRefs,
  listAccounts,
  listDrafts,
  listTransactions,
  type NewDraft,
  purgeExpiredPayloads,
  reopenDraft,
  replaceTransaction,
  takeBackDrafts,
  voidTransaction,
  typedInCashflow,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function workspace() {
  current = await setupDb();
  const { database, ws } = current;
  const card = await createAccount(database, ws, { name: 'BCA Visa', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
  const groceries = (await listAccounts(database, ws)).find((account) => account.systemKey === 'household.groceries')!;
  const draft = (over: Partial<NewDraft> = {}): NewDraft => ({
    source: 'csv',
    occurredOn: '2026-09-09',
    description: 'SUPERINDO',
    amountMinor: 250_000,
    currency: 'IDR',
    accountId: card.id,
    categoryAccountId: groceries.id,
    externalRef: 'bca:2026-09-09:250000:1',
    rawPayload: '09/09/2026,SUPERINDO,250000',
    ...over,
  });
  return { database, ws, card, groceries, draft };
}

describe('capturing drafts', () => {
  it('queues what was captured, and skips what is already queued', async () => {
    const { database, ws, draft } = await workspace();

    expect(await captureDrafts(database, ws, [draft(), draft({ externalRef: 'second', description: 'KOPI' })])).toEqual({ captured: 2, skipped: 0 });
    // The same source read twice must not ask the owner to dismiss the same rows again.
    expect(await captureDrafts(database, ws, [draft()])).toEqual({ captured: 0, skipped: 1 });
    expect(await countPendingDrafts(database, ws)).toBe(2);
  });

  it('counts every draft waiting for Review, a row typed or pasted into Cashflow’s table among them', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft(), draft({ externalRef: 'mail', source: 'email', description: 'TIKET' })]);
    const pasted = await createDraft(database, ws, { source: 'manual', occurredOn: '2026-09-10', description: 'Warung Bu Tini', amountMinor: 18_500, currency: 'IDR' });
    expect(await countPendingDrafts(database, ws)).toBe(3);
    // Review's list and Cashflow's are the one list: the pasted row is in it, with the captures.
    const all = await listDrafts(database, ws);
    expect(all.map((d) => d.source).sort()).toEqual(['csv', 'email', 'manual']);
    expect(all.map((d) => d.id)).toContain(pasted);
    // Only Cashflow's desk tells them apart, to put a typed or pasted row above its typing row.
    expect(all.filter(typedInCashflow).map((d) => d.id)).toEqual([pasted]);
    for (const source of ['csv', 'voice', 'receipt', 'email', 'notification', 'screen', 'photo'] as const) expect(typedInCashflow({ source }), source).toBe(false);
    // Recorded or discarded in either place, it leaves the count — the same row.
    await dismissDraft(database, ws, pasted);
    expect(await countPendingDrafts(database, ws)).toBe(2);
    expect((await listDrafts(database, ws, 'dismissed')).map((d) => d.id)).toEqual([pasted]);
  });

  it('counts only what came in by itself for the Mac’s Review: a row typed or pasted into the table is left out', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft(), draft({ externalRef: 'mail', source: 'email', description: 'TIKET' })]);
    await createDraft(database, ws, { source: 'manual', occurredOn: '2026-09-10', description: 'Warung Contoh', amountMinor: 18_500, currency: 'IDR' });
    await createDraft(database, ws, { source: 'manual', occurredOn: '', description: 'Toko Contoh', amountMinor: 0, currency: 'IDR' });
    expect(await countPendingDrafts(database, ws)).toBe(4);
    expect(await countPendingDrafts(database, ws, { capturedOnly: true })).toBe(2);
  });

  it('skips what has already been posted to the ledger', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft()]);
    const [pending] = await listDrafts(database, ws);
    await confirmDraft(database, ws, pending!.id);

    expect(await captureDrafts(database, ws, [draft()])).toEqual({ captured: 0, skipped: 1 });
  });
});

describe('taking a paste back whole', () => {
  it('voids what stands now for each row recorded — edited since, deleted since, or as recorded — and lets every row go', async () => {
    const { database, ws, card, groceries } = await workspace();
    const typed = (description: string, amountMinor: number) =>
      createDraft(database, ws, { source: 'manual', occurredOn: '2026-09-10', description, amountMinor, currency: 'IDR', accountId: card.id, categoryAccountId: groceries.id });
    const edited = await typed('Toko Satu', 11_000);
    const deleted = await typed('Toko Dua', 12_000);
    const asIs = await typed('Toko Tiga', 13_000);
    const waiting = await createDraft(database, ws, { source: 'manual', occurredOn: '2026-09-10', description: 'Toko Empat', amountMinor: 14_000, currency: 'IDR' });
    const first = (await confirmDraft(database, ws, edited)).transactionId;
    const second = (await confirmDraft(database, ws, deleted)).transactionId;
    await confirmDraft(database, ws, asIs);
    // Edited after it was recorded: the edit stands in its place under another id.
    const replacement = await replaceTransaction(database, ws, first, {
      occurredOn: '2026-09-10',
      description: 'Toko Satu',
      lines: [
        { accountId: groceries.id, amountMinor: 15_000, currency: 'IDR' },
        { accountId: card.id, amountMinor: -15_000, currency: 'IDR' },
      ],
    });
    // Deleted after it was recorded.
    await voidTransaction(database, ws, second);

    const { notTaken } = await takeBackDrafts(database, ws, [edited, deleted, asIs, waiting]);
    expect(notTaken).toEqual([]);
    const live = (await listTransactions(database, ws, { from: '2026-09-01', to: '2026-09-30' })).filter((tx) => tx.status !== 'void');
    expect(live.map((tx) => tx.id)).not.toContain(replacement);
    expect(live.filter((tx) => ['Toko Satu', 'Toko Dua', 'Toko Tiga'].includes(tx.description))).toEqual([]);
    expect(await listDrafts(database, ws)).toEqual([]);
    expect((await listDrafts(database, ws, 'dismissed')).map((d) => d.id).sort()).toEqual([edited, deleted, asIs, waiting].sort());
  });
});

describe('working through the queue', () => {
  it('posts a confirmed draft through the ledger and remembers what it became', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft()]);
    const [pending] = await listDrafts(database, ws);

    const { transactionId } = await confirmDraft(database, ws, pending!.id);

    expect(await listDrafts(database, ws)).toEqual([]);
    const [confirmed] = await listDrafts(database, ws, 'confirmed');
    expect(confirmed).toMatchObject({ status: 'confirmed', transactionId });
    // Posted with the capture's own reference, which is what stops it being imported twice.
    expect(await existingExternalRefs(database, ws, ['bca:2026-09-09:250000:1'])).toEqual(new Set(['bca:2026-09-09:250000:1']));
  });

  it('carries what the extra rows of the Add form say onto the transaction it posts', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft()]);
    const [pending] = await listDrafts(database, ws);

    const { transactionId } = await confirmDraft(database, ws, pending!.id, {
      extras: { channel: 'online', excludedFromReport: true, mcc: '5411' },
    });

    const [posted] = await listTransactions(database, ws, { id: transactionId });
    expect(posted).toMatchObject({ channel: 'online', excluded: true, mcc: '5411' });
  });

  it('refuses to post a draft that does not say where it goes', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft({ categoryAccountId: null, externalRef: 'no-category' })]);
    const [pending] = await listDrafts(database, ws);

    await expect(confirmDraft(database, ws, pending!.id)).rejects.toThrow(/category/i);

    // Correcting what was read is the point of the queue.
    await editDraft(database, ws, pending!.id, { categoryAccountId: (await workspaceGroceries(database, ws)).id });
    await expect(confirmDraft(database, ws, pending!.id)).resolves.toMatchObject({ transactionId: expect.any(String), keptImage: null });
  });

  it('keeps a dismissed draft, so the same capture is not offered again', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft()]);
    const [pending] = await listDrafts(database, ws);

    await dismissDraft(database, ws, pending!.id);

    expect(await listDrafts(database, ws)).toEqual([]);
    expect((await listDrafts(database, ws, 'dismissed'))[0]).toMatchObject({ status: 'dismissed' });
    expect(await captureDrafts(database, ws, [draft()])).toEqual({ captured: 0, skipped: 1 });
  });

  it('puts a resolved draft back in the queue, whichever way it was resolved', async () => {
    const { database, ws, draft } = await workspace();

    // Recorded, then taken back: the draft is pending again and claims no transaction of its own. The transaction
    // it posted is the ledger's to void, not this function's.
    await captureDrafts(database, ws, [draft()]);
    const [recorded] = await listDrafts(database, ws);
    const { transactionId } = await confirmDraft(database, ws, recorded!.id);
    expect((await listDrafts(database, ws, 'confirmed'))[0]).toMatchObject({ transactionId });

    await reopenDraft(database, ws, recorded!.id);

    expect(await listDrafts(database, ws)).toMatchObject([{ id: recorded!.id, status: 'pending', transactionId: null }]);
    // Its keeping date came back with it: a reopened draft is not purged under the owner's feet.
    expect(await purgeExpiredPayloads(database, ws, '2026-09-20')).toBe(0);
    expect((await listDrafts(database, ws))[0]!.rawPayload).toBe('09/09/2026,SUPERINDO,250000');

    // Discarded, then taken back: the same way in from the other direction.
    const [again] = await listDrafts(database, ws);
    await dismissDraft(database, ws, again!.id);
    expect(await listDrafts(database, ws)).toEqual([]);

    await reopenDraft(database, ws, again!.id);

    expect(await listDrafts(database, ws)).toMatchObject([{ id: again!.id, status: 'pending' }]);
  });
});

describe('what the source said', () => {
  it('is dropped once its keeping date has passed, and the draft stays', async () => {
    const { database, ws, draft } = await workspace();
    await captureDrafts(database, ws, [draft()]);
    const [pending] = await listDrafts(database, ws);
    await confirmDraft(database, ws, pending!.id);

    // The keeping date counts from the day the draft is confirmed, which is the real today.
    const daysFromToday = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

    // Nothing to purge while the date is ahead: a mis-parse can still be read back.
    expect(await purgeExpiredPayloads(database, ws, daysFromToday(1))).toBe(0);
    expect((await listDrafts(database, ws, 'confirmed'))[0]!.rawPayload).toBe('09/09/2026,SUPERINDO,250000');

    // A kept bank email is a liability, so it goes and the record of the draft remains.
    expect(await purgeExpiredPayloads(database, ws, daysFromToday(120))).toBe(1);
    const [confirmed] = await listDrafts(database, ws, 'confirmed');
    expect(confirmed!.rawPayload).toBeNull();
    expect(confirmed!.description).toBe('SUPERINDO');
  });
});

async function workspaceGroceries(database: TestDb['database'], ws: TestDb['ws']) {
  return (await listAccounts(database, ws)).find((account) => account.systemKey === 'household.groceries')!;
}
