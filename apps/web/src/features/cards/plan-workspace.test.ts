import { describe, expect, it } from 'vitest';
import { planWorkspaceOf } from './plan-workspace';

const books = [
  { id: 'b-fam', name: 'Keluarga', kind: 'family' },
  { id: 'b-own', name: 'Pribadi', kind: 'personal' },
  { id: 'b-biz', name: 'Toko', kind: 'business' },
];

describe('planWorkspaceOf', () => {
  it('names the plan’s own workspace', () => {
    expect(planWorkspaceOf('b-biz', books)).toEqual({ id: 'b-biz', name: 'Toko' });
  });

  it('reads no workspace, or one no longer open, as Personal', () => {
    expect(planWorkspaceOf(null, books)).toEqual({ id: 'b-own', name: 'Pribadi' });
    expect(planWorkspaceOf('b-gone', books)).toEqual({ id: 'b-own', name: 'Pribadi' });
  });

  it('falls back to the first workspace when none is Personal', () => {
    expect(planWorkspaceOf(null, books.filter((book) => book.kind !== 'personal'))).toEqual({ id: 'b-fam', name: 'Keluarga' });
  });

  it('shows no row with a single workspace', () => {
    expect(planWorkspaceOf(null, [books[1]!])).toBeNull();
    expect(planWorkspaceOf(null, [])).toBeNull();
  });
});
