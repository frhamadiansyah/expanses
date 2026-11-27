import { expenseLines, healthRatios, incomeLines } from '@expanses/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  budgetSheetFor,
  createAccount,
  inBook,
  instalmentSpendingIn,
  listAccounts,
  listTrades,
  paydayPotFor,
  periodFlows,
  personalBook,
  planDebtPayments,
  postTransaction,
  recordTrade,
  saveAssetProfile,
  saveCardTerms,
  saveInstallment,
} from '../src/index';
import { setupDb, type TestDb } from './helpers';

/*
 * A bond on instalments, counted (owner, 28 Nov 2026). Invented, as the owner's example: SBN ST014 bought with the card
 * for Rp 12.000.000 on 4 Nov 2026 (statement day the 18th), 3 × Rp 4.000.000 from December; take-home Rp 30.000.000 a
 * month. The buy is put away once, on its day; each instalment is paying back the card — a debt payment — on Budget ›
 * Plan, Month so far, the Until payday pot and Financial health alike.
 */

let current: TestDb | undefined;
afterEach(() => {
  current?.executor.close();
  current = undefined;
});

async function setup() {
  current = await setupDb();
  const { database } = current;
  const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
  const card = await createAccount(database, ws, { name: 'Visa Signature', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 0, openedOn: '2026-10-01' });
  await saveCardTerms(database, ws, { accountId: card.id, statementDay: 18, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
  const bank = await createAccount(database, ws, { name: 'Bank Sentosa', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 20_000_000, openedOn: '2026-10-01' });
  const salary = (await listAccounts(database, ws)).find((a) => a.kind === 'income' && a.systemKey === 'income.salary')!.id;
  for (const on of ['2026-11-01', '2026-12-01', '2027-01-01']) {
    await postTransaction(database, ws, { occurredOn: on, description: 'Salary', lines: incomeLines({ incomeAccountId: salary, depositAccountId: bank.id, amountMinor: 30_000_000, currency: 'IDR' }) });
  }
  const bond = await createAccount(database, ws, { name: 'SBN ST014', kind: 'asset', subtype: 'investment', currency: 'IDR' });
  await saveAssetProfile(database, ws, { accountId: bond.id, assetKind: 'bond' });
  await recordTrade(database, ws, { accountId: bond.id, kind: 'buy', occurredOn: '2026-11-04', unitsMicro: 12_000_000 * 1_000_000, grossMinor: 12_000_000, feeMinor: 0, taxMinor: 0, cashAccountId: card.id });
  const buy = (await listTrades(database, ws, { accountId: bond.id }))[0]!.transactionId!;
  const planId = await saveInstallment(database, ws, { cardAccountId: card.id, description: 'SBN ST014', totalMinor: 12_000_000, months: 3, firstBilledMonth: '2026-12', transactionId: buy });
  return { database, ws, card: card.id, planId };
}

describe('a bond bought with the card on 3 × 4.000.000', () => {
  it('Budget › Plan: Debt payments 4.000.000 in each of its months, the plan named on its line; Month so far the same', async () => {
    const s = await setup();
    const nov = await budgetSheetFor(s.database, s.ws, '2026-11');
    expect(nov).toMatchObject({ debtPaymentsPlanMinor: 0, debtPaymentsActualMinor: 0 });
    for (const [month, left] of [
      ['2026-12', 2],
      ['2027-01', 1],
      ['2027-02', 0],
    ] as const) {
      const sheet = await budgetSheetFor(s.database, s.ws, month);
      expect(sheet).toMatchObject({ debtPaymentsPlanMinor: 4_000_000, debtPaymentsActualMinor: 4_000_000 });
      expect(await planDebtPayments(s.database, s.ws, month)).toEqual([
        { key: s.planId, name: 'SBN ST014', line: `Visa Signature · ${left} of 3 left`, minor: 4_000_000, opens: { to: 'instalment', cardId: s.card, planId: s.planId } },
      ]);
    }
    expect((await budgetSheetFor(s.database, s.ws, '2027-03')).debtPaymentsPlanMinor).toBe(0);
  });

  it('Until payday: the pot takes the instalment off as a debt payment', async () => {
    const s = await setup();
    const pot = await paydayPotFor(s.database, s.ws, { day: 25, weekend: 'before', today: '2026-12-20' });
    expect(pot.debtMinor).toBe(4_000_000);
  });

  it('Financial health: the bond put away once, on the buy day; the instalments debt payments, never savings', async () => {
    const s = await setup();
    const flows = await periodFlows(s.database, s.ws, { from: '2026-11-01', to: '2027-01-31' });
    expect(flows).toMatchObject({ spendingMinor: 0, putAwayMinor: 12_000_000, debtPaymentsMinor: 8_000_000, nonMortgageDebtPaymentsMinor: 8_000_000, debtPrincipalMinor: 8_000_000 });
    const ratios = healthRatios(flows, { liquidMinor: 0, investMinor: 12_000_000, assetsMinor: 12_000_000, liabilitiesMinor: 4_000_000, netWorthMinor: 8_000_000 });
    const value = (key: string) => ratios.find((ratio) => ratio.key === key)!.value!;
    // A month of three: 4.000.000 put away of 30.000.000, and 8.000.000 / 3 of debt payments.
    expect(value('savings_ratio')).toBeCloseTo((4_000_000 / 30_000_000) * 100, 6);
    expect(value('debt_payments')).toBeCloseTo((8_000_000 / 3 / 30_000_000) * 100, 6);
  });
});

describe('a plan tied to a purchase made before the card’s records start', () => {
  it('Cashflow’s repayments and the debt payments both leave out what was billed before (review fix, 28 Nov 2026)', async () => {
    current = await setupDb();
    const { database } = current;
    const ws = inBook(current.ws, (await personalBook(database, current.ws)).id);
    // Added on 1 Oct with what it owed then: the instalments billed in July to September are inside that balance.
    const card = await createAccount(database, ws, { name: 'Visa Signature', kind: 'liability', subtype: 'credit_card', currency: 'IDR', openingBalanceMinor: 3_000_000, openedOn: '2026-10-01' });
    await saveCardTerms(database, ws, { accountId: card.id, statementDay: 18, dueDay: 5, creditLimitMinor: null, annualFeeMinor: null });
    const shop = (await listAccounts(database, ws)).find((a) => a.systemKey === 'shopping.electronics')!.id;
    const laptop = await postTransaction(database, ws, { occurredOn: '2026-06-10', description: 'Laptop', lines: expenseLines({ categoryAccountId: shop, paymentAccountId: card.id, amountMinor: 6_000_000, currency: 'IDR' }) });
    await saveInstallment(database, ws, { cardAccountId: card.id, description: 'Laptop', totalMinor: 6_000_000, months: 6, firstBilledMonth: '2026-07', transactionId: laptop, countMode: 'at_purchase' });
    const read = await instalmentSpendingIn(database, ws, '2026-07-01', '2026-12-31');
    expect(read.repayments.map((line) => line.statementOn)).toEqual(['2026-10-18', '2026-11-18', '2026-12-18']);
    expect((await periodFlows(database, ws, { from: '2026-07-01', to: '2026-12-31' })).debtPaymentsMinor).toBe(3_000_000);
  });
});
