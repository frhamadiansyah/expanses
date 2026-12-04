import { dayMonth, formatMinor, isoDate, monthName, ordinal, periodicRepeat, thisBillMonth, weeklyRepeat, yearlyRepeat } from '@expanses/core';
import { RecurringError, resumeBill, skipBill, undoBillPayments, unskipBill } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { useOpenReceipt } from '../transactions/ReceiptPeekHost';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { moneyHolders, useAccounts, useInvalidateAll, useMemberPayers } from '../../lib/queries';
import { cx, ErrorBox } from '../../ui';
import { toneClass } from '../../ui/native';
import type { ToastIcon } from '../../ui/UndoToast';
import { PEEK_BUTTON, SidePeek } from '../../ui/native/SidePeek';
import { CategoryIcon } from '../categories/CategoryIcon';
import { useMonthStart } from '../workspaces/queries';
import { billCurrencyOf, pillOf, savedBillFundWords, skippedText } from './bill-view';
import { deskStatus } from './bills-desk-model';
import { windowLine } from './BillPage';
import { usePaidFromLabels } from './PaidFromSheet';
import { PauseSheet } from './PauseSheet';
import { PaySheet } from './PaySheet';
import { PutInExtraSheet } from './SinkingFundGroup';
import { useExpenseTemplates } from '../transactions/queries';
import { FundBar } from '../funds/FundRows';
import { fundProgressWords } from '../funds/fund-words';
import { useSetAsideView } from '../goals/queries';
import { useBillDetail, useBudgetFundClaims, useSinkingFunds } from './queries';

/** How many months of history the peek lists; the bill's own page has them all. */
const HISTORY_SHOWN = 6;

export interface PeekToast {
  text: string;
  icon: ToastIcon;
  undo: () => Promise<void>;
}

/**
 * A bill in the Mac Bills page's side peek: the bill's own page in a column — its month, amount and standing, Pay, Skip,
 * Pause and Edit, what it is (repeats, dates, account, category), its sinking fund, and its earlier months, each paid
 * one a click from its payment. Open bill (or a double-click on its row) goes to the whole page.
 */
