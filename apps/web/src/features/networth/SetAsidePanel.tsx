import { formatMinor, monthName } from '@expanses/core';
import type { AccountSetAsideRow } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cx, Money } from '../../ui';
import { Panel } from '../../ui/native';
import { useSetAsideView } from '../goals/queries';
import { toggleReservedFold, useReservedFold } from './reserved-fold';
import { ShareBar, type ShareSegment } from './ShareBar';

/** Each goal's colour in the bar and on its dot, in the order the goals are funded. */
const GOAL_COLOURS = ['bg-cyan-600', 'bg-emerald-600', 'bg-indigo-500', 'bg-slate-400'];
/** Every sinking fund's colour. */
const FUND_COLOUR = 'bg-amber-500';

/** One goal or sinking fund claiming money in the account: one line of the Reserved list. */
export interface ReservedRow {
  key: string;
  name: string;
  /** The grey part after the name: "Goal", or the month a fund is paid ("March"), with "from January" while it waits. */
  grey: string;
  /** What is promised to it from this account (option 1, owner 5 Dec 2026): the lines always add up to Reserved. */
  minor: number;
  /** The account holds less than is promised to it: its figure red. */
  short: boolean;
  /** Its test id: by name, or — two of a kind with the same name — by name and goal id or fund key, so none collide. */
  testId: string;
  /** Its dot's colour: the same as its piece of the bar. */
  className: string;
  /** What a tap opens, as before B1: the goals, a bill's page, or a budget's fund on the Plan. */
  opens: { kind: 'goals' } | { kind: 'bill'; billId: string } | { kind: 'plan' };
}

/**
 * B1's list (owner, 5 Dec 2026): every goal (in funding order) then every sinking fund (soonest first), as the bar shows
 * them. A fund still waiting for its first mark keeps when it starts, shortened to its month.
 */
export function reservedRows(view: AccountSetAsideRow): ReservedRow[] {
  const named = new Map<string, number>();
  for (const name of [...view.goals.map((goal) => `goal|${goal.name}`), ...view.funds.map((fund) => `fund|${fund.name}`)]) named.set(name, (named.get(name) ?? 0) + 1);
  const testId = (kind: 'goal' | 'fund', name: string, id: string) => `${kind}-row-${name}${(named.get(`${kind}|${name}`) ?? 0) > 1 ? `-${id}` : ''}`;
  return [
    ...view.goals.map((goal, index) => ({
      key: `goal-${goal.goalId}`,
      name: goal.name,
      grey: 'Goal',
      minor: goal.promisedMinor,
      testId: testId('goal', goal.name, goal.goalId),
      short: goal.shortMinor > 0,
      className: GOAL_COLOURS[index % GOAL_COLOURS.length]!,
      opens: { kind: 'goals' as const },
    })),
    ...view.funds.map((fund) => ({
      key: `fund-${fund.key}`,
      name: fund.name,
      grey: [fund.dueMonth ? monthName(fund.dueMonth, 'long') : null, fund.startsOn ? `from ${monthName(fund.startsOn.slice(0, 7), 'long')}` : null].filter(Boolean).join(' · '),
      minor: fund.promisedMinor,
      testId: testId('fund', fund.name, fund.key),
      short: fund.shortMinor > 0,
      className: FUND_COLOUR,
      opens: fund.billId ? { kind: 'bill' as const, billId: fund.billId } : { kind: 'plan' as const },
    })),
  ];
}

/** The bar's pieces: goals coloured, funds amber, then what the account is missing red. */
function segmentsOf(view: AccountSetAsideRow): ShareSegment[] {
  return [
    ...view.goals.map((goal, index) => ({ key: goal.goalId, label: goal.name, minor: goal.coveredMinor, className: GOAL_COLOURS[index % GOAL_COLOURS.length]! })),
    ...view.funds.filter((fund) => fund.coveredMinor > 0).map((fund) => ({ key: `fund-${fund.key}`, label: fund.name, minor: fund.coveredMinor, className: FUND_COLOUR })),
    ...(view.shortMinor > 0 ? [{ key: 'short', label: 'Short', minor: view.shortMinor, colour: 'var(--mean-bad)' }] : []),
  ];
}

const LABEL = 'flex items-center gap-[4px] text-footnote leading-[16px] text-[var(--ph-ink-3)]';
const FIGURE = 'block text-[20px] leading-[25px] font-bold';

