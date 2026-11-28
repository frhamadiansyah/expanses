import type { PaydayPotRead } from '@expanses/db';
import { InsetRow } from '../../ui/native';
import { bareFigure } from '../networth/debt-rows';
import { FIXED_BUDGET_LABEL, GOALS_ROW_LABEL } from '../budget/plan-names';

/** "18.000.000", or "− 600.000" below nothing; a part taken off reads "− 2.100.000" (nothing taken off, "0"). */
export const potFigure = (minor: number, currency: string, takenOff = false) =>
  (takenOff && minor > 0) || minor < 0 ? `− ${bareFigure(Math.abs(minor), currency)}` : bareFigure(minor, currency);

/** Where each part's figure comes from: the Budget page's Plan tab. */
const PLAN_TAB = { to: '/budget' as const, search: { tab: 'plan' as const } };

/**
 * What an Automatic pot is made of (owner, 26 Nov 2026, mockup section 5; names 28 Nov 2026): Take-home, then Debt
 * payments, the goals and Fixed budget — the bills due this pay period — taken off it, each opening the Plan tab. `total` adds the Pot row in bold at the foot (the settings); the
 * page's foot shows the total as its group's figure instead.
 */
export function potMadeOfRows(pot: PaydayPotRead, currency: string, total: boolean) {
  const part = (key: string, title: string, minor: number, subtitle?: string) => (
    <InsetRow key={key} title={title} plain subtitle={subtitle} value={potFigure(minor, currency, key !== 'take-home')} valueTone="ink" {...PLAN_TAB} testId={`payday-pot-${key}`} />
  );
  return [
    part('take-home', 'Take-home', pot.takeHomeMinor, pot.takeHomeFromLastPeriod ? "From last pay period's income" : undefined),
    part('debt', 'Debt payments', pot.debtMinor),
    part('goals', GOALS_ROW_LABEL, pot.goalsMinor),
    part('bills', FIXED_BUDGET_LABEL, pot.billsMinor),
    ...(total
      ? [
          <InsetRow
            key="total"
            title={<b className="font-semibold">Pot</b>}
            value={<b className="font-semibold">{potFigure(pot.potMinor, currency)}</b>}
            valueTone={pot.potMinor < 0 ? 'alarm' : 'ink'}
            chevron={false}
            testId="payday-pot-total"
          />,
        ]
      : []),
  ];
}
