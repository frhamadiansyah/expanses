import { type AccountRow, isPastDefault, type SetAsideChoice } from '@expanses/db';
import { CircleDashed, CreditCard } from 'lucide-react';
import { useEffect } from 'react';
import { type GroupChild, PickerRow } from '../../ui/native';
import { useOpeningDays } from '../accounts/queries';
import type { Door } from '../goals/set-aside-question';
import { useSetAside } from '../goals/SetAsideQuestion';
import { keptGoalFor } from '../goals/goal-monthly';
import { useEarmarks, useGoals } from '../goals/queries';
import { assetKindTile } from '../ownables/catalogue-view';
import { useCards } from '../cards/card-queries';
import { shownTradeCard, tradeMoneyChoices, tradeMoneyText } from '../transactions/buy-in-form';
import { PastBadge } from '../transactions/PastBadge';
import { PaymentSheet } from '../transactions/PaymentSheet';
import { type AcquiredParts, acquiredOn } from './acquired';
import { type BuyPayment, NOT_RECORDED, paidByAccount } from './add-asset';

/*
 * The parts both one-form purchase screens share (owner, 27 Nov 2026) — Add asset and Add a holding (the ticker
 * finder): Paid with and its sheet with "Not recorded", the ✓ a purchase dated before its account wears, each
 * purchase's own set-aside question, and the rule that reads which purchases are past.
 */

/** What a purchase's set-aside question has answered so far. */
export interface AsideState {
  ready: boolean;
  choice: SetAsideChoice | null;
}

/**
 * One purchase's set-aside question, as on Trade: a buy taking more than is free asks which goal paid. A component of
 * its own so each purchase paid from an account asks its own; what it has answered goes up to the form's save.
 */
export function PurchaseSetAside({ door, onState }: { door: Door | null; onState: (state: AsideState) => void }) {
  const setAside = useSetAside(door);
  const said = JSON.stringify([setAside.ready, setAside.choice]);
  useEffect(() => onState({ ready: setAside.ready, choice: setAside.choice }), [said]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>{setAside.node}</>;
}

/** The icon of what Paid with names, in a small circle, with the ✓ badge when the purchase leaves its balance alone. */
export function PayerGlyph({ account, past }: { account: AccountRow | undefined; past: boolean }) {
  const Glyph = !account ? CircleDashed : account.subtype === 'credit_card' ? CreditCard : assetKindTile('liquid', account.subtype);
  return (
    <span className="relative flex size-[24px] items-center justify-center rounded-full bg-[var(--ph-fill)] text-[var(--ph-ink-2)]">
      <Glyph size={13} aria-hidden />
      {/* Dated before this account was added: the ✓ past purchases wear elsewhere, and no words (owner, 22 Nov 2026). */}
      {past ? <PastBadge label={account?.subtype === 'credit_card' ? 'Paid off' : 'Balance stays'} testId="past-purchase-badge" /> : null}
    </span>
  );
}

/** A purchase's Paid with row: the account (its icon, ✓ when past), "Not recorded", or nothing chosen yet. */
export function PaidWithRow({ moneyId, cardId = '', payer, past, index, hint, onOpen, position }: GroupChild & {
  moneyId: string;
  /** The card picked of the paying card account's two or more, read with its digits ("Harbor Visa ···· 4821"). */
  cardId?: string;
  payer: AccountRow | undefined;
  past: boolean;
  /** Which purchase: the row's test id. */
  index: number;
  hint?: string;
  onOpen: () => void;
}) {
  const cards = useCards().data ?? [];
  return (
    <PickerRow
      label="Paid with"
      value={moneyId === NOT_RECORDED ? 'Not recorded' : payer ? tradeMoneyText(payer, cardId, cards) : null}
      placeholder="Account"
      lead={moneyId === NOT_RECORDED || payer ? <PayerGlyph account={payer} past={past} /> : undefined}
      hint={hint}
      onOpen={onOpen}
      testId={`paid-with-${index}`}
      // Handed on from the group, so the hairline above this row is drawn as on any row of its own.
      position={position}
    />
  );
}

/**
 * Paid with's sheet: what Trade's Buy offers, cards included, and "Not recorded" at its foot — no account paid:
 * owned long ago, a gift, an inheritance. `onPick` is handed the account id or `NOT_RECORDED`.
 */
export function PaidWithSheet({ moneyId, cardId = '', accounts, onPick, onClose }: {
  moneyId: string;
  cardId?: string;
  accounts: readonly AccountRow[];
  /** `cardId`: which of a card account's two or more cards paid, as Add expense offers each card; empty otherwise. */
  onPick: (moneyId: string, isCard: boolean, cardId: string) => void;
  onClose: () => void;
}) {
  const cards = useCards().data ?? [];
  return (
    <PaymentSheet
      title="Paid with"
      options={tradeMoneyChoices(accounts, 'buy', moneyId, undefined, cards)}
      accounts={accounts}
      chosenAccountId={moneyId}
      chosenCardId={shownTradeCard(moneyId, cardId, cards)}
      cards
      onPick={(option) => onPick(option.accountId, accounts.find((a) => a.id === option.accountId)?.subtype === 'credit_card', option.cardId ?? '')}
      notRecorded={{ chosen: moneyId === NOT_RECORDED, onPick: () => onPick(NOT_RECORDED, false, '') }}
      onClose={onClose}
    />
  );
}

/**
 * Who pays each purchase and whether it is past: an account picked pays; dated before the day that account is counted
 * from (`isPastDefault`, the rule every past purchase follows) it was bought before the account was added, and its
 * balance stays. `ready` is false while those days are still loading, so a save waits rather than guessing.
 */
export function usePurchasePays(
  purchases: readonly { on: AcquiredParts; moneyId: string }[],
  accounts: readonly AccountRow[],
  today: string,
  fallbackCurrency: string,
): { payers: (AccountRow | undefined)[]; pays: (BuyPayment | undefined)[]; ready: boolean } {
  const payers = purchases.map((purchase) => (paidByAccount(purchase) ? accounts.find((account) => account.id === purchase.moneyId) : undefined));
  const openingDays = useOpeningDays(payers);
  const earmarks = useEarmarks().data ?? [];
  const goalIds = (useGoals().data ?? []).map((goal) => goal.id);
  const pays = purchases.map((purchase, index): BuyPayment | undefined => {
    const account = payers[index];
    if (!account) return undefined;
    let on: string | null = null;
    try {
      on = acquiredOn(purchase.on, today).on;
    } catch {
      on = null;
    }
    const isCard = account.subtype === 'credit_card';
    return {
      cashCurrency: account.currency ?? fallbackCurrency,
      isCard,
      past: on !== null && isPastDefault(openingDays.of(account), on),
      goalId: isCard ? null : keptGoalFor(account.id, earmarks, goalIds),
    };
  });
  return { payers, pays, ready: openingDays.ready };
}
