import { parsePeriod } from '@expanses/core';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { AddPocketPage } from '../features/accounts/AddPocketPage';
import { MovePage } from '../features/accounts/MovePage';
import { AccountPage } from '../features/accounts/AccountPage';
import { BackupRoute } from '../features/backup/BackupPage';
import { ICloudRestorePage } from '../features/backup/icloud/ICloudRestorePage';
import { CoverPage } from '../features/events/CoverPage';
import { EventDetailPage } from '../features/events/EventDetailPage';
import { EventsPage } from '../features/events/EventsPage';
import { EditItemRoute, NewItemRoute } from '../features/events/ItemFormPage';
import { ItemPage } from '../features/events/ItemPage';
import { PickPurchasePage } from '../features/events/PickPurchasePage';
import { EditSharedCostRoute, NewSharedCostRoute, SharedCostLinkPage, SharedCostPage } from '../features/events/SharedCostPages';
import { EventCategoriesPage } from '../features/events/EventCategoriesPage';
import { PeoplePage } from '../features/events/PeoplePage';
import { EventSettingsPage } from '../features/events/EventSettingsPage';
import { SharedEventSettingsPage } from '../features/events/SharedEventSettingsPage';
import { PlanPage } from '../features/events/PlanPage';
import { BudgetPage } from '../features/budget/BudgetPage';
import { budgetSearch } from '../features/budget/budget-search';
import { EditBudgetsPage } from '../features/budget/EditBudgetsPage';
import { CalculatorsPage } from '../features/calculators/CalculatorsPage';
import { ToolsPage } from '../features/tools/ToolsPage';
import { EducationFundPage } from '../features/calculators/EducationFundPage';
import { EmergencyFundPage } from '../features/calculators/EmergencyFundPage';
import { LifeCoverPage } from '../features/calculators/LifeCoverPage';
import { LoanCalculatorPage, loanSearch } from '../features/calculators/LoanCalculatorPage';
import { RetirementFundPage } from '../features/calculators/RetirementFundPage';
import { WidgetSettingsPage } from '../features/account/WidgetSettingsPage';
import { CaptureSettingsPage } from '../features/capture/CaptureSettingsPage';
import { EmoneyReaderPage } from '../features/capture/emoney/EmoneyReaderPage';
import { SourcePage } from '../features/capture/SourcePage';
import { WayPage } from '../features/capture/WayPage';
import { ImportPage } from '../features/import/ImportPage';
import { ReviewPage } from '../features/review/ReviewPage';
import { billFromSearch, type BillFromSearch, fromSearch, reviewSearch, trackOrigin } from './from-search';
import { CardDetailPage } from '../features/cards/CardDetailPage';
import { CardPointsCheckPage, CardPointsPage, CardPurchasesPage } from '../features/cards/CardPointsPage';
import { EarnRulesPage, SpendBonusesPage } from '../features/cards/CardRulesPages';
import { FeeWaiverPage, SpendBonusListPage, SpendBonusPage } from '../features/cards/SpendBonusPages';
import { FeeYearPage } from '../features/cards/FeeYearGroups';
import { CardInstalmentsPage } from '../features/cards/CardInstalmentsPage';
import { CardInstalmentPlanPage } from '../features/cards/CardInstalmentPlanPage';
import { CardProductPage, CardSettingsPage } from '../features/cards/CardSettingsPage';
import { CardByHandPage, CardCatalogPreviewPage } from '../features/cards/CardProductPages';
import { CardStatementPage } from '../features/cards/CardStatementPage';
import { JointItemPage } from '../features/wallet/JointItemPage';
import { WalletPage } from '../features/wallet/WalletPage';
import { UntilPaydayPage } from '../features/wallet/UntilPaydayPage';
import { OldCardPurchasesPage } from '../features/wallet/OldCardPurchases';
import { UntilPaydaySettingsPage } from '../features/wallet/UntilPaydaySettingsPage';
import { ProgrammePage } from '../features/cards/ProgrammePage';
import { ProgrammeCardPage } from '../features/cards/ProgrammeCardPage';
import { ProgrammeExpiryPage } from '../features/cards/ProgrammeExpiryPage';
import { PointsPage } from '../features/cards/PointsPage';
import { RecommendPage } from '../features/cards/RecommendPage';
import { CheckStatementPage, checkSearch } from '../features/statement-check/CheckStatementPage';
import { ListCheckPage, listSearch } from '../features/statement-check/ListCheckPage';
import { PickCardPage, sharedStatementSearch } from '../features/statement-check/PickCardPage';
import { CategoriesPage } from '../features/categories/CategoriesPage';
import { CategoryPage } from '../features/categories/CategoryPage';
import { ColoursPage } from '../features/categories/ColoursPage';
import { SetsPage } from '../features/categories/SetsPage';
import { KitPage } from '../features/design/KitPage';
import { MerchantsPage } from '../features/merchants/MerchantsPage';
import { AddAccountPage, AddMoneyAccountPage } from '../features/ownables/AddAccountPage';
import { IncomePage } from '../features/investments/IncomePage';
import { AllTradesPage } from '../features/investments/AllTradesPage';
import { AddAssetPage } from '../features/ownables/AddAssetPage';
import { addAssetSearch } from '../features/ownables/add-asset-search';
import { AddCardPage, AddDebtPage } from '../features/ownables/AddDebtPage';
import { AssetDetailPage } from '../features/networth/AssetDetailPage';
import { ShareListPage, ShareListSetupPage } from '../features/sharing/ShareListPage';
import { AssetSettingsRoute } from '../features/networth/AssetSettingsPage';
import { EditAssetRoute } from '../features/networth/EditAssetPage';
import { AssetsPage } from '../features/networth/AssetsPage';
import { AttentionPage } from '../features/networth/AttentionPage';
import { FinancialHealthPage } from '../features/networth/FinancialHealthPage';
import { DesktopOverviewPage } from '../features/overview/OverviewPage';
import { opensOnOverview } from './use-phone';
import { HealthSettingsPage } from '../features/networth/HealthSettingsPage';
import { GoalsPage } from '../features/goals/GoalsPage';
import { GoalRoute } from '../features/goals/GoalPage';
import { GoalHistoryRoute } from '../features/goals/GoalHistoryPage';
import { EditGoalRoute, NewGoalRoute } from '../features/goals/GoalForm';
import { LendBorrowPage } from '../features/debts/LendBorrowPage';
import { LoanPage } from '../features/debts/LoanPage';
import { NewDebtPage } from '../features/debts/NewDebtPage';
import { PersonPage } from '../features/debts/PersonPage';
import { LoanDetailPage } from '../features/loans/LoanDetailPage';
import { DebtsPage } from '../features/loans/DebtsPage';
import { CoretaxPage } from '../features/coretax/CoretaxPage';
import { OverviewPage } from '../features/networth/OverviewPage';
import { UpdatePricesPage } from '../features/prices/UpdatePricesPage';
import { BillFormPage, EditBillRoute } from '../features/bills/BillFormPage';
import { BillRoute } from '../features/bills/BillPage';
import { FundHistoryRoute } from '../features/bills/FundHistoryPage';
import { EarlierMonthsRoute, LinkBillMonthRoute, LinkPurchaseRoute, LinkToBillRoute } from '../features/bills/LinkPurchasePages';
import { RecurringPage } from '../features/bills/RecurringPage';
import { YearlyBillsPage } from '../features/bills/YearlyBillsPage';
import { DuplicateTransactionRoute, EditTransactionRoute, NewTransactionRoute } from '../features/transactions/FormPage';
import { OneLinePage } from '../features/transactions/OneLinePage';
import { newTransactionSearch } from '../features/transactions/new-search';
import { statementSearch } from '../features/cards/statement-dates';
import { trackOpeners } from './opened-from';
import { watchTrail } from '../lib/back-trail';
import { PasteListPage } from '../features/transactions/PasteListPage';
import { ReceiptSplitPage } from '../features/transactions/ReceiptSplitPage';
import { ReceiptSplitStartPage } from '../features/transactions/ReceiptSplitStartPage';
import { ActivityDetailPage } from '../features/activity/ActivityDetailPage';
import { DefaultPaidWithPage } from '../features/account/DefaultPaidWithPage';
import { ActivityPage } from '../features/activity/ActivityPage';
import { ReceiptRoute } from '../features/transactions/ReceiptPage';
import { TransactionsPage } from '../features/transactions/TransactionsPage';
import { AddHoldingPage } from '../features/investments/AddHoldingPage';
import { BrokerPage } from '../features/investments/BrokerPage';
import { SecurityPage } from '../features/investments/SecurityPage';
import { SecurityPricePage } from '../features/investments/SecurityPricePage';
import { DeveloperSettingsPage } from '../features/workspaces/DeveloperSettingsPage';
import { WorkspacePage } from '../features/workspaces/WorkspacePage';
import { MonthStartPage } from '../features/workspaces/MonthStartPage';
import { MemberPage } from '../features/sharing/MemberPage';
import { NetWorthMoved } from '../features/sharing/NetWorthMoved';
import { SharePage } from '../features/sharing/SharePage';
import { SyncDetailsPage, SyncLogPage } from '../features/sharing/SyncDetailsPage';
import { AccountMenuPage } from '../features/account/AccountMenuPage';
import { settingsSearch } from '../features/account/settings-desk-model';
import { JoinPage } from '../features/sharing/JoinPage';
import { SharedItemPage } from '../features/networth/SharedItemPage';
import { DebtPlanPage } from '../features/debt-plan/DebtPlanPage';
import { AllDebtsPage } from '../features/debt-plan/AllDebtsPage';
import { PayFirstPage } from '../features/debt-plan/PayFirstPage';
import { ReportPage } from '../features/debt-plan/ReportPage';
import type { ReportPeriod } from '../features/debt-plan/report-view';
import { SchedulePage } from '../features/debt-plan/SchedulePage';
import { Layout } from './Layout';
import { DevicesRoute } from '../features/devices/DevicesPage';
import { DeviceRoute } from '../features/devices/DevicePage';

