import { formatMinor, groupTypedAmount, isoDate, parseGroupedMajor, sinkingExtraPreview, sinkingHistory } from '@expanses/core';
import { type BudgetFundClaim, fundRoom, fundShortMessage, putInSinkingExtra, type SinkingFundView, sinkingFactsOf } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, ReadOnlyRow, TextRow } from '../../ui/native';
import { FundProgressRow } from '../funds/FundRows';
import { fundProgressWords, fundStartsWords } from '../funds/fund-words';
import { useSetAsideView } from '../goals/queries';

/**
 * A bill's sinking fund on its page (owner, 27 Nov 2026, mockup "Sinking funds"): three rows. The fund — the account it is
 * set aside in, its bar (green what is saved, red what the account is missing) and "X of Y · Z a month · paid in Month",
 * opening the account — then History, then Reserve (owner, 4 Dec 2026: one word with Reserved).
 */
export function SinkingFundGroup({ fund }: { fund: SinkingFundView }) {
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  const { currency } = fund;
  const entries = sinkingHistory(sinkingFactsOf(fund), fund.targetMinor, fund.dueMonth, isoDate(), fund.currentMonth).length;
  const share = useSetAsideView(fund.accountId).data?.funds.find((each) => each.billId === fund.billId);
  const covered = share?.coveredMinor ?? fund.savedMinor;
  const short = share?.shortMinor ?? 0;
  return (
    <>
      <InsetGroup header="Sinking fund">
        <FundProgressRow
          testId="sinking-saved"
          title={fund.accountName}
          words={fundProgressWords(fund.savedMinor, fund.targetMinor, fund.dueMonth, currency, fund.monthlyMinor)}
          coveredMinor={covered}
          shortMinor={short}
          targetMinor={fund.targetMinor}
          // A Family bill's fund kept in the partner's own account (0150) is not on this phone: nothing to open.
          onClick={fund.accountHeld ? () => void navigate({ to: '/accounts/$accountId', params: { accountId: fund.accountId } }) : undefined}
        />
        <InsetRow testId="sinking-history" title="History" value={`${entries} ${entries === 1 ? 'entry' : 'entries'}`} to="/bills/$billId/fund-history" params={{ billId: fund.billId }} />
        <InsetRow action title={<span className="text-[var(--ph-tint)]">＋ Reserve</span>} label="Reserve" onClick={() => setAdding(true)} />
      </InsetGroup>
      {adding && <PutInExtraSheet fund={fund} onClose={() => setAdding(false)} />}
    </>
  );
}

/**
 * A bill whose fund its budget owns (one fund per cost, owner 27 Nov 2026): the same fund row — the account, its bar and
 * "X of Y · Z a month · paid in Month", opening the account. A budget's fund keeps no History or extras of its own: what
 * it marks is worked out each month, and it shows on Budget.
 */
export function BudgetFundGroup({ claim, accountName, held = true }: { claim: BudgetFundClaim; accountName: string; held?: boolean }) {
  const navigate = useNavigate();
  const share = useSetAsideView(claim.accountId).data?.funds.find((each) => each.key === claim.amountId);
  return (
    <InsetGroup header="Sinking fund">
      <FundProgressRow
        testId="sinking-saved"
        title={accountName}
        // Nothing reserved yet and its first mark to come: when it starts, no empty bar (option 1, owner 3 Dec 2026).
        words={
          claim.startsOn
            ? fundStartsWords(claim.startsOn, claim.monthlyMinor, claim.paidInMonth, claim.currency)
            : fundProgressWords(claim.heldMinor, claim.targetMinor, claim.paidInMonth, claim.currency, claim.monthlyMinor)
        }
        bar={!claim.startsOn}
        coveredMinor={share?.coveredMinor ?? claim.heldMinor}
        shortMinor={share?.shortMinor ?? 0}
        targetMinor={claim.targetMinor}
        // A partner's own account (Q2 option a) is not on this phone: nothing to open.
        onClick={held ? () => void navigate({ to: '/accounts/$accountId', params: { accountId: claim.accountId } }) : undefined}
      />
    </InsetGroup>
  );
}

function PutInExtraSheet({ fund, onClose }: { fund: SinkingFundView; onClose: () => void }) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const today = isoDate();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  // Each month is worked out only (owner, 27 Nov 2026): an extra always works it out again.
  const keep = false;
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const room = useQuery({ queryKey: ['fund-room', ws.workspaceId, fund.accountId, today, fund.savedMinor], queryFn: () => fundRoom(database, ws, fund.accountId, today) });

  const minor = (() => {
    try {
      return amount.trim() ? parseGroupedMajor(amount.trim(), fund.currency) : 0;
    } catch {
      return 0;
    }
  })();
  // From the month the fund reads as running (C3): what Put in will write.
  const after = sinkingExtraPreview(sinkingFactsOf(fund), fund.targetMinor, fund.dueMonth, today, fund.currency, minor, keep, fund.currentMonth);
  const short = room.data && minor > 0 && after.promisedMinor > room.data.freeMinor ? fundShortMessage(room.data, after.promisedMinor) : null;

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!(minor > 0)) throw new Error('Enter the amount to put in');
      await putInSinkingExtra(database, ws, fund.billId, { amountMinor: minor, date, keepMonthly: keep });
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet grouped title="Reserve" onClose={onClose}>
      <form ref={form} onSubmit={save}>
        <InsetGroup>
          <TextRow
            label="Amount"
            prefix={fund.currency}
            id="extra-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(groupTypedAmount(e.target.value, fund.currency, amount))}
            placeholder="Amount"
            autoFocus
          />
          <TextRow label="Date" id="extra-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </InsetGroup>
        <InsetGroup header="After this">
          <ReadOnlyRow label="Saved" value={formatMinor(after.savedMinor, fund.currency)} testId="extra-after-saved" />
          <InsetRow
            testId="extra-after-monthly"
            title="Each month"
            subtitle={`was ${formatMinor(after.wasMonthlyMinor, fund.currency)} · ${after.monthsLeft} ${after.monthsLeft === 1 ? 'month' : 'months'} left`}
            value={formatMinor(after.monthlyMinor, fund.currency)}
            valueTone="ink"
            chevron={false}
          />
        </InsetGroup>
        {short && (
          <p className="rounded-lg bg-[var(--ph-alarm-panel)] px-3 py-2 text-subheadline text-[var(--ph-alarm-ink)]" role="alert" data-testid="extra-short">
            {short}
          </p>
        )}
        <ErrorBox error={short ? null : error} />
        <button type="submit" hidden aria-hidden tabIndex={-1} disabled={busy} />
        <InsetGroup>
          <InsetRow action title="Reserve" disabled={busy || Boolean(short)} onClick={() => form.current?.requestSubmit()} />
        </InsetGroup>
      </form>
    </Sheet>
  );
}
