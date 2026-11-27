import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { findMatch } from '../src/capture/match';
import {
  adoptBuyForCharge,
  captureDrafts,
  categoryTotalsIn,
  confirmDraft,
  createAccount,
  inBook,
  listAccounts,
  listDrafts,
  listInstallments,
  listTrades,
  nativeBalances,
  type NewDraft,
  periodFlows,
  personalBook,
  postTransaction,
  recordBuyFromDraft,
  type RecordTradeInput,
  replaceExpenseWithBuy,
  saveAssetProfile,
  saveCardTerms,
  saveInstallment,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Buy in Review (owner, 28 Nov 2026). Invented: a card notification "TOKOPEDIA 12.000.000" on 4 Nov 2026 that was a retail
 * bond, SBN ST014, bought with the card. Recorded once, as the buy: never also an expense, never offered again.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const MINUTE = 60_000;
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString();

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const card = await createAccount(database, ws, { name: 'Visa Signature', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
  await saveCardTerms(database, ws, { accountId: card.id, statementDay: 18, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const bond = await createAccount(database, ws, { name: 'SBN ST014', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  const shopping = (await listAccounts(database, ws)).find((a) => a.systemKey === 'shopping.electronics')!.id;
  const draft: NewDraft = {
    source: 'notification',
    occurredOn: '2026-11-04',
    description: 'TOKOPEDIA',
    amountMinor: 12_000_000,
    currency: 'IDR',
    accountId: card.id,
    categoryAccountId: shopping,
    captureIds: ['c-1'],
    externalRef: 'notif:visa:tokopedia-1',
  };
  const buy: RecordTradeInput = { accountId: bond.id, kind: 'buy', occurredOn: '2026-11-04', unitsMicro: 12_000_000 * 1_000_000, grossMinor: 12_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: card.id };
  const owed = async () => -((await nativeBalances(database, ws))[card.id] ?? 0);
  const posted = () => database.db.values<[string, string | null]>(sql`SELECT id, external_ref FROM transactions WHERE status = 'posted' AND workspace_id = ${ws.workspaceId}`);
  return { database, ws, card: card.id, bond: bond.id, shopping, draft, buy, owed, posted };
}

describe('a captured charge recorded as a buy in Review', () => {
  it('becomes the trade, once: the bond and the card debt each 12.000.000, no spending, the draft confirmed to it', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft]);
    const [pending] = await listDrafts(s.database, s.ws);
    const result = await recordBuyFromDraft(s.database, s.ws, pending!.id, s.buy);

    expect(await listDrafts(s.database, s.ws)).toEqual([]);
    const [confirmed] = await listDrafts(s.database, s.ws, 'confirmed');
    expect(confirmed).toMatchObject({ id: pending!.id, transactionId: result.transactionId });
    // One posted transaction, the trade's, carrying the capture's ref.
    expect(await s.posted()).toEqual([[result.transactionId, 'notif:visa:tokopedia-1']]);
    expect((await listTrades(s.database, s.ws, { accountId: s.bond }))[0]).toMatchObject({ transactionId: result.transactionId, cashAccountId: s.card, grossMinor: 12_000_000 });
    expect(await s.owed()).toBe(12_000_000);
    expect((await categoryTotalsIn(s.database, s.ws, 'expense', '2026-11-01', '2026-11-30')).rows).toEqual([]);
    expect((await periodFlows(s.database, s.ws, { from: '2026-11-01', to: '2026-11-30' })).putAwayMinor).toBe(12_000_000);
  });

  it('is never offered again: the same message is skipped, a second sighting is known as recorded', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft]);
    const [pending] = await listDrafts(s.database, s.ws);
    const { transactionId } = await recordBuyFromDraft(s.database, s.ws, pending!.id, s.buy);

    expect(await captureDrafts(s.database, s.ws, [s.draft])).toEqual({ captured: 0, skipped: 1 });
    const match = await findMatch(s.database.db, s.ws, { amountMinor: 12_000_000, currency: 'IDR', accountId: s.card, direction: 'out', at: minutesFromNow(5) });
    expect(match).toEqual({ kind: 'recorded', transactionId, draftId: pending!.id });
  });

  it('refuses a draft already dealt with, and money in', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft, { ...s.draft, kind: 'income', externalRef: 'in-1', categoryAccountId: null }]);
    const [out, money] = await listDrafts(s.database, s.ws);
    await recordBuyFromDraft(s.database, s.ws, out!.id, s.buy);
    await expect(recordBuyFromDraft(s.database, s.ws, out!.id, s.buy)).rejects.toThrow('already been dealt with');
    await expect(recordBuyFromDraft(s.database, s.ws, money!.id, s.buy)).rejects.toThrow('Only money out');
    expect(await listTrades(s.database, s.ws, { accountId: s.bond })).toHaveLength(1);
  });
});

