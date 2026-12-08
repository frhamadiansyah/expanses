import type { AccountRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { formToPost } from '../transactions/tx-form';
import { figureFace, figureFromTyped, moveDraft, movePostsNote, moveView, MOVE_ROUNDING, wholeMove } from './pockets';

/*
 * Move between pockets in a whole-unit currency (owner, 8 Dec 2026, option A): From and To take up to two decimals and
 * keep them on screen; what posts is whole — money leaving rounds up, money arriving rounds down — with "Posts ₩…" in
 * grey. A currency with cents of its own is as before. Invented figures: Rp 1.000.000 into ₩86.956,52.
 */
const accounts = [
  { id: 'trip', name: 'Trip Contoh', parentId: null, kind: 'asset', subtype: 'savings', currency: 'IDR', archivedAt: null, sortOrder: 0 },
  { id: 'p-idr', name: 'Trip Contoh · IDR', parentId: 'trip', kind: 'asset', subtype: 'savings', currency: 'IDR', archivedAt: null, sortOrder: 0 },
  { id: 'p-krw', name: 'Trip Contoh · KRW', parentId: 'trip', kind: 'asset', subtype: 'savings', currency: 'KRW', archivedAt: null, sortOrder: 1 },
  { id: 'p-jpy', name: 'Trip Contoh · JPY', parentId: 'trip', kind: 'asset', subtype: 'savings', currency: 'JPY', archivedAt: null, sortOrder: 2 },
  { id: 'p-usd', name: 'Trip Contoh · USD', parentId: 'trip', kind: 'asset', subtype: 'savings', currency: 'USD', archivedAt: null, sortOrder: 3 },
  { id: 'fx', name: 'Currency exchange', parentId: null, kind: 'equity', subtype: 'equity', currency: null, systemKey: 'currency_exchange', archivedAt: null, sortOrder: 0 },
] as AccountRow[];
const [, idr, krw, jpy, usd] = accounts as [AccountRow, AccountRow, AccountRow, AccountRow, AccountRow];
const rates = { KRW: 11.5, JPY: 104, USD: 16_250 };
const nbsp = (text: string | null) => text?.replace(/\s/g, ' ') ?? null;

/** A figure typed key by key into a Move field, as the field keeps it. */
const typed = (keys: string, currency: string) => {
  let plain = '';
  for (const key of keys) plain = figureFromTyped(figureFace(plain, currency) + key, currency, figureFace(plain, currency));
  return plain;
};

const linesOf = (draft: ReturnType<typeof moveDraft>) => {
  const post = formToPost(wholeMove(draft, accounts, 'IDR'), accounts);
  if (post.kind !== 'post') throw new Error('expected a plain posting');
  return Object.fromEntries(post.input.lines.filter((line) => line.accountId.startsWith('p-')).map((line) => [line.accountId, line.amountMinor]));
};

describe('Move between pockets in a whole-unit currency', () => {
  it('keeps the cents typed on screen', () => {
    const toAmount = typed('86956,52', 'KRW');
    expect(toAmount).toBe('86956.52');
    expect(figureFace(toAmount, 'KRW')).toBe('86.956,52');
  });

  it('rounds what arrives down and what leaves up, and says what posts', () => {
    const draft = { ...moveDraft('book', idr, krw, '2026-12-08'), amount: '1000000.40', toAmount: '86956.52' };
    expect(linesOf(draft)).toEqual({ 'p-idr': -1_000_001, 'p-krw': 86_956 });
    expect(nbsp(movePostsNote(draft.toAmount, 'KRW', MOVE_ROUNDING.toAmount))).toBe('Posts ₩86.956');
    expect(nbsp(movePostsNote(draft.amount, 'IDR', MOVE_ROUNDING.amount))).toBe('Posts Rp 1.000.001');
    // The rate is read from what posts.
    expect(moveView(draft, accounts, 'IDR', rates).rateText).not.toBe('—');
  });

  it('a yen pocket into rupiah: leaving rounds up, arriving rounds down', () => {
    const draft = { ...moveDraft('book', jpy, idr, '2026-12-08'), amount: '4800.10', toAmount: '499199.90' };
    expect(linesOf(draft)).toEqual({ 'p-jpy': -4_801, 'p-idr': 499_199 });
  });

  it('a whole figure, or cents of nought, says nothing and posts as typed', () => {
    const draft = { ...moveDraft('book', idr, krw, '2026-12-08'), amount: '1000000', toAmount: '86956.00' };
    expect(linesOf(draft)).toEqual({ 'p-idr': -1_000_000, 'p-krw': 86_956 });
    expect(movePostsNote('86956', 'KRW', 'down')).toBeNull();
    expect(movePostsNote('86956.00', 'KRW', 'down')).toBeNull();
  });

  it('a currency with cents of its own is unchanged: dollars post their cents, and say nothing', () => {
    const draft = { ...moveDraft('book', usd, idr, '2026-12-08'), amount: '61.55', toAmount: '1000000' };
    expect(linesOf(draft)).toEqual({ 'p-usd': -6_155, 'p-idr': 1_000_000 });
    expect(wholeMove(draft, accounts, 'IDR').amount).toBe('61.55');
    expect(movePostsNote('61.55', 'USD', 'up')).toBeNull();
  });
});
