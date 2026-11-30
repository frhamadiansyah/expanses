import type { PaymentOption } from '@expanses/core';
import { type AccountRow, NetWorthError, type PaidWithItem } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { accountTreeSections } from './account-tree';
import { mixedPaymentSections, type MixedSection, sharedItemLook, sharedPaymentSections, sharedTitle } from './PaymentSheet';
import { emptyForm, paidFromHint, sayPaidWithError, sharedPaymentOf } from './tx-form';

/*
 * Paid with the partner's shared item (joint net worth §7.1, D14; task 7), only in the net-worth group's workspace.
 * Owner, 1 Dec 2026 (1b-iv, Q2): the partner's items sit among one's own, each in its kind's group, after one's own rows
 * and in their owner's order, with no heading or mark of whose they are; each ends with its digits and currency, and a
 * search finds it by its digits. Every name and digit here is invented.
 */

const item = (itemId: string, subtype: string, name: string, extra: Partial<PaidWithItem> = {}) =>
  ({ itemId, owner: 'm-rina', ownerName: 'Rina', subtype, name, currency: 'IDR', ...extra }) as PaidWithItem;
const items = [
  item('i-paygo', 'ewallet', 'PayGo'),
  item('i-savings', 'savings', 'Harbor Savings', { face: { last4: '7310' }, sortOrder: 2 }),
  item('i-card', 'credit_card', 'Rina Card ···· 5678'),
  item('i-cash', 'cash', 'Rina Cash'),
  item('i-everyday', 'bank', 'Harbor Everyday', { face: { last4: '4821' }, sortOrder: 1 }),
  item('i-travel', 'credit_card', 'Travel Card ···· 1904', { sortOrder: 1 }),
];
const here = { items, formBookId: 'book-home', groupWorkspaceBookId: 'book-home' };

// His own: a cash account and a bank account, and a credit card.
const own = (id: string, subtype: string, extra: Partial<AccountRow> = {}) =>
  ({ id, name: id, kind: 'asset', subtype, currency: 'IDR', parentId: null, sortOrder: 0, archivedAt: null, ...extra }) as AccountRow;
const accounts = [own('Andi Cash', 'cash'), own('Andi Payroll', 'bank'), own('Andi Card', 'credit_card', { kind: 'liability' })];
const options: PaymentOption[] = accounts.map((a) => ({ accountId: a.id, cardId: null, accountName: a.name, last4: a.id === 'Andi Payroll' ? '2290' : null, holderName: null }));
const ownSections = (tab: 'accounts' | 'cards' | null, typed = '') => accountTreeSections(options, accounts, { tab, typed });

/** Each group's title and its rows, one's own by name and the partner's by item id. */
const layout = (sections: MixedSection[]) =>
  sections.map((s) => [s.title, s.rows.map((r) => (r.type === 'shared' ? r.item.itemId : r.type === 'single' ? r.option.accountName : r.parent.name))]);

describe('Paid with: the partner’s shared items among one’s own', () => {
  it('each in its kind’s group, after one’s own rows, in the owner’s order; no group of their own', () => {
    expect(layout(mixedPaymentSections(ownSections('accounts'), here, 'accounts', ''))).toEqual([
      ['Cash', ['Andi Cash', 'i-cash']],
      ['Bank accounts', ['Andi Payroll', 'i-everyday', 'i-savings']],
      ['Digital wallets & e-money', ['i-paygo']],
    ]);
    // Placed by Reorder cards first, then the rest by name, as the owner's own sheet lists them.
    expect(layout(mixedPaymentSections(ownSections('cards'), here, 'cards', ''))).toEqual([['Credit cards', ['Andi Card', 'i-travel', 'i-card']]]);
  });

  it('a group only the partner has items in still comes in its kind’s place', () => {
    const mine = accountTreeSections(options.slice(0, 1), accounts, { tab: 'accounts', typed: '' });
    expect(layout(mixedPaymentSections(mine, here, 'accounts', '')).map(([title]) => title)).toEqual(['Cash', 'Bank accounts', 'Digital wallets & e-money']);
  });

  it('offers nothing of the partner’s in another workspace, or with no group', () => {
    const own = layout(mixedPaymentSections(ownSections(null), undefined, null, ''));
    expect(layout(mixedPaymentSections(ownSections(null), { ...here, formBookId: 'book-business' }, null, ''))).toEqual(own);
    expect(layout(mixedPaymentSections(ownSections(null), { ...here, groupWorkspaceBookId: null }, null, ''))).toEqual(own);
  });

  it('a search finds the partner’s row by its digits, name or currency, across both tabs, as it finds one’s own', () => {
    expect(layout(mixedPaymentSections(ownSections('cards', '4821'), here, 'cards', '4821'))).toEqual([['Bank accounts', ['i-everyday']]]);
    expect(layout(mixedPaymentSections(ownSections('accounts', '5678'), here, 'accounts', '5678'))).toEqual([['Credit cards', ['i-card']]]);
    expect(layout(mixedPaymentSections(ownSections('accounts', '2290'), here, 'accounts', '2290'))).toEqual([['Bank accounts', ['Andi Payroll']]]);
    expect(layout(mixedPaymentSections(ownSections('accounts', 'harbor'), here, 'accounts', 'harbor'))).toEqual([['Bank accounts', ['i-everyday', 'i-savings']]]);
    expect(mixedPaymentSections(ownSections(null, 'mandiri'), here, null, 'mandiri')).toEqual([]);
  });

  it('reads its digits apart from its name: those sent, else a card’s still inside the name; a pocket by its account', () => {
    expect(sharedItemLook(items[1]!)).toEqual({ name: 'Harbor Savings', last4: '7310' });
    expect(sharedItemLook(items[2]!)).toEqual({ name: 'Rina Card', last4: '5678' });
    expect(sharedItemLook(items[0]!)).toEqual({ name: 'PayGo', last4: null });
    expect(sharedItemLook(item('i-usd', 'bank', 'Harbor Everyday · USD', { pocketOf: { id: 'p', name: 'Harbor Everyday' }, face: { last4: '4821' } }))).toEqual({
      name: 'Harbor Everyday',
      last4: '4821',
    });
  });
});