export function BillPeek({
  billId,
  top,
  first,
  last,
  onStep,
  onClose,
  onToast,
}: {
  billId: string;
  top: number;
  first: boolean;
  last: boolean;
  onStep: (by: -1 | 1) => void;
  onClose: () => void;
  onToast: (toast: PeekToast) => void;
}) {
  const { database, ws } = useApp();
  const navigate = useNavigate();
  // A paid month opens its payment's Mac receipt in this peek's place, with ‹ back to the bill.
  const openReceipt = useOpenReceipt();
  const invalidate = useInvalidateAll();
  const today = isoDate();
  const accounts = useAccounts().data ?? [];
  const { nameOf: paidName } = usePaidFromLabels(moneyHolders(accounts));
  const memberPayers = useMemberPayers().data;
  const detail = useBillDetail(billId, today);
  const fund = usePeekFund(billId, today);
  // The bill's Settings in words (owner, 4 Dec 2026, 5A): which budget page it is on, and what was Reserved.
  const template = (useExpenseTemplates().data ?? []).find((each) => each.id === billId);
  const ownFund = (useSinkingFunds(today).data ?? []).find((each) => each.billId === billId) ?? null;
  const monthStart = useMonthStart();
  const [paying, setPaying] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [reserving, setReserving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const shell = (title: ReactNode, children: ReactNode) => (
    <SidePeek top={top} label="Bill details" testId="bill-peek" titleTestId="peek-title" noun="bill" title={title} first={first} last={last} onStep={onStep} onClose={onClose}>
      {children}
    </SidePeek>
  );

  if (detail.error instanceof RecurringError && detail.error.code === 'NOT_FOUND')
    return shell('Bill stopped', <p className="px-[14px] py-2 text-[13px] text-[var(--ph-ink-3)]">This bill has been stopped.</p>);
  if (!detail.data) return shell('', <ErrorBox error={detail.error} />);

  const { bill, history, bookName } = detail.data;
  const currency = billCurrencyOf(bill, accounts, ws.baseCurrency);
  // When it is due, in the table's own words ("Due in 2 days", "8 days late"), then the dates it is out and due by.
  const status = deskStatus(bill, today);
  const account = accounts.find((a) => a.id === bill.moneyAccountId);
  const category = accounts.find((a) => a.id === bill.categoryAccountId);
  // The month Pay and Skip act on, as the bill's page picks it: the oldest still owed, else the next one ahead.
  const actMonth = bill.payableMonths[0] ?? null;
  // A bill by weeks (0128) is paid for the day it is paid, as its own page has it: no month to skip, no pause.
  const weekly = bill.repeat === 'weeks';
  const payLabel = actMonth === bill.billMonth ? 'Pay' : `Pay ${actMonth ? monthName(actMonth, 'long') : ''}`;

  async function act(run: () => Promise<void>) {
    setError(null);
    try {
      await run();
      await invalidate();
    } catch (e) {
      setError(e);
    }
  }

  const facts: { label: string; value: string }[] = [
    {
      label: 'Repeats',
      value:
        weekly
          ? weeklyRepeat(bill.repeatEvery!)
          : bill.repeat === 'yearly'
            ? yearlyRepeat(bill.repeatMonth!, bill.dayOfMonth)
            : bill.repeat === 'months'
              ? periodicRepeat(bill.repeatEvery!, bill.repeatMonth!, bill.dayOfMonth)
              : 'Every month',
    },
    ...(bill.repeat === 'monthly' ? [{ label: 'Out on', value: `The ${ordinal(bill.dayOfMonth)}` }] : []),
    {
      label: 'Due by',
      value: bill.repeat !== 'monthly' ? `The ${ordinal(bill.payByDay ?? bill.dayOfMonth)}` : bill.payByDay === null ? 'The bill date' : `The ${ordinal(bill.payByDay)}`,
    },
    ...(bill.currency ? [{ label: 'Currency', value: bill.currency }] : []),
    {
      label: 'Paid from',
      value: account ? paidName(account) : (memberPayers?.get(bill.moneyAccountId)?.name ?? ''),
    },
    { label: 'Category', value: category?.name ?? '' },
    ...(bookName ? [{ label: 'Workspace', value: bookName }] : []),
  ];
  const shown = history.slice(0, HISTORY_SHOWN);
  // A budget's fund still on this bill (a shared workspace's, not moved yet) reads as before: no line of the bill's own.
  const settings = template && (ownFund || !fund) ? savedBillFundWords(template, ownFund, currency, today) : null;

  return shell(
    <span className="inline-flex items-center gap-[7px]">
      <CategoryIcon categoryId={bill.categoryAccountId} accounts={accounts} size="xs" />
      {bill.name}
    </span>,
    <>
      <div className="px-[14px] pb-[10px]">
        <div className="text-[11px] text-[var(--ph-ink-3)]">
          {monthName(bill.billMonth, 'long')}
          {bill.repeat !== 'monthly' && ` ${bill.billMonth.slice(0, 4)}`} bill
        </div>
        <div data-testid="peek-amount" className="text-[22px] font-semibold text-[var(--ph-ink)] tabular-nums">
          {bill.amountMinor !== null ? formatMinor(bill.amountMinor, currency) : <span className="text-[var(--ph-ink-3)]">Amount varies</span>}
        </div>
        {bill.amountMinor === null && bill.estimateMinor !== null && <div className="text-[12px] text-[var(--ph-ink-3)] tabular-nums">last time {formatMinor(bill.estimateMinor, currency)}</div>}
        <div data-testid="peek-status" className="mt-[2px] text-[13px] text-[var(--ph-ink-3)]">
          <span data-testid="peek-due" className={toneClass(status.tone)}>
            {status.text}
          </span>
          {' · '}
          {windowLine(bill.window)}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 px-[14px] pb-[12px]">
        {actMonth && (
          <button type="button" onClick={() => setPaying(true)} className="rounded-[6px] bg-[var(--ph-ink)] px-3 py-[4px] text-[13px] font-medium text-[var(--ph-surface)]">
            {payLabel}
          </button>
        )}
        {actMonth && !weekly && (
          <button
            type="button"
            className={PEEK_BUTTON}
            onClick={() =>
              void act(async () => {
                await skipBill(database, ws, bill.id, actMonth);
                onToast({
                  icon: 'skipped',
                  text: skippedText(bill.name, actMonth, today, thisBillMonth(today, bill.dayOfMonth, monthStart)),
                  undo: () => unskipBill(database, ws, bill.id, actMonth),
                });
              })
            }
          >
            Skip
          </button>
        )}
        {weekly ? null : bill.pausedUntil ? (
          <button type="button" className={PEEK_BUTTON} onClick={() => void act(() => resumeBill(database, ws, bill.id))}>
            Resume
          </button>
        ) : (
          <button type="button" className={PEEK_BUTTON} onClick={() => setPausing(true)}>
            Pause
          </button>
        )}
        <button type="button" className={PEEK_BUTTON} onClick={() => void navigate({ to: '/bills/$billId/edit', params: { billId } })}>
          Edit
        </button>
        <button type="button" className={PEEK_BUTTON} onClick={() => void navigate({ to: '/bills/$billId', params: { billId } })}>
          Open bill
        </button>
      </div>
      <ErrorBox error={error} />
      <dl className="border-t border-[var(--ph-hair)]">
        {facts.map((row) => (
          <div key={row.label} className="flex border-t border-[var(--ph-hair)] px-3 py-2 text-[13px] first:border-t-0">
            <dt className="w-[96px] shrink-0 text-[var(--ph-ink-3)]">{row.label}</dt>
            <dd className="min-w-0 flex-1 break-words text-[var(--ph-ink)]">{row.value}</dd>
          </div>
        ))}
        {bill.repeat !== 'monthly' && (fund || settings) && (
          <div className="flex border-t border-[var(--ph-hair)] px-3 py-2 text-[13px]" data-testid="peek-fund">
            <dt className="w-[96px] shrink-0 text-[var(--ph-ink-3)]">Sinking fund</dt>
            <dd className="min-w-0 flex-1 text-[var(--ph-ink)]">
              {fund ? fund.accountName : 'None'}
              {fund && <FundBar coveredMinor={fund.coveredMinor} shortMinor={fund.shortMinor} targetMinor={fund.targetMinor} />}
              {fund && (
                <span className="mt-[3px] block text-[12px] leading-[16px] text-[var(--ph-ink-3)] tabular-nums" data-testid="fund-words">
                  {fund.words}
                </span>
              )}
              {settings && (
                <span className="mt-[3px] block text-[12px] leading-[16px] text-[var(--ph-ink-3)] tabular-nums" data-testid="fund-line">
                  {settings.line}
                </span>
              )}
              {ownFund && (
                <button type="button" onClick={() => setReserving(true)} className="mt-[4px] block text-[13px] font-medium text-[var(--ph-tint)] hover:underline" aria-label="Reserve">
                  ＋ Reserve
                </button>
              )}
            </dd>
          </div>
        )}
        {bill.repeat !== 'monthly' && ownFund && settings && (
          <div className="flex border-t border-[var(--ph-hair)] px-3 py-2 text-[13px]" data-testid="peek-reserved">
            <dt className="w-[96px] shrink-0 text-[var(--ph-ink-3)]">Reserved</dt>
            <dd className="min-w-0 flex-1 text-[var(--ph-ink)] tabular-nums">{settings.reservedMinor > 0 ? formatMinor(settings.reservedMinor, ownFund.currency) : 'None'}</dd>
          </div>
        )}
      </dl>
      <h3 className="flex items-baseline justify-between px-[14px] pt-[12px] pb-[4px] text-[11px] font-semibold text-[var(--ph-ink-3)]">
        <span>History</span>
        {history.length > shown.length && <span className="font-normal">{`latest ${shown.length} of ${history.length}`}</span>}
      </h3>
      <ul aria-label={`${bill.name} history`} data-testid="peek-history" className="pb-3">
        {shown.length === 0 && <li className="px-[14px] py-2 text-[12.5px] text-[var(--ph-ink-3)]">Nothing paid yet.</li>}
        {shown.map((row) => {
          const title = bill.repeat !== 'monthly' ? `${row.month.slice(0, 4)} bill` : `${monthName(row.month, 'long')} bill`;
          const payment = row.state === 'paid' ? row.payments[0] : undefined;
          return (
            <li key={row.month}>
              <button
                type="button"
                data-testid="peek-history-row"
                disabled={!payment}
                onClick={() =>
                  payment &&
                  (openReceipt
                    ? openReceipt(payment.id, { back: bill.name })
                    : void navigate({
                        to: '/transactions/$transactionId',
                        params: { transactionId: payment.id },
                      }))
                }
                className="flex w-full items-baseline gap-2 px-[14px] py-[5px] text-left text-[13px] text-[var(--ph-ink)] hover:bg-[var(--ph-fill)] disabled:hover:bg-transparent"
              >
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <span className={cx('shrink-0 tabular-nums', row.state !== 'paid' && 'text-[var(--ph-ink-3)]')}>
                  {row.state === 'paid' ? `${formatMinor(row.paidMinor ?? 0, row.paidCurrency ?? currency)} · ${row.paidOn ? dayMonth(row.paidOn) : ''}` : pillOf({ ...row, paidOn: null }).text}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {paying && (
        <PaySheet
          bill={bill}
          today={today}
          onClose={() => setPaying(false)}
          onPaid={(ids, amountMinor, _paidOn, month) => {
            setPaying(false);
            onToast({
              icon: 'paid',
              text: `Paid ${bill.name}${month !== bill.billMonth ? ` · ${monthName(month, 'long')} bill` : ''} · ${formatMinor(amountMinor, currency)}`,
              undo: () => undoBillPayments(database, ws, ids),
            });
          }}
          onSkipped={(month) => {
            setPaying(false);
            onToast({
              icon: 'skipped',
              text: skippedText(bill.name, month, today, thisBillMonth(today, bill.dayOfMonth, monthStart)),
              undo: () => unskipBill(database, ws, bill.id, month),
            });
          }}
          onSeeBill={() => void navigate({ to: '/bills/$billId', params: { billId } })}
          onLink={(month) =>
            void navigate({
              to: '/bills/$billId/link',
              params: { billId },
              search: { month },
            })
          }
        />
      )}
      {reserving && ownFund && <PutInExtraSheet fund={ownFund} onClose={() => setReserving(false)} />}
      {pausing && <PauseSheet bill={bill} onClose={() => setPausing(false)} onPaused={() => setPausing(false)} />}
    </>,
  );
}

/**
 * The bill's sinking fund as its phone page reads it (one fund per cost, owner 27 Nov 2026): the bill's own, or the
 * budget's copied from it. The account, its bar (green saved, red what the account is missing) and "X of Y · Z a month ·
 * paid in Month"; null with no fund.
 */
function usePeekFund(billId: string, today: string) {
  const accounts = useAccounts().data ?? [];
  const own = (useSinkingFunds(today).data ?? []).find((f) => f.billId === billId);
  const claim = (useBudgetFundClaims(today).data ?? []).find((c) => c.billId === billId);
  const accountId = own?.accountId ?? claim?.accountId ?? null;
  const shares = useSetAsideView(accountId).data?.funds;
  if (own) {
    const share = shares?.find((each) => each.billId === own.billId);
    return {
      accountName: own.accountName,
      coveredMinor: share?.coveredMinor ?? own.savedMinor,
      shortMinor: share?.shortMinor ?? 0,
      targetMinor: own.targetMinor,
      words: fundProgressWords(own.savedMinor, own.targetMinor, own.dueMonth, own.currency, own.monthlyMinor),
    };
  }
  if (claim) {
    const share = shares?.find((each) => each.key === claim.amountId);
    return {
      accountName: accounts.find((each) => each.id === claim.accountId)?.name ?? 'Another account',
      coveredMinor: share?.coveredMinor ?? claim.heldMinor,
      shortMinor: share?.shortMinor ?? 0,
      targetMinor: claim.targetMinor,
      words: fundProgressWords(claim.heldMinor, claim.targetMinor, claim.paidInMonth, claim.currency, claim.monthlyMinor),
    };
  }
  return null;
}
