import { type BillWindow, dayMonth, formatMinor, isoDate, monthName, ordinal, periodicRepeat, weeklyRepeat, yearlyRepeat } from '@expanses/core';
import {
  type BillHistoryRow,
  pauseWeeklyBill,
  paymentBills,
  RecurringError,
  resumeBill,
  resumeWeeklyBill,
  skipBill,
  undoBillPayments,
  unlinkPurchaseFromBill,
  unpauseWeeklyBill,
  unresumeWeeklyBill,
  unskipBill,
  type WeeklySchedule,
} from '@expanses/db';
import { undoPaymentQuestion } from './undo-payment';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Check, Circle, Pause, Pencil, Play, SkipForward } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { useBack } from '../../app/BackHeader';
import { useFrom, useFromBudget, useFromTransaction } from '../../app/from-search';
import { moneyHolders, useAccounts, useInvalidateAll, useMemberPayers } from '../../lib/queries';
import { cx, ErrorBox, Money } from '../../ui';
import { type ToastIcon, UndoToast } from '../../ui/UndoToast';
import { ActionButtons, type GroupChild, InsetGroup, InsetRow, LargeTitle, Panel, PushedTitle, ReadOnlyRow, type RoundAction, SCREEN, toneClass } from '../../ui/native';
import { CategoryIcon } from '../categories/CategoryIcon';
import {
  billCurrencyOf,
  heroLineOf,
  namedBillMonth,
  pauseSpanNote,
  pauseSpanWords,
  pillOf,
  weekdayDayMonth,
  weeklyDueWords,
  weeklyHeroLine,
  weeklyPaidNote,
  weeklyPausedLines,
  weeklySkippedText,
  weeklyWhyLine,
  weeksWords,
} from './bill-view';
import { usePaidFromLabels } from './PaidFromSheet';
import { PauseSheet } from './PauseSheet';
import { PaySheet } from './PaySheet';
import { BudgetFundGroup, SinkingFundGroup } from './SinkingFundGroup';
import { SetAsideMonthsGroup } from './SetAsidePages';
import { fundAccountHeld, fundAccountName } from '../funds/fund-words';
import { useBillDetail, useBillMonthsBefore, useBudgetFundClaims, useSinkingFunds } from './queries';
import { useOpenFromSearch } from '../../lib/open-once';
import { useMonthStart } from '../workspaces/queries';

/** How many months the history shows before See all. */
const HISTORY_SHOWN = 3;

/** "Out 28 Sep · pay by 5 Oct 2026", or "Out and due 1 Oct 2026" when the two are one day. */
export function windowLine(window: BillWindow): string {
  const year = (date: string) => date.slice(0, 4);
  if (window.opensOn === window.payBy) return `Out and due ${dayMonth(window.payBy)} ${year(window.payBy)}`;
  const out = year(window.opensOn) === year(window.payBy) ? dayMonth(window.opensOn) : `${dayMonth(window.opensOn)} ${year(window.opensOn)}`;
  return `Out ${out} · pay by ${dayMonth(window.payBy)} ${year(window.payBy)}`;
}

interface JustPaid {
  ids: string[];
  amountMinor: number;
  paidOn: string;
  month: string;
}

export function BillRoute() {
  const { billId } = useParams({ from: '/bills/$billId' });
  return <BillPage billId={billId} />;
}

/**
 * A bill on its own: what it is, when it is due, every month's history, and the one thing the list has no room
 * for — paying it and staying to see what happened, rather than bouncing back to the list.
 */
