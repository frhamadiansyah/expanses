import { eventColours, formatMinor, isoDate } from '@expanses/core';
import { Check, Clock3 } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import { useApp } from '../../app/context';
import { Empty, ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, PushedTitle, ReadOnlyRow, SCREEN } from '../../ui/native';
import { BalanceCard } from '../accounts/BalanceCard';
import { useCategoryLook } from '../categories/palette-choice';
import { ShareBar } from '../networth/ShareBar';
import { usePeriodFlows } from '../networth/queries';
import { IncomeBars } from './IncomeBars';
import { monthLabel, monthName, monthTotal, type PaymentRow, paymentLine } from './dividend-payments';
import { PaymentRecordSheet } from './PaymentRecordSheet';
import { shiftDays, useDividendPayments, usePassiveIncome } from './passive-income';

const BACK = { back: 'Assets', backTo: '/net-worth/assets' } as const;
/** How many payers get a row of their own before the rest fold into "others". */
const NAMED = 4;
/** The rest, folded into "others": grey, as a ring's smaller categories are. */
const REST_SWATCH = 'bg-slate-300';

const percent = (bps: number | null) =>
  bps === null ? '—' : `${new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bps / 100)}%`;

function Swatch({ className, colour }: { className?: string; colour?: string }) {
  return <span aria-hidden data-testid="payer-swatch" className={`block h-2.5 w-2.5 rounded-full ${className ?? ''}`} style={{ background: colour }} />;
}

/**
 * One of the two figures inside the hero, under its bars: a small label in the quiet ink over the money, two to a row
 * — the shape an asset's card gives its four figures (`NumberGrid`). The figure is named by its label, as a read-only
 * row's is, so a screen reader (and a test) finds "Received this year" and hears its value.
 */
function Figure({ label, minor, currency }: { label: string; minor: number; currency: string }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <span id={id} className="block truncate text-footnote leading-[16px] text-[var(--ph-ink-3)]">
        {label}
      </span>
      <span aria-labelledby={id} className="tabular block truncate text-subheadline leading-[20px] font-semibold text-[var(--ph-ink)]">
        {formatMinor(minor, currency)}
      </span>
    </div>
  );
}

/**
 * A payment's mark, the same solid circle with a white glyph for all three (owner, 7 Dec 2026, R2 "B"): green ✓
 * received, grey clock expected, orange ! late. The mark alone says late; the words stay grey.
 */
function PaymentMark({ status }: { status: PaymentRow['status'] }) {
  const colour = status === 'received' ? 'var(--ph-up)' : status === 'late' ? 'var(--ph-warn)' : 'var(--ph-ink-3)';
  return (
    <span data-testid={`payment-${status}`} className="absolute inset-0 flex items-center justify-center rounded-full text-white" style={{ background: colour }}>
      {status === 'received' ? <Check size={15} strokeWidth={3} aria-hidden /> : status === 'late' ? <span className="text-footnote leading-none font-bold">!</span> : <Clock3 size={14} strokeWidth={2.5} aria-hidden />}
    </span>
  );
}

/** A payment's figure with its small grey word under it: what was recorded "after tax", or the "~" "estimate". */
function PaymentAmount({ row, currency }: { row: PaymentRow; currency: string }) {
  const received = row.status === 'received';
  return (
    <span className="flex flex-col items-end">
      <span>{`${received ? '' : '~'}${formatMinor(row.amountMinor, currency)}`}</span>
      <span className="text-caption leading-[14px] text-[var(--ph-ink-3)]">{received ? 'after tax' : 'estimate'}</span>
    </span>
  );
}

/** The open month's row: the light orange of a selection, as its bar's outline is. */
const OPEN_ROW = '!bg-[var(--ph-warn-panel)]';
/** Its payments, set a shade off the card so they read as the month's. */
const INNER_ROW = '!bg-[color-mix(in_srgb,var(--ph-ground)_45%,var(--ph-surface))]';

