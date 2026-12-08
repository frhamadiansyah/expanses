import { formatBps, formatMinor, formatUnits, gainBps } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { SUBTYPE_LABELS } from '../../lib/account-types';
import { useBalances } from '../../lib/queries';
import { brokerNameOf } from '../../lib/account-name';
import { cx, Empty, ErrorBox } from '../../ui';
import {
  ActionButtons,
  ApproxFigure,
  approxLine,
  Figure,
  type GroupChild,
  Hero,
  InsetGroup,
  InsetRow,
  LargeTitle,
  ReadOnlyRow,
  type RoundAction,
  SCREEN,
} from '../../ui/native';
import { actionsFor } from '../accounts/AccountPage';
import { useHeldRates } from '../accounts/queries';
import { type Destination, DesktopBand, InBase, InvestTable } from './InvestTable';
import { NO_BROKER, putInLine } from './portfolio-view';
import { usePortfolio } from './queries';
import { type BrokerHoldingRow, brokerPageModel, brokerTotal, type BrokerTotal, brokerTradeChoices, type IdleCash } from './security-view';

type Rates = Readonly<Record<string, number>>;

/** What a broker's cash row says it is: the account's kind, and what the money there is for. */
export const BROKER_CASH_LINE = `${SUBTYPE_LABELS.fund} · cash for trades`;

/** A holding's line under its name: the shares held, or — a fund tracked by money, which has no units — that it is. */
const heldLine = (unitsMicro: number) => (unitsMicro > 0 ? `${formatUnits(unitsMicro)} shares` : 'By amount');

/** The holding's own page with its Buy or Sell sheet opening on arrival (`?do=`): the form every Buy and Sell uses. */
export const tradeDestination = (holdingId: string, kind: 'buy' | 'sell') =>
  ({ to: '/net-worth/assets/$accountId', params: { accountId: holdingId }, search: { do: kind } }) as const;

/**
 * Everything at the broker, holdings and cash: in the one currency they share, with the two parts under it; else ≈ in
 * base; else the missing rate named.
 */
function Total({ total, cashShown, base, rates, left, ratesLoading }: { total: BrokerTotal; cashShown: boolean; base: string; rates: Rates; left: boolean; ratesLoading: boolean }) {
  const align = left ? 'start' : 'center';
  // A rate still being read is not a missing one: the figure waits, with no warning.
  if (total.totalMinor === null && ratesLoading) return <Hero label="Total" minor={null} currency={base} align={align} />;
  if (total.totalMinor === null)
    return (
      <div className={cx('flex flex-col', left ? 'items-start text-left' : 'items-center text-center')} style={{ marginBottom: 18 }}>
        <p className="text-[22px] leading-[28px] font-extrabold tracking-[-0.03em] text-[var(--ph-warn)]">No {total.missing.join(', ')} rate yet</p>
        <p className="mt-[4px] text-footnote leading-[17px] text-[var(--ph-ink-3)]">so what is here can't be added up. Each figure below is exact.</p>
      </div>
    );
  const currency = total.currency ?? base;
  const converted = total.currency === null;
  const parts =
    cashShown && total.holdingsMinor !== null && total.cashMinor !== null
      ? `Holdings ${converted ? '≈ ' : ''}${formatMinor(total.holdingsMinor, currency)} · Cash ${converted ? '≈ ' : ''}${formatMinor(total.cashMinor, currency)}`
      : null;
  const below = converted ? '≈ Converted at today’s rates' : approxLine(total.totalMinor, currency, base, rates);
  return (
    <Hero
      label="Total"
      minor={total.totalMinor}
      currency={currency}
      approximate={converted}
      align={align}
      caption={
        parts || below ? (
          <>
            {parts && <span className="block">{parts}</span>}
            {below && <span className="block">{below}</span>}
          </>
        ) : undefined
      }
    />
  );
}

/**
 * `/net-worth/investments/broker/$accountId` — one broker: everything kept there and the cash beside it, and what is
 * done at a broker. `$accountId` is the broker's cash account (the account a holding's Broker names); `/none` gathers
 * the holdings kept with no broker named, which have no cash and so no Top up or Withdraw.
 *
 * Buy and Sell ask which holding here, then open that holding's own Buy or Sell — the one form — whose Paid with or
 * Into starts on this broker's cash, as every holding linked to a broker's does. Buy also offers a new holding.
 */