/** The card page's old tabs, still read from a link made before they became pages of their own. */
export interface CardSearch {
  tab?: 'statement' | 'points' | 'rules' | 'card';
  /** Goes on to the card's Pay screen on arrival (the Debt-free plan's Pay), in the card page's place. */
  pay?: true;
}

/** A bill's page: where it was opened from (Cashflow, or a transaction), and `pay` to open its pay sheet on arrival. */
export function billSearch(search: Record<string, unknown>): BillFromSearch & { pay?: true } {
  return { ...billFromSearch(search), ...(isOn(search.pay) ? { pay: true as const } : {}) };
}

/** A flag in a link: `?pay=1`, `?pay=true`, or `true` once the router has parsed it. */
const isOn = (value: unknown) => value === true || value === 1 || value === '1' || value === 'true';

/** Where each old tab's content lives now: the statement, this statement's points, and the card's settings. */
const TAB_PAGES = {
  statement: '/cards/$cardId/statement',
  points: '/cards/$cardId/points',
  rules: '/cards/$cardId/settings',
  card: '/cards/$cardId/settings',
} as const;

export interface TransactionsSearch {
  account?: string;
  /** The period on show, despite the name: a month, `2026-W38`, `2026-Q3`, `2026`, `all`, or `from..to`. */
  month?: string;
  /** Which way the same month is shown: the list, which carries the chart, or the table. */
  view?: 'list' | 'table';
  /** Start Scan a receipt on arrival: the hold-＋ menu's and the widget's Receipt. The page drops it once read. */
  scan?: true;
  /** The list narrowed to Essential or Lifestyle spending, from Cashflow's Income page 2. */
  need?: 'essential' | 'lifestyle';
  /** `split`: open on Income's "Where … went" page (page 2), as the Budget box does. Read once, as the chart opens. */
  page?: 'split';
  /** Opened from Budget (its Essential · Lifestyle · Debts & savings box): the title draws a ‹ back to Budget. */
  from?: 'budget';
}

