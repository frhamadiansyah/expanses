import { CATALOG } from '@expanses/catalog';
import { accountNumberLast4s, type CardInstallmentRow, type CardRow, listCardIdentities, listCards, listCardTiers, listIssuers, listProgrammeTiers, listPrograms, listWalletLast4 } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { useApp } from '../../app/context';
import { useCardLines } from '../loans/queries';
import { planPlastic } from './plan-plastic';

export function useCards(accountId?: string) {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['cards', ws.workspaceId, accountId ?? 'all'], queryFn: () => listCards(database, ws, accountId) });
}

/**
 * Which plastic each of a card account's instalment plans is on (owner, 7 Dec 2026, E1), as `planPlastic` reads it. The
 * statement lines are read only for an account holding two or more cards: with one, every plan answers null at no cost.
 */
export function usePlanPlastic(cardAccountId: string): (plan: Pick<CardInstallmentRow, 'transactionId'>) => CardRow | null {
  const cards = useCards(cardAccountId).data ?? EMPTY_CARDS;
  const lines = useCardLines(cardAccountId, cards.length > 1).data;
  return useCallback((plan) => (lines ? planPlastic(plan, lines, cards) : null), [lines, cards]);
}

const EMPTY_CARDS: readonly CardRow[] = [];

/**
 * Every card ever recorded, archived ones marked: what a list of transactions reads a row's card from, so a row that named
 * a card since put away keeps that card's digits. Never a choice of what to pay with — `useCards` is.
 */
export function useCardsWithArchived() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['cards', ws.workspaceId, 'with-archived'], queryFn: () => listCards(database, ws, undefined, { withArchived: true }) });
}

/** The last four digits of each digital wallet's phone number, by account: never among `useCards`. */
/** Each bank account's number digits, by account id (0080). */
export function useAccountNumberLast4() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['account-number-last4', ws.workspaceId], queryFn: () => accountNumberLast4s(database, ws) });
}

export function useWalletLast4() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['wallet-last4', ws.workspaceId], queryFn: () => listWalletLast4(database, ws) });
}

/**
 * The digits an account shows on a list's rows when no card paid, by account: a wallet's phone, or a bank account's
 * own number (0080) — `buildRows`'s and `paidWithReader`'s `walletLast4`.
 */
export function useRowDigits(): Readonly<Record<string, string>> {
  const wallets = useWalletLast4().data;
  const numbers = useAccountNumberLast4().data;
  return useMemo(() => ({ ...(numbers ?? {}), ...(wallets ?? {}) }), [numbers, wallets]);
}

/** Each bank account's card tier, by account id (0087): which of its bank's debit faces Wallet draws it as. */
export function useCardTiers() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['card-tiers', ws.workspaceId], queryFn: () => listCardTiers(database, ws) });
}

/** Each points programme's card tier, by programme id (0088): which of its membership cards Points draws it as. */
export function useProgrammeTiers() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['programme-tiers', ws.workspaceId], queryFn: () => listProgrammeTiers(database, ws) });
}

/** Issuer and product name keyed by account, for every surface that shows a card. */
export function useCardIdentities() {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['card-identities', ws.workspaceId],
    queryFn: async () => Object.fromEntries((await listCardIdentities(database, ws)).map((row) => [row.accountId, row])),
  });
}

export function useWorkspaceIssuers() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['issuers', ws.workspaceId], queryFn: () => listIssuers(database, ws) });
}

/**
 * Banks to choose from: the ones the catalogue knows, plus any already used here.
 *
 * Taken from data rather than a written-in list, so it is whatever the catalogue covers — an
 * Indonesian set today because that is what the entries are, a different one when they are.
 */
export function issuerChoices(workspaceIssuers: readonly string[]): string[] {
  return [...new Set([...CATALOG.map((entry) => entry.bank), ...workspaceIssuers])].sort((a, b) => a.localeCompare(b));
}

/**
 * Accounts that carry a reward program, so the Cards page can show a debit card.
 *
 * A credit card belongs there whether or not it earns anything; a bank account only belongs there
 * once a card's terms have been applied to it, or every savings account would turn up as a card.
 */
/** Each account's live reward programme, by the account it earns on: a credit card's, or a bank account's debit card's. */
export function useProgramByAccount() {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['program-by-account', ws.workspaceId],
    queryFn: async () => new Map((await listPrograms(database, ws)).map((p) => [p.cardAccountId, p])),
  });
}

export function useProgramAccounts() {
  const { database, ws } = useApp();
  return useQuery({
    queryKey: ['program-accounts', ws.workspaceId],
    queryFn: async () => new Set((await listPrograms(database, ws)).filter((p) => p.archivedAt === null).map((p) => p.cardAccountId)),
  });
}