export function BillPage({ billId }: { billId: string }) {
  const { database, ws } = useApp();
  // Recurring opened from Cashflow: back to Recurring keeps its way back to Cashflow.
  const from = useFrom();
  // Opened from a transaction (its receipt, or the receipt's bill list): ‹ goes back there, a step through history.
  const fromTransaction = useFromTransaction();
  // Opened from Budget (Plan, the Yearly budget): ‹ steps back there, not to Recurring (owner, 7 Dec 2026).
  const fromBudget = useFromBudget();
  const stepBack = useBack('/bills');
  const backWay = fromTransaction
    ? { back: 'Transaction', onBack: stepBack }
    : fromBudget
      ? { back: 'Budget', onBack: stepBack }
      : { back: 'Recurring', backTo: '/bills' as const, backSearch: from };
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const accounts = useAccounts().data ?? [];
  const { nameOf: paidName } = usePaidFromLabels(moneyHolders(accounts));
  // A bill another member pays from an account of their own names no account here (spec §4.4): it says whose it is.
  const memberPayers = useMemberPayers().data;
  const today = isoDate();
  const monthStart = useMonthStart();
  const detail = useBillDetail(billId, today);
  const fund = (useSinkingFunds(today).data ?? []).find((f) => f.billId === billId);
  // One fund per cost: a budget copied from this bill owns its fund.
  const budgetFund = (useBudgetFundClaims(today).data ?? []).find((claim) => claim.billId === billId);
  // Whether any purchase before the bill started could be linked: the History's last row is offered only then.
  const earlier = useBillMonthsBefore(billId, 1).data;

  const [paying, setPaying] = useState(false);
  // The Debt-free plan's Pay lands here with `?pay=1`: the pay sheet opens once, and closing it goes back.
  const { pay } = useSearch({ strict: false }) as { pay?: true };
  const fromLink = useOpenFromSearch(pay === true, () => setPaying(true), (detail.data?.bill.payableMonths.length ?? 0) > 0);
  const [pausing, setPausing] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  // The skipped month whose sheet is open, with the title its row carries.
  const [unskipping, setUnskipping] = useState<{ month: string; title: string } | null>(null);
  // The paid month whose sheet is open: its payments, to open or to undo.
  const [paidOpen, setPaidOpen] = useState<{ title: string; month: string; payments: { id: string; paidMinor: number | null; paidCurrency: string | null; linked: boolean }[] } | null>(null);
  const [justPaid, setJustPaid] = useState<JustPaid | null>(null);
  // A bill by weeks' one-tap Skip, Pause or Resume (2026-11-26), with the Undo that takes it back.
  const [stopped, setStopped] = useState<{ icon: ToastIcon; text: string; undo: () => Promise<void> } | null>(null);
  const [error, setError] = useState<unknown>(null);

  // A stopped bill's own page turns into this: gone from the list, but its history is still there if anyone asks.
  if (detail.error instanceof RecurringError && detail.error.code === 'NOT_FOUND') {
    return (
      <div className={SCREEN}>
        <LargeTitle title="Bill stopped" {...backWay} />
        <InsetGroup footer="This bill has been stopped.">
          <InsetRow title={<span className="text-[var(--ph-tint)]">Back to Recurring</span>} label="Back to Recurring" to="/bills" search={from} />
        </InsetGroup>
      </div>
    );
  }

  if (!detail.data) return <ErrorBox error={detail.error} />;

  const { bill, history, bookName } = detail.data;
  // A bill by weeks (2026-11-25): its own hero line and list of dates. Skipped by its date and paused from today, each
  // in one tap with Undo (2026-11-26); no months to skip or pause.
  const weeks = detail.data.weeks ?? null;
  const weeksPaused = weeks?.pausedSince != null;
  const account = accounts.find((a) => a.id === bill.moneyAccountId);
  const currency = billCurrencyOf(bill, accounts, ws.baseCurrency);
  const hero = heroLineOf(bill, windowLine(bill.window));
  // The month just paid, which is not always the month the page now speaks for: paying last month's overdue bill, or
  // choosing another month in For, moves the bill on. The confirmation follows the payment, not the bill.
  const paidMonth = justPaid ? history.find((row) => row.month === justPaid.month && row.state === 'paid') : undefined;

  async function undo() {
    if (!justPaid) return;
    setError(null);
    try {
      await undoBillPayments(database, ws, justPaid.ids);
      await invalidate();
      setJustPaid(null);
    } catch (e) {
      setError(e);
    }
  }

  // The month Pay and Skip act on: the oldest one still owed, else the next one ahead. A paused month comes last, so
  // it is never the one picked — it can still be chosen in the pay sheet's For.
  const actMonth = bill.payableMonths[0] ?? null;
  // Months are stored by the calendar month the bill comes out in and named by the workspace month that holds that day
  // (`billMonthName`, owner 7 Dec 2026): from the 25th, the bill out 30 November is "December".
  const named = (month: string) => namedBillMonth(bill, month, monthStart);
  const actName = actMonth ? monthName(named(actMonth), 'long') : '';
  // Plain "Pay" while it pays the month the card shows; once that is settled, the button names the month it moves on to.
  const payLabel = actMonth === bill.billMonth ? 'Pay' : `Pay ${actName}`;

  async function act(run: () => Promise<void>) {
    setError(null);
    try {
      await run();
      await invalidate();
    } catch (e) {
      setError(e);
    }
  }

  /** One tap on a bill by weeks, then the toast whose Undo takes it back. */
  async function stop(run: () => Promise<{ icon: ToastIcon; text: string; undo: () => Promise<void> }>) {
    setError(null);
    try {
      const done = await run();
      await invalidate();
      setJustPaid(null);
      setStopped(done);
    } catch (e) {
      setError(e);
    }
  }

  async function undoStop() {
    if (!stopped) return;
    const { undo: takeBack } = stopped;
    setStopped(null);
    await act(takeBack);
  }

  const weeklySkip = (day: string) =>
    void stop(async () => {
      await skipBill(database, ws, bill.id, day);
      return { icon: 'skipped', text: weeklySkippedText(bill.name, day), undo: () => unskipBill(database, ws, bill.id, day) };
    });
  const weeklyPause = () =>
    void stop(async () => {
      const from = await pauseWeeklyBill(database, ws, bill.id, today);
      return { icon: 'paused', text: `${bill.name} paused`, undo: () => unpauseWeeklyBill(database, ws, bill.id, from) };
    });
  const weeklyResume = () =>
    void stop(async () => {
      const from = await resumeWeeklyBill(database, ws, bill.id, today);
      return { icon: 'resumed', text: `${bill.name} resumed`, undo: async () => (from ? unresumeWeeklyBill(database, ws, bill.id, from) : undefined) };
    });

  const actions: RoundAction[] = weeks
    ? [
        { key: 'pay', label: 'Pay', glyph: <Check size={20} aria-hidden />, run: () => setPaying(true) },
        // While paused nothing is due, so Skip stays in its place but cannot be pressed (owner, 26 Nov 2026).
        { key: 'skip', label: 'Skip', glyph: <SkipForward size={20} aria-hidden />, disabled: weeksPaused || weeks.nextDue === null, run: () => weeks.nextDue && weeklySkip(weeks.nextDue) },
        weeksPaused
          ? { key: 'resume', label: 'Resume', glyph: <Play size={20} aria-hidden />, run: weeklyResume }
          : { key: 'pause', label: 'Pause', glyph: <Pause size={20} aria-hidden />, run: weeklyPause },
        { key: 'edit', label: 'Edit', glyph: <Pencil size={18} aria-hidden />, to: '/bills/$billId/edit', params: { billId } },
      ]
    : [
    ...(actMonth
      ? [
          { key: 'pay', label: payLabel, glyph: <Check size={20} aria-hidden />, run: () => setPaying(true) },
          { key: 'skip', label: 'Skip', glyph: <SkipForward size={20} aria-hidden />, run: () => void act(() => skipBill(database, ws, bill.id, actMonth)) },
        ]
      : []),
    bill.pausedUntil
      ? { key: 'resume', label: 'Resume', glyph: <Play size={20} aria-hidden />, run: () => void act(() => resumeBill(database, ws, bill.id)) }
      : { key: 'pause', label: 'Pause', glyph: <Pause size={20} aria-hidden />, run: () => setPausing(true) },
    { key: 'edit', label: 'Edit', glyph: <Pencil size={18} aria-hidden />, to: '/bills/$billId/edit', params: { billId } },
  ];

  const category = accounts.find((a) => a.id === bill.categoryAccountId);
  const shown = allHistory ? history : history.filter((row, index) => index < HISTORY_SHOWN || row.month === paidMonth?.month);

  return (
    <div className={SCREEN}>
      <PushedTitle title={bill.name} {...backWay} />

      <ErrorBox error={error} />

      {/* The month's bill: which month, what it comes to, when it is out and due, and where it stands. */}
      <Panel testId="bill-hero" className="space-y-[6px]">
        <div className="flex items-center gap-[10px]">
          <CategoryIcon categoryId={bill.categoryAccountId} accounts={accounts} size="row" />
          <p className="flex-1 text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">
            {weeks ? (
              weeklyRepeat(weeks.everyWeeks)
            ) : (
              <>
                {monthName(named(bill.billMonth), 'long')}
                {bill.repeat !== 'monthly' && ` ${named(bill.billMonth).slice(0, 4)}`} bill
              </>
            )}
          </p>
        </div>
        {weeksPaused ? (
          <p className="text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink-3)]">Paused</p>
        ) : bill.amountMinor !== null ? (
          <p className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]">
            <Money minor={bill.amountMinor} currency={currency} />
          </p>
        ) : weeks ? (
          <p className="text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink-3)]">Amount varies</p>
        ) : (
          <p className="text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink-3)]">
            Amount varies
            {bill.estimateMinor !== null && (
              <span className="tabular ml-[8px] text-footnote leading-[18px] font-normal tracking-normal">
                last month <Money minor={bill.estimateMinor} currency={currency} />
              </span>
            )}
          </p>
        )}
        {weeks ? (
          <>
            <p className="tabular text-footnote leading-[18px] text-[var(--ph-ink-3)]" data-testid="bill-status">
              {weeks.nextDue === null
                ? weeklyPausedLines(weeks.pausedSince ?? today).status
                : weeklyHeroLine(bill.amountMinor, weeks.everyWeeks, weeks.nextDue, (minor) => formatMinor(minor, currency), today)}
            </p>
            {/* Why the date is that day (rule C): N weeks after the last top-up, the skipped one or the day back. */}
            <p className="text-footnote leading-[16px] text-[var(--ph-ink-3)]" data-testid="bill-why">
              {weeks.nextDue === null ? weeklyPausedLines(weeks.pausedSince ?? today).why : weeklyWhyLine(weeks)}
            </p>
          </>
        ) : (
          <p className="text-footnote leading-[18px] text-[var(--ph-ink-3)]" data-testid="bill-status">
            {hero.lead && <span className={hero.tone === 'alarm' ? 'text-[var(--ph-alarm-tone)]' : hero.tone === 'warn' ? 'text-[var(--ph-warn-tone)]' : undefined}>{hero.lead}</span>}
            {hero.lead && ' · '}
            {hero.rest}
          </p>
        )}
      </Panel>

      {justPaid && paidMonth && (
        <UndoToast
          testId="just-paid"
          icon="paid"
          text={`Paid ${formatMinor(justPaid.amountMinor, currency)}`}
          detail={weeks ? dayMonth(justPaid.paidOn) : `${justPaid.month !== bill.billMonth ? `${monthName(named(justPaid.month), 'long')} bill · ` : ''}${dayMonth(justPaid.paidOn)}`}
          onUndo={() => void undo()}
          onDone={() => setJustPaid(null)}
        />
      )}

      {stopped && <UndoToast testId="weekly-stop" icon={stopped.icon} text={stopped.text} onUndo={() => void undoStop()} onDone={() => setStopped(null)} />}

      <ActionButtons actions={actions} />

      <InsetGroup>
        <ReadOnlyRow
          label="Repeats"
          value={
            weeks
              ? weeklyRepeat(weeks.everyWeeks)
              : bill.repeat === 'yearly'
              ? yearlyRepeat(bill.repeatMonth!, bill.dayOfMonth)
              : bill.repeat === 'months'
                ? periodicRepeat(bill.repeatEvery!, bill.repeatMonth!, bill.dayOfMonth)
                : 'Every month'
          }
        />
        {/* A yearly or every-few-months bill has the one date, the day it is due by. */}
        {bill.repeat === 'monthly' && <ReadOnlyRow label="Out on" value={`The ${ordinal(bill.dayOfMonth)}`} />}
        {!weeks && <ReadOnlyRow
          label="Due by"
          value={
            bill.repeat !== 'monthly'
              ? `The ${ordinal(bill.payByDay ?? bill.dayOfMonth)}`
              : bill.payByDay === null
                ? 'The bill date'
                : `The ${ordinal(bill.payByDay)}`
          }
        />}
        {bill.currency ? <ReadOnlyRow label="Currency" value={bill.currency} /> : null}
        <ReadOnlyRow label="Paid from" value={account ? paidName(account) : (memberPayers?.get(bill.moneyAccountId)?.name ?? '')} />
        <ReadOnlyRow label="Category" value={category?.name ?? ''} />
        {bookName ? <ReadOnlyRow label="Workspace" value={bookName} /> : null}
      </InsetGroup>

      {bill.repeat !== 'monthly' && fund && <SinkingFundGroup fund={fund} />}
      {/* Each month of the fund and what is left to reserve; a tap confirms it (owner, 5 Dec 2026, H5 option c). */}
      {bill.repeat !== 'monthly' && fund && <SetAsideMonthsGroup fund={fund} />}
      {bill.repeat !== 'monthly' && !fund && budgetFund && (
        <BudgetFundGroup claim={budgetFund} accountName={fundAccountName(accounts, budgetFund.accountId)} held={fundAccountHeld(accounts, budgetFund.accountId)} />
      )}

      {weeks && (
        <WeeklyDates
          weeks={weeks}
          history={history}
          amountMinor={bill.amountMinor ?? bill.estimateMinor}
          currency={currency}
          today={today}
          all={allHistory}
          freshMonth={paidMonth?.month ?? null}
          onAll={() => setAllHistory(true)}
          accountName={(row) => {
            const paidFrom = accounts.find((a) => a.id === row.paidFromAccountId);
            return paidFrom ? paidName(paidFrom) : '';
          }}
          onOpen={(row) => setPaidOpen({ title: `${bill.name} · ${weekdayDayMonth(row.paidOn!)}`, month: row.month, payments: row.payments })}
          onUnskip={(day) => setUnskipping({ month: day, title: weekdayDayMonth(day) })}
        />
      )}

      {/* Nothing to show until a month has been paid, skipped or paused: no empty group, no placeholder. */}
      {!weeks && (history.some((row) => row.state === 'paid' || row.state === 'skipped' || row.state === 'paused') || (earlier?.months.length ?? 0) > 0) && (
      <div data-testid="bill-history">
        <InsetGroup header="History">
          {[
            ...shown.map((row) => {
              const title =
                bill.repeat !== 'monthly'
                  ? row.state === 'paid'
                    ? `Paid in ${named(row.month).slice(0, 4)}`
                    : `${named(row.month).slice(0, 4)} bill`
                  : `${monthName(named(row.month), 'long')} bill`;
              return (
              <HistoryRow
                key={row.month}
                fresh={paidMonth?.month === row.month}
                title={title}
                onOpen={
                  row.state === 'skipped'
                    ? () => setUnskipping({ month: row.month, title })
                    : row.state === 'paid' && row.payments.length > 0
                      ? () => setPaidOpen({ title: `${bill.name} · ${title}`, month: row.month, payments: row.payments })
                      : undefined
                }
                value={
                  row.state === 'paid' ? (
                    <>
                      <Money minor={row.paidMinor ?? 0} currency={row.paidCurrency ?? currency} />
                      {row.chargedMinor !== null && row.chargedCurrency && (
                        <>
                          , charged <Money minor={row.chargedMinor} currency={row.chargedCurrency} />
                        </>
                      )}{' '}
                      · paid {dayMonth(row.paidOn!)}
                    </>
                  ) : (
                    pillOf({ ...row, paidOn: null }).text
                  )
                }
              />
              );
            }),
            ...(history.length > shown.length
              ? [<InsetRow key="all" title="See all" label="See all" action onClick={() => setAllHistory(true)} />]
              : []),
            ...((earlier?.months.length ?? 0) > 0
              ? [
                  <InsetRow
                    key="earlier"
                    action
                    title={<span className="text-[var(--ph-tint)]">Link an earlier month</span>}
                    label="Link an earlier month"
                    onClick={() => void navigate({ to: '/bills/$billId/earlier', params: { billId }, search: from })}
                  />,
                ]
              : []),
          ]}
        </InsetGroup>
      </div>
      )}

      {paying && (
        <PaySheet
          bill={bill}
          today={today}
          onClose={() => {
            setPaying(false);
            fromLink.done();
          }}
          onPaid={(ids, amountMinor, paidOn, month) => {
            setPaying(false);
            setStopped(null);
            setJustPaid({ ids, amountMinor, paidOn, month });
            fromLink.done();
          }}
          onSkipped={() => {
            setPaying(false);
            fromLink.done();
          }}
          onLink={(month) => {
            setPaying(false);
            // The purchase list steps back here once one is linked. Opened from the Debt-free plan's Pay (`?pay=1`),
            // it takes this entry's place instead, so stepping back neither opens the sheet again nor stops short of the plan.
            void navigate({ to: '/bills/$billId/link', params: { billId }, search: { ...from, month }, replace: fromLink.fromSearch });
          }}
        />
      )}

      {unskipping && (
        <Sheet grouped title={`${unskipping.title} · skipped`} onClose={() => setUnskipping(null)}>
          <InsetGroup>
            <InsetRow
              action
              title="Unskip"
              onClick={() => {
                const { month } = unskipping;
                setUnskipping(null);
                void act(() => unskipBill(database, ws, bill.id, month));
              }}
            />
            <InsetRow action title="Cancel" onClick={() => setUnskipping(null)} />
          </InsetGroup>
        </Sheet>
      )}

      {paidOpen && (
        <Sheet grouped title={paidOpen.title} onClose={() => setPaidOpen(null)}>
          <InsetGroup>
            {paidOpen.payments.map((payment) => (
              <InsetRow
                key={payment.id}
                action
                title={
                  paidOpen.payments.length > 1 && payment.paidMinor !== null ? (
                    <>
                      {payment.linked ? 'Open the purchase' : 'Open payment'} · <Money minor={payment.paidMinor} currency={payment.paidCurrency ?? currency} />
                    </>
                  ) : payment.linked ? (
                    'Open the purchase'
                  ) : (
                    'Open payment'
                  )
                }
                label={paidOpen.payments.length > 1 && payment.paidMinor !== null ? undefined : payment.linked ? 'Open the purchase' : 'Open payment'}
                onClick={() => {
                  setPaidOpen(null);
                  void navigate({ to: '/transactions/$transactionId', params: { transactionId: payment.id } });
                }}
              />
            ))}
            {/* A purchase that was linked afterwards is the person's own: unlinking lets it go, undoing would delete it. */}
            {paidOpen.payments.some((p) => p.linked) && (
              <InsetRow
                action
                title="Unlink"
                onClick={() => {
                  const linked = paidOpen.payments.filter((p) => p.linked);
                  const month = paidOpen.month;
                  setPaidOpen(null);
                  // This bill's month only: a purchase that settles other bills too keeps them.
                  void act(async () => {
                    for (const p of linked) await unlinkPurchaseFromBill(database, ws, { transactionId: p.id, templateId: bill.id, billMonth: month });
                  });
                }}
              />
            )}
            {paidOpen.payments.some((p) => !p.linked) && (
            <InsetRow
              action
              title="Undo payment"
              onClick={() => {
                const payments = paidOpen.payments.filter((p) => !p.linked);
                const title = paidOpen.title;
                void (async () => {
                  // A payment is deleted, not hidden: ask once — naming every bill it pays, when it pays several.
                  const several = payments.length === 1 ? await paymentBills(database, ws, payments[0]!.id).catch(() => null) : null;
                  if (!window.confirm(undoPaymentQuestion(title, several, monthStart))) return;
                  setPaidOpen(null);
                  if (justPaid && payments.some((p) => justPaid.ids.includes(p.id))) setJustPaid(null);
                  await act(() => undoBillPayments(database, ws, payments.map((p) => p.id)));
                })();
              }}
            />
            )}
          </InsetGroup>
          <InsetGroup>
            <InsetRow action title="Cancel" onClick={() => setPaidOpen(null)} />
          </InsetGroup>
        </Sheet>
      )}

      {pausing && <PauseSheet bill={bill} onClose={() => setPausing(false)} onPaused={() => setPausing(false)} />}
    </div>
  );
}

