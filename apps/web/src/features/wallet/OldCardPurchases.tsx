import { formatMinor } from '@expanses/core';
import { markOldCardPurchasesPaidOff, oldCardPurchasesOwed, type OldCardPurchasesOwed } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, Notice, NOTICE_BUTTON, PushedTitle, SCREEN } from '../../ui/native';
import { useOpenBookReadOnly } from '../sharing/queries';

/** The one query both the notice and the page read: the old card purchases recorded from the table still owed. */
function useOldCardPurchases() {
  const { database, ws } = useApp();
  return useQuery({ queryKey: ['old-card-purchases-owed', ws.workspaceId], queryFn: () => oldCardPurchasesOwed(database, ws) });
}

const purchasesWord = (count: number) => `${count} ${count === 1 ? 'purchase' : 'purchases'}`;

/** A card's name, with the plastic's last four digits when it has them. */
const cardName = (card: OldCardPurchasesOwed) => (card.last4 ? `${card.name} ···· ${card.last4}` : card.name);

/** The words both the notice's alert and the page say: what happened, and what Mark paid off does. */
const EXPLAIN =
  'Older purchases recorded from the Cashflow table or Review were left owed, though the card’s balance already held them. Marked paid off, the card owes what it did, and each purchase still counts in Cashflow, Budget and its statement.';

/**
 * On Wallet, while any old card purchase recorded from a draft is still owed (fix 4 Dec 2026): one notice, opening the
 * list where each card is marked paid off. Nothing changes until it is. Gone once nothing is left.
 */
export function OldCardPurchasesNotice() {
  const readOnly = useOpenBookReadOnly();
  const cards = useOldCardPurchases().data ?? [];
  if (readOnly || cards.length === 0) return null;
  const count = cards.reduce((sum, card) => sum + card.count, 0);
  return (
    <Notice
      testId="old-card-purchases-notice"
      kind="warning"
      title="Old card purchases still owed"
      line={`${purchasesWord(count)} on ${cards.length === 1 ? cards[0]!.name : `${cards.length} cards`}`}
      body={EXPLAIN}
      actions={
        <Link to="/wallet/old-purchases" className={NOTICE_BUTTON}>
          Open list
        </Link>
      }
    />
  );
}

/**
 * `/wallet/old-purchases` — each card's old purchases still owed: how many and how much, with Mark paid off for the
 * card, and for every card at once. Each is marked as the statement's Select › Paid off marks one.
 */
export function OldCardPurchasesPage() {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const goBack = useBack('/wallet');
  const readOnly = useOpenBookReadOnly();
  const query = useOldCardPurchases();
  const cards = query.data ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);

  const mark = async (cardAccountIds: string[]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const marked = await markOldCardPurchasesPaidOff(database, ws, cardAccountIds);
      setDone(`${purchasesWord(marked)} paid off`);
      await invalidate();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={SCREEN}>
      <PushedTitle title="Old card purchases" back="Wallet" onBack={goBack} />
      <ErrorBox error={error} />
      {query.isSuccess && cards.length === 0 ? (
        <InsetGroup footer={done ?? undefined}>
          <InsetRow title={<span className="text-[var(--ph-ink-3)]">Nothing still owed</span>} chevron={false} testId="old-purchases-empty" />
        </InsetGroup>
      ) : (
        <>
          <p className="mb-4 px-[4px] text-footnote leading-[17px] text-[var(--ph-ink-2)]">{EXPLAIN}</p>
          {cards.map((card) => (
            <InsetGroup key={card.cardAccountId} header={cardName(card)}>
              <InsetRow
                title={purchasesWord(card.count)}
                value={formatMinor(card.totalMinor, card.currency)}
                chevron={false}
                testId="old-purchases-card"
                label={`${cardName(card)}: ${purchasesWord(card.count)}, ${formatMinor(card.totalMinor, card.currency)}`}
              />
              <InsetRow action title="Mark paid off" disabled={busy || readOnly} onClick={() => void mark([card.cardAccountId])} label={`Mark ${card.name} paid off`} />
            </InsetGroup>
          ))}
          {cards.length > 1 && (
            <InsetGroup>
              <InsetRow action title="Mark all paid off" disabled={busy || readOnly} onClick={() => void mark(cards.map((card) => card.cardAccountId))} />
            </InsetGroup>
          )}
        </>
      )}
    </div>
  );
}