/**
 * B1 (owner, 5 Dec 2026, mockup 2026-12-05-account-reserved-fold.html, top option): one box for what the account holds
 * for others. Reserved and Free to spend side by side (Free to spend in alarm below nought), the one share bar under them
 * with no key, and — unless folded with a tap on Reserved — each goal and sinking fund on one line: a round dot in its bar
 * colour, its name, a grey " · Goal" or " · <month it is paid>", what is promised to it here (option 1, owner 5 Dec 2026:
 * the lines add up to Reserved). No lines between rows, no bars of
 * their own. What the account is missing shows only as red — the bar's Short part and the short rows' figures — never as
 * "Short by" words (owner, 29 Nov 2026).
 */
export function SetAsideBox({ view, folded, onFold, onOpen }: { view: AccountSetAsideRow; folded: boolean; onFold: () => void; onOpen: (row: ReservedRow) => void }) {
  const { currency } = view;
  const rows = reservedRows(view);
  const Chevron = folded ? ChevronRight : ChevronDown;
  return (
    <Panel testId="set-aside-box">
      <div className="flex items-start justify-between gap-[12px]">
        <button type="button" onClick={onFold} aria-expanded={!folded} aria-label={`Reserved ${formatMinor(view.setAsideMinor, currency)}`} className="ph-focus-inset min-w-0 bg-transparent p-0 text-left" data-testid="set-aside-fold">
          <span className={LABEL}>
            Reserved
            <Chevron size={13} aria-hidden data-direction={folded ? 'right' : 'down'} />
          </span>
          <span className={cx(FIGURE, 'text-[var(--ph-ink)]')} data-testid="set-aside-reserved">
            <Money minor={view.setAsideMinor} currency={currency} />
          </span>
        </button>
        <div className="min-w-0 text-right">
          <span className={cx(LABEL, 'justify-end')}>Free to spend</span>
          <span className={cx(FIGURE, view.freeMinor < 0 ? 'text-[var(--ph-alarm-tone)]' : 'text-[var(--ph-ink)]')} data-testid="set-aside-free">
            <Money minor={view.freeMinor} currency={currency} />
          </span>
        </div>
      </div>
      <div className="mt-[10px]">
        <ShareBar segments={segmentsOf(view)} totalMinor={Math.max(view.balanceMinor, view.setAsideMinor)} />
      </div>
      {!folded && rows.length > 0 && (
        <div className="mt-[6px]" data-testid="set-aside-list">
          {rows.map((row) => (
            <button
              key={row.key}
              type="button"
              onClick={() => onOpen(row)}
              aria-label={`${row.name}, ${row.grey ? `${row.grey}, ` : ''}${formatMinor(row.minor, currency)}${row.short ? ', short' : ''}`}
              className="ph-focus-inset flex w-full items-center gap-[10px] bg-transparent py-[7px] text-left text-subheadline"
              data-testid={row.testId}
            >
              <i className={cx('block h-[9px] w-[9px] shrink-0 rounded-full', row.className)} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[var(--ph-ink)]">
                {row.name}
                {row.grey && <span className="text-footnote text-[var(--ph-ink-3)]">{` · ${row.grey}`}</span>}
              </span>
              <span className={cx('shrink-0', row.short ? 'text-[var(--ph-alarm-tone)]' : 'text-[var(--ph-ink)]')} data-testid="set-aside-figure" data-short={row.short || undefined}>
                <Money minor={row.minor} currency={currency} />
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}

/** The account page's Reserved box. Nothing for an account with nothing promised. */
export function SetAsidePanel({ accountId }: { accountId: string }) {
  const view = useSetAsideView(accountId).data;
  const folded = useReservedFold();
  const navigate = useNavigate();
  // An account whose funds hold nothing at the moment (one just set up, or just paid) still lists them.
  if (!view || (view.state === 'none' && view.funds.length === 0)) return null;
  const open = (row: ReservedRow) => {
    if (row.opens.kind === 'goals') void navigate({ to: '/goals' });
    else if (row.opens.kind === 'bill') void navigate({ to: '/bills/$billId', params: { billId: row.opens.billId } });
    else void navigate({ to: '/budget', search: { tab: 'plan' } });
  };
  return <SetAsideBox view={view} folded={folded.has(accountId)} onFold={() => toggleReservedFold(accountId)} onOpen={open} />;
}
