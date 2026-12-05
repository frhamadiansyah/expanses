import { dayMonth, isoDate, monthName } from '@expanses/core';
import {
  linkSetAside,
  markSetAsideHeld,
  retickSetAsideMonth,
  untickSetAsideMonth,
  type SetAsideMonth,
  type SetAsideTransfer,
  setAsideChoicesForTransfer,
  setAsideMonths,
  setAsideTransfers,
  type SinkingFundView,
  unlinkSetAside,
} from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { GROUP_HEADER_CLASS, InsetGroup, InsetRow, PushedTitle, SCREEN } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { setAsideMonthWords, setAsideTransferLine, transferChoiceWords } from './set-aside-words';

/*
 * A bill's set-aside month confirmed (owner, 5 Dec 2026, H5 and option c): from the bill, each month of its fund with
 * what is left to reserve, a tap opening one page — "Already in the account" on top, the transfers into the fund's
 * account under it; from a transfer, its Bill row listing the bills saving in that account. A confirmation only: no
 * money moves, and the fund's saved total stays its plan.
 */

export function useSetAsideMonths(billId: string, enabled = true) {
  const { database, ws } = useApp();
  const today = isoDate();
  return useQuery({ queryKey: ['set-aside-months', ws.workspaceId, billId, today], queryFn: () => setAsideMonths(database, ws, billId, today), enabled });
}

/** The months of a bill's fund under its Sinking fund group: each with what is left to reserve, opening its page. */
export function SetAsideMonthsGroup({ fund }: { fund: SinkingFundView }) {
  const navigate = useNavigate();
  const months = useSetAsideMonths(fund.billId).data ?? [];
  if (months.length === 0) return null;
  return (
    <InsetGroup header="Months">
      {months.map((month) => {
        const words = setAsideMonthWords(month, fund.currency);
        return (
          <InsetRow
            key={month.month}
            testId={`aside-month-${month.month}`}
            title={monthName(month.month, 'long')}
            subtitle={words.status}
            value={words.left}
            valueTone={month.leftMinor > 0 ? 'ink' : 'ink-3'}
            label={`${monthName(month.month, 'long')}, ${words.status}, ${words.left}`}
            onClick={() => void navigate({ to: '/bills/$billId/link', params: { billId: fund.billId }, search: { month: month.month, aside: true } })}
          />
        );
      })}
    </InsetGroup>
  );
}

/**
 * One set-aside month (option c): "Car tax · December · 200.000 to reserve", then "Already in the account" (the money
 * was there; nothing moved), then the transfers into the fund's account to link. What is linked to this month shows a ✓,
 * and a tap on it takes it back. Either way the page steps back to the bill.
 */
