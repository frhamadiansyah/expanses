import { sql } from 'drizzle-orm';
import ledger from '../migrations/0001_ledger.sql?raw';
import fx from '../migrations/0002_fx.sql?raw';
import points from '../migrations/0003_points.sql?raw';
import incrementRounding from '../migrations/0004_increment_rounding.sql?raw';
import catalog from '../migrations/0005_catalog.sql?raw';
import mccPoints from '../migrations/0006_mcc_points.sql?raw';
import assets from '../migrations/0007_assets.sql?raw';
import goals from '../migrations/0008_goals.sql?raw';
import buyFlow from '../migrations/0009_buy_flow.sql?raw';
import debts from '../migrations/0010_debts.sql?raw';
import loans from '../migrations/0011_loans.sql?raw';
import taxReports from '../migrations/0012_tax_reports.sql?raw';
import coretaxCodes from '../migrations/0013_coretax_codes.sql?raw';
import utangCodes from '../migrations/0014_utang_codes.sql?raw';
import budgetTables from '../migrations/0015_budgets.sql?raw';
import goalContributionTables from '../migrations/0016_goal_contributions.sql?raw';
import goalCalculatorTables from '../migrations/0017_goal_calculators.sql?raw';
import pointEntryTables from '../migrations/0018_point_entries.sql?raw';
import pointEntrySystemSource from '../migrations/0019_point_entry_system_source.sql?raw';
import pointEntryValue from '../migrations/0020_point_entry_value.sql?raw';
import assetReportable from '../migrations/0021_asset_reportable.sql?raw';
import incomeTreatment from '../migrations/0022_income_treatment.sql?raw';
import incomeSources from '../migrations/0023_income_sources.sql?raw';
import fxRateNote from '../migrations/0024_fx_rate_note.sql?raw';
import expenseTemplates from '../migrations/0025_expense_templates.sql?raw';
import eventTables from '../migrations/0026_events.sql?raw';
import categoryRevamp from '../migrations/0027_category_revamp.sql?raw';
import categorySetTables from '../migrations/0028_category_sets.sql?raw';
import eventFinished from '../migrations/0029_event_finished.sql?raw';
import draftTransactionTables from '../migrations/0030_draft_transactions.sql?raw';
import memberLevels from '../migrations/0031_member_levels.sql?raw';
import categoryChoice from '../migrations/0032_category_choice.sql?raw';
import cycleFloor from '../migrations/0033_cycle_floor.sql?raw';
import cardIdentity from '../migrations/0034_card_identity.sql?raw';
import redemptionCaps from '../migrations/0035_redemption_caps.sql?raw';
import transferMinimum from '../migrations/0036_transfer_minimum.sql?raw';
import draftCard from '../migrations/0037_draft_card.sql?raw';
import cardStatements from '../migrations/0038_card_statements.sql?raw';
import jeniusEntryId from '../migrations/0039_jenius_entry_id.sql?raw';
import cycleGates from '../migrations/0040_cycle_gates.sql?raw';
import billSkips from '../migrations/0041_bill_skips.sql?raw';
import books from '../migrations/0042_books.sql?raw';
import categorySystemKeyPerBook from '../migrations/0043_category_system_key_per_book.sql?raw';
import billMonths from '../migrations/0044_bill_months.sql?raw';
import accountTypes from '../migrations/0045_account_types.sql?raw';
import bookIndexes from '../migrations/0046_book_indexes.sql?raw';
import cashEquivalents from '../migrations/0047_cash_equivalents.sql?raw';
import transactionExtras from '../migrations/0048_transaction_extras.sql?raw';
import eventPlanItems from '../migrations/0049_event_plan_items.sql?raw';
import goalDrawTables from '../migrations/0050_goal_draws.sql?raw';
import securitiesTables from '../migrations/0051_securities.sql?raw';
import healthRatios from '../migrations/0053_health_ratios.sql?raw';
import depositAutomation from '../migrations/0054_deposit_automation.sql?raw';
import loanItemsSql from '../migrations/0055_loan_items.sql?raw';
import householdSharing from '../migrations/0056_household_sharing.sql?raw';
import jointNetWorth from '../migrations/0057_joint_net_worth.sql?raw';
import paidFrom from '../migrations/0058_paid_from.sql?raw';
import memberTransferUnposted from '../migrations/0059_member_transfer_unposted.sql?raw';
import categoryColours from '../migrations/0060_category_colours.sql?raw';
import worldGoldPrice from '../migrations/0061_world_gold_price.sql?raw';
import listedSharePrices from '../migrations/0062_listed_share_prices.sql?raw';
import brokerFees from '../migrations/0063_broker_fees.sql?raw';
import billPauses from '../migrations/0064_bill_pauses.sql?raw';
import transactionCapture from '../migrations/0065_transaction_capture.sql?raw';
import statementChecks from '../migrations/0066_statement_checks.sql?raw';
import dayOrder from '../migrations/0067_day_order.sql?raw';
import exactHundredths from '../migrations/0068_exact_hundredths.sql?raw';
import sharedEvents from '../migrations/0069_shared_events.sql?raw';
import budgetShares from '../migrations/0070_budget_shares.sql?raw';
import withdrawalRate from '../migrations/0071_withdrawal_rate.sql?raw';
import purchaseOnlyCard from '../migrations/0072_purchase_only_card.sql?raw';
import sourceOffers from '../migrations/0073_source_offers.sql?raw';
import assetAcquired from '../migrations/0074_asset_acquired.sql?raw';
import tradeBasis from '../migrations/0075_trade_basis.sql?raw';
import fundTemplatesByMoney from '../migrations/0076_fund_templates_by_money.sql?raw';
import setCategoryIcons from '../migrations/0077_set_category_icons.sql?raw';
import eventItemPurchases from '../migrations/0078_event_item_purchases.sql?raw';
import sharedItemPurchases from '../migrations/0079_shared_item_purchases.sql?raw';
import accountNumberLast4 from '../migrations/0080_account_number_last4.sql?raw';
import bondCoupons from '../migrations/0081_bond_coupons.sql?raw';
import eventPlanOff from '../migrations/0082_event_plan_off.sql?raw';
import tradeGoalParts from '../migrations/0083_trade_goal_parts.sql?raw';
import bookTransactionSplits from '../migrations/0084_book_transaction_splits.sql?raw';
import pointProgrammes from '../migrations/0085_point_programmes.sql?raw';
import accountForSpending from '../migrations/0086_account_for_spending.sql?raw';
import accountCardTier from '../migrations/0087_account_card_tier.sql?raw';
import programmeTier from '../migrations/0088_programme_tier.sql?raw';
import electronicMoney from '../migrations/0089_electronic_money.sql?raw';
import splitPartExcluded from '../migrations/0090_split_part_excluded.sql?raw';
import goalCurrency from '../migrations/0091_goal_currency.sql?raw';
import assetSales from '../migrations/0092_asset_sales.sql?raw';
import cardFeeDate from '../migrations/0093_card_fee_date.sql?raw';
import sharedTransfers from '../migrations/0094_shared_transfers.sql?raw';
import eventRefunds from '../migrations/0095_event_refunds.sql?raw';
import splitLineExcluded from '../migrations/0096_split_line_excluded.sql?raw';
import jointAccounts from '../migrations/0097_joint_accounts.sql?raw';
import billCurrency from '../migrations/0098_bill_currency.sql?raw';
import billRepeat from '../migrations/0099_bill_repeat.sql?raw';
import memberTransferAccounts from '../migrations/0100_member_transfer_accounts.sql?raw';
import sinkingFunds from '../migrations/0101_sinking_funds.sql?raw';
import billRepeatEvery from '../migrations/0102_bill_repeat_every.sql?raw';
import cardFeeWaivers from '../migrations/0106_card_fee_waivers.sql?raw';
import sinkingFundEntries from '../migrations/0103_sinking_fund_entries.sql?raw';
import eventCurrency from '../migrations/0104_event_currency.sql?raw';
import programmeValuePerPoint from '../migrations/0105_programme_value_per_point.sql?raw';
import accountCountedFrom from '../migrations/0107_account_counted_from.sql?raw';
import cardTermsDaysOptional from '../migrations/0108_card_terms_days_optional.sql?raw';
import sharedGoals from '../migrations/0109_shared_goals.sql?raw';
import ringColours from '../migrations/0110_ring_colours.sql?raw';
import goalDues from '../migrations/0111_goal_dues.sql?raw';
import draftEvent from '../migrations/0112_draft_event.sql?raw';
import feeWaiverYear from '../migrations/0113_fee_waiver_year.sql?raw';
import tripTransfers from '../migrations/0114_trip_transfers.sql?raw';
import feeWaiverLifetime from '../migrations/0115_fee_waiver_lifetime.sql?raw';
import tripSplitCosts from '../migrations/0116_trip_split_costs.sql?raw';
import incomeCategoryNames from '../migrations/0117_income_category_names.sql?raw';
import monthStartsOn from '../migrations/0118_month_starts_on.sql?raw';
import categoryNeedDebtsSavings from '../migrations/0119_category_need_debts_savings.sql?raw';
import instalmentCountMode from '../migrations/0120_instalment_count_mode.sql?raw';
import purchaseSpreads from '../migrations/0121_purchase_spreads.sql?raw';
import instalmentCategory from '../migrations/0122_instalment_category.sql?raw';
import planSpreads from '../migrations/0123_plan_spreads.sql?raw';
import planPaidSoFar from '../migrations/0124_plan_paid_so_far.sql?raw';
import exchangeFeeOnly from '../migrations/0125_exchange_fee_only.sql?raw';
import selfSync from '../migrations/0126_self_sync.sql?raw';
import billPaymentsSeveral from '../migrations/0127_bill_payments_several.sql?raw';
import billRepeatWeeks from '../migrations/0128_bill_repeat_weeks.sql?raw';
import budgetRepeat from '../migrations/0129_budget_repeat.sql?raw';
import cardPartPayments from '../migrations/0130_card_part_payments.sql?raw';
import fundInstitutionLinks from '../migrations/0131_fund_institution_links.sql?raw';
import transportCategoryNames from '../migrations/0132_transport_category_names.sql?raw';
import sentenceCaseCategoryNames from '../migrations/0133_sentence_case_category_names.sql?raw';
import foodBeverageName from '../migrations/0134_food_beverage_name.sql?raw';
import billWeekStops from '../migrations/0135_bill_week_stops.sql?raw';
import untilPayday from '../migrations/0136_until_payday.sql?raw';
import paydayPotSource from '../migrations/0137_payday_pot_source.sql?raw';
import budgetAmounts from '../migrations/0138_budget_amounts.sql?raw';
import coursesLessonsName from '../migrations/0139_courses_lessons_name.sql?raw';
import budgetFunds from '../migrations/0140_budget_funds.sql?raw';
import sinkingFundArchive from '../migrations/0141_sinking_fund_archive.sql?raw';
import goalMonthlyKeptIn from '../migrations/0142_goal_monthly_kept_in.sql?raw';
import categoryCounts from '../migrations/0143_category_counts.sql?raw';
import incomeNames from '../migrations/0144_income_names.sql?raw';
import workspacePutAway from '../migrations/0145_workspace_put_away.sql?raw';
import instalmentWorkspace from '../migrations/0147_instalment_workspace.sql?raw';
import yearlyBudget from '../migrations/0148_yearly_budget.sql?raw';
import budgetFundMoves from '../migrations/0149_budget_fund_moves.sql?raw';
import sharedBillFunds from '../migrations/0150_shared_bill_funds.sql?raw';
import setAsideLinks from '../migrations/0151_set_aside_links.sql?raw';
import cardPaymentParts from '../migrations/0152_card_payment_parts.sql?raw';
import bondFirstCoupon from '../migrations/0153_bond_first_coupon.sql?raw';
import type { Database } from './database';
import { dropSelfTriggers, installSelfCapture, selfCaptureOn } from './self/triggers';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'ledger', sql: ledger },
  { version: 2, name: 'fx', sql: fx },
  { version: 3, name: 'points', sql: points },
  { version: 4, name: 'increment_rounding', sql: incrementRounding },
  { version: 5, name: 'catalog', sql: catalog },
  { version: 6, name: 'mcc_points', sql: mccPoints },
  { version: 7, name: 'assets', sql: assets },
  { version: 8, name: 'goals', sql: goals },
  { version: 9, name: 'buy_flow', sql: buyFlow },
  { version: 10, name: 'debts', sql: debts },
  { version: 11, name: 'loans', sql: loans },
  { version: 12, name: 'tax_reports', sql: taxReports },
  { version: 13, name: 'coretax_codes', sql: coretaxCodes },
  { version: 14, name: 'utang_codes', sql: utangCodes },
  { version: 15, name: 'budgets', sql: budgetTables },
  { version: 16, name: 'goal_contributions', sql: goalContributionTables },
  { version: 17, name: 'goal_calculators', sql: goalCalculatorTables },
  { version: 18, name: 'point_entries', sql: pointEntryTables },
  { version: 19, name: 'point_entry_system_source', sql: pointEntrySystemSource },
  { version: 20, name: 'point_entry_value', sql: pointEntryValue },
  { version: 21, name: 'asset_reportable', sql: assetReportable },
  { version: 22, name: 'income_treatment', sql: incomeTreatment },
  { version: 23, name: 'income_sources', sql: incomeSources },
  { version: 24, name: 'fx_rate_note', sql: fxRateNote },
  { version: 25, name: 'expense_templates', sql: expenseTemplates },
  { version: 26, name: 'events', sql: eventTables },
  { version: 27, name: 'category_revamp', sql: categoryRevamp },
  { version: 28, name: 'category_sets', sql: categorySetTables },
  { version: 29, name: 'event_finished', sql: eventFinished },
  { version: 30, name: 'draft_transactions', sql: draftTransactionTables },
  { version: 31, name: 'member_levels', sql: memberLevels },
  { version: 32, name: 'category_choice', sql: categoryChoice },
  { version: 33, name: 'cycle_floor', sql: cycleFloor },
  { version: 34, name: 'card_identity', sql: cardIdentity },
  { version: 35, name: 'redemption_caps', sql: redemptionCaps },
  { version: 36, name: 'transfer_minimum', sql: transferMinimum },
  { version: 37, name: 'draft_card', sql: draftCard },
  { version: 38, name: 'card_statements', sql: cardStatements },
  { version: 39, name: 'jenius_entry_id', sql: jeniusEntryId },
  { version: 40, name: 'cycle_gates', sql: cycleGates },
  { version: 41, name: 'bill_skips', sql: billSkips },
  { version: 42, name: 'books', sql: books },
  { version: 43, name: 'category_system_key_per_book', sql: categorySystemKeyPerBook },
  { version: 44, name: 'bill_months', sql: billMonths },
  { version: 45, name: 'account_types', sql: accountTypes },
  { version: 46, name: 'book_indexes', sql: bookIndexes },
  { version: 47, name: 'cash_equivalents', sql: cashEquivalents },
  { version: 48, name: 'transaction_extras', sql: transactionExtras },
  { version: 49, name: 'event_plan_items', sql: eventPlanItems },
  { version: 50, name: 'goal_draws', sql: goalDrawTables },
  { version: 51, name: 'securities', sql: securitiesTables },
  { version: 53, name: 'health_ratios', sql: healthRatios },
  { version: 54, name: 'deposit_automation', sql: depositAutomation },
  { version: 55, name: 'loan_items', sql: loanItemsSql },
  { version: 56, name: 'household_sharing', sql: householdSharing },
  { version: 57, name: 'joint_net_worth', sql: jointNetWorth },
  { version: 58, name: 'paid_from', sql: paidFrom },
  { version: 59, name: 'member_transfer_unposted', sql: memberTransferUnposted },
  { version: 60, name: 'category_colours', sql: categoryColours },
  { version: 61, name: 'world_gold_price', sql: worldGoldPrice },
  { version: 62, name: 'listed_share_prices', sql: listedSharePrices },
  { version: 63, name: 'broker_fees', sql: brokerFees },
  { version: 64, name: 'bill_pauses', sql: billPauses },
  { version: 65, name: 'transaction_capture', sql: transactionCapture },
  { version: 66, name: 'statement_checks', sql: statementChecks },
  { version: 67, name: 'day_order', sql: dayOrder },
  { version: 68, name: 'exact_hundredths', sql: exactHundredths },
  { version: 69, name: 'shared_events', sql: sharedEvents },
  { version: 70, name: 'budget_shares', sql: budgetShares },
  { version: 71, name: 'withdrawal_rate', sql: withdrawalRate },
  { version: 72, name: 'purchase_only_card', sql: purchaseOnlyCard },
  { version: 73, name: 'source_offers', sql: sourceOffers },
  { version: 74, name: 'asset_acquired', sql: assetAcquired },
  { version: 75, name: 'trade_basis', sql: tradeBasis },
  { version: 76, name: 'fund_templates_by_money', sql: fundTemplatesByMoney },
  { version: 77, name: 'set_category_icons', sql: setCategoryIcons },
  { version: 78, name: 'event_item_purchases', sql: eventItemPurchases },
  { version: 79, name: 'shared_item_purchases', sql: sharedItemPurchases },
  { version: 80, name: 'account_number_last4', sql: accountNumberLast4 },
  { version: 81, name: 'bond_coupons', sql: bondCoupons },
  { version: 82, name: 'event_plan_off', sql: eventPlanOff },
  { version: 83, name: 'trade_goal_parts', sql: tradeGoalParts },
  { version: 84, name: 'book_transaction_splits', sql: bookTransactionSplits },
  { version: 85, name: 'point_programmes', sql: pointProgrammes },
  { version: 86, name: 'account_for_spending', sql: accountForSpending },
  { version: 87, name: 'account_card_tier', sql: accountCardTier },
  { version: 88, name: 'programme_tier', sql: programmeTier },
  { version: 89, name: 'electronic_money', sql: electronicMoney },
  { version: 90, name: 'split_part_excluded', sql: splitPartExcluded },
  { version: 91, name: 'goal_currency', sql: goalCurrency },
  { version: 92, name: 'asset_sales', sql: assetSales },
  { version: 93, name: 'card_fee_date', sql: cardFeeDate },
  { version: 94, name: 'shared_transfers', sql: sharedTransfers },
  { version: 95, name: 'event_refunds', sql: eventRefunds },
  { version: 96, name: 'split_line_excluded', sql: splitLineExcluded },
  { version: 97, name: 'joint_accounts', sql: jointAccounts },
  { version: 98, name: 'bill_currency', sql: billCurrency },
  { version: 99, name: 'bill_repeat', sql: billRepeat },
  { version: 100, name: 'member_transfer_accounts', sql: memberTransferAccounts },
  { version: 101, name: 'sinking_funds', sql: sinkingFunds },
  { version: 102, name: 'bill_repeat_every', sql: billRepeatEvery },
  { version: 103, name: 'sinking_fund_entries', sql: sinkingFundEntries },
  { version: 104, name: 'event_currency', sql: eventCurrency },
  { version: 105, name: 'programme_value_per_point', sql: programmeValuePerPoint },
  { version: 106, name: 'card_fee_waivers', sql: cardFeeWaivers },
  { version: 107, name: 'account_counted_from', sql: accountCountedFrom },
  { version: 108, name: 'card_terms_days_optional', sql: cardTermsDaysOptional },
  { version: 109, name: 'shared_goals', sql: sharedGoals },
  { version: 110, name: 'ring_colours', sql: ringColours },
  { version: 111, name: 'goal_dues', sql: goalDues },
  { version: 112, name: 'draft_event', sql: draftEvent },
  { version: 113, name: 'fee_waiver_year', sql: feeWaiverYear },
  { version: 114, name: 'trip_transfers', sql: tripTransfers },
  { version: 115, name: 'fee_waiver_lifetime', sql: feeWaiverLifetime },
  { version: 116, name: 'trip_split_costs', sql: tripSplitCosts },
  { version: 117, name: 'income_category_names', sql: incomeCategoryNames },
  { version: 118, name: 'month_starts_on', sql: monthStartsOn },
  { version: 119, name: 'category_need_debts_savings', sql: categoryNeedDebtsSavings },
  { version: 120, name: 'instalment_count_mode', sql: instalmentCountMode },
  { version: 121, name: 'purchase_spreads', sql: purchaseSpreads },
  { version: 122, name: 'instalment_category', sql: instalmentCategory },
  { version: 123, name: 'plan_spreads', sql: planSpreads },
  { version: 124, name: 'plan_paid_so_far', sql: planPaidSoFar },
  { version: 125, name: 'exchange_fee_only', sql: exchangeFeeOnly },
  { version: 126, name: 'self_sync', sql: selfSync },
  { version: 127, name: 'bill_payments_several', sql: billPaymentsSeveral },
  { version: 128, name: 'bill_repeat_weeks', sql: billRepeatWeeks },
  { version: 129, name: 'budget_repeat', sql: budgetRepeat },
  { version: 130, name: 'card_part_payments', sql: cardPartPayments },
  { version: 131, name: 'fund_institution_links', sql: fundInstitutionLinks },
  { version: 132, name: 'transport_category_names', sql: transportCategoryNames },
  { version: 133, name: 'sentence_case_category_names', sql: sentenceCaseCategoryNames },
  { version: 134, name: 'food_beverage_name', sql: foodBeverageName },
  { version: 135, name: 'bill_week_stops', sql: billWeekStops },
  { version: 136, name: 'until_payday', sql: untilPayday },
  { version: 137, name: 'payday_pot_source', sql: paydayPotSource },
  { version: 138, name: 'budget_amounts', sql: budgetAmounts },
  { version: 139, name: 'courses_lessons_name', sql: coursesLessonsName },
  { version: 140, name: 'budget_funds', sql: budgetFunds },
  { version: 141, name: 'sinking_fund_archive', sql: sinkingFundArchive },
  { version: 142, name: 'goal_monthly_kept_in', sql: goalMonthlyKeptIn },
  { version: 143, name: 'category_counts', sql: categoryCounts },
  { version: 144, name: 'income_names', sql: incomeNames },
  { version: 145, name: 'workspace_put_away', sql: workspacePutAway },
  // 0146 is a gap: the Yearly budget moved to 0148 (0147 shipped first, in builds that say 0.5.18).
  { version: 147, name: 'instalment_workspace', sql: instalmentWorkspace },
  { version: 148, name: 'yearly_budget', sql: yearlyBudget },
  { version: 149, name: 'budget_fund_moves', sql: budgetFundMoves },
  { version: 150, name: 'shared_bill_funds', sql: sharedBillFunds },
  { version: 151, name: 'set_aside_links', sql: setAsideLinks },
  { version: 152, name: 'card_payment_parts', sql: cardPaymentParts },
  { version: 153, name: 'bond_first_coupon', sql: bondFirstCoupon },
];

