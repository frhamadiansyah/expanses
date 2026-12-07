import type { CardRow } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { planPlastic, plasticLabel, plasticRowTail } from './plan-plastic';

// Invented cards: a primary ending 3051 and Sari's supplementary ending 7294.
const primary: CardRow = { id: 'card-p', accountId: 'acct-1', last4: '3051', holderName: null, isPrimary: true };
const supplementary: CardRow = { id: 'card-s', accountId: 'acct-1', last4: '7294', holderName: 'Sari', isPrimary: false };
const both = [primary, supplementary];

const line = (transactionId: string, cardId: string | null) => ({ transactionId, cardId });

describe('planPlastic (owner, 7 Dec 2026, E1)', () => {
  it('reads the plastic off the plan’s purchase', () => {
    const lines = [line('tx-other', 'card-p'), line('tx-fridge', 'card-s')];
    expect(planPlastic({ transactionId: 'tx-fridge' }, lines, both)).toBe(supplementary);
    expect(planPlastic({ transactionId: 'tx-other' }, lines, both)).toBe(primary);
  });

  it('takes the card from an instalment row of the purchase when the purchase line itself names none', () => {
    const lines = [line('tx-fridge', null), line('tx-fridge', 'card-s')];
    expect(planPlastic({ transactionId: 'tx-fridge' }, lines, both)).toBe(supplementary);
  });

  it('shows nothing for an account with one plastic', () => {
    expect(planPlastic({ transactionId: 'tx-fridge' }, [line('tx-fridge', 'card-p')], [primary])).toBeNull();
    expect(planPlastic({ transactionId: 'tx-fridge' }, [line('tx-fridge', null)], [])).toBeNull();
  });

  it('shows nothing for a plan with no purchase', () => {
    expect(planPlastic({ transactionId: null }, [line('tx-fridge', 'card-s')], both)).toBeNull();
  });

  it('shows nothing when the purchase names no card, is not among the lines, or names a removed card', () => {
    expect(planPlastic({ transactionId: 'tx-fridge' }, [line('tx-fridge', null)], both)).toBeNull();
    expect(planPlastic({ transactionId: 'tx-fridge' }, [line('tx-other', 'card-s')], both)).toBeNull();
    expect(planPlastic({ transactionId: 'tx-fridge' }, [line('tx-fridge', 'card-gone')], both)).toBeNull();
  });
});

describe('plasticLabel: the plan page’s Card row', () => {
  it('names the holder first when recorded, then Primary or Supplementary, then the digits', () => {
    expect(plasticLabel(supplementary)).toBe('Sari · Supplementary ···· 7294');
    expect(plasticLabel(primary)).toBe('Primary ···· 3051');
    expect(plasticLabel({ ...primary, holderName: 'Dimas' })).toBe('Dimas · Primary ···· 3051');
    expect(plasticLabel({ ...supplementary, holderName: null })).toBe('Supplementary ···· 7294');
  });

  it('leaves the digits off a card recorded without them', () => {
    expect(plasticLabel({ ...supplementary, last4: null })).toBe('Sari · Supplementary');
  });
});

describe('plasticRowTail: the end of a plan’s row on the Instalments list', () => {
  it('is the digits, as every card row prints them', () => {
    expect(plasticRowTail(supplementary)).toBe('···· 7294');
    expect(plasticRowTail(primary)).toBe('···· 3051');
  });

  it('falls back to whose card it is, then Primary or Supplementary, when no digits were recorded', () => {
    expect(plasticRowTail({ ...supplementary, last4: null })).toBe('Sari');
    expect(plasticRowTail({ ...primary, last4: null })).toBe('Primary');
    expect(plasticRowTail({ ...supplementary, last4: null, holderName: null })).toBe('Supplementary');
  });
});
