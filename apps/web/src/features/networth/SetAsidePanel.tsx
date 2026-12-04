import { useNavigate } from '@tanstack/react-router';
import { Money } from '../../ui';
import { InsetGroup, InsetRow, Panel } from '../../ui/native';
import { FundBar, FundProgressRow } from '../funds/FundRows';
import { fundProgressWords, fundStartsWords } from '../funds/fund-words';
import { useSetAsideView } from '../goals/queries';
import { ShareBar, ShareLegend } from './ShareBar';

/** A goal's colour, as on its own page. */
const GOAL_COLOUR = 'var(--chart-goal)';
const GOAL_COLOURS = ['bg-cyan-600', 'bg-emerald-600', 'bg-indigo-500', 'bg-slate-400'];

/**
 * B3: in the account, set aside, free to spend, and which goals and sinking funds claim it. Nothing for an account with
 * nothing promised. No words outside the boxes (owner, 27 Nov 2026): money the account is missing shows only as red — the
 * share bar's Short part and each fund's bar.
 */
export function SetAsidePanel({ accountId }: { accountId: string }) {
  const view = useSetAsideView(accountId).data;
  const navigate = useNavigate();
  // An account whose funds hold nothing at the moment (one just set up, or just paid) still lists them.
  if (!view || (view.state === 'none' && view.funds.length === 0)) return null;
  const { currency } = view;
  const segments = [
    ...view.goals.map((goal, index) => ({ key: goal.goalId, label: goal.name, minor: goal.coveredMinor, className: GOAL_COLOURS[index % GOAL_COLOURS.length]! })),
    ...view.funds.filter((fund) => fund.coveredMinor > 0).map((fund) => ({ key: `fund-${fund.key}`, label: fund.name, minor: fund.coveredMinor, className: 'bg-amber-500' })),
    ...(view.shortMinor > 0 ? [{ key: 'short', label: 'Short', minor: view.shortMinor, colour: 'var(--mean-bad)' }] : []),
  ];
  const total = Math.max(view.balanceMinor, view.setAsideMinor);
  return (
    <>
      <InsetGroup>
        <InsetRow title="Reserved" value={<Money minor={view.setAsideMinor} currency={currency} />} valueTone="ink" chevron={false} testId="set-aside-reserved" />
        <InsetRow title="Free to spend" value={<Money minor={view.freeMinor} currency={currency} />} valueTone={view.freeMinor < 0 ? 'alarm' : 'ink'} chevron={false} />
      </InsetGroup>
      <Panel className="space-y-2">
        <ShareBar segments={segments} totalMinor={total} />
        <ShareLegend segments={[...segments, ...(view.freeMinor > 0 ? [{ key: 'free', label: 'Free', minor: view.freeMinor, className: 'bg-slate-100' }] : [])]} totalMinor={total} />
      </Panel>
      {view.goals.length > 0 && (
        <InsetGroup header="Promised to">
          {view.goals.map((goal) => (
            <InsetRow
              key={goal.goalId}
              to="/goals"
              title={goal.name}
              // Owner, 29 Nov 2026 (2b): what is missing red in a bar, never "Short by" words.
              subtitle={
                goal.shortMinor > 0 ? (
                  <span className="block" data-testid="promised-short">
                    <FundBar coveredMinor={goal.coveredMinor} shortMinor={goal.shortMinor} targetMinor={goal.promisedMinor} colour={GOAL_COLOUR} />
                    <span className="tabular mt-[3px] block text-footnote leading-[16px] text-[var(--ph-ink-3)]">
                      {fundProgressWords(goal.coveredMinor, goal.promisedMinor, null, currency)}
                    </span>
                  </span>
                ) : (
                  'Covered'
                )
              }
              value={<Money minor={goal.promisedMinor} currency={currency} />}
              valueTone="ink"
            />
          ))}
        </InsetGroup>
      )}
      {/* Budgets' and bills' funds in one list (owner, 27 Nov 2026, mockup "Sinking funds"): each its bar — green what
          it holds, red what the account is missing — and "X of Y · paid in Month". */}
      {view.funds.length > 0 && (
        <InsetGroup header="Sinking funds">
          {view.funds.map((fund) => (
            <FundProgressRow
              key={fund.key}
              title={fund.name}
              // A budget's fund with nothing reserved yet says when it starts, with no empty bar (option 1, owner 3 Dec 2026).
              words={
                fund.startsOn && fund.dueMonth
                  ? fundStartsWords(fund.startsOn, fund.monthlyMinor ?? 0, fund.dueMonth, currency)
                  : fundProgressWords(fund.promisedMinor, fund.targetMinor, fund.dueMonth, currency)
              }
              bar={!(fund.startsOn && fund.dueMonth)}
              coveredMinor={fund.coveredMinor}
              shortMinor={fund.shortMinor}
              targetMinor={fund.targetMinor}
              testId={`fund-row-${fund.name}`}
              onClick={() =>
                fund.billId ? void navigate({ to: '/bills/$billId', params: { billId: fund.billId } }) : void navigate({ to: '/budget', search: { tab: 'plan' } })
              }
            />
          ))}
        </InsetGroup>
      )}
    </>
  );
}