export function SetAsideLinkPage({ fund, month }: { fund: SinkingFundView; month: string }) {
  const { database, ws } = useApp();
  const router = useRouter();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const today = isoDate();
  const months = useSetAsideMonths(fund.billId).data;
  const row: SetAsideMonth | undefined = months?.find((each) => each.month === month);
  const transfers = useQuery({ queryKey: ['set-aside-transfers', ws.workspaceId, fund.billId, month, today], queryFn: () => setAsideTransfers(database, ws, fund.billId, month, today) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bare = (minor: number) => bareFigure(minor, fund.currency);
  const back = () => {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ to: '/bills/$billId', params: { billId: fund.billId }, replace: true });
  };

  async function run(write: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await write();
      await invalidate();
      back();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  const left = row ? row.leftMinor : 0;
  const amount = row?.amountMinor ?? 0;
  const context = row ? `${fund.name} · ${monthName(month, 'long')} · ${left > 0 ? `${bare(left)} to reserve` : 'reserved'}` : `${fund.name} · ${monthName(month, 'long')}`;
  const linkedHere = (transfer: SetAsideTransfer) => transfer.linked.find((link) => link.billId === fund.billId && link.month === month);

  return (
    <div className={SCREEN}>
      <PushedTitle title={monthName(month, 'long')} back={fund.name} onBack={back} />
      <ErrorBox error={error ?? transfers.error} />
      <p className={`${GROUP_HEADER_CLASS} px-[4px] pb-[6px]`} data-testid="aside-context">
        {context}
      </p>
      {/* b1 (owner, 5 Dec 2026): a month begun before the update counts by itself; "Not reserved" takes it back (when its
          money was never really put by), and the same row on a month taken back puts it back. */}
      {row && (row.before || row.takenBack) && (
        <InsetGroup footer={row.before ? 'Counted as done: it began before the update. Not reserved shows it as still to reserve.' : undefined}>
          {row.before && <InsetRow title="Reserved" subtitle="Before the update" value={bare(row.amountMinor)} valueTone="ink" chevron={false} testId="aside-before" />}
          <InsetRow
            testId="aside-untick"
            title={<span className="text-[var(--ph-tint)]">{row.before ? 'Not reserved' : 'Reserved before the update'}</span>}
            chevron={false}
            label={row.before ? 'Not reserved' : 'Reserved before the update'}
            disabled={busy}
            onClick={() => void run(() => (row.before ? untickSetAsideMonth(database, ws, { billId: fund.billId, month }) : retickSetAsideMonth(database, ws, { billId: fund.billId, month })))}
          />
        </InsetGroup>
      )}
      {!row?.before && (
        <>
      <InsetGroup>
        <InsetRow
          testId="aside-held"
          title={<span className="text-[var(--ph-tint)]">Already in the account</span>}
          subtitle={row?.held ? `Reserved · tap to take it back` : `The ${bare(left > 0 ? left : amount)} is in ${fund.accountName}; nothing moved`}
          value={row?.held ? <Check size={20} aria-label="Reserved" className="text-[var(--ph-tint)]" /> : null}
          chevron={false}
          label={row?.held ? 'Already in the account, reserved. Take it back' : 'Already in the account'}
          disabled={busy || !row || (!row.held && left <= 0)}
          onClick={() => void run(() => (row?.held ? unlinkSetAside(database, ws, { billId: fund.billId, month, transactionId: null }) : markSetAsideHeld(database, ws, { billId: fund.billId, month, today })))}
        />
      </InsetGroup>
      <InsetGroup header={`Or link a transfer into ${fund.accountName}`}>
        {transfers.data && transfers.data.transfers.length === 0 ? (
          <InsetRow title={<span className="font-normal text-[var(--ph-ink-3)]">No transfer into {fund.accountName}</span>} testId="no-transfer" />
        ) : (
          (transfers.data?.transfers ?? []).map((transfer) => {
            const here = linkedHere(transfer);
            const usable = here !== undefined || (transfer.freeMinor > 0 && left > 0);
            return (
              <InsetRow
                key={transfer.transferId}
                testId="aside-transfer"
                title={`${dayMonth(transfer.occurredOn)} · ${transfer.fromName} → ${transfer.toName}`}
                subtitle={setAsideTransferLine(transfer, fund.billId, month, fund.currency)}
                value={
                  here ? (
                    <span className="flex items-center gap-[6px]">
                      <span className="tabular">{bare(here.amountMinor)}</span>
                      <Check size={18} aria-label="Linked" className="text-[var(--ph-tint)]" />
                    </span>
                  ) : (
                    <span className="tabular">{bare(transfer.amountMinor)}</span>
                  )
                }
                valueTone={usable ? 'ink' : 'ink-3'}
                chevron={false}
                disabled={busy || !usable}
                onClick={() =>
                  void run(() =>
                    here
                      ? unlinkSetAside(database, ws, { billId: fund.billId, month, transactionId: transfer.transactionId })
                      : linkSetAside(database, ws, { billId: fund.billId, month, transactionId: transfer.transactionId, today }),
                  )
                }
              />
            );
          })
        )}
      </InsetGroup>
        </>
      )}
    </div>
  );
}

/** A transfer's Bill row (H5, from the transfer): what it is linked to, or None; null when it went into no fund's account. */
export function useTransferSetAside(transactionId: string, enabled: boolean) {
  const { database, ws } = useApp();
  const today = isoDate();
  return useQuery({ queryKey: ['set-aside-choices', ws.workspaceId, transactionId, today], queryFn: () => setAsideChoicesForTransfer(database, ws, transactionId, today), enabled });
}

/**
 * The Bill picker for a transfer into a fund's account (H5, mockup 3): the bills saving up there, each at the transfer's
 * month with "set aside · 100.000 left"; a tap links it (as much as the month needs, from what is free of the transfer),
 * a tap on a ✓ takes it back. One transfer can cover two bills.
 */
export function TransferSetAsidePage({ transactionId }: { transactionId: string }) {
  const { database, ws } = useApp();
  const router = useRouter();
  const invalidate = useInvalidateAll();
  const read = useTransferSetAside(transactionId, true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const data = read.data;
  const currency = ws.baseCurrency;

  async function run(write: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await write();
      await invalidate();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={SCREEN}>
      <PushedTitle title="Bill" back="Transaction" onBack={() => router.history.back()} />
      <ErrorBox error={error ?? read.error} />
      {data && (
        <p className={`${GROUP_HEADER_CLASS} px-[4px] pb-[6px]`} data-testid="transfer-context">
          {`${bareFigure(data.transfer.amountMinor, currency)} into ${data.transfer.toName}`}
        </p>
      )}
      <InsetGroup>
        {(data?.choices ?? []).map((choice) => {
          const words = transferChoiceWords(choice, currency);
          const linked = choice.linkedMinor > 0;
          return (
            <InsetRow
              key={choice.billId}
              testId={`aside-choice-${choice.name}`}
              title={choice.name}
              subtitle={words.line}
              value={
                linked ? (
                  <span className="flex items-center gap-[6px]">
                    <span className="tabular">{bareFigure(choice.linkedMinor, currency)}</span>
                    <Check size={18} aria-label="Linked" className="text-[var(--ph-tint)]" />
                  </span>
                ) : null
              }
              valueTone="ink"
              chevron={false}
              label={words.label}
              disabled={busy || (!linked && (data!.transfer.freeMinor <= 0 || choice.leftMinor <= 0))}
              onClick={() =>
                void run(() =>
                  linked
                    ? unlinkSetAside(database, ws, { billId: choice.billId, month: choice.month, transactionId })
                    : linkSetAside(database, ws, { billId: choice.billId, month: choice.month, transactionId }),
                )
              }
            />
          );
        })}
      </InsetGroup>
    </div>
  );
}

export function TransferSetAsideRoute() {
  const { transactionId } = useParams({ from: '/transactions/$transactionId/set-aside' });
  return <TransferSetAsidePage transactionId={transactionId} />;
}