export interface LendBorrowSearch {
  /** One person, when Lend & borrow is opened from their row on Debts. */
  person?: string;
  /** The side the phone opens on: set by the way back from New receivable and New payable. */
  side?: 'owed' | 'owe';
}

const lendBorrowSearch = (search: Record<string, unknown>): LendBorrowSearch => ({
  ...(typeof search.person === 'string' && search.person !== '' ? { person: search.person } : {}),
  ...(search.side === 'owed' || search.side === 'owe' ? { side: search.side } : {}),
});

export interface EventPlanSearch {
  /** The workspace tab the plan was opened from, so it keeps reading in it. */
  ws?: string;
}

/** The event screen itself: the same tab. "Pay now" opens the Add screen now, so there is no cost to carry here. */
export interface EventSearch extends EventPlanSearch {
  /** The shared trip's hero card to open on: the way back from a cost's pages lands on its Plan. */
  card?: 'plan';
}

/** Choosing and reading a receipt: the item being answered is carried through both screens so Cancel knows the way back. */
export interface EventLinkSearch extends EventPlanSearch {
  item?: string;
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

const planSearch = (search: Record<string, unknown>): EventPlanSearch => ({ ws: text(search.ws) });
const eventSearch = (search: Record<string, unknown>): EventSearch => ({ ws: text(search.ws), ...(search.card === 'plan' ? { card: 'plan' as const } : {}) });
const linkSearch = (search: Record<string, unknown>): EventLinkSearch => ({ ws: text(search.ws), item: text(search.item) });

/** The Categories list's tab, in the address so the way back from an income category lands on Income. */
/** What the holding's page opens on arrival (`?do=buy` and the rest): the sheet its own round button would open. */
export type AssetSearch = { do?: 'buy' | 'sell' | 'income' | 'units' };
const ASSET_DOS = ['buy', 'sell', 'income', 'units'] as const;
const assetSearch = (search: Record<string, unknown>): AssetSearch =>
  ASSET_DOS.includes(search.do as AssetSearch['do'] & string) ? { do: search.do as AssetSearch['do'] } : {};

const categoriesSearch = (search: Record<string, unknown>): { kind?: 'income' } => (search.kind === 'income' ? { kind: 'income' } : {});

const mainRoot = createRootRoute({ component: Layout });

/**
 * Every page, under a root: the app's own (`mainRoot`, the Layout with its sidebar and tab bar), or a bare one for the
 * page a Mac form floats over (`createBaseRouter`), so that page is the real page, working, under the form's panel.
 */
function buildRoutes(rootRoute: typeof mainRoot) {

/*
 * Wallet, and a card or an account opened from it, are one screen: the card's page and the account's page are children
 * of a layout with no path of its own, so the stack stays mounted at `/wallet` and the card itself can rise out of it
 * to the top, as in Apple Wallet — while each page keeps the address it always had. A deep link opens straight into it.
 */
const walletRoute = createRoute({ getParentRoute: () => rootRoute, id: '_wallet', component: WalletPage });

const routeTree = rootRoute.addChildren([
  /*
   * The Dashboard and the Net worth overview were one subject drawn twice, so they are one page now: the home route
   * hands over to it, and old links, bookmarks and the PWA's own start page land where they always did.
   */
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    beforeLoad: () => {
      // A wide screen (the Mac app, a desktop browser) opens on Overview (Mac Overview A); a phone keeps Net worth.
      throw redirect({ to: opensOnOverview() ? '/overview' : '/net-worth' });
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/overview', component: DesktopOverviewPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/transactions',
    component: TransactionsPage,
    validateSearch: (search: Record<string, unknown>): TransactionsSearch => ({
      account: typeof search.account === 'string' ? search.account : undefined,
      // Any period: a month as before, or a week, quarter, year, all time or two dates.
      month: typeof search.month === 'string' && parsePeriod(search.month) ? search.month : undefined,
      view: search.view === 'table' || search.view === 'list' ? search.view : undefined,
      scan: search.scan === true || search.scan === 'true' ? true : undefined,
      need: search.need === 'essential' || search.need === 'lifestyle' ? search.need : undefined,
      page: search.page === 'split' ? 'split' : undefined,
      from: search.from === 'budget' ? 'budget' : undefined,
    }),
  }),
  // The card as a screen. "new" is a static segment, so it beats `$transactionId` below however the two are
  // ordered here — asserted in `add-transaction.spec.ts` rather than trusted, since being wrong about it means
  // opening a receipt for a transaction called "new".
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/new', component: NewTransactionRoute, validateSearch: newTransactionSearch }),
  // A list of purchases pasted as notes: "paste" is static too. `account` and `card` carry the form's Paid with.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/transactions/paste',
    component: PasteListPage,
    validateSearch: (search: Record<string, unknown>): { account?: string; card?: string } => ({
      ...(typeof search.account === 'string' && search.account ? { account: search.account } : {}),
      ...(typeof search.card === 'string' && search.card ? { card: search.card } : {}),
    }),
  }),
  // One line: a purchase typed as one sentence, saved with Return. "line" is static too, so it beats `$transactionId`.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/line', component: OneLinePage }),
  // A restaurant bill divided by who had what, reached from With → By receipt: "receipt-split" is static too.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/receipt-split', component: ReceiptSplitPage }),
  // The same split started from Account: who is sharing and the photo, then the pages above.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/receipt-split/start', component: ReceiptSplitStartPage }),
  // One transaction, whole.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/$transactionId', component: ReceiptRoute }),
  // The card again, on one transaction — a phone's Edit, from the receipt or the row's swipe.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/transactions/$transactionId/edit',
    component: EditTransactionRoute,
    // The wide Cashflow's Split opens the edit with its split sheet up.
    validateSearch: (search: Record<string, unknown>): { split?: true } => (search.split === true || search.split === 'true' ? { split: true } : {}),
  }),
  // The same linking, from the purchase: which bill, then which month of it.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/$transactionId/bill', component: LinkToBillRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/$transactionId/bill/$billId', component: LinkBillMonthRoute }),
  // The Add screen again, started from one transaction: Duplicate on a row's swipe, the receipt and the desktop's editor.
  createRoute({ getParentRoute: () => rootRoute, path: '/transactions/$transactionId/duplicate', component: DuplicateTransactionRoute }),
  // Spending was its own page; the chart it held now leads the transactions it adds up.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/spending',
    beforeLoad: () => {
      throw redirect({ to: '/transactions', search: { view: 'list' } });
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/budget', component: BudgetPage, validateSearch: budgetSearch }),
  // The Mac's Edit plan panel (option B); the phone plans on Budget's Plan tab.
  createRoute({ getParentRoute: () => rootRoute, path: '/budget/edit', component: EditBudgetsPage, validateSearch: budgetSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills', component: RecurringPage, validateSearch: fromSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/yearly', component: YearlyBillsPage, validateSearch: fromSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/new', component: () => <BillFormPage /> }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/$billId', component: BillRoute, validateSearch: billSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/$billId/edit', component: EditBillRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/$billId/fund-history', component: FundHistoryRoute }),
  // Linking a purchase already recorded to a bill's month, from the bill (`link` takes the month it is for).
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/bills/$billId/link',
    component: LinkPurchaseRoute,
    validateSearch: (search: Record<string, unknown>) => ({
      ...fromSearch(search),
      month: typeof search.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) ? search.month : '',
      // Opened from Earlier months: a link steps back past them to the bill.
      ...(search.earlier === true || search.earlier === 'true' ? { earlier: true as const } : {}),
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/bills/$billId/earlier', component: EarlierMonthsRoute, validateSearch: fromSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events', component: EventsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId', component: EventDetailPage, validateSearch: eventSearch }),
  // The plan and its items: six screens, every one of them a real route, so a desktop reaches each by URL and by
  // keyboard exactly as a phone reaches it by thumb. No nav.ts entry — these hang off an event, and /events is in
  // MORE_GROUPS already. "link" is a static segment, so it outranks `$itemId` however they are ordered here.
  // A shared event's people (shared events §6): invite, add a name, a new phone, remove.
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/people', component: PeoplePage }),
  // A private event's settings: the gear on its page (name, dates, categories, currency, Plan, Done, Share, Delete).
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/settings', component: EventSettingsPage }),
  // A shared trip's settings: the gear on its page (Split costs, Plan, People, Categories, Done, Leave).
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/shared-settings', component: SharedEventSettingsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/categories', component: EventCategoriesPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan', component: PlanPage, validateSearch: planSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan/new', component: NewItemRoute, validateSearch: planSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan/link', component: PickPurchasePage, validateSearch: linkSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan/link/$transactionId', component: CoverPage, validateSearch: linkSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan/$itemId', component: ItemPage, validateSearch: planSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/plan/$itemId/edit', component: EditItemRoute, validateSearch: planSearch }),
  // A shared trip's costs: the same screens as above on the trip's own plan, which lives in its event book.
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/shared-plan/new', component: NewSharedCostRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/shared-plan/$itemId', component: SharedCostPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/shared-plan/$itemId/edit', component: EditSharedCostRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/events/$eventId/shared-plan/$itemId/link', component: SharedCostLinkPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators', component: CalculatorsPage }),
  // Each calculator is its own page, so the catalogue chooses and the page answers (one to a screen, not four).
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators/emergency', component: EmergencyFundPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators/education', component: EducationFundPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators/retirement', component: RetirementFundPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators/life-cover', component: LifeCoverPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculators/loan', component: LoanCalculatorPage, validateSearch: loanSearch }),
  // Before /accounts only for reading: a route is ranked by how specific its path is, never by where it sits here.
  createRoute({ getParentRoute: () => rootRoute, path: '/accounts/new', component: AddAccountPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/accounts/add', component: AddMoneyAccountPage }),
  // The Accounts page and the Cards tab are Wallet now (owner, 23 Oct): an old link or bookmark lands there.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/accounts',
    beforeLoad: () => {
      throw redirect({ to: '/wallet', replace: true });
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/cards',
    beforeLoad: () => {
      throw redirect({ to: '/wallet', replace: true });
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/accounts/$accountId/pocket', component: AddPocketPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/accounts/$accountId/move', component: MovePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/categories', component: CategoriesPage, validateSearch: categoriesSearch }),
  // "sets" and "colours" are static segments, which outrank `$categoryId` however they are ordered here.
  createRoute({ getParentRoute: () => rootRoute, path: '/categories/sets', component: SetsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/categories/colours', component: ColoursPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/categories/$categoryId', component: CategoryPage }),
  walletRoute.addChildren([
    createRoute({ getParentRoute: () => walletRoute, path: '/wallet', component: () => null }),
    // Money opened from Wallet: its account page, under its raised card. Opened from anywhere else it stands alone.
    createRoute({ getParentRoute: () => walletRoute, path: '/accounts/$accountId', component: AccountPage }),
    // The partner's joint account or joint card, opened from its card in Wallet: its page under the raised card.
    createRoute({ getParentRoute: () => walletRoute, path: '/wallet/joint/$itemId', component: JointItemPage }),
    createRoute({
      getParentRoute: () => walletRoute,
      path: '/cards/$cardId',
      component: CardDetailPage,
      validateSearch: (search: Record<string, unknown>): CardSearch => ({
        tab: typeof search.tab === 'string' && ['statement', 'points', 'rules', 'card'].includes(search.tab) ? (search.tab as CardSearch['tab']) : undefined,
        ...(isOn(search.pay) ? { pay: true as const } : {}),
      }),
      // The card's four tabs became pages of their own (owner, 23 Oct): a link to a tab lands on its page.
      beforeLoad: ({ search, params }) => {
        if (search.tab) throw redirect({ to: TAB_PAGES[search.tab], params: { cardId: params.cardId }, replace: true });
      },
    }),
  ]),
  // Wallet's cards put in an order by hand, opened from its ⋯: a page of its own over the wallet, as Points is.
  // Nothing in the wallet's layout is a pattern under `/wallet`, so the static path is never read as a card.
  // Until payday (owner, 26 Nov 2026): the pot's own page, opened from Wallet's second page, and its settings from its ⋯.
  createRoute({ getParentRoute: () => rootRoute, path: '/wallet/payday', component: UntilPaydayPage }),
  // Old card purchases recorded from the Cashflow table still owed (fix 4 Dec 2026), opened from Wallet's notice.
  createRoute({ getParentRoute: () => rootRoute, path: '/wallet/old-purchases', component: OldCardPurchasesPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/wallet/payday/settings',
    component: UntilPaydaySettingsPage,
    // Opened from Wallet's box before it was set up, its ‹ says Wallet; from Until payday's ⋯, Until payday.
    validateSearch: (search: Record<string, unknown>): { from?: 'wallet' } => (search.from === 'wallet' ? { from: 'wallet' } : {}),
  }),
  // A card's pages, each pushed from its summary with ‹ back to it: the statement, this statement's points with the
  // purchases and the statement's own figure under them, and the settings with the card product, the earning rules
  // and the spend bonuses under them. Static last segments, so none is read as the wallet's `$cardId`.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/statement', component: CardStatementPage, validateSearch: statementSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/points', component: CardPointsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/points/purchases',
    component: CardPurchasesPage,
    // `filter=nothing` lists only the purchases that earned nothing, which the points page's amber line opens.
    validateSearch: (search: Record<string, unknown>): { filter?: 'nothing' } => (search.filter === 'nothing' ? { filter: 'nothing' } : {}),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/points/check', component: CardPointsCheckPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings',
    component: CardSettingsPage,
    // `focus=billing` scrolls to the Billing date row and lights it for a moment: the pop-up and captions that ask for it lead here.
    validateSearch: (search: Record<string, unknown>): { focus?: 'billing' } => (search.focus === 'billing' ? { focus: 'billing' } : {}),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/product', component: CardProductPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/product/listed/$entryId', component: CardCatalogPreviewPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/product/by-hand', component: CardByHandPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/instalments', component: CardInstalmentsPage }),
  // One plan: its progress, Count spending (At purchase | Each month) and its instalments; the instalment rows open it.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/instalments/$planId', component: CardInstalmentPlanPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/rules', component: EarnRulesPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/bonuses', component: SpendBonusesPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/fee-waiver', component: FeeWaiverPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/settings/fee-waiver/$year', component: FeeYearPage }),
  // The card's spend bonuses to read: the list, nearest to its goal first, and one bonus with its terms and purchases.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/bonuses', component: SpendBonusListPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/bonuses/$bonusId', component: SpendBonusPage }),
  // A static segment, so it outranks the wallet's `$cardId` however the two are nested.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/merchants', component: MerchantsPage }),
  // A points programme — a bank's, an airline's, a hotel's — is a balance of its own that cards earn into, so it has a
  // page of its own beside the wallet. "points" is static, so it outranks the wallet's `$cardId`.
  // The programmes, listed: opened from Wallet's corner. Static, so it outranks the wallet's `$cardId` as well.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/points', component: PointsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/points/$programmeId', component: ProgrammePage, validateSearch: (search: Record<string, unknown>): { settings?: true } => (search.settings === true || search.settings === 'true' ? { settings: true } : {}) }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/points/$programmeId/card/$programId', component: ProgrammeCardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/points/$programmeId/expiry', component: ProgrammeExpiryPage }),
  // A card's statement checked from screenshots (statement-check spec §3.4): a screen of its own over the wallet, as
  // Move is over an account. `batch` enters with screenshots the share sheet already read.
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/$cardId/check', component: CheckStatementPage, validateSearch: checkSearch }),
  // Several statement screenshots shared from Photos, already read: which card they belong to, before the check (S2).
  createRoute({ getParentRoute: () => rootRoute, path: '/statement/list', component: ListCheckPage, validateSearch: listSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/statement/shared', component: PickCardPage, validateSearch: sharedStatementSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth', component: OverviewPage }),
  // The ratios, on a screen of their own: Net worth's corner glyph opens it.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/health', component: FinancialHealthPage }),
  // What the ratios are read with, and how, behind that screen's ⚙.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/health/settings', component: HealthSettingsPage }),
  // And what is waiting, behind the corner that counts it.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/attention', component: AttentionPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/assets', component: AssetsPage }),
  /*
   * The Investments page that read the Assets page's shares by stock and by broker is gone: Assets lists one row per
   * stock itself, and each broker's account lists what it keeps. An old link lands on Assets.
   */
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/investments',
    beforeLoad: () => {
      throw redirect({ to: '/net-worth/assets', replace: true });
    },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/investments/new',
    component: AddHoldingPage,
    // A charge under review (Review's New investment, a listed share): its buy is written as the charge's record.
    validateSearch: (search: Record<string, unknown>): { link?: string; charge?: string; pay?: string; on?: string; from?: 'trade' } => ({
      link: typeof search.link === 'string' ? search.link : undefined,
      ...(typeof search.charge === 'string' && search.charge !== '' ? { charge: search.charge } : {}),
      ...(typeof search.pay === 'string' && search.pay !== '' ? { pay: search.pay } : {}),
      ...(typeof search.on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(search.on) ? { on: search.on } : {}),
      ...(search.from === 'trade' ? { from: 'trade' as const } : {}),
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/dividends', component: IncomePage }),
  // Every buy and sell of every holding, off the foot of Assets' Investments.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/trades', component: AllTradesPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/security/$securityId', component: SecurityPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/security/$securityId/price', component: SecurityPricePage }),
  // The static `none` outranks `$accountId`: holdings kept with no broker named.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/broker/none', component: () => <BrokerPage none /> }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/investments/broker/$accountId', component: () => <BrokerPage /> }),
  // "new" is a static segment, which outranks the `$accountId` below it however they are ordered here.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/assets/new', component: AddAssetPage, validateSearch: addAssetSearch }),
  // Every share and fund held, one price box each, and IDX's daily file to fill the shares.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/prices', component: UpdatePricesPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/assets/$accountId', component: AssetDetailPage, validateSearch: assetSearch }),
  // An asset's settings, behind its gear: they used to sit at the bottom of the asset's own page.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/assets/$accountId/settings', component: AssetSettingsRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/assets/$accountId/edit', component: EditAssetRoute }),
  /*
   * Buy & sell was folded away (owner, 23 Oct): a trade is recorded and changed on its holding's page, a split in its
   * Settings, and every trade is read on All trades. An old link lands there.
   */
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/trades',
    beforeLoad: () => {
      throw redirect({ to: '/net-worth/investments/trades', replace: true });
    },
  }),
  // Monthly plans are set on each holding's own page and come due on Recurring, under the bills: an old link lands there.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/trades/plans',
    beforeLoad: () => {
      throw redirect({ to: '/bills', replace: true });
    },
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/goals', component: GoalsPage }),
  // One goal on its own page: the list reads them as a set, and a goal that was a card among cards is a page now.
  createRoute({ getParentRoute: () => rootRoute, path: '/goals/new', component: NewGoalRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/goals/$goalId', component: GoalRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/goals/$goalId/edit', component: EditGoalRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/goals/$goalId/history', component: GoalHistoryRoute }),
  // Lend & borrow: money between you and people, both ways. It was drawn at /net-worth/debts under that name
  // while "Debts" meant only people; Debts is now everything owed, so the old address hands over, search and all.
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/lend-borrow', component: LendBorrowPage, validateSearch: lendBorrowSearch }),
  // Adding to one side of it, on a screen of its own: the title says which side, so the form needs no toggle.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/lend-borrow/new-receivable',
    component: () => <NewDebtPage direction="lent" />,
    validateSearch: lendBorrowSearch,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/lend-borrow/new-payable',
    component: () => <NewDebtPage direction="borrowed" />,
    validateSearch: lendBorrowSearch,
  }),
  // One loan on its own page — repaid, forgiven or changed there — and one person, with each of their loans a row.
  // `loan/…` is a fixed first segment, so it is matched before a side and a name.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/lend-borrow/loan/$accountId',
    component: LoanPage,
    validateSearch: (search: Record<string, unknown>): { repay?: true } => (isOn(search.repay) ? { repay: true } : {}),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/lend-borrow/$side/$person', component: PersonPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/debts',
    validateSearch: lendBorrowSearch,
    beforeLoad: ({ search }) => {
      throw redirect({ to: '/net-worth/lend-borrow', search, replace: true });
    },
  }),
  // The debt picker stands on its own path: a debt is a card, a loan or money owed to a person, and each of them
  // lands somewhere different.
  // The loan calculator's Save as debt carries the loan in `calc`: read, and refused if odd, by the page itself.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/debts/new',
    component: AddDebtPage,
    validateSearch: (search: Record<string, unknown>): { calc?: unknown } => (search.calc !== undefined ? { calc: search.calc } : {}),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/cards/new', component: AddCardPage }),
  // Debts — everything owed — keeps the address the Loans page had, so a loan's own page stays where it was.
  // The Debt-free plan: a page of its own over every debt, and its Pay first page (spec §4.0, §4.1).
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/plan',
    component: DebtPlanPage,
    validateSearch: (search: Record<string, unknown>): { tab?: 'plan' | 'schedule' | 'report' } =>
      search.tab === 'plan' || search.tab === 'schedule' || search.tab === 'report' ? { tab: search.tab } : {},
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/plan/pay-first', component: PayFirstPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/plan/debts', component: AllDebtsPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/plan/report',
    component: ReportPage,
    validateSearch: (search: Record<string, unknown>): { period?: ReportPeriod } =>
      search.period === 'month' || search.period === '3m' || search.period === 'year' || search.period === 'all' ? { period: search.period } : {},
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/plan/schedule',
    component: SchedulePage,
    validateSearch: (search: Record<string, unknown>): { month?: string; debt?: string } => ({
      ...(typeof search.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month) ? { month: search.month } : {}),
      // The Mac plan's Full schedule › for one debt.
      ...(typeof search.debt === 'string' && search.debt !== '' ? { debt: search.debt } : {}),
    }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/loans', component: DebtsPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/net-worth/loans/$accountId',
    component: LoanDetailPage,
    validateSearch: (search: Record<string, unknown>): { pay?: 'due' | 'extra' } => (search.pay === 'due' || search.pay === 'extra' ? { pay: search.pay } : {}),
  }),
  // Tools (Mac Settings and Tools, B): the sidebar's Tools › opens a page of every tool; a phone's address leads to Account.
  createRoute({ getParentRoute: () => rootRoute, path: '/tools', component: ToolsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/tax-report', component: CoretaxPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/recommend', component: RecommendPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/import', component: ImportPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/review', component: ReviewPage, validateSearch: reviewSearch }),
  // A wide screen's /backup is the Mac Settings at Backup; a phone's is its Backup page.
  createRoute({ getParentRoute: () => rootRoute, path: '/backup', component: BackupRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/backup/icloud', component: ICloudRestorePage }),
  // ?section= names a section of the wide screen's Settings (Mac Settings A); a phone's Account page reads none.
  createRoute({ getParentRoute: () => rootRoute, path: '/account', component: AccountMenuPage, validateSearch: settingsSearch }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/devices', component: DevicesRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/devices/$deviceId', component: DeviceRoute }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId', component: WorkspacePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/month-start', component: MonthStartPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share', component: SharePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/details', component: SyncDetailsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/details/log', component: SyncLogPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/net-worth', component: NetWorthMoved }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/net-worth/items', component: NetWorthMoved }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/what', component: ShareListPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/what/start', component: ShareListSetupPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/account/workspaces/$bookId/share/members/$memberId', component: MemberPage }),
  // Settings was the page of workspaces; they live on the Account page now, so an old link lands there.
  createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings',
    beforeLoad: () => {
      throw redirect({ to: '/account', replace: true });
    },
  }),
  // Household sharing: where a `cicis://join/<code>` link lands, in the shell and on the web alike (spec §11). The code is
  // the fragment, `/join#<code>`: half of it is the invite's secret, and a fragment is never sent to a server.
  createRoute({ getParentRoute: () => rootRoute, path: '/join', component: JoinPage }),
  // Linked from nowhere: the owner reaches it by its address, to switch on what the app cannot sell yet.
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/developer', component: DeveloperSettingsPage }),
  // Capture: how to set the phone up, what it keeps, and what each source has learned. The row that reaches it is
  // iPhone-only (`isNative()`); the addresses themselves work everywhere, so the same pages can be shown on a desktop.
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/default', component: DefaultPaidWithPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/activity', component: ActivityPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/activity/$id', component: ActivityDetailPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/capture', component: CaptureSettingsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/widget', component: WidgetSettingsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/capture/sources/$sourceId', component: SourcePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/capture/ways/$way', component: WayPage }),
  // A spike: tap a Mandiri e-money card and see what it returns (card number, balance, raw responses). Diagnostic
  // only — nothing is saved or sent. iPhone-only in practice; the page itself loads anywhere and says NFC is off.
  createRoute({ getParentRoute: () => rootRoute, path: '/settings/capture/emoney', component: EmoneyReaderPage }),
  // The design kit's specimen sheet. Deliberately not in `nav.ts`: it is a place to look at the primitives
  // before the routes adopt them, not a screen anyone navigates to.
  createRoute({ getParentRoute: () => rootRoute, path: '/design-kit', component: KitPage }),
  // Joint net worth (§8.3): an item of the other's, read-only — from the household's Net worth or Wallet's "…, shared".
  createRoute({ getParentRoute: () => rootRoute, path: '/net-worth/shared/$itemId', component: SharedItemPage }),
]);
  return routeTree;
}

const routeTree = buildRoutes(mainRoot);

export const router = createRouter({ routeTree });
trackOrigin(router);
trackOpeners(router);
watchTrail(router.history);

/**
 * The page under a Mac form's panel (option C, owner 2026-11-23): the same pages in a router of their own, held at the
 * address the form was opened from, drawn without the app's chrome. What it navigates to is handed to the app's router.
 */
export function createBaseRouter(href: string) {
  const root = createRootRoute({ component: Outlet });
  return createRouter({ routeTree: buildRoutes(root), history: createMemoryHistory({ initialEntries: [href] }) });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