export function BrokerPage({ none = false }: { none?: boolean }) {
  const { ws } = useApp();
  const phone = usePhone();
  const navigate = useNavigate();
  const goBack = useBack('/net-worth/assets');
  const { accountId } = useParams({ strict: false }) as { accountId?: string };
  const { view, rates: holdingRates, accounts, isPending, error } = usePortfolio();
  const balances = useBalances();
  const [picking, setPicking] = useState<'buy' | 'sell' | null>(null);
  const key = none ? NO_BROKER : (accountId ?? '');
  const base = ws.baseCurrency;
  const model = view ? brokerPageModel({ view, key, accounts, balances: balances.data, base }) : null;
  // Cash can be in a currency no holding is in: its rate is asked for too, so the total adds it up.
  const cashRates = useHeldRates(model?.cash.map((c) => c.currency) ?? []);
  const rates: Rates = { ...holdingRates, ...(cashRates.data?.rates ?? {}) };
  const backProps = { back: 'Back', onBack: goBack } as const;
  if (!model) {
    const found = accounts.find((a) => a.id === accountId);
    const name = none ? 'No broker named' : found ? brokerNameOf(found) : 'Broker';
    return (
      <div className={SCREEN}>
        <LargeTitle title={name} {...backProps} oneLine />
        <ErrorBox error={error} />
        {!isPending && !error && <Empty>Nothing is held here now.</Empty>}
      </div>
    );
  }
  const { broker, cash, rows } = model;
  const total = brokerTotal(broker, cash, base, rates);
  const cashAccount = broker.accountId ? accounts.find((a) => a.id === broker.accountId) : undefined;
  const holdingTo = ({ opens }: BrokerHoldingRow): Destination =>
    'securityId' in opens
      ? { to: '/net-worth/investments/security/$securityId', params: { securityId: opens.securityId } }
      : 'fundOf' in opens
        ? { to: '/net-worth/investments/fund/$accountId', params: { accountId: opens.fundOf } }
        : { to: '/net-worth/assets/$accountId', params: { accountId: opens.accountId } };

  const actions: RoundAction[] = [
    { key: 'buy', label: 'Buy', glyph: <Plus size={20} aria-hidden />, run: () => setPicking('buy'), testId: 'broker-buy' },
    {
      key: 'sell',
      label: 'Sell',
      glyph: <Minus size={20} aria-hidden />,
      run: () => setPicking('sell'),
      disabled: brokerTradeChoices(rows, 'sell').length === 0,
      testId: 'broker-sell',
    },
    ...(cashAccount ? cashMoves(cashAccount, accounts, base, (search) => void navigate({ to: '/transactions/new', search })) : []),
  ];

  const figure = (
    <div data-testid="broker-total">
      <Total total={total} cashShown={cash.length > 0} base={base} rates={rates} left={!phone} ratesLoading={cashRates.isPending} />
    </div>
  );
  const cashGroup = cash.length > 0 && (
    <InsetGroup header="Cash">
      {cash.map((c) => (
        <CashRow key={c.accountId} cash={c} />
      ))}
    </InsetGroup>
  );
  const putIn = (
    <InsetGroup footer="A broker in one currency shows its own totals in that currency. Nothing is converted twice.">
      <ReadOnlyRow label="Put in" value={putInLine(broker.costBaseMinor, broker.holdings.filter((h) => h.costBaseMinor === null).map((h) => h.name), base)} />
    </InsetGroup>
  );

  return (
    <div className={SCREEN}>
      <LargeTitle title={broker.name} subtitle="Broker" {...backProps} oneLine />
      <ErrorBox error={error ?? balances.error} />
      {phone ? (
        <>
          {figure}
          <ActionButtons actions={actions} />
          {cashGroup}
          {rows.length > 0 && (
            <InsetGroup header="Holdings here">
              {rows.map((row) => {
                const h = row.holding;
                const bps = gainBps(h.valueMinor, h.costMinor);
                return (
                  <InsetRow
                    key={h.accountId}
                    testId="broker-holding-row"
                    title={row.title}
                    subtitle={`${heldLine(h.unitsMicro)}${bps === null ? '' : ` · ${formatBps(bps)}`}`}
                    // A one-currency broker's ≈ is carried once, by its total; a mixed one's by each holding.
                    value={<ApproxFigure figure={formatMinor(h.valueMinor, h.currency)} beneath={broker.currency === null ? approxLine(h.valueMinor, h.currency, base, rates) : null} />}
                    valueTone={h.stale ? 'warn' : 'ink'}
                    {...holdingTo(row)}
                  />
                );
              })}
            </InsetGroup>
          )}
          {rows.length > 0 && putIn}
        </>
      ) : (
        <>
          <DesktopBand
            figure={
              <>
                {figure}
                <ActionButtons actions={actions} />
              </>
            }
            facts={
              <>
                {cashGroup}
                {rows.length > 0 && putIn}
              </>
            }
          />
          {rows.length > 0 && (
            <div>
              <InvestTable<BrokerHoldingRow>
                header="Holdings here"
                testId="broker-holdings-table"
                rowTestId="broker-holding-row"
                records={rows}
                rowKey={(row) => row.holding.accountId}
                title={(row) => row.title}
                destination={holdingTo}
                columns={[
                  { key: 'stock', heading: 'Stock', cell: () => null },
                  { key: 'shares', heading: 'Shares', numeric: true, cell: ({ holding: h }) => formatUnits(h.unitsMicro) },
                  { key: 'gain', heading: 'Gain', numeric: true, cell: ({ holding: h }) => { const bps = gainBps(h.valueMinor, h.costMinor); return bps === null ? '—' : formatBps(bps); } },
                  { key: 'value', heading: 'Value', numeric: true, cell: ({ holding: h }) => <Figure tone={h.stale ? 'warn' : 'ink'}>{formatMinor(h.valueMinor, h.currency)}</Figure> },
                  ...(broker.currency === null
                    ? [{ key: 'base', heading: `In ${base}`, numeric: true, cell: ({ holding: h }: BrokerHoldingRow) => <InBase minor={h.valueMinor} currency={h.currency} base={base} rates={rates} /> }]
                    : []),
                ]}
              />
            </div>
          )}
        </>
      )}
      {picking && (
        <TradePicker
          kind={picking}
          brokerName={broker.name}
          rows={brokerTradeChoices(rows, picking)}
          onPick={(holdingId) => {
            setPicking(null);
            void navigate(tradeDestination(holdingId, picking));
          }}
          onNew={() => {
            setPicking(null);
            void navigate({ to: '/net-worth/assets/new', search: { family: 'invest' } });
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}

/**
 * Top up and Withdraw, exactly as the cash account's own page has them (`actionsFor`): a transfer into or out of the
 * broker's cash. A broker whose cash is kept in pockets moves the pocket in the workspace's currency, or the first.
 */
function cashMoves(
  cashAccount: AccountRow,
  accounts: readonly AccountRow[],
  base: string,
  open: (search: { mode: 'expense' | 'income' | 'transfer'; account?: string; to?: string }) => void,
): RoundAction[] {
  const pockets = accounts.filter((a) => a.parentId === cashAccount.id && a.archivedAt === null);
  const moving = pockets.length > 0 ? (pockets.find((p) => p.currency === base) ?? pockets[0]!) : cashAccount;
  return actionsFor(moving, null, base, {
    newTx: (draft) => open({ mode: draft.mode, ...(draft.account ? { account: draft.account } : {}), ...(draft.to ? { to: draft.to } : {}) }),
    moneyIn: () => {},
    adjust: () => {},
  }).filter((action) => action.key === 'top-up' || action.key === 'withdraw');
}

/** The broker's cash, by the name every list of money gives it, opening its own account page. */
function CashRow({ cash, position }: GroupChild & { cash: IdleCash }) {
  return (
    <InsetRow
      position={position}
      testId="broker-cash-row"
      title={cash.title}
      subtitle={BROKER_CASH_LINE}
      value={formatMinor(cash.minor, cash.currency)}
      valueTone="ink"
      to="/accounts/$accountId"
      params={{ accountId: cash.accountId }}
    />
  );
}

/** Which holding here to buy or sell: Buy lists every one and a new holding; Sell only those with something to sell. */
function TradePicker({
  kind,
  brokerName,
  rows,
  onPick,
  onNew,
  onClose,
}: {
  kind: 'buy' | 'sell';
  brokerName: string;
  rows: BrokerHoldingRow[];
  onPick: (holdingId: string) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet grouped title={kind === 'buy' ? 'Buy' : 'Sell'} onClose={onClose}>
      <InsetGroup header={`At ${brokerName}`}>
        {[
          ...rows.map((row) => (
            <InsetRow
              key={row.holding.accountId}
              testId="broker-trade-pick"
              title={row.title}
              subtitle={heldLine(row.holding.unitsMicro)}
              onClick={() => onPick(row.holding.accountId)}
            />
          )),
          ...(kind === 'buy'
            ? [<InsetRow key="new" testId="broker-trade-new" icon={<Plus size={16} aria-hidden />} title="New holding…" subtitle="Shares, fund, bond" onClick={onNew} />]
            : []),
        ]}
      </InsetGroup>
    </Sheet>
  );
}
