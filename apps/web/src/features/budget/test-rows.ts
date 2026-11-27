import { amountOfLegacy, amountsAverageMinor } from '@expanses/core';
import type { BudgetRow } from '@expanses/db';

/**
 * A stored budget for a unit test, given as it was before amounts (0138): its one amount is worked out from its unit,
 * figure and share, exactly as listBudgets reads such a budget. `amounts` and `averageMinor` may be given instead.
 */
export function withAmounts(
  row: Omit<BudgetRow, 'amounts' | 'averageMinor' | 'setAsideMinor' | 'fundPaidMinor'> & Partial<Pick<BudgetRow, 'amounts' | 'averageMinor' | 'setAsideMinor' | 'fundPaidMinor'>>,
): BudgetRow {
  const unit = row.frequency === 'monthly' || row.share ? null : { frequency: row.frequency, amountAsSetMinor: row.amountAsSetMinor, everyWeeks: row.everyWeeks && row.everyWeeks > 1 ? row.everyWeeks : null, startsOn: row.startsOn };
  const one = amountOfLegacy({ amountMinor: row.share ? row.planMinor : row.amountAsSetMinor, unit, share: row.share });
  const amounts = row.amounts ?? [{ ...one, id: row.id, copiedFromTemplateId: null, monthMinor: row.planMinor, fund: null, fundPins: {}, fundRead: null }];
  return { ...row, amounts, averageMinor: row.averageMinor ?? amountsAverageMinor(amounts), setAsideMinor: row.setAsideMinor ?? 0, fundPaidMinor: row.fundPaidMinor ?? 0 };
}