describe('an expense already recorded, turned into the buy', () => {
  it('is replaced by the trade: one record, the ref and the capture follow, the spending goes', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft]);
    const [pending] = await listDrafts(s.database, s.ws);
    const { transactionId: expense } = await confirmDraft(s.database, s.ws, pending!.id);
    expect((await categoryTotalsIn(s.database, s.ws, 'expense', '2026-11-01', '2026-11-30')).rows).toHaveLength(1);

    const result = await replaceExpenseWithBuy(s.database, s.ws, expense, s.buy);
    expect(result.transactionId).not.toBe(expense);
    expect(await s.posted()).toEqual([[result.transactionId, 'notif:visa:tokopedia-1']]);
    expect((await listDrafts(s.database, s.ws, 'confirmed'))[0]).toMatchObject({ transactionId: result.transactionId });
    expect((await categoryTotalsIn(s.database, s.ws, 'expense', '2026-11-01', '2026-11-30')).rows).toEqual([]);
    expect(await s.owed()).toBe(12_000_000);
    expect(await captureDrafts(s.database, s.ws, [s.draft])).toEqual({ captured: 0, skipped: 1 });
    // A trade is changed on its holding.
    await expect(replaceExpenseWithBuy(s.database, s.ws, result.transactionId!, s.buy)).rejects.toThrow();
  });

  it('keeps its instalment plan, one plan, now paying back the card', async () => {
    const s = await setup();
    const expense = await postTransaction(s.database, s.ws, { occurredOn: '2026-11-04', description: 'TOKOPEDIA', lines: expenseLines({ categoryAccountId: s.shopping, paymentAccountId: s.card, amountMinor: 12_000_000, currency: 'IDR' }) });
    const planId = await saveInstallment(s.database, s.ws, { cardAccountId: s.card, description: 'TOKOPEDIA', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: expense });
    expect((await listInstallments(s.database, s.ws))[0]).toMatchObject({ countMode: 'each_month' });

    const { transactionId } = await replaceExpenseWithBuy(s.database, s.ws, expense, s.buy);
    const plans = await listInstallments(s.database, s.ws);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ id: planId, transactionId, countMode: 'at_purchase', linkedToTrade: true, categoryAccountId: null });
    expect(await s.owed()).toBe(12_000_000);
    const dec = await periodFlows(s.database, s.ws, { from: '2026-12-01', to: '2026-12-31' });
    expect(dec).toMatchObject({ spendingMinor: 0, debtPaymentsMinor: 4_000_000, putAwayMinor: 0 });
  });

  it('refuses another card while the plan is on this one', async () => {
    const s = await setup();
    const other = await createAccount(s.database, s.ws, { name: 'Master Platinum', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
    const expense = await postTransaction(s.database, s.ws, { occurredOn: '2026-11-04', description: 'TOKOPEDIA', lines: expenseLines({ categoryAccountId: s.shopping, paymentAccountId: s.card, amountMinor: 12_000_000, currency: 'IDR' }) });
    await saveInstallment(s.database, s.ws, { cardAccountId: s.card, description: 'TOKOPEDIA', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: expense });
    await expect(replaceExpenseWithBuy(s.database, s.ws, expense, { ...s.buy, cashAccountId: other.id })).rejects.toThrow('keep that card');
    expect(await s.posted()).toHaveLength(1);
  });
});

describe('New investment from Review: Add asset records the buy, the charge takes it as its record', () => {
  it('a draft is confirmed to the new buy, which takes the capture’s ref', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft]);
    const [pending] = await listDrafts(s.database, s.ws);
    const { recordTrade } = await import('../src/index');
    const { transactionId } = await recordTrade(s.database, s.ws, s.buy);
    await adoptBuyForCharge(s.database, s.ws, { draftId: pending!.id }, transactionId!);
    expect(await listDrafts(s.database, s.ws)).toEqual([]);
    expect(await s.posted()).toEqual([[transactionId, 'notif:visa:tokopedia-1']]);
    expect(await captureDrafts(s.database, s.ws, [s.draft])).toEqual({ captured: 0, skipped: 1 });
  });

  it('an expense is voided, never deleted; its ref, capture and plan follow the buy', async () => {
    const s = await setup();
    await captureDrafts(s.database, s.ws, [s.draft]);
    const [pending] = await listDrafts(s.database, s.ws);
    const { transactionId: expense } = await confirmDraft(s.database, s.ws, pending!.id);
    const planId = await saveInstallment(s.database, s.ws, { cardAccountId: s.card, description: 'TOKOPEDIA', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: expense });
    const { recordTrade } = await import('../src/index');
    const { transactionId } = await recordTrade(s.database, s.ws, s.buy);
    expect(await s.owed()).toBe(24_000_000);

    await adoptBuyForCharge(s.database, s.ws, { transactionId: expense }, transactionId!);
    expect(await s.owed()).toBe(12_000_000);
    expect(await s.posted()).toEqual([[transactionId, 'notif:visa:tokopedia-1']]);
    const [status] = await s.database.db.values<[string]>(sql`SELECT status FROM transactions WHERE id = ${expense}`);
    expect(status![0]).toBe('void');
    expect((await listDrafts(s.database, s.ws, 'confirmed'))[0]).toMatchObject({ transactionId });
    expect((await listInstallments(s.database, s.ws))[0]).toMatchObject({ id: planId, transactionId, countMode: 'at_purchase', linkedToTrade: true });
  });

  it('refused, changes nothing', async () => {
    const s = await setup();
    const other = await createAccount(s.database, s.ws, { name: 'Master Platinum', kind: 'liability', subtype: 'credit_card', currency: 'IDR' });
    const expense = await postTransaction(s.database, s.ws, { occurredOn: '2026-11-04', description: 'TOKOPEDIA', lines: expenseLines({ categoryAccountId: s.shopping, paymentAccountId: s.card, amountMinor: 12_000_000, currency: 'IDR' }) });
    await saveInstallment(s.database, s.ws, { cardAccountId: s.card, description: 'TOKOPEDIA', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: expense });
    const { recordTrade } = await import('../src/index');
    const { transactionId } = await recordTrade(s.database, s.ws, { ...s.buy, cashAccountId: other.id });
    await expect(adoptBuyForCharge(s.database, s.ws, { transactionId: expense }, transactionId!)).rejects.toThrow('keep that card');
    expect(await s.posted()).toHaveLength(2);
  });
});