/** The highest version this build of the app knows how to produce. */
export const LATEST_VERSION: number = Math.max(...MIGRATIONS.map((m) => m.version));

/** Versions already recorded in the file. Empty for a database that has never been migrated. */
async function recordedVersions(database: Database): Promise<number[]> {
  const tables = await database.db.values<[string]>(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'`,
  );
  if (!tables.length) return [];
  const rows = await database.db.values<[number]>(sql`SELECT version FROM schema_migrations ORDER BY version`);
  return rows.map((r) => Number(r[0]));
}

/** The highest version recorded in the file, or 0. Read before anything runs, so a newer file is never touched. */
export async function databaseVersion(database: Database): Promise<number> {
  const versions = await recordedVersions(database);
  return versions.length ? versions[versions.length - 1]! : 0;
}

/** Versions the file records that this build does not know. Non-empty means: do not run, do not write. */
export async function futureVersions(database: Database, migrations: Migration[] = MIGRATIONS): Promise<number[]> {
  const latest = Math.max(...migrations.map((m) => m.version));
  return (await recordedVersions(database)).filter((version) => version > latest);
}

/** What this build would apply next, in order. Used to decide whether a snapshot is needed. */
export async function pendingMigrations(database: Database, migrations: Migration[] = MIGRATIONS): Promise<Migration[]> {
  const done = new Set(await recordedVersions(database));
  return [...migrations].sort((a, b) => a.version - b.version).filter((m) => !done.has(m.version));
}

