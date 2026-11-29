import { dayMonth, formatMinor, groupedMajorString, isoDate } from '@expanses/core';
import { setPotAddition } from '@expanses/db';
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { ErrorBox, Money } from '../../ui';
import { InsetGroup, InsetRow, Panel, PushedTitle, ROW_PAD_X, SCREEN } from '../../ui/native';
import { UndoToast } from '../../ui/UndoToast';
import { CategoryIcon } from '../categories/CategoryIcon';
import { useOpenBookReadOnly } from '../sharing/queries';
import { PaydayHero, PaydayPrompt } from './UntilPaydayBox';
import { SPENT_SHOWN, spentByCategory } from './until-payday-model';
import { useUntilPayday } from './until-payday-queries';
import { walletBoxSize } from './wallet-deck';
import { potFigure, potMadeOfRows } from './UntilPaydayPot';

/** A group header's figure, in the case it is written in rather than the header's capitals (mockup v3). */
const Plain = ({ children, testId }: { children: string; testId?: string }) => (
  <span className="tracking-normal normal-case" data-testid={testId}>
    {children}
  </span>
);

/** The line under a row: its category's or its own name, then the account it was paid from or into. */
const rowLine = (parts: readonly (string | null | undefined)[]) => parts.filter(Boolean).join(' · ');

/**
 * `/wallet/payday` — Until payday's own page, opened from Wallet's second page (owner, 26 Nov 2026): the same box, then
 * what was spent today, what was spent since payday by category ("X of the pot"), and the side income since payday,
 * kept apart, each with Add to the pot. ⋯ opens the settings. An Automatic pot (0137) lists what it is made of at the foot.
 */
