import { expenseLines } from '@expanses/core';
import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import {
  autoLinkInstalmentPlans,
  cardStatementLines,
  createAccount,
  inBook,
  instalmentAutoLinkKey,
  instalmentBuyLinkKey,
  linkInvestmentPlansToBuys,
  listAccounts,
  listInstallments,
  listTrades,
  nativeBalances,
  periodFlows,
  personalBook,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  saveCardTerms,
  saveInstallment,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * Old bond plans tied to their buy (owner, 28 Nov 2026). Invented: a retail bond, Rp 12.000.000 bought with the card on
 * 4 Nov 2026 (statement day the 18th), then a plan made from the card's Instalments ＋ with Investment chosen — no
 * purchase — 3 × Rp 4.000.000 from December. Untied, the card owes the bond twice.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

const ADDED = '2026-11-20T05:00:00.000Z';

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const card = await createAccount(database, ws, { name: 'Visa Signature', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
  await saveCardTerms(database, ws, { accountId: card.id, statementDay: 18, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const bond = await createAccount(database, ws, { name: 'SBN ST014', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  const buy = async (occurredOn: string, grossMinor = 12_000_000) => {
    await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn, unitsMicro: grossMinor * 1_000_000, grossMinor, feeMinor: 0, taxMinor: 0, cashAccountId: card.id });
    const trades = await listTrades(database, ws, { accountId: bond.id });
    return trades.find((trade) => trade.occurredOn === occurredOn && trade.grossMinor === grossMinor)!.transactionId!;
  };
  const plan = (totalMinor = 12_000_000, firstBilledMonth = '2026-12') =>
    saveInstallment(database, ws, { cardAccountId: card.id, description: 'SBN ST014', totalMinor, months: 3, firstBilledMonth, countMode: 'at_purchase', addedAt: ADDED });
  const planOf = async (id: string) => (await listInstallments(database, ws)).find((p) => p.id === id)!;
  const owed = async () => -((await nativeBalances(database, ws))[card.id] ?? 0);
  return { database, ws, card: card.id, bond: bond.id, buy, plan, planOf, owed };
}

describe('a bond plan with no purchase, tied to its recorded buy once', () => {
  it('ties to the one buy of its total on the card: the owed line goes, the card owes the bond once, the statements bill the instalments', async () => {
    const s = await setup();
    const buy = await s.buy('2026-11-04');
    const id = await s.plan();
    expect(await s.owed()).toBe(24_000_000);

    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toEqual({ linked: 1, left: 0 });
    expect(await s.planOf(id)).toMatchObject({ transactionId: buy, countMode: 'at_purchase', linkedToTrade: true });
    expect(await s.owed()).toBe(12_000_000);
    const lines = await cardStatementLines(s.database, s.ws, s.card);
    expect(lines.find((line) => line.transactionId === buy && !line.instalment)).toMatchObject({ trade: true, countedMinor: 0, convertedTo: { months: 3 } });
    expect(lines.filter((line) => line.instalment).map((line) => line.owedMinor)).toEqual([4_000_000, 4_000_000, 4_000_000]);
    // December: Rp 4.000.000 paying back the card; the buy put away once, in November.
    const dec = await periodFlows(s.database, s.ws, { from: '2026-12-01', to: '2026-12-31' });
    expect(dec).toMatchObject({ debtPaymentsMinor: 4_000_000, putAwayMinor: 0 });
    expect((await periodFlows(s.database, s.ws, { from: '2026-11-01', to: '2026-11-30' })).putAwayMinor).toBe(12_000_000);
    // Remembered: asking again does nothing.
    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toBeNull();
  });

  it('runs where the first pass already ran, by a key of its own', async () => {
    const s = await setup();
    const id = await s.plan();
    // The first pass ran before the buy was recorded: nothing to tie then.
    expect(await autoLinkInstalmentPlans(s.database, s.ws)).toEqual({ linked: 0, left: 1 });
    const buy = await s.buy('2026-11-04');
    expect(await autoLinkInstalmentPlans(s.database, s.ws)).toBeNull();
    expect(instalmentBuyLinkKey(s.ws.workspaceId)).not.toBe(instalmentAutoLinkKey(s.ws.workspaceId));
    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toMatchObject({ linked: 1 });
    expect((await s.planOf(id)).transactionId).toBe(buy);
    const [key] = await s.database.db.values<[string]>(sql`SELECT value FROM settings WHERE key = ${instalmentBuyLinkKey(s.ws.workspaceId)}`);
    expect(JSON.parse(key![0])).toEqual({ linked: 1, left: 0 });
  });

  it('leaves the plan as it is with two buys of its total in its window', async () => {
    const s = await setup();
    await s.buy('2026-10-20');
    await s.buy('2026-11-04');
    const id = await s.plan();
    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toEqual({ linked: 0, left: 1 });
    expect((await s.planOf(id)).transactionId).toBeNull();
    expect(await s.owed()).toBe(36_000_000);
  });

  it('leaves a buy two plans would both take, and a buy of another total or outside the window', async () => {
    const s = await setup();
    await s.buy('2026-11-04');
    const a = await s.plan();
    const b = await s.plan();
    await s.buy('2026-05-04', 6_000_000);
    const c = await s.plan(6_000_000);
    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toEqual({ linked: 0, left: 3 });
    for (const id of [a, b, c]) expect((await s.planOf(id)).transactionId).toBeNull();
  });

  it('never takes a buy that already has its plan, nor a spending purchase of the total', async () => {
    const s = await setup();
    const buy = await s.buy('2026-11-04');
    const tied = await saveInstallment(s.database, s.ws, { cardAccountId: s.card, description: 'SBN ST014', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: buy });
    const shop = (await listAccounts(s.database, s.ws)).find((a) => a.systemKey === 'shopping.electronics')!.id;
    await postTransaction(s.database, s.ws, { occurredOn: '2026-11-06', description: 'Laptop', lines: expenseLines({ categoryAccountId: shop, paymentAccountId: s.card, amountMinor: 12_000_000, currency: 'IDR' }) });
    const id = await s.plan();
    expect(await linkInvestmentPlansToBuys(s.database, s.ws)).toEqual({ linked: 0, left: 1 });
    expect((await s.planOf(id)).transactionId).toBeNull();
    expect((await s.planOf(tied)).transactionId).toBe(buy);
  });
});
