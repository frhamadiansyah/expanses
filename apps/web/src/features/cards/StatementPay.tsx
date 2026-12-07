import { formatMinor } from '@expanses/core';
import { cardStatement, payCardPurchases } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { useApp } from '../../app/context';
import { InsetGroup, InsetRow } from '../../ui/native';
import type { PaysPurchases } from '../transactions/TransactionCard';
import { type StatementPayOutcome, type StatementPayPurchase, statementPayChoice, statementPayFixed, statementPayInput, statementPayNote, statementPayOutcomes } from './card-pay';

/** Where the statement's Pay was opened from: the card, the purchases ticked, and the statement they were ticked on. */
export interface StatementPayAddress {
  pay: string;
  purchases: string;
  start: string;
  end: string;
  today: string;
}

/**
 * The ticked purchases, read again from the statement they were ticked on — the statement page's own read, the same
 * key — so the screen lists, and pays, exactly what the statement listed.
 */
export function useStatementPay(address: StatementPayAddress | null) {
  const { database, ws } = useApp();
  const statement = useQuery({
    queryKey: ['card-statement', ws.workspaceId, address?.pay ?? '', address?.start ?? '', address?.today ?? ''],
    queryFn: () => cardStatement(database, ws, address!.pay, { start: address!.start, end: address!.end }, address!.today),
    enabled: !!address,
  });
  /*
   * Read once, as the card reads its seed once: Save's own refresh reads them back paid, and the screen must not turn
   * into "already paid" under the save that paid them.
   */
  const first = useRef<{ purchases: StatementPayPurchase[]; currency: string } | null>(null);
  if (!first.current && address && statement.data) first.current = { purchases: statementPayChoice(statement.data, address.purchases.split(',')), currency: statement.data.currency };
  return {
    pending: !!address && !first.current && statement.isPending,
    error: statement.error,
    purchases: first.current?.purchases ?? [],
    currency: first.current?.currency ?? ws.baseCurrency,
  };
}

const shortDay = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

const TONE: Record<StatementPayOutcome['tone'], string> = { paid: 'text-[var(--ph-up)]', part: 'text-[var(--ph-warn)]', none: '' };

/**
 * Under the card's rows: "Paying 3 purchases", then each one's words and date and what is left of it to pay, money back
 * ticked with them in the statement's order as a minus figure. An amount typed less than their total (owner, 7 Dec
 * 2026, option A) adds each row's outcome after its date — paid, what is left, not paid — and a line under the list
 * says what is left to pay; more says where the extra goes.
 */
export function PayingPurchases({ purchases, currency, amount = '' }: { purchases: readonly StatementPayPurchase[]; currency: string; amount?: string }) {
  const count = purchases.filter((p) => !p.moneyBack).length;
  const outcomes = new Map((statementPayOutcomes(purchases, amount, currency) ?? []).map((o) => [o.transactionId, o]));
  const note = statementPayNote(purchases, amount, currency);
  return (
    <div data-testid="paying-purchases">
      {/* The form's 10 px is the gap to the dock under it: no group gap of its own on top. */}
      <InsetGroup wide className="!mb-0" header={`Paying ${count} purchase${count === 1 ? '' : 's'}`} footer={note ? <span data-testid="paying-note">{note}</span> : undefined}>
        {/* Money back ticked beside them (owner, 5 Dec 2026) is listed as what it takes off, a minus figure. */}
        {purchases.map((p) => {
          const outcome = outcomes.get(p.transactionId);
          const subtitle =
            p.occurredOn || outcome ? (
              <span data-testid={`paying-${p.transactionId}`}>
                {p.occurredOn ? shortDay(p.occurredOn) : null}
                {p.occurredOn && outcome ? ' · ' : null}
                {outcome ? <span className={TONE[outcome.tone]}>{outcome.text}</span> : null}
              </span>
            ) : undefined;
          return <InsetRow key={p.transactionId} plain title={p.description} subtitle={subtitle} value={p.leftMinor < 0 ? `−${formatMinor(-p.leftMinor, currency)}` : formatMinor(p.leftMinor, currency)} />;
        })}
      </InsetGroup>
    </div>
  );
}

/**
 * The screen's Save: `payCardPurchases`, called as the old "Pay N purchases" sheet called it, with the note; an amount
 * typed other than the total adds that amount.
 */
export function useStatementPaySave(address: StatementPayAddress | null, purchases: readonly StatementPayPurchase[], currency: string): PaysPurchases | undefined {
  const { database, ws } = useApp();
  if (!address) return undefined;
  return {
    list: (draft) => <PayingPurchases purchases={purchases} currency={currency} amount={draft.amount} />,
    fixed: statementPayFixed(purchases),
    save: async (draft, setAside) => {
      await payCardPurchases(database, ws, statementPayInput({ cardAccountId: address.pay, purchases, today: address.today, currency }, draft, setAside));
    },
  };
}
