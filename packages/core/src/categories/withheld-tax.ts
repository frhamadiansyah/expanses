import type { AssetKind } from '../assets/presets';
import type { TradeKind } from '../assets/position';
import { isExchangeResultKey } from '../fx/keys';

/** The category a trade's final tax posts to (`tradePostings`): what the tax report reads as tax withheld. */
export const FINAL_TAX_KEY = 'government_taxes.estimated_tax';

/**
 * A sell's realized gain or loss. Its line is income in the ledger, but a sell's tax is not withheld from it here: sells
 * keep the reading they had until the owner decides (8 Dec 2026), and Cashflow never counts a gain as income.
 */
export const REALIZED_GAINS_KEY = 'income.realized_gains';

/** As much of a ledger line as the rule reads. */
export interface WithheldTaxLine {
  accountKind: string;
  accountSystemKey?: string | null;
  amountMinor: number;
}

/** An income line tax can be withheld from: income, but neither an exchange's gain nor a sell's realized gain. */
export const isTaxedIncomeLine = (line: WithheldTaxLine): boolean =>
  line.accountKind === 'income' && !isExchangeResultKey(line.accountSystemKey) && line.accountSystemKey !== REALIZED_GAINS_KEY;

/**
 * Tax withheld at source (owner, 8 Dec 2026, option A "net" — "because in bank account is also net"): a final-tax line
 * on a transaction that also has an income line (`isTaxedIncomeLine`) — a coupon, a dividend, a deposit's interest. A coupon, a dividend or a deposit's interest posts the bank +net, the
 * income −gross and the tax +tax; the tax never left the bank, so every reader takes it off that income and counts it
 * nowhere else — never spending. The ledger keeps all three lines, so the tax report still reads gross and tax.
 * A final tax paid on its own, with no income beside it, is ordinary spending, as ever; so is a sell's tax, beside its
 * realized gain, until the owner decides how sells read. A reader that leaves the income line out (excluded from the
 * report) leaves its tax out with it.
 */
export function isWithheldTaxLine(line: WithheldTaxLine, sameTransaction: readonly WithheldTaxLine[]): boolean {
  return line.accountKind === 'expense' && line.accountSystemKey === FINAL_TAX_KEY && sameTransaction.some(isTaxedIncomeLine);
}

/** The tax withheld on a transaction (`isWithheldTaxLine`), in its lines' own amounts; 0 when none. */
export function withheldTaxMinor(lines: readonly WithheldTaxLine[]): number {
  return lines.filter((line) => isWithheldTaxLine(line, lines)).reduce((sum, line) => sum + line.amountMinor, 0);
}

/** The word a holding's income goes by: a bond's coupon, a share's dividend, anything else's income. */
export const incomeWordOf = (assetKind: AssetKind | null | undefined): string => (assetKind === 'stock' ? 'Dividend' : assetKind === 'bond' ? 'Coupon' : 'Income');

/**
 * What a trade's row is called in a list (owner, 8 Dec 2026): a coupon or a dividend after its holding ("Coupon · Bond A
 * 2029"), never after the tax withheld beside it; a sell, a move from the holding to the bank, "Sell · Contoh Tbk",
 * never after its gain or its tax. Null for a buy (named as any other move) and a change of units.
 */
export function tradeRowName(trade: { kind: TradeKind; holdingName: string; assetKind: AssetKind | null | undefined }): string | null {
  if (trade.kind === 'income') return `${incomeWordOf(trade.assetKind)} · ${trade.holdingName}`;
  if (trade.kind === 'sell') return `Sell · ${trade.holdingName}`;
  return null;
}
