import { describe, expect, it, vi } from 'vitest';
import { BudgetError, createAccount, listAccounts, listBudgets, phonesBehindBudgetFunds, saveBudgetAmounts } from '../../src/index';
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
});
