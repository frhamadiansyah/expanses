import { transferLines } from '@expanses/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, createBook, essentialSplitIn, inBook, linkSetAside, markSetAsideHeld, personalBook, postTransaction, recordBillPayments, saveExpenseTemplate, savedAndInvestedIn } from '../../src/index';
import { categoryOf, type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A Family bill's own sinking fund in Essential · Lifestyle · Debts & savings (owner, 7 Dec 2026): counted as a budget's
 * fund is — its months as spending in its category, the money moved into her savings account it is kept in not put away
 * again — and read the same on both phones: the set-aside from the fund rows both phones hold, the fund's share of what
 * came into her account from her put_away rows. Invented: Tuition fees 1.200.000 a year, out on 10 March, saving 400.000 a
 * month in her Tabungan Tagihan from December 2026. Set up after the update, so each month counts once ticked
 * (B + b1): a transfer linked to it, or "Already in the account" — ticks both phones hold.
 */

const BUILD = '0.5.23';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T09:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

async function household() {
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
  const tagihan = (
    await createAccount(wife.database, fam(wife), { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_000_000, openedOn: '2026-01-01' })
  ).id;
  const tuition = await categoryOf(wife.database, family, 'Tuition fees');
  const bill = await saveExpenseTemplate(wife.database, fam(wife), {
    name: 'Tuition fees',
    categoryAccountId: tuition,
    moneyAccountId: wife.bank,
    amountMinor: 1_200_000,
    dayOfMonth: 10,
    repeat: 'yearly',
    repeatMonth: 3,
    fund: { accountId: tagihan },
  });
  await home.settle();
  return { home, wife, husband, family, fam, tagihan, tuition, bill };
}

type House = Awaited<ReturnType<typeof household>>;

/** The split of a month on one phone, as Cashflow reads it: its parts, what it put away, and Tuition fees' rows. */
async function splitOn(h: House, d: Device, from: string, to: string) {
  const read = await essentialSplitIn(d.database, h.fam(d), from, to, { excludeEvents: true, leaveOutNotMonthly: true, eventsApart: true });
  return {
    essential: read.split.essentialMinor,
    debtsSavings: read.split.debtsSavingsMinor,
    putAway: read.putAway,
    tuition: read.rows.spending.filter((row) => row.accountId === h.tuition).reduce((sum, row) => sum + row.amountBaseMinor, 0),
  };
}

describe("a Family bill's fund in the split, on both phones", () => {
  it('a usual month: the set-aside is Tuition fees on both phones; her move into the fund’s account is not put away', async () => {
    const h = await household();
    vi.setSystemTime(new Date('2027-01-05T09:00:00Z'));
    const move = await postTransaction(h.wife.database, h.fam(h.wife), {
      occurredOn: '2027-01-05',
      description: 'For the tuition fund',
      fileTransfer: true,
      lines: transferLines({ fromAccountId: h.wife.bank, toAccountId: h.tagihan, amountMinor: 400_000, currency: 'IDR' }),
    });
    await linkSetAside(h.wife.database, h.fam(h.wife), { billId: h.bill, month: '2027-01', transactionId: move });
    vi.setSystemTime(new Date('2027-01-28T09:00:00Z'));
    await h.home.settle();
    await h.home.settle();
    expect(await skipsOf(h.husband.database)).toEqual([]);
    const hers = await splitOn(h, h.wife, '2027-01-01', '2027-01-31');
    expect(hers.tuition).toBe(400_000);
    expect(hers.putAway).toEqual({ savingsMinor: 0, investmentsMinor: 0 });
    expect(await splitOn(h, h.husband, '2027-01-01', '2027-01-31')).toEqual(hers);
    // The money flow's own Savings still shows the move, the same on both phones (from her rows).
    const saved = async (d: Device) => (await savedAndInvestedIn(d.database, h.fam(d), { from: '2027-01-01', to: '2027-01-31' })).savingsParts;
    expect(await saved(h.wife)).toMatchObject({ intoSavingsMinor: 400_000, intoFundAccountsMinor: 400_000 });
    expect(await saved(h.husband)).toEqual(await saved(h.wife));
  });

  it('the month her fund pays it: only the new round’s month counts, never the 1.200.000, on both phones', async () => {
    const h = await household();
    vi.setSystemTime(new Date('2027-03-10T09:00:00Z'));
    // December to February were already in her account: the fund holds the whole 1.200.000 when it pays.
    for (const month of ['2026-12', '2027-01', '2027-02']) await markSetAsideHeld(h.wife.database, h.fam(h.wife), { billId: h.bill, month });
    await recordBillPayments(h.wife.database, h.fam(h.wife), { paidOn: '2027-03-10', payments: [{ templateId: h.bill, billMonth: '2027-03', amountMinor: 1_200_000, moneyAccountId: h.tagihan }] });
    // The next round's first month, already in the account too.
    await markSetAsideHeld(h.wife.database, h.fam(h.wife), { billId: h.bill, month: '2027-03' });
    vi.setSystemTime(new Date('2027-03-28T09:00:00Z'));
    await h.home.settle();
    await h.home.settle();
    expect(await skipsOf(h.husband.database)).toEqual([]);
    const hers = await splitOn(h, h.wife, '2027-03-01', '2027-03-31');
    // The round after it saves 1.200.000 over twelve months from March: 100.000 this month.
    expect(hers.tuition).toBe(100_000);
    expect(hers.putAway).toEqual({ savingsMinor: 0, investmentsMinor: 0 });
    expect(await splitOn(h, h.husband, '2027-03-01', '2027-03-31')).toEqual(hers);
  });
});
