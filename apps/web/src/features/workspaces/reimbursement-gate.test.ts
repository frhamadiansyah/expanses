import { describe, expect, it } from 'vitest';
import { kindsOffered, reimbursementReady } from './reimbursement-gate';

/*
 * Final review M1: while one of the owner's linked devices is behind 0.5.16, Work, Counts as and Reimbursement are not
 * offered at all (the database still refuses them, the backstop), rather than shown and then refused on Save.
 */

const KINDS = [{ value: 'personal' }, { value: 'business' }, { value: 'work' }, { value: 'family' }];

describe('reimbursementReady', () => {
  it('is ready only once the list is read and names no device behind', () => {
    expect(reimbursementReady([])).toBe(true);
    expect(reimbursementReady(['Mac'])).toBe(false);
    expect(reimbursementReady(undefined)).toBe(false);
  });
});

describe('kindsOffered', () => {
  it('offers every kind when ready', () => {
    expect(kindsOffered(KINDS, true).map((k) => k.value)).toEqual(['personal', 'business', 'work', 'family']);
  });

  it('leaves Work out while a device is behind', () => {
    expect(kindsOffered(KINDS, false).map((k) => k.value)).toEqual(['personal', 'business', 'family']);
  });

  it('keeps Work for a workspace that is Work already, so its own type still shows ticked', () => {
    expect(kindsOffered(KINDS, false, 'work').map((k) => k.value)).toEqual(['personal', 'business', 'work', 'family']);
  });

  it('takes plain strings too', () => {
    expect(kindsOffered(['personal', 'work'], false)).toEqual(['personal']);
  });
});