/**
 * A month in the bill's history. The month just paid is washed in the tint and marked `data-new`, so the payment
 * that just happened is the row the eye lands on — the row itself stays the kit's. A skipped month opens to be
 * unskipped, a paid month to open or undo its payment; paused months are plain.
 */
function HistoryRow({ position, fresh, title, value, onOpen }: GroupChild & { fresh: boolean; title: string; value: ReactNode; onOpen?: () => void }) {
  return (
    // The wash sits on the wrapper: the row draws itself on a transparent ground, which would win over it.
    <div data-new={fresh} className={cx(fresh && 'bg-[var(--ph-tint-panel)]')}>
      <InsetRow position={position} title={title} value={value} valueTone="ink-2" onClick={onOpen} />
    </div>
  );
}

/**
 * A bill by weeks' dates, newest first (owner's mockups, 25 and 26 Nov 2026): the one after next ("3 weeks after 15 Dec"),
 * the next one and how far it is — neither while paused, when nothing is due — then what happened to it, newest first:
 * every payment, ticked, with the account that paid it (and how early or late it was), every date skipped with its amount
 * struck through, and every pause as one line. A payment opens to be opened, unlinked or undone, as a paid month does; a
 * skipped date opens to be unskipped.
 */
function WeeklyDates({
  weeks,
  history,
  amountMinor,
  currency,
  today,
  all,
  freshMonth,
  onAll,
  accountName,
  onOpen,
  onUnskip,
}: {
  weeks: WeeklySchedule;
  history: BillHistoryRow[];
  amountMinor: number | null;
  currency: string;
  today: string;
  all: boolean;
  freshMonth: string | null;
  onAll: () => void;
  accountName: (row: BillHistoryRow) => string;
  onOpen: (row: BillHistoryRow) => void;
  onUnskip: (day: string) => void;
}) {
  const expected = amountMinor === null ? undefined : <Money minor={amountMinor} currency={currency} />;
  // On one day, a payment above a skip above a pause, as the next date is worked out.
  const events = [
    ...history.map((row) => ({ key: `paid-${row.month}`, on: row.paidOn ?? row.month, rank: 2, fresh: freshMonth === row.month, row })),
    ...weeks.skipped.map((day) => ({ key: `skip-${day}`, on: day, rank: 1, fresh: false, skipped: day })),
    ...weeks.pauses.map((span) => ({ key: `pause-${span.from}`, on: span.from, rank: 0, fresh: false, span })),
  ].sort((a, b) => b.on.localeCompare(a.on) || b.rank - a.rank);
  const shown = all ? events : events.filter((event, index) => index < HISTORY_SHOWN || event.fresh);
  const ahead =
    weeks.nextDue === null || weeks.afterNext === null
      ? []
      : [
          <InsetRow
            key="after"
            testId="bill-date-after"
            icon={<Circle size={14} aria-hidden />}
            title={weekdayDayMonth(weeks.afterNext)}
            subtitle={`${weeksWords(weeks.everyWeeks)} after ${dayMonth(weeks.nextDue)}`}
            value={expected}
            chevron={false}
          />,
          <InsetRow
            key="next"
            testId="bill-date-next"
            icon={<Circle size={14} aria-hidden />}
            title={weekdayDayMonth(weeks.nextDue)}
            subtitle={<span className={toneClass(weeklyDueWords(weeks.nextDue, today).tone)}>{weeklyDueWords(weeks.nextDue, today).text}</span>}
            value={expected}
            valueTone="ink"
            chevron={false}
          />,
        ];
  return (
    <div data-testid="bill-dates">
      <InsetGroup header="Dates">
        {[
          ...ahead,
          ...shown.map((event) =>
            'row' in event ? (
              <PaidDateRow
                key={event.key}
                fresh={event.fresh}
                row={event.row}
                accountName={accountName(event.row)}
                note={weeklyPaidNote(event.row.paidOn ?? event.row.month, weeks.dueBefore)}
                currency={currency}
                onOpen={() => onOpen(event.row)}
              />
            ) : 'skipped' in event ? (
              <InsetRow
                key={event.key}
                testId="bill-date-skipped"
                icon={<SkipForward size={14} aria-hidden />}
                title={weekdayDayMonth(event.skipped)}
                subtitle="Skipped"
                value={amountMinor === null ? undefined : <span className="text-[var(--ph-ink-3)] line-through"><Money minor={amountMinor} currency={currency} tone="none" /></span>}
                valueTone="ink-3"
                onClick={() => onUnskip(event.skipped)}
              />
            ) : (
              <InsetRow
                key={event.key}
                testId="bill-date-paused"
                icon={<Pause size={14} aria-hidden />}
                title={pauseSpanWords(event.span.from, event.span.until)}
                subtitle={pauseSpanNote(event.span.notDue)}
                chevron={false}
              />
            ),
          ),
          ...(events.length > shown.length ? [<InsetRow key="all" title="See all" label="See all" action onClick={onAll} />] : []),
        ]}
      </InsetGroup>
    </div>
  );
}

/** A payment of a bill by weeks: ticked, on its day, with what paid it. Just paid, it is washed in the tint as a fresh month is. */
function PaidDateRow({
  position,
  fresh,
  row,
  accountName,
  note,
  currency,
  onOpen,
}: GroupChild & { fresh: boolean; row: BillHistoryRow; accountName: string; note: string | null; currency: string; onOpen: () => void }) {
  return (
    <div data-new={fresh} className={cx(fresh && 'bg-[var(--ph-tint-panel)]')}>
      <InsetRow
        position={position}
        testId="bill-date-paid"
        icon={<Check size={15} strokeWidth={2.5} aria-hidden />}
        iconColour="var(--mean-good-ink)"
        title={weekdayDayMonth(row.paidOn!)}
        subtitle={['Paid', accountName, note].filter(Boolean).join(' · ')}
        value={<Money minor={row.paidMinor ?? 0} currency={row.paidCurrency ?? currency} />}
        valueTone="ink-2"
        onClick={onOpen}
      />
    </div>
  );
}