describe('Transfer: the partner’s shared items in a section of their own', () => {
  const sections = (typed: string, tab: 'accounts' | 'cards' | null = null) =>
    sharedPaymentSections(items, here, tab, typed).map((s) => [s.title, s.items.map((i) => i.itemId)]);

  it('under “Rina’s, shared”, or the household’s for an owner with no name here; found by digits too', () => {
    expect(sharedTitle('Rina')).toBe('Rina’s, shared');
    expect(sharedTitle(null)).toBe('Shared in the household');
    expect(sections('', 'cards')).toEqual([['Rina’s, shared', ['i-card', 'i-travel']]]);
    expect(sections('4821', 'cards')).toEqual([['Rina’s, shared', ['i-everyday']]]);
    expect(sharedPaymentSections(items, { ...here, formBookId: 'book-business' }, null, '')).toEqual([]);
  });
});

describe('the form’s paidFrom', () => {
  const rinaCard = { owner: 'm-rina', itemId: 'i-card' };

  it('tells the ledger only what was picked in this form, and only for an expense', () => {
    expect(paidFromHint({ ...emptyForm('b'), paidFrom: undefined })).toEqual({});
    expect(paidFromHint({ ...emptyForm('b'), paidFrom: rinaCard })).toEqual({ paidFrom: rinaCard });
    expect(paidFromHint({ ...emptyForm('b'), paidFrom: null })).toEqual({ paidFrom: null });
    expect(paidFromHint({ ...emptyForm('b'), mode: 'income', paidFrom: rinaCard })).toEqual({});
  });

  it('reads the partner’s item the edited purchase was paid from, until something else is picked', () => {
    const saved = { paidBy: 'm-andi', mine: true, paidFrom: rinaCard };
    expect(sharedPaymentOf(emptyForm('b'), saved)).toEqual(rinaCard);
    expect(sharedPaymentOf({ ...emptyForm('b'), paidFrom: null }, saved)).toBeNull();
    // Rina's own purchase from her own card, read on Andi's phone: not a way Andi paid.
    expect(sharedPaymentOf(emptyForm('b'), { paidBy: 'm-rina', mine: false, paidFrom: rinaCard })).toBeNull();
    // Andi's purchase from his own shared bank: his own account, not a partner's item.
    expect(sharedPaymentOf(emptyForm('b'), { paidBy: 'm-andi', mine: true, paidFrom: { owner: 'm-andi', itemId: 'i-x' } })).toBeNull();
    expect(sharedPaymentOf(emptyForm('b'), null)).toBeNull();
  });
});

describe('a save refused because the item stopped being shared', () => {
  it('names the item as the Paid with row shows it', () => {
    const refused = new NetWorthError('item-not-shared', 'Rina’s item is no longer shared. Pick another way to pay.');
    expect((sayPaidWithError(refused, 'Rina Card ···· 1234') as Error).message).toBe('Rina Card ···· 1234 is no longer shared. Pick another way to pay.');
    expect(sayPaidWithError(refused, undefined)).toBe(refused);
    const other = new Error('Choose a category');
    expect(sayPaidWithError(other, 'Rina Card')).toBe(other);
  });
});