export function UntilPaydayPage() {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const goBack = useBack('/wallet');
  const readOnly = useOpenBookReadOnly();
  const accounts = useAccounts().data ?? [];
  const { ready, setUp, view } = useUntilPayday();
  const [more, setMore] = useState(false);
  // Read once on arrival: the box this page was opened from, so the hero keeps its size.
  const [boxSize] = useState(walletBoxSize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [undo, setUndo] = useState<{ transactionId: string; on: string; name: string } | null>(null);
  const today = isoDate();

  const change = async (transactionId: string, on: string, add: boolean) => {
    if (!view || busy) return;
    setBusy(true);
    setError(null);
    try {
      await setPotAddition(database, ws, { transactionId, on, add, periodFrom: view.period.from });
      await invalidate();
      return true;
    } catch (caught) {
      setError(caught);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const settings = { key: 'settings', label: 'Until payday settings', glyph: <MoreHorizontal size={20} aria-hidden />, to: '/wallet/payday/settings' as const };
  const todayRows = view ? view.countedRows.filter((row) => row.on === today) : [];
  const todayMinor = todayRows.reduce((sum, row) => sum + row.spentMinor, 0);
  const groups = view ? spentByCategory(view.countedRows) : [];
  const shown = more ? groups : groups.slice(0, SPENT_SHOWN);
  const rest = groups.slice(SPENT_SHOWN);
  const restMinor = rest.reduce((sum, group) => sum + group.totalMinor, 0);
  const sinceUntil = view ? `${view.period.from}..${today < view.period.to ? today : view.period.to}` : undefined;

  return (
    <div className={SCREEN}>
      <PushedTitle title="Until payday" back="Wallet" onBack={goBack} actions={[settings]} />
      <ErrorBox error={error} />
      {ready && !setUp && (
        <Panel testId="payday-box">
          <PaydayPrompt />
        </Panel>
      )}
      {view && (
        <>
          {/*
           * The same size as Wallet's box it was opened from (owner, 26–27 Nov 2026), and the day blocks the same size too:
           * the hero keeps its height there, and the page bars' strip under it is kept as empty room.
           */}
          <Panel testId="payday-box">
            {/* The hero as tall as it was there, and under it the room the page bars took there, left empty. */}
            <div className="flex flex-col" style={boxSize ? { height: boxSize.hero, marginBottom: Math.max(0, boxSize.box - boxSize.hero - 2 * ROW_PAD_X) } : undefined}>
              <PaydayHero view={view} />
            </div>
          </Panel>

          <InsetGroup header="Today" trailing={<Plain>{groupedMajorString(todayMinor, view.currency)}</Plain>}>
            {todayRows.length === 0 ? (
              <InsetRow title={<span className="text-[var(--ph-ink-3)]">Nothing spent today</span>} chevron={false} />
            ) : (
              todayRows.map(({ row, spentMinor }) => (
                <InsetRow
                  key={row.id}
                  icon={<CategoryIcon categoryId={row.categoryId} accounts={accounts} size="row" />}
                  title={row.categoryName ?? row.transferName ?? row.description}
                  subtitle={rowLine([row.description, row.accountLabel])}
                  value={<Money minor={spentMinor} currency={view.currency} />}
                  valueTone="alarm"
                  {...(row.tx ? { to: '/transactions/$transactionId' as const, params: { transactionId: row.tx.id } } : { chevron: false })}
                  testId="payday-today-row"
                />
              ))
            )}
          </InsetGroup>

          <InsetGroup
            header="Spent since payday"
            trailing={<Plain testId="payday-spent-of">{`${groupedMajorString(view.spentMinor, view.currency)} of ${groupedMajorString(view.potMinor, view.currency)}`}</Plain>}
          >
            {groups.length === 0 ? (
              <InsetRow title={<span className="text-[var(--ph-ink-3)]">Nothing spent since payday</span>} chevron={false} />
            ) : (
              [
                ...shown.map((group) => (
                  <InsetRow
                    key={group.key}
                    icon={<CategoryIcon categoryId={group.categoryId} accounts={accounts} size="row" />}
                    title={group.name}
                    value={<Money minor={group.totalMinor} currency={view.currency} />}
                    valueTone="ink"
                    {...(group.categoryId ? { to: '/transactions' as const, search: { account: group.categoryId, month: sinceUntil } } : { chevron: false })}
                    testId="payday-spent-row"
                  />
                )),
                ...(rest.length > 0 && !more
                  ? [
                      <InsetRow
                        key="more"
                        title={`${rest.length} more`}
                        value={<Money minor={restMinor} currency={view.currency} />}
                        valueTone="ink"
                        onClick={() => setMore(true)}
                        testId="payday-spent-more"
                      />,
                    ]
                  : []),
              ]
            )}
          </InsetGroup>

          <InsetGroup header="Side income since payday" trailing={<Plain>kept apart</Plain>}>
            {view.sideRows.length === 0 ? (
              <InsetRow title={<span className="text-[var(--ph-ink-3)]">No side income since payday</span>} chevron={false} />
            ) : (
              view.sideRows.flatMap(({ row, earnedMinor, added, on }) => {
                const transactionId = row.tx?.id;
                const name = row.categoryName ?? row.description;
                return [
                  <InsetRow
                    key={row.id}
                    icon={<CategoryIcon categoryId={row.categoryId} accounts={accounts} size="row" />}
                    title={name}
                    subtitle={rowLine([dayMonth(on), added ? 'In the pot' : null])}
                    value={<Money minor={earnedMinor} currency={view.currency} />}
                    valueTone="gain"
                    chevron={false}
                    testId="payday-side-row"
                  />,
                  ...(transactionId
                    ? [
                        <InsetRow
                          key={`${row.id}:action`}
                          title={<span className={added ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-tint)]'}>{added ? 'Take out of the pot' : 'Add to the pot'}</span>}
                          label={`${added ? 'Take out of the pot' : 'Add to the pot'}: ${name}, ${formatMinor(earnedMinor, view.currency)}`}
                          chevron={false}
                          disabled={busy || readOnly}
                          onClick={() =>
                            void change(transactionId, on, !added).then((done) => {
                              if (done && !added) setUndo({ transactionId, on, name });
                            })
                          }
                          testId={added ? 'payday-take-out' : 'payday-add'}
                        />,
                      ]
                    : []),
                ];
              })
            )}
          </InsetGroup>

          {view.automatic && (
            <InsetGroup
              header="Pot · automatic"
              trailing={
                <span className={view.automatic.potMinor < 0 ? 'text-[var(--ph-alarm-tone)]' : undefined}>
                  <Plain testId="payday-pot-foot-total">{potFigure(view.automatic.potMinor, view.currency)}</Plain>
                </span>
              }
            >
              {potMadeOfRows(view.automatic, view.currency, false)}
            </InsetGroup>
          )}
        </>
      )}
      {undo && (
        <UndoToast
          text="Added to the pot"
          detail={undo.name}
          testId="payday-undo"
          onUndo={() => {
            const { transactionId, on } = undo;
            setUndo(null);
            void change(transactionId, on, false);
          }}
          onDone={() => setUndo(null)}
        />
      )}
    </div>
  );
}
