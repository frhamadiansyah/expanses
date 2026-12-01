import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { BudgetError, createAccount, isPrivateFundAccount, listAccounts, listBudgets, listExpenseTemplates, phonesBehindBudgetFunds, runSharedBookRepairs, saveBudgetAmounts, saveExpenseTemplate } from '../../src/index';
import { fundAccountIn } from '../../src/sync/private-fund';
import { type Device, Household, skipsOf } from './household';

vi.setConfig({ testTimeout: 60_000 });

/*
 * A budget's sinking fund (0140) between two phones sharing a workspace: both read the budget as monthly, the same
 * figure each month, and a phone on an older build — which would read it every 6 months — keeps the fund from being set.
 * Invented figures: After school club 1.500.000 every 6 months from January, set up on 27 November 2026.
 *
 * Her fund's money is kept in one of her own accounts, which never leaves her phones (joint-net-worth §10; Q2 option a,
 * 1 Dec 2026): his phone holds `private:<her member id>` instead, reads the same figures, and says "Private account".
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
      const accountId = d === wife ? tagihan : `private:${wife.memberId}`;
      expect(december?.amounts[0]?.fund).toEqual({ accountId, startedMonth: '2026-11', openingMinor: 0 });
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

  it('two phones changing the fund at once end with one phone\'s whole fund, never a mix; her account stays hers', async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const id = (await rowOn(wife, club, '2026-12'))!.amounts[0]!.id;
    const bca = await createAccount(wife.database, wife.ws, { name: 'BCA Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR' });
    // Not yet in step: she moves it to another account; he changes its figure in February (which keeps December and
    // January as they were). Only she can move or end it (FUND_ACCOUNT_PRIVATE); a figure is anyone's.
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: bca.id }) }] }, '2026-12-05');
    const marker = `private:${wife.memberId}`;
    await saveBudgetAmounts(husband.database, husband.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: marker }), amountMinor: 1_800_000 }] }, '2027-02-10');
    await home.settle();
    const columns = async (d: Device) =>
      d.database.db.values(sql`SELECT fund_account_id, fund_started_month, fund_opening_minor, fund_marks FROM budget_amounts WHERE id = ${id}`);
    const [hers, his] = [await columns(wife), await columns(husband)];
    // One word won for all four (her move, no months kept; or his figure, the months kept): the same on both but the
    // account, which is hers — the one she moved it to, whichever word won — and on his phone only whose it is.
    expect(hers[0]!.slice(1)).toEqual(his[0]!.slice(1));
    expect(hers[0]![0]).toBe(bca.id);
    expect(his[0]![0]).toBe(marker);
    expect(hers[0]![1]).toBe('2026-11');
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

  it("keeps her account off his phone: no id of hers in his rows, and her own row keeps it", async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const accountOn = async (d: Device) => (await d.database.db.values<[string | null]>(sql`SELECT fund_account_id FROM budget_amounts WHERE fund_account_id IS NOT NULL`)).map(([id]) => id);
    expect(await accountOn(wife)).toEqual([tagihan]);
    expect(await accountOn(husband)).toEqual([`private:${wife.memberId}`]);
    // Nothing of hers is looked up on his phone: no account under that id, and nothing it could break.
    expect(await husband.database.db.values(sql`SELECT 1 FROM accounts WHERE id = ${tagihan}`)).toEqual([]);
    expect(await husband.database.db.values(sql`PRAGMA foreign_key_check`)).toEqual([]);
    expect(await skipsOf(husband.database)).toEqual([]);
    expect(isPrivateFundAccount((await rowOn(husband, club, '2026-12'))!.amounts[0]!.fund!.accountId)).toBe(true);
  });

  it("his edit of the budget keeps her account on her side, and both read his new figure", async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const stored = (await rowOn(husband, club, '2026-12'))!.amounts[0]!;
    // As his sheet saves it: the fund as it reads there (the marker), a new figure — after December is over, so the
    // months kept change and the whole fund goes out from his phone.
    await saveBudgetAmounts(
      husband.database,
      husband.ws,
      { categoryAccountId: club, amounts: [{ id: stored.id, ...amount({ accountId: stored.fund!.accountId }), amountMinor: 1_800_000 }] },
      '2027-01-10',
    );
    await home.settle();
    const columns = async (d: Device) => d.database.db.values<[string | null, string | null, number, string | null]>(sql`SELECT fund_account_id, fund_started_month, fund_opening_minor, fund_marks FROM budget_amounts WHERE id = ${stored.id}`);
    const [hers, his] = [(await columns(wife))[0]!, (await columns(husband))[0]!];
    expect(hers[0]).toBe(tagihan);
    expect(his[0]).toBe(`private:${wife.memberId}`);
    expect(hers.slice(1)).toEqual(his.slice(1));
    expect(hers[3]).not.toBeNull();
    for (const d of [wife, husband]) {
      const february = await rowOn(d, club, '2027-02');
      expect(february?.amounts[0]?.amountMinor).toBe(1_800_000);
    }
    expect(await rowOn(wife, club, '2027-02')).toMatchObject({ planMinor: (await rowOn(husband, club, '2027-02'))!.planMinor });
    expect(await skipsOf(wife.database)).toEqual([]);
  });

  it("he cannot move her fund to an account of his, nor end it: each save is refused and nothing changes", async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const his = await createAccount(husband.database, husband.ws, { name: 'Tabungan Suami', kind: 'asset', subtype: 'savings', currency: 'IDR' });
    const id = (await rowOn(husband, club, '2026-12'))!.amounts[0]!.id;
    const refused = await saveBudgetAmounts(husband.database, husband.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: his.id }) }] }, '2026-11-28').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BudgetError);
    expect(refused).toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    const ended = await saveBudgetAmounts(husband.database, husband.ws, { categoryAccountId: club, amounts: [{ id, ...amount(null) }] }, '2026-11-28').catch((e: unknown) => e);
    expect(ended).toMatchObject({ code: 'FUND_ACCOUNT_PRIVATE' });
    expect((await rowOn(husband, club, '2026-12'))!.amounts[0]!.fund?.accountId).toBe(`private:${wife.memberId}`);
    await home.settle();
    expect((await rowOn(wife, club, '2026-12'))!.amounts[0]!.fund?.accountId).toBe(tagihan);
  });

  it("an id of hers sent before this build is replaced on his phone, once (R14)", async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    // As an earlier build left it on his phone: her account's id.
    await husband.database.execScript(`UPDATE budget_amounts SET fund_account_id = '${tagihan}' WHERE fund_account_id IS NOT NULL`);
    // His own pass sends nothing: no fund here is kept in an account of his, and her id is not his to send.
    expect((await runSharedBookRepairs(husband.database, home.bookId)).privateFunds).toBe(0);
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBe(1);
    await home.settle();
    const accountOn = async (d: Device) => (await d.database.db.values<[string | null]>(sql`SELECT fund_account_id FROM budget_amounts WHERE fund_started_month IS NOT NULL`)).map(([id]) => id);
    expect(await accountOn(husband)).toEqual([`private:${wife.memberId}`]);
    expect(await accountOn(wife)).toEqual([tagihan]);
    for (const d of [wife, husband]) expect(await rowOn(d, club, '2026-12')).toMatchObject({ planMinor: 750_000, setAsideMinor: 750_000 });
    // Once: the next sync sends nothing again.
    expect((await runSharedBookRepairs(wife.database, home.bookId)).privateFunds).toBeNull();
  });

  it("her own marker is never stored on her phone: it keeps her account, else reads as none, and she can pick one again", async () => {
    const { wife, club, tagihan } = await household(BUILD);
    const marker = `private:${wife.memberId}`;
    const db = wife.database.db;
    // As apply writes a received fund: her account kept; with none here (a restored older copy, a fresh device, her own
    // earlier op replayed) no account rather than the marker; another member's marker, and anything else, as it came.
    expect(await fundAccountIn(db, marker, tagihan)).toBe(tagihan);
    expect(await fundAccountIn(db, marker, null)).toBeNull();
    expect(await fundAccountIn(db, marker, marker)).toBeNull();
    expect(await fundAccountIn(db, marker, 'gone-account')).toBeNull();
    expect(await fundAccountIn(db, 'private:member-Husband', tagihan)).toBe('private:member-Husband');
    expect(await fundAccountIn(db, tagihan, null)).toBe(tagihan);
    // A marker of hers already on her phone (an older build's write) reads as no account: none, and offered again.
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await wife.database.execScript(`UPDATE budget_amounts SET fund_account_id = '${marker}' WHERE fund_account_id IS NOT NULL`);
    const stored = (await rowOn(wife, club, '2026-12'))!.amounts[0]!;
    expect(stored.fund).toBeNull();
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ id: stored.id, ...amount({ accountId: tagihan }) }] }, '2026-11-28');
    expect((await rowOn(wife, club, '2026-12'))!.amounts[0]!.fund?.accountId).toBe(tagihan);
  });

  it("she ends her fund while he changes its figure: his later word brings the fund back on her phone with no account, never her marker", async () => {
    const { home, wife, husband, club, tagihan } = await household(BUILD);
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [amount({ accountId: tagihan })] }, '2026-11-27');
    await home.settle();
    const id = (await rowOn(wife, club, '2026-12'))!.amounts[0]!.id;
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ id, ...amount(null) }] }, '2026-12-05');
    await new Promise((resolve) => setTimeout(resolve, 5));
    await saveBudgetAmounts(husband.database, husband.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: `private:${wife.memberId}` }), amountMinor: 1_800_000 }] }, '2027-02-10');
    await home.settle();
    const [hers] = await wife.database.db.values<[string | null, string | null]>(sql`SELECT fund_account_id, fund_started_month FROM budget_amounts WHERE id = ${id}`);
    const [his] = await husband.database.db.values<[string | null, string | null]>(sql`SELECT fund_account_id, fund_started_month FROM budget_amounts WHERE id = ${id}`);
    // His figure carried the whole fund at a later clock: his phone keeps it; hers has its months but no account.
    expect(his).toEqual([`private:${wife.memberId}`, '2026-11']);
    expect(hers).toEqual([null, '2026-11']);
    // Her sheet reads it as none, and she picks her account again: his phone sees it kept privately once more.
    expect((await rowOn(wife, club, '2027-03'))!.amounts[0]!.fund).toBeNull();
    await saveBudgetAmounts(wife.database, wife.ws, { categoryAccountId: club, amounts: [{ id, ...amount({ accountId: tagihan }), amountMinor: 1_800_000 }] }, '2027-02-11');
    await home.settle();
    expect((await rowOn(wife, club, '2027-03'))!.amounts[0]!.fund?.accountId).toBe(tagihan);
    expect((await rowOn(husband, club, '2027-03'))!.amounts[0]!.fund?.accountId).toBe(`private:${wife.memberId}`);
    expect(await skipsOf(wife.database)).toEqual([]);
  });
});
