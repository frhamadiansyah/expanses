import type { CardRow, StatementLine } from '@expanses/db';
import { describe, expect, it } from 'vitest';
import { groupStatementLines, shownStatementLine } from './statement-groups';

const cards: CardRow[] = [
  { id: 'spouse', accountId: 'bonvoy', last4: '8802', holderName: 'Dewi', isPrimary: false },
  { id: 'primary', accountId: 'bonvoy', last4: '1467', holderName: 'Rizky', isPrimary: true },
];

function line(key: string, cardId: string | null, countedMinor: number, spending = true): StatementLine {
  return { key, transactionId: key, occurredOn: '2026-09-01', postedOn: null, statementOn: '2026-09-01', description: key, cardId, owedMinor: countedMinor, countedMinor, instalment: null, convertedTo: null, spending, originalCurrency: null, originalAmountMinor: null, paidBy: null, settles: 0, paidOff: false, balancing: false };
}

describe('groupStatementLines', () => {
  it('keeps a lone card’s statement as one list', () => {
    const groups = groupStatementLines([line('a', null, 100), line('pay', null, -100, false)], [cards[1]!]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ title: null, kind: 'all', totalMinor: 0 });
  });

  it('puts each card’s purchases under it, primary first, then payments, with a section for an unrecorded card', () => {
    const groups = groupStatementLines(
      [line('superindo', 'spouse', 184_000), line('fuel', 'primary', 390_000), line('refund', 'primary', -50_000), line('unknown', null, 20_000), line('payment', null, -2_088_000, false)],
      cards,
    );
    expect(groups.map((group) => [group.title, group.digits, group.lines.map((l) => l.key), group.totalMinor])).toEqual([
      ['Primary', '···· 1467', ['fuel', 'refund'], 340_000],
      ['Supplementary', '···· 8802', ['superindo'], 184_000],
      ['Card not recorded', null, ['unknown'], 20_000],
      ['Payment', null, ['payment'], -2_088_000],
    ]);
  });

  it('puts a holding bought on the card under its card, or Card not recorded, as any purchase (S1)', () => {
    const bond = { ...line('bond', 'primary', 5_000_000, false), trade: true as const };
    const fund = { ...line('fund', null, 1_000_000, false), trade: true as const };
    const groups = groupStatementLines([line('fuel', 'primary', 390_000), bond, fund, line('payment', null, -2_088_000, false)], cards);
    expect(groups.map((group) => [group.title, group.lines.map((l) => l.key)])).toEqual([
      ['Primary', ['fuel', 'bond']],
      ['Card not recorded', ['fund']],
      ['Payment', ['payment']],
    ]);
  });

  it('names the account’s own section Account once it holds a charge, as when the statement keeps payments off it', () => {
    const groups = groupStatementLines([line('fuel', 'primary', 390_000), line('cash', null, 500_000, false)], cards);
    expect(groups.map((group) => [group.title, group.lines.map((l) => l.key)])).toEqual([
      ['Primary', ['fuel']],
      ['Account', ['cash']],
    ]);
  });
});

describe('shownStatementLine', () => {
  it('names a holding bought on the card by the holding, and leaves a purchase as it is', () => {
    const bond = { ...line('bond', 'primary', 5_000_000, false), description: 'Bought 5.000.000 Retail bond 2029', trade: true as const, holding: { accountId: 'h', name: 'Retail bond 2029', code: '0305' } };
    expect(shownStatementLine(bond).description).toBe('Retail bond 2029');
    expect(shownStatementLine(line('fuel', 'primary', 390_000)).description).toBe('fuel');
  });
});
