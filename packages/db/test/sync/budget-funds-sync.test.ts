import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { BudgetError, createAccount, listAccounts, listBudgets, listExpenseTemplates, phonesBehindBudgetFunds, saveBudgetAmounts, saveExpenseTemplate } from '../../src/index';
import { type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A budget's sinking fund (0140) between two phones sharing a workspace: both read the budget as monthly, the same
 * figure each month, and a phone on an older build — which would read it every 6 months — keeps the fund from being set.
 * Invented figures: After school club 1.500.000 every 6 months from January, set up on 27 November 2026.
 */

const BUILD = '0.5.14';
const OLDER = '0.5.13';

async function household(husbandVersion: string) {
  const home = new Household();
  const wife = await home.device('Wife', undefined, 'IDR', BUILD);
  const husband = await home.device('Husband', undefined, 'IDR', husbandVersion);
  await home.share(wife);
  await home.join(husband, wife);
  await home.settle();
  const all = await listAccounts(wife.database, wife.ws);
  const club = all.find((a) => a.systemKey === 'household.groceries')!.id;
  const tagihan = await createAccount(wife.database, wife.ws, { name: 'Tabungan Tagihan', kind: 'asset', subtype: 'savings', currency: 'IDR', openingBalanceMinor: 6_400_000 });
  return { home, wife, husband, club, tagihan: tagihan.id };
}

const rowOn = async (d: Device, categoryId: string, month: string) => (await listBudgets(d.database, d.ws, month)).find((row) => row.categoryAccountId === categoryId);
const amount = (fund: { accountId: string } | null) => ({ amountMinor: 1_500_000, frequency: 'months' as const, every: 6, startsIn: '2027-01', fund });

describe('a budget with a sinking fund in a shared workspace', () => {
  it('reaches the other phone, and both read the same monthly figures', async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    for (const d of [wife, husband]) {
      const december = await rowOn(d, club, '2026-12');
      expect(december?.amounts[0]?.fund).toEqual({ accountId: tagihan, startedMonth: '2026-11', openingMinor: 0 });
      expect(december).toMatchObject({ planMinor: 750_000, setAsideMinor: 750_000 });
      expect(await rowOn(d, club, '2027-02')).toMatchObject({ planMinor: 0 });
    }
    expect(await skipsOf(husband.database)).toEqual([]);
  });

  it('is refused while the other phone is on an older build, naming it; the budget itself is saved as ever', async () => {
    const { home, wife, club, tagihan } = await household(OLDER);
    expect(await phonesBehindBudgetFunds(wife.database.db, home.bookId)).toEqual(["Husband's phone"]);
    const refused = await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BudgetError);
    expect(refused).toMatchObject({ code: 'FUND_PHONES_BEHIND', message: "Update cicis on Husband's phone first: an older version cannot read a sinking fund on a budget." });
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount(null)] }, '2026-11-27');
    expect(await rowOn(wife, club, '2027-01')).toMatchObject({ planMinor: 1_500_000, setAsideMinor: 0 });
  });

  it('two phones changing the fund at once end with one phone\'s whole fund, never a mix', async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const id = (await rowOn(wife, club, '2026-12'))!.amounts[0]!.id;
    const bca = await createAccount(wife.database, wife.ws, { name: 'BCA Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    // Not yet in step: she moves it to another account; he ends it in February (which keeps December and January).
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: bca.id }) }] }, '2026-12-05');
    await saveBudgetAmounts(husband.database, husband.ws, { categoryAccountId: club, amounts: [{ id, ...amount(null) }] }, '2027-02-10');
    await home.settle();
    const columns = async (d: Device) =>
      d.database.db.values(sql`SELECT fund_account_id, fund_started_month, fund_opening_minor, fund_marks FROM budget_amounts WHERE id = ${id}`);
    const [hers, his] = [await columns(wife), await columns(husband)];
    expect(hers).toEqual(his);
    const [accountId, startedMonth, , marks] = hers[0] as [string | null, string | null, number, string | null];
    // One word won for all four: her move (account and start, no months kept), or his end (no account, the months kept).
    if (accountId === null) {
      expect(startedMonth).toBeNull();
      expect(marks).not.toBeNull();
    } else {
      expect([accountId, startedMonth, marks]).toEqual([bca.id, '2026-11', null]);
    }
    expect(await skipsOf(wife.database)).toEqual([]);
    expect(await skipsOf(husband.database)).toEqual([]);
  });

  it('set from a bill\'s settings while the other phone is behind, the whole save is refused: the bill too', async () => {
    const { wife, club, tagihan } = await household(OLDER);
    const bank = await createAccount(wife.database, wife.ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 5_000_000 });
    const base = { categoryAccountId: club, moneyAccountId: bank.id, amountMinor: 1_500_000, dayOfMonth: 8, repeat: 'months' as const, repeatMonth: 1, repeatEvery: 6 };
    const billId = await saveExpenseTemplate(wife.database, wife.ws, { ...base, name: 'Club fee' });
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ ...amount(null), copiedFromTemplateId: billId }] }, '2026-11-27');
    const refused = await saveExpenseTemplate(wife.database, wife.ws, { ...base, id: billId, name: 'Club fee, renamed', fund: { accountId: tagihan } }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'FUND_PHONES_BEHIND' });
    expect((await listExpenseTemplates(wife.database, wife.ws)).find((bill) => bill.id === billId)?.name).toBe('Club fee');
  });
});