export interface MigrateOptions {
  /**
   * Called before each migration with (finished so far, total, the name about to run, its version), and
   * once at the end. The version is reported by the migration itself rather than left to be looked up by
   * the count: the list this walks is recomputed here — a version recorded under another name is dropped
   * and put back into it — so a caller that indexed its own list with `done` would name the wrong one,
   * and a caller that blocks a failed update would block a migration that never ran.
   */
  onProgress?: (done: number, total: number, name: string, version: number) => void;
}

/** Applies pending migrations in order, each atomically. Returns applied versions. */
export async function migrate(
  database: Database,
  migrations: Migration[] = MIGRATIONS,
  options: MigrateOptions = {},
): Promise<number[]> {
  await database.execScript(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)',
  );
  const rows = await database.db.values<[number, string]>(sql`SELECT version, name FROM schema_migrations`);
  const recorded = new Map(rows.map((r) => [Number(r[0]), String(r[1])]));
  const expected = new Map(migrations.map((m) => [m.version, m.name]));

  /*
   * A version recorded under a different name came from a migration that no longer exists, because a
   * branch renumbered one. Matching on the number alone would skip this build's migration for ever,
   * and the divergence surfaces much later as an opaque failed query against a missing column. The
   * row is dropped so the real migration runs; if its change is somehow already present the attempt
   * fails loudly and rolls back, which is the outcome worth having.
   *
   * The row is dropped *inside* that migration's own `BEGIN IMMEDIATE … COMMIT`, not by a DELETE of its
   * own ahead of it. Run separately, an app killed between the two left the record gone and the migration
   * not run — and a failure rolled back only the migration, so the old row was lost either way. In the
   * same script, the drop, the change and the new record land together or not at all. Only versions this
   * build is about to run are touched, which is every one found here: each is taken out of `recorded` and
   * so lands in `todo` below.
   */
  const renamed = new Set<number>();
  for (const [version, name] of recorded) {
    if (!expected.has(version) || expected.get(version) === name) continue;
    renamed.add(version);
    recorded.delete(version);
  }

  /*
   * A migration a branch moved to another number after a database had already run it (the Yearly budget ran as 0146 on
   * dev copies, the simulator and a local Mac, then became 0148 once 0147 shipped first): recorded under a number this
   * build has no migration for, with the name of one it has under another number not recorded yet. Its change is already
   * in the file, so it is not run again (its ALTER TABLE would fail on the columns it added); its record moves to the new
   * number, in one transaction, and nothing else changes.
   */
  const byName = new Map(migrations.map((m) => [m.name, m]));
  for (const [version, name] of [...recorded]) {
    const moved = byName.get(name);
    if (expected.has(version) || !moved || moved.version === version || recorded.has(moved.version)) continue;
    await database.execScript(`BEGIN IMMEDIATE;\nUPDATE schema_migrations SET version = ${moved.version} WHERE version = ${version} AND name = '${name}';\nCOMMIT;`);
    recorded.delete(version);
    recorded.set(moved.version, name);
  }

  const done = new Set(recorded.keys());
  const todo = [...migrations].sort((a, b) => a.version - b.version).filter((m) => !done.has(m.version));
  const applied: number[] = [];
  // Link my devices (§3.2): a migration is run by every device on its own rows, so nothing it writes is captured, and a
  // column a capture trigger names could not be dropped. The triggers go first and are made again, from the new
  // schema, once every migration has run.
  const capturing = todo.length > 0 && (await selfCaptureOn(database));
  if (capturing) await dropSelfTriggers(database);
  try {
    for (const m of todo) {
      options.onProgress?.(applied.length, todo.length, m.name, m.version);
      const drop = renamed.has(m.version) ? `DELETE FROM schema_migrations WHERE version = ${m.version};\n` : '';
      const script = `BEGIN IMMEDIATE;\n${drop}${m.sql}\nINSERT INTO schema_migrations (version, name, applied_at) VALUES (${m.version}, '${m.name}', '${new Date().toISOString()}');\nCOMMIT;`;
      try {
        await database.execScript(script);
      } catch (error) {
        await database.execScript('ROLLBACK').catch(() => undefined);
        throw error;
      }
      applied.push(m.version);
    }
  } finally {
    // Back on even when a migration failed and rolled back: the app may still open on the schema it had.
    if (capturing) await installSelfCapture(database);
  }
  // A last call with the finished count, so a watching screen can show the run complete rather than stopping a step short.
  if (todo.length) options.onProgress?.(todo.length, todo.length, todo[todo.length - 1]!.name, todo[todo.length - 1]!.version);
  return applied;
}
