import type { AccountRow, TransactionView } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { cardPayReimburses } from '../cards/card-pay';
import { doorOfForm } from '../goals/set-aside-question';
import { reimbursedFrom, reimbursementBookIn, reimbursementFrom, reimbursementLabel, reimbursementLanding, reimbursementName, reimbursementRefusal } from './reimbursement-form';
import { emptyForm, type FormDraft, formFromTransaction, formToPost } from './tx-form';

/*
 * Money a Business or Work workspace pays back, on the Add screen (owner, 30 Nov 2026): a Transfer whose From is
 * "Reimbursement · <workspace>", saved through `recordReimbursement`. Invented names and figures.
 */

const accounts = [
  { id: 'bank', name: 'Bank Contoh', kind: 'asset', subtype: 'bank', currency: 'IDR', archivedAt: null },
  { id: 'usd', name: 'Bank Contoh USD', kind: 'asset', subtype: 'bank', currency: 'USD', archivedAt: null },
  { id: 'card', name: 'Kartu Contoh', kind: 'liability', subtype: 'credit_card', currency: 'IDR', archivedAt: null },
  { id: 'house', name: 'Rumah', kind: 'asset', subtype: 'property', currency: 'IDR', archivedAt: null },
  { id: 'paid-back', name: 'Reimbursement', kind: 'equity', subtype: 'equity', currency: null, systemKey: 'reimbursement:book-office', archivedAt: null },
] as AccountRow[];

const sources = [
  { bookId: 'book-shop', bookName: 'Warung', kind: 'business' as const, accountId: null },
  { bookId: 'book-office', bookName: 'Kantor', kind: 'work' as const, accountId: 'paid-back' },
];

const draft: FormDraft = { ...emptyForm('book-personal', '2026-11-25'), mode: 'transfer', moneyId: reimbursementFrom('book-office'), toId: 'bank', amount: '3000000' };

describe('the From stand-in', () => {
  it('names the workspace, and is never an account id', () => {
    expect(reimbursementBookIn(reimbursementFrom('book-office'))).toBe('book-office');
    expect(reimbursementBookIn('bank')).toBeNull();
    expect(reimbursementBookIn('')).toBeNull();
    expect(accounts.some((a) => a.id === reimbursementFrom('book-office'))).toBe(false);
  });

  it('reads "Reimbursement · <workspace>"', () => {
    expect(reimbursementLabel('Business')).toBe('Reimbursement · Business');
    expect(reimbursementName(reimbursementFrom('book-shop'), sources)).toBe('Reimbursement · Warung');
    // While the list is read, the plain word.
    expect(reimbursementName(reimbursementFrom('book-shop'), [])).toBe('Reimbursement');
  });
});

describe('formToPost', () => {
  it('sends recordReimbursement the workspace, where it landed, the figure in the base currency, the day and the note', () => {
    expect(formToPost({ ...draft, description: 'October claim' }, accounts)).toEqual({
      kind: 'reimbursement',
      input: { bookId: 'book-office', intoAccountId: 'bank', amountMinor: 3_000_000, date: '2026-11-25', note: 'October claim' },
    });
    // No note typed: the ledger writes its own.
    const plain = formToPost(draft, accounts);
    expect(plain.kind === 'reimbursement' && 'note' in plain.input).toBe(false);
  });

  it('pays a card too (card › Pay › From › Reimbursement)', () => {
    expect(formToPost({ ...draft, toId: 'card' }, accounts)).toMatchObject({ kind: 'reimbursement', input: { intoAccountId: 'card' } });
  });

  it('asks for To and an amount before it can save', () => {
    expect(() => formToPost({ ...draft, toId: '' }, accounts)).toThrow('Choose the To account');
    expect(() => formToPost({ ...draft, amount: '' }, accounts)).toThrow();
    expect(() => formToPost({ ...draft, amount: '0' }, accounts)).toThrow();
  });

  it('asks no set-aside question: nothing leaves an account', () => {
    const post = formToPost(draft, accounts);
    expect(doorOfForm(draft, post, accounts, () => true)).toBeNull();
  });
});

describe('where it may land', () => {
  it('an account a transfer names, in the base currency: never another currency, a card or a house', () => {
    expect(reimbursementLanding(accounts, 'IDR').map((a) => a.id)).toEqual(['bank']);
    // The To already saved is kept, so an old row opens as it was.
    expect(reimbursementLanding(accounts, 'IDR', 'usd').map((a) => a.id)).toEqual(['bank', 'usd']);
  });

  it('a card’s Pay offers it only for a card in the base currency', () => {
    expect(cardPayReimburses(accounts[2], 'IDR')).toBe(true);
    expect(cardPayReimburses({ currency: 'USD' }, 'IDR')).toBe(false);
    expect(cardPayReimburses(undefined, 'IDR')).toBe(false);
  });
});

describe('a saved reimbursement, opened again', () => {
  const tx = {
    id: 't1', occurredOn: '2026-11-25', description: 'Reimbursement', source: 'manual', status: 'posted', externalRef: null, originalCurrency: null, originalAmountMinor: null,
    mcc: null, cardId: null, goalId: null, createdAt: '2026-11-25T00:00:00Z',
    entries: [
      { id: 'e1', accountId: 'paid-back', accountName: 'Reimbursement', accountKind: 'equity', accountSubtype: 'equity', accountSystemKey: 'reimbursement:book-office', amountMinor: -3_000_000, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: -3_000_000, memo: null, spendCategoryId: null },
      { id: 'e2', accountId: 'bank', accountName: 'Bank Contoh', accountKind: 'asset', accountSubtype: 'bank', accountSystemKey: null, amountMinor: 3_000_000, currency: 'IDR', fxRateToBase: 1, amountBaseMinor: 3_000_000, memo: null, spendCategoryId: null },
    ],
  } as unknown as TransactionView;

  it('is known by its Reimbursement line', () => {
    expect(reimbursedFrom(tx)).toBe('book-office');
    expect(reimbursedFrom({ entries: tx.entries.slice(1) })).toBeNull();
  });

  it('reopens as the transfer: From the workspace, To the account, the figure, no note of the ledger’s', () => {
    const form = formFromTransaction(tx, accounts, 'book-office');
    expect(form).toMatchObject({ mode: 'transfer', moneyId: reimbursementFrom('book-office'), toId: 'bank', amount: '3000000', description: '', editing: true });
    expect(formToPost(form, accounts)).toMatchObject({ kind: 'reimbursement', input: { bookId: 'book-office', intoAccountId: 'bank', amountMinor: 3_000_000 } });
  });
});

describe('a refused save', () => {
  it('names the devices behind', () => {
    const behind = Object.assign(new Error('x'), { code: 'REIMBURSEMENT_DEVICES_BEHIND', devices: ['Mac', 'iPad'] });
    expect((reimbursementRefusal(behind) as Error).message).toBe('Update cicis on Mac and iPad first: an older version cannot read a reimbursement.');
    const other = new Error('Choose an account in IDR.');
    expect(reimbursementRefusal(other)).toBe(other);
  });
});