/**
 * Income: what the shares and bonds held today pay. The hero is a year of dividends and coupons at today's holdings,
 * with this year's twelve months drawn under it — paid months in the tint, months still to come faint — and, in the
 * same card, what has been received this year and what is still to come, side by side. The card is drawn as every
 * card's figure is (`BalanceCard`), read from the left rather than centred (owner, 24 Oct). Under the card, Month by
 * month: the year's twelve months, each opening onto its payments (owner, 7 Dec 2026, "build d1", R2 "B"; it replaced
 * the sheet the bars used to open). Then the two yields and the share of a year's spending the income would cover;
 * then who pays it. Each stock's history is Yahoo's, read once a day on this device;
 * a bond's coupons come from the terms on its Settings.
 *
 * The year's two trade figures that opened this page (what the sells realized, what was recorded as paid) left with
 * the redesign (owner, 23 Oct): Realized this year is All trades', off Assets. Received this year is now exactly what
 * was recorded as paid, after tax, and Still to come the estimates not yet recorded (owner, 7 Dec 2026).
 */
export function IncomePage() {
  const { ws } = useApp();
  const base = ws.baseCurrency;
  const today = isoDate();
  const passive = usePassiveIncome();
  const { view, listed, bonds, bondIds, portfolio, isPending, error, trades, couponTermsLoaded } = passive;
  const flows = usePeriodFlows({ from: shiftDays(today, -364), to: today });
  const [all, setAll] = useState(false);
  // The month open in Month by month (and outlined on the bars): one at a time, null for none.
  const [open, setOpen] = useState<number | null>(null);
  // A late or expected payment tapped: its Dividend form, filled in.
  const [recording, setRecording] = useState<PaymentRow | null>(null);
  const payments = useDividendPayments(passive);
  const pick = (month: number) => setOpen((was) => (was === month ? null : month));
  // Who pays it: the events rule's colours, in order (owner, 28 Nov 2026, 2d); the rest stays grey.
  const payerColours = eventColours(useCategoryLook(), NAMED);

  const spending = flows.data?.spendingMinor ?? null;
  const named = view ? (all ? view.payers : view.payers.slice(0, NAMED)) : [];
  const rest = view ? view.payers.slice(NAMED) : [];
  const restMinor = rest.reduce((sum, p) => sum + p.yearMinor, 0);

  return (
    <div className={SCREEN}>
      <PushedTitle title="Passive income" {...BACK} />
      <ErrorBox error={error ?? trades.error} />
      {portfolio && couponTermsLoaded && listed.length === 0 && bonds.length === 0 && (
        <Empty>No listed shares or bonds with a coupon yet. Dividends show here once a share with a ticker is held, and coupons once a bond's terms are set.</Empty>
      )}
      {listed.length + bonds.length > 0 && !view && <Empty>Reading dividend history…</Empty>}
      {view && payments && listed.length + bonds.length > 0 && (
        <>
          {/*
           * The hero, as every figure in a card is drawn (Wallet's Balance, an asset's Value now): the label and the
           * year's figure from the left, the month under it, the twelve months it is spread over under a dashed rule,
           * and the year so far split in two under another: what was recorded as received (after tax) and the estimates
           * still expected, late or not (owner, 7 Dec 2026, "build d1").
           */}
          <BalanceCard
            label="A year, at today's holdings"
            minor={view.yearMinor}
            currency={base}
            series={null}
            testId="dividends-year"
            caption={`${formatMinor(Math.round(view.yearMinor / 12), base)} a month · estimate, before tax`}
            chart={<IncomeBars months={payments.months.map((m) => ({ ...m, label: monthLabel(m, base) }))} open={open} onPick={pick} />}
          >
            <div className="grid grid-cols-2 gap-x-4 border-t-[1px] border-dashed border-[var(--ph-hair)] pt-3">
              <Figure label="Received this year" minor={payments.receivedMinor} currency={base} />
              <Figure label="Still to come" minor={payments.toComeMinor} currency={base} />
            </div>
          </BalanceCard>

          {/*
           * Month by month, under the card (owner, 7 Dec 2026, R2 "B"): all twelve months, each the month the money
           * arrives, with who pays and its total ("~" when an estimate is in it, Rp 0 for none) — no arrows, no marks.
           * A month that pays opens under itself on a tap (or its bar's), one at a time: each payment with its mark,
           * the day it came or should come, and its figure. A received one opens its transaction; a late or expected
           * one, the Dividend form filled in from it.
           */}
          <InsetGroup header={`Month by month · ${payments.year}`} trailing={`${payments.receivedCount} of ${payments.rows.length} received`}>
            {payments.months.map((m) => (
              <Fragment key={m.month}>
                <InsetRow
                  testId="income-month"
                  title={monthName(m.month)}
                  subtitle={m.titles.length > 0 ? m.titles.join(', ') : undefined}
                  value={monthTotal(m, base)}
                  valueTone="ink"
                  chevron={false}
                  label={monthLabel(m, base)}
                  className={open === m.month ? OPEN_ROW : undefined}
                  {...(m.rows.length > 0 ? { onClick: () => pick(m.month) } : {})}
                />
                {open === m.month &&
                  m.rows.map((row) => (
                    <InsetRow
                      key={row.key}
                      testId="income-payment"
                      icon={<PaymentMark status={row.status} />}
                      title={row.title}
                      subtitle={paymentLine(row)}
                      value={<PaymentAmount row={row} currency={base} />}
                      valueTone="ink"
                      chevron={false}
                      className={INNER_ROW}
                      {...(row.status !== 'received'
                        ? { onClick: () => setRecording(row) }
                        : row.recorded?.transactionId
                          ? { to: '/transactions/$transactionId' as const, params: { transactionId: row.recorded.transactionId } }
                          : {})}
                    />
                  ))}
              </Fragment>
            ))}
          </InsetGroup>

          <InsetGroup>
            <ReadOnlyRow label="Yield on cost" value={percent(view.yieldOnCostBps)} />
            <ReadOnlyRow label="Yield at today's price" value={percent(view.yieldAtPriceBps)} />
            {spending !== null && spending > 0 && (
              <ReadOnlyRow
                label="Covers a year's spending"
                value={percent(Math.round((view.yearMinor * 10_000) / spending))}
                info={`${formatMinor(spending, base)} spent in the last 12 months`}
              />
            )}
          </InsetGroup>

          {view.payers.length > 0 && (
            <InsetGroup
              header="Who pays it"
              // Only a warning is said here: a holding with no dividend history is left out of the share.
              footer={view.unknown.length > 0 ? `No dividend history for ${view.unknown.join(', ')} yet, so it is not counted.` : undefined}
            >
              <div style={{ padding: '12px 16px 4px' }}>
                <ShareBar
                  totalMinor={view.yearMinor}
                  segments={[
                    ...view.payers.slice(0, NAMED).map((p, i) => ({ key: p.securityId, label: p.title, minor: p.yearMinor, colour: payerColours[i]! })),
                    ...(restMinor > 0 ? [{ key: 'rest', label: 'Others', minor: restMinor, className: REST_SWATCH }] : []),
                  ]}
                />
              </div>
              {named.map((p, i) => (
                <InsetRow
                  key={p.securityId}
                  testId="dividend-payer"
                  icon={i < NAMED ? <Swatch colour={payerColours[i]!} /> : <Swatch className={REST_SWATCH} />}
                  title={p.title}
                  subtitle={`${p.percent}%`}
                  value={formatMinor(p.yearMinor, base)}
                  valueTone="ink"
                  // A bond's coupon opens the bond; a share's dividend, its stock.
                  {...(bondIds.has(p.securityId)
                    ? { to: '/net-worth/assets/$accountId' as const, params: { accountId: p.securityId } }
                    : { to: '/net-worth/investments/security/$securityId' as const, params: { securityId: p.securityId } })}
                />
              ))}
              {!all && rest.length > 0 && (
                <InsetRow
                  icon={<Swatch className={REST_SWATCH} />}
                  title={`${rest.length} ${rest.length === 1 ? 'other' : 'others'}`}
                  subtitle={`${rest.reduce((sum, p) => sum + p.percent, 0)}%`}
                  value={formatMinor(restMinor, base)}
                  valueTone="ink"
                  onClick={() => setAll(true)}
                />
              )}
            </InsetGroup>
          )}
          {view.payers.length === 0 && view.unknown.length > 0 && <Empty>No dividend history could be read for {view.unknown.join(', ')}.</Empty>}

          {recording && <PaymentRecordSheet row={recording} onClose={() => setRecording(null)} />}
        </>
      )}
      {isPending && !error && <Empty>Loading…</Empty>}
    </div>
  );
}
