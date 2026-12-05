import { afterEach, describe, expect, it, vi } from 'vitest';
import { budgetSheetFor, createAccount, createBook, inBook, listBudgets, listExpenseTemplates, personalBook, saveBudgetAmounts, saveExpenseTemplate } from '../../src/index';
import { categoryOf, type Device, Household } from './household';

/*
 * P4 in a Family workspace (owner, 5 Dec 2026): "every N months" travels as a field of the budget amount and the bill,
 * so both phones put it on the Monthly budget; while the partner is on 0.5.21 (which would drop the field and read it
 * as yearly) it is refused, naming the phone. Invented names and figures.
 */

const BUILD = '0.5.22';
const OLDER = '0.5.21';

afterEach(() => vi.useRealTimers());

async function household(dewiVersion = BUILD) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:00:00'));
  const home = new Household();
  const fandri = await home.device('Fandri', undefined, 'IDR', BUILD, { phoneErrors: true });
  const dewi = await home.device('Dewi', undefined, 'IDR', dewiVersion, { phoneErrors: true });
  const personal = (await personalBook(fandri.database, fandri.ws)).id;
  const family = await createBook(fandri.database, fandri.ws, { name: 'Family', kind: 'family', baseCurrency: 'IDR', copyCategoriesFrom: personal });
  const bank = (await createAccount(fandri.database, fandri.ws, { name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', openingBalanceMinor: 10_000_000, openedOn: '2026-11-01' })).id;
  const groceries = await categoryOf(fandri.database, family, 'Groceries');
  const repair = await categoryOf(fandri.database, family, 'Maintenance & repair');
  const { relayBookId } = await fandri.engine.shareBook(family, { memberId: fandri.memberId, memberName: 'Fandri', deviceName: 'Fandri’s phone' });
  home.bookId = family;
  home.relayBookId = relayBookId;
  await home.join(dewi, fandri);
  await home.settle();
  const fam = (d: Device) => inBook(d.ws, family);
  return { home, fandri, dewi, family, bank, groceries, repair, fam };
}

describe('P4 in a Family workspace', () => {
  it('an amount and a bill picked as "every N months" are on both phones’ Monthly budget', async () => {
    const h = await household();
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: [{ amountMinor: 900_000, frequency: 'months', every: 3, startsIn: '2026-12', side: 'monthly' }] });
    const bill = await saveExpenseTemplate(h.fandri.database, h.fam(h.fandri), { name: 'Car service', categoryAccountId: h.repair, moneyAccountId: h.bank, amountMinor: 450_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 12, repeatEvery: 6, repeatSide: 'monthly' });
    await h.home.settle();
    const dewiGroceries = await categoryOf(h.dewi.database, h.family, 'Groceries');
    expect((await listBudgets(h.dewi.database, h.fam(h.dewi), '2026-12')).find((row) => row.categoryAccountId === dewiGroceries)?.amounts[0]?.side).toBe('monthly');
    expect((await listExpenseTemplates(h.dewi.database, h.fam(h.dewi))).find((row) => row.name === 'Car service')?.repeatSide).toBe('monthly');
    const read = async (d: Device) => {
      const sheet = await budgetSheetFor(d.database, h.fam(d), '2026-12');
      return { caps: sheet.capsTotalMinor, yearlyBills: sheet.yearlyBillIds.length, yearlyCategories: sheet.yearlyCategoryIds.length };
    };
    expect(await read(h.dewi)).toEqual(await read(h.fandri));
    expect(await read(h.fandri)).toEqual({ caps: 900_000, yearlyBills: 0, yearlyCategories: 0 });
    expect(bill).toBeTruthy();
  });

  it('refused while the partner is on 0.5.21, naming the phone; "N times a year" goes as before', async () => {
    const h = await household(OLDER);
    await expect(
      saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: [{ amountMinor: 900_000, frequency: 'months', every: 3, startsIn: '2026-12', side: 'monthly' }] }),
    ).rejects.toThrow(/Update cicis on .* first/);
    await expect(
      saveExpenseTemplate(h.fandri.database, h.fam(h.fandri), { name: 'Car service', categoryAccountId: h.repair, moneyAccountId: h.bank, amountMinor: 450_000, dayOfMonth: 10, repeat: 'months', repeatMonth: 12, repeatEvery: 6, repeatSide: 'monthly' }),
    ).rejects.toThrow(/Update cicis on .* first/);
    await saveBudgetAmounts(h.fandri.database, h.fam(h.fandri), { categoryAccountId: h.groceries, amounts: [{ amountMinor: 900_000, frequency: 'months', every: 6, startsIn: '2026-12' }] });
    await h.home.settle();
    expect((await budgetSheetFor(h.dewi.database, h.fam(h.dewi), '2026-12')).yearlyCategoryIds.length).toBe(1);
  });
});
