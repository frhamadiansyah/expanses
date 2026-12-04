import { formatMinor, periodMonthOf } from '@expanses/core';
import { useMonthStart } from '../workspaces/queries';
import { Link, Outlet, useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { Award, MoreHorizontal, Plus, Settings, Sparkles, Store, X } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { itemOf, stepsToOpener } from '../../app/opened-from';
import { usePhone, useSideways } from '../../app/use-phone';
import { cx, Empty, ErrorBox, Money } from '../../ui';
import { OldCardPurchasesNotice } from './OldCardPurchases';
import { CardStack, CornerButton, type CornerAction, heroFigure, InsetGroup, InsetRow, LargeTitle, Panel, ROW_PAD_X } from '../../ui/native';
import { useHeldRates } from '../accounts/queries';
import { sharedSections } from '../accounts/shared-accounts';
import { billCurrencyOf } from '../bills/bill-view';
import { useBillsInMonth } from '../debt-plan/queries';
import { useSetAsideViews } from '../goals/queries';
import { useOwnedTogether, useOwnerRings, useSharedNetWorth } from '../networth/queries';
import { Deck, type DeckHandle } from '../transactions/Deck';
import { BillsToPaySheet } from './BillsToPaySheet';
import { DesktopWallet } from './DesktopWallet';
import { PaydayHero, PaydayPrompt } from './UntilPaydayBox';
import { daysLeftLine } from './until-payday-model';
import { useUntilPayday } from './until-payday-queries';
import { useWalletCards } from './useWalletCards';
import { useWalletReorder } from './wallet-order';
import { filteredCards, toggleFilter, walletBox, type WalletFilter, walletFilterSets } from './wallet-balance';
import { jointKey } from './wallet-joint';
import { walletAsideCredit, walletAsideMoney } from './wallet-model';
import { WALLET_VIEW_LABELS, WALLET_VIEWS, changeWalletView, useWalletView } from './wallet-view';
import { WalletCarousel, WalletGrid } from './WalletViews';
import { openedFromPayday, takeWalletPage, WALLET_BOX_PAGES } from './wallet-deck';

/** The ground a native screen is laid on, and the column a desktop reads it in. */
function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="ph-screen -m-4 min-h-dvh p-4 md:-m-8 md:p-8">
      <div className="mx-auto max-w-4xl">{children}</div>
    </div>
  );
}

/**
 * One share of the Balance box: a dot in the line's own colour, what it is called, and its figure on the right. The
 * legend and the picture are one thing, so the dot's colour is the line's colour and never a colour of its own.
 *
 * Each share is a button and carries a chevron, so the three figures end in one column. Spending money and Outstanding
 * on cards filter the grid under the box to the cards they are made of (`pressed`): the row fills with its own tint from
 * hairline to hairline and edge to edge of the box, the other rows greyed meanwhile (`dimmed`). Nothing on a pressed row
 * changes weight or gains a mark, so neither the words nor the figure move (owner, 26 Nov 2026). Bills still to pay
 * opens its sheet and never fills.
 */
function SpendRow({
  colour,
  label,
  value,
  currency,
  onClick,
  pressed,
  tint,
  dimmed = false,
  testId,
}: {
  colour: string;
  label: string;
  value: number;
  currency: string;
  onClick: () => void;
  /** A filter row's state; absent on a row that opens something instead. */
  pressed?: boolean;
  /** The ground a pressed row is laid on. */
  tint?: string;
  dimmed?: boolean;
  testId?: string;
}) {
  const ink = dimmed ? 'text-[var(--ph-ink-3)]' : 'text-[var(--ph-ink)]';
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-haspopup={pressed === undefined ? 'dialog' : undefined}
      onClick={onClick}
      data-testid={testId}
      className="ph-focus flex items-center justify-between gap-[10px] py-[10px] text-left"
      style={{ background: pressed ? tint : undefined, margin: `0 -${ROW_PAD_X}px`, padding: `10px ${ROW_PAD_X}px`, width: `calc(100% + ${2 * ROW_PAD_X}px)` }}
    >
      <span className="flex min-w-0 items-center gap-[7px]">
        <span aria-hidden className="h-[9px] w-[9px] shrink-0 rounded-full" style={{ background: colour, opacity: dimmed ? 0.5 : 1 }} />
        <span className={cx('truncate text-subheadline leading-[20px] font-medium', ink)}>{label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-[4px]">
        <span className={cx('tabular text-subheadline leading-[20px] font-medium', ink)}>{formatMinor(value, currency)}</span>
        <span aria-hidden className="text-body leading-none text-[var(--ph-chevron)]">
          {'›'}
        </span>
      </span>
    </button>
  );
}

/** A hairline between two of the box's rows, edge to edge of the box like the rows' tint. */
const Hair = () => <div aria-hidden className="border-t-[0.5px] border-[var(--ph-hair)]" style={{ margin: `0 -${ROW_PAD_X}px` }} />;

/** What the cards' header names a filter by. */
const FILTER_LABELS: Record<WalletFilter, string> = { spending: 'Spending money', cards: 'Outstanding on cards' };

/** The box's page bars, as Cashflow's card draws them: a bar a page, the long one the page in view, with nothing to open. */
const BOX_BARS: DeckHandle = { open: false, onToggle: () => undefined, what: () => undefined };

/**
 * `/wallet` — everything money is spent from or owed on, as one Wallet stack. It is what the Accounts page and the
 * Cards tab were, folded into one place (owner, 23 Oct).
 *
 * At the top, one box of two pages (owner, 26 Nov 2026), swiped as Cashflow's card is: Balance, the page Wallet opens on —
 * what is left of the money kept for spending once goals have had their share and the credit cards are paid, its rows
* filtering the cards under it — and Until payday, the pot's days left, opening its own page. Then the cards, back to front: the bank accounts a
 * debit card spends from, cash, digital wallets, and the credit cards in front (`walletMoney`, `walletCredit`) — or,
 * once a card has been held and moved to put them in an order by hand, that order, money and credit cards mixed (`walletOrder`). Every
 * card's band carries its figure — a balance, or what a credit card owes — unmasked. Then the points programmes the
 * cards earn into, and, with separate tax IDs, the other members' shared items.
 *
 * What the two pages also held has moved to where it is read: savings switched off "For spending", deposits and a
 * broker's cash are on Net worth's Assets; money lent to a person is Assets' Receivables; loans and money owed to a
 * person are Liabilities. Lend & borrow keeps its own page.
 *
 * Opening a card works as the Cards tab did, after Apple Wallet: this route stays mounted while a card's page is its
 * child, so the card's own element rises to the top, the others slide away, and the page fades in below it. A credit
 * card opens its card page (`/cards/$cardId`); money opens its account page (`/accounts/$accountId`), drawn under the
 * raised card in the same layout — its round actions, what is set aside and free, and its recent rows. ✕, Back, Escape
 * or a tap on the raised card put it back; ⚙ opens its settings. A credit card or money switched off "For spending"
 * is not in the stack, but it is raised alone over its page all the same, so it reads the same whichever way it was
 * opened (owner, 22 Nov 2026). Anything that was never a Wallet card — a deposit, a broker's cash, a pocket, an
 * archived account — opens its page on its own, as it always has.
 */
export function WalletPage() {
  const phone = usePhone();
  const sideways = useSideways();
  const { cardId, accountId, itemId } = useParams({ strict: false }) as { cardId?: string; accountId?: string; itemId?: string };
  // A wide screen reads Wallet itself as Mac Wallet (`DesktopWallet`), and an account or a card opened from it as its
  // own Mac page, full width (`DesktopAccount`, `DesktopCard`), with no stack behind it. Only the partner's joint item
  // is still the phone's raised card over its page there.
  if (!phone && !sideways && itemId === undefined) return cardId === undefined && accountId === undefined ? <DesktopWallet /> : <Outlet />;
  return <StackWallet />;
}

/** Wallet as the phone draws it — the stack, the grid, the carousel — and every wide screen's raised card over its page. */
function StackWallet() {
  const { ws } = useApp();
  const navigate = useNavigate();
  const router = useRouter();
  const { cardId, accountId, itemId } = useParams({ strict: false }) as { cardId?: string; accountId?: string; itemId?: string };
  // A partner's joint card is opened by its item id, and known in the stack by its own key.
  const openId = cardId ?? accountId ?? (itemId !== undefined ? jointKey(itemId) : undefined);
  // Wallet's cards, drawn and in order (`useWalletCards`), and the money they were read from.
  const { accounts, balances, everything, all, book, money, credit, joint, rates, held, today, cards: read, aside, ready, laterOnCards, plansRead } = useWalletCards({ cardId, accountId });
  // The cards in Wallet's order — drawn in a new one at once when a card is held and moved, while it is written.
  const { cards: wallet, reorder, error: reorderError, said } = useWalletReorder(read);
  const setAsides = useSetAsideViews();
  const shared = useSharedNetWorth().data;
  const together = useOwnedTogether();
  const rings = useOwnerRings()?.rings;
  // A joint item is a card above, so it is not listed a second time under "Rina's, shared".
  const carded = new Set(joint.map((card) => card.itemId));
  const sharedGroups = shared ? sharedSections(shared.group.mode, shared.group.members, shared.names, shared.items.filter((item) => !carded.has(item.itemId)), rings) : [];
  // What the filter rows keep: the money cards and the credit cards, the partner's joint ones with the own.
  const [moneySet, creditSet] = walletFilterSets(money, credit, joint);

  // How the cards are laid out on this device: the pile, a grid, or one at a time (`wallet-view`).
  const view = useWalletView();
  /*
   * One box over the cards, whichever way they are laid out (owner, 26 Nov 2026), turning pages as Cashflow's card does:
   * Balance first, the page Wallet opens on, and Until payday second. The cards stay under it as they were.
   */
  const [boxPage, setBoxPage] = useState(takeWalletPage);
  const payday = useUntilPayday();

  /*
   * The Balance box: money kept for spending, less what goals have claimed of it, less what is outstanding on the
   * credit cards — what each owes, billed or not, less only its instalments not billed yet (owner, 17 Nov 2026) — less
   * the bills still to pay this month (`walletBox`). Loans and money owed to people are not here any more: they are
   * read against a year's schedule on Net worth's Liabilities, not as this month's claim on the money in a pocket. A rate short and there is no
   * figure; the missing currency is named instead.
   */
  // This month's bills, as the Recurring page reads them — the workspace's month ("Month starts on"), each bill by the
  // bill month whose day falls inside it; read only while the box is on screen.
  const month = periodMonthOf(today, useMonthStart());
  const monthBills = useBillsInMonth(openId === undefined ? month : null, { workspaceMonth: true });
  const billRows = (monthBills.data ?? []).map((row) => ({
    id: row.bill.id,
    name: row.bill.name,
    categoryAccountId: row.bill.categoryAccountId,
    // Each row is this month's occurrence by construction (its bill month may be the calendar month before).
    month,
    state: row.state,
    payBy: row.window.payBy,
    amountMinor: row.bill.amountMinor,
    estimateMinor: row.estimateMinor,
    currency: billCurrencyOf(row.bill, everything, ws.baseCurrency),
  }));
  // A bill may be in a currency no card holds: its rate is read beside the cards' own.
  const billRates = useHeldRates(billRows.map((row) => row.currency));
  const box = walletBox({
    book,
    balances: all,
    credit,
    baseCurrency: ws.baseCurrency,
    rates: { ...held, ...(billRates.data?.rates ?? {}) },
    setAsides: Object.values(setAsides.data ?? {}),
    bills: billRows,
    month,
    joint,
    laterOnCards,
  });
  // The box is drawn once everything it adds up is read; the grid waits for it, so the faces never jump down under it.
  const boxRead = accounts.isSuccess && balances.isSuccess && rates.isSuccess && plansRead && !billRates.isPending && !monthBills.isPending;
  const boxReady = boxRead && box.accounts > 0;
  const figures = box.balanceMinor !== null && box.spendingMinor !== null;

  // Which of the box's rows the cards are filtered to: this visit's only, and only while Balance is the page in view.
  const [filter, setFilter] = useState<WalletFilter | null>(null);
  const [billsOpen, setBillsOpen] = useState(false);
  // The box is the grid's alone (owner, 26 Nov 2026): the pile and the carousel are the cards and nothing else.
  const boxed = view === 'grid';
  const filtering = boxed && boxReady && figures && boxPage === 0 ? filter : null;
  useEffect(() => {
    if (!boxed) setFilter(null);
  }, [boxed]);
  const openBills = () => {
    setFilter(null);
    setBillsOpen(true);
  };
  // The cards under the box, in whichever view: every card, or those of the Balance row pressed.
  const shownCards = filteredCards(wallet, filtering, moneySet, creditSet);
  const turnBox = (page: number) => {
    setBoxPage(page);
    // Turned to Until payday, the cards under the box are every card again.
    if (page !== 0) setFilter(null);
  };

  /*
   * The open card: one of the stack's, or a credit card or money switched off "For spending" (`aside`), raised the
   * same way though it is in none of the views, the Balance box or its filters (owner, 22 Nov 2026).
   */
  const raised = openId !== undefined ? (wallet.find((card) => card.key === openId) ?? (aside?.key === openId ? aside : undefined)) : undefined;
  /*
   * ✕ goes back to whatever opened this card or account — the stack, an account's row on Net worth, the Debts list — in
   * one step, however many of its own pages (its statement and the statement's ‹, a receipt from a statement line, the
   * Pay screen) were walked in between (`opened-from.ts`). Opened with nothing behind it (a deep link, a reload), it
   * goes to the stack instead of out of the app.
   */
  const close = () => {
    const { pathname, state } = router.history.location;
    const item = itemOf(pathname);
    const steps = item === null ? null : stepsToOpener(item, (state as { __TSR_index?: number }).__TSR_index ?? 0);
    if (steps !== null) router.history.go(steps);
    else void navigate({ to: '/wallet' });
  };
  // Opening a card moves focus to its heading, so a reader lands on the card they chose.
  const header = useRef<HTMLDivElement>(null);
  const raisedKey = raised?.key;
  useEffect(() => {
    if (raisedKey) header.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, [raisedKey]);

  /*
   * A page for an account or a card the stack does not hold — a deposit, a broker's cash, a pocket, an archived
   * account — stands on its own, as it always has, as soon as the accounts say so. One the stack does hold waits for
   * the stack, so the card rises out of it rather than a page being drawn and then moved under a card; so does a credit
   * card or money switched off "For spending", which is raised alone, as a card opened from elsewhere is.
   */
  if (openId !== undefined) {
    if (!accounts.isSuccess) return accounts.isError ? <Outlet /> : null;
    const asideCard = walletAsideCredit(everything, cardId) !== undefined || walletAsideMoney(everything, accountId) !== undefined;
    if (![...money, ...credit].some((account) => account.id === openId) && !joint.some((card) => card.key === openId) && !asideCard) return <Outlet />;
    if (!raised) return ready ? <Outlet /> : null;
  }

  /*
   * The corners, as iOS 26 apps draw them (owner's C2, 3 Dec 2026): ＋ on its own first — the New account page, whose
   * Type row also reaches a credit card — then one capsule of two: the Points page, and the ⋯. Behind the ⋯, View with
   * its three layouts, the one in force ticked, then the card tools the Cards tab had. The cards are put in order by
   * holding one and moving it, on the cards themselves.
   */
  const actions: CornerAction[] = [
    { key: 'add', label: 'Add', glyph: <Plus size={22} aria-hidden />, to: '/accounts/add' },
    {
      key: 'tools',
      label: 'Wallet tools',
      testId: 'wallet-capsule',
      group: [
        // The points programmes the cards earn into: a page of their own, not a list under the cards.
        { key: 'points', label: 'Points', glyph: <Award size={20} aria-hidden />, to: '/cards/points' },
        {
          key: 'more',
          label: 'More',
          glyph: <MoreHorizontal size={20} aria-hidden />,
          menu: [
            {
              key: 'view',
              label: 'View',
              choices: WALLET_VIEWS.map((choice) => ({ key: choice, label: WALLET_VIEW_LABELS[choice], checked: choice === view, run: () => changeWalletView(choice) })),
            },
            { key: 'merchants', label: 'Merchants', glyph: <Store size={18} aria-hidden />, to: '/cards/merchants' },
            { key: 'recommend', label: 'Which card?', glyph: <Sparkles size={18} aria-hidden />, to: '/recommend' },
          ],
        },
      ],
    },
  ];
  /* The raised card's settings: a credit card's — or a debit card's, opened as a card — or the account's own. */
  const settings = cardId !== undefined ? ({ to: '/cards/$cardId/settings', params: { cardId } } as const) : ({ to: '/net-worth/assets/$accountId/settings', params: { accountId: openId ?? '' } } as const);

  return (
    <Screen>
      <div ref={header}>
        {raised ? (
          /*
           * Wallet's bar over an open pass: ✕ on the left, ⚙ on the right, and no title — the raised card is the
           * header. The card's name is still the heading a reader hears.
           */
          <header className="ph-bar-in mb-[14px] flex items-center justify-between gap-3" style={{ paddingTop: 8 }}>
            <CornerButton label="Close" onClick={close}>
              <X size={20} aria-hidden />
            </CornerButton>
            <h1 tabIndex={-1} className="sr-only">
              {raised.name}
            </h1>
            {itemId === undefined ? (
              <CornerButton label="Settings" to={settings.to} params={settings.params}>
                <Settings size={20} aria-hidden />
              </CornerButton>
            ) : (
              // The partner's item has no settings here: they stay on the owner's phone, and its page says so.
              <span aria-hidden className="h-[34px] w-[34px]" />
            )}
          </header>
        ) : (
          <LargeTitle title="Wallet" actions={actions} />
        )}
      </div>
      {!raised && <OldCardPurchasesNotice />}
      {/*
       * The box: Balance, and the rows it is made of, as page 1 — the figure and the rows that are its legend, no line
       * under it any more (owner, 26 Nov 2026); the goals are already subtracted in the first row. Page 2 is Until payday,
       * which opens its own page when tapped, or asks to be set up. Swiped like Cashflow's card, with its page bars.
       */}
      {!raised && boxed && boxReady && (
        <Panel testId="wallet-box" pad={false}>
          {/* The row padding all round but the foot, where the page bars' own strip gives the air. */}
          <div style={{ padding: `${ROW_PAD_X}px ${ROW_PAD_X}px 3px` }}>
          <Deck page={boxPage} onPage={turnBox} labels={[...WALLET_BOX_PAGES]} handle={BOX_BARS} bleed={ROW_PAD_X}>
            {[
              box.balanceMinor !== null && box.spendingMinor !== null ? (
                <div key="balance" className="space-y-3" data-testid="wallet-balance">
                  <div>
                    <p className="text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Balance</p>
                    {/* One line, whatever the amount is: a figure that wraps reads as two figures where there is one. */}
                    <p className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em]">
                      {box.estimated && <span className="text-[var(--ph-ink-3)]">≈ </span>}
                      {heroFigure(box.balanceMinor, ws.baseCurrency).text}
                    </p>
                  </div>
                  {/* Edge to edge, like its rows. */}
                  <div className="border-t-[0.5px] border-[var(--ph-hair)]" style={{ margin: `0 -${ROW_PAD_X}px`, padding: `0 ${ROW_PAD_X}px` }}>
                    <SpendRow
                      colour="var(--mean-good)"
                      label="Spending money"
                      value={box.spendingMinor}
                      currency={ws.baseCurrency}
                      pressed={filtering === 'spending'}
                      tint="var(--mean-good-panel)"
                      dimmed={filtering !== null && filtering !== 'spending'}
                      onClick={() => setFilter((current) => toggleFilter(current, 'spending'))}
                      testId="wallet-spending-row"
                    />
                    <Hair />
                    <SpendRow
                      colour="var(--mean-bad)"
                      label="Outstanding on cards"
                      value={-(box.cardsMinor ?? 0)}
                      currency={ws.baseCurrency}
                      pressed={filtering === 'cards'}
                      tint="var(--mean-bad-panel)"
                      dimmed={filtering !== null && filtering !== 'cards'}
                      onClick={() => setFilter((current) => toggleFilter(current, 'cards'))}
                      testId="wallet-cards-row"
                    />
                    {box.bills.length > 0 && (
                      <>
                        <Hair />
                        <SpendRow
                          colour="var(--ph-ink-3)"
                          label="Bills still to pay"
                          value={-(box.billsMinor ?? 0)}
                          currency={ws.baseCurrency}
                          dimmed={filtering !== null}
                          onClick={openBills}
                          testId="wallet-bills-row"
                        />
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div key="balance" data-testid="wallet-balance">
                  <p className="text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">Balance</p>
                  <p className="mt-[6px] text-footnote leading-[17px] text-[var(--ph-ink-2)]">
                    No {box.missing.join(', ')} rate yet, so what is left to spend cannot be worked out. Each card below is exact.
                  </p>
                </div>
              ),
              <div key="payday" className="flex h-full flex-col" data-testid="wallet-payday">
                {payday.view ? (
                  <Link
                    to="/wallet/payday"
                    onClick={openedFromPayday}
                    aria-label={`Until payday: ${daysLeftLine(payday.view.daysLeft)}, ${formatMinor(payday.view.leftMinor, payday.view.currency)} left, ${formatMinor(payday.view.dailyMinor, payday.view.currency)} a day`}
                    className="ph-focus flex flex-1 flex-col rounded-[8px]" data-testid="wallet-payday-open">
                    <PaydayHero view={payday.view} />
                  </Link>
                ) : (
                  payday.ready && !payday.setUp && <PaydayPrompt onSetUp={openedFromPayday} />
                )}
              </div>,
            ]}
          </Deck>
          </div>
        </Panel>
      )}
      {!raised && <ErrorBox error={reorderError} />}
      {/* Where a moved card landed, for a screen reader: its name and its place among the cards. */}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      {billsOpen && !raised && (
        <BillsToPaySheet bills={box.bills} month={month} totalMinor={box.billsMinor ?? 0} currency={ws.baseCurrency} accounts={everything} onClose={() => setBillsOpen(false)} />
      )}
      {!raised && ready && wallet.length === 0 && (
        <Empty action={{ label: 'Add card', to: '/accounts/add' }}>
          Nothing to spend from yet. Add money or a credit card with ＋. Savings, deposits and loans are on{' '}
          <Link to="/net-worth" className="underline">
            Net worth
          </Link>
          .
        </Empty>
      )}
      {/*
       * The cards, laid out as this device chose. An open card is always the stack's raised card over its page,
       * alone, with no pile over its page: the grid and the carousel are ways of reading the cards at rest, and
       * come back as soon as the card is put down.
       */}
      {/* Under a filter, what the cards hold now and the way back to every card — over the pile, the grid or the carousel. */}
      {ready && boxRead && wallet.length > 0 && !raised && filtering && (
        <div className="flex items-baseline justify-between gap-3 px-[4px] pb-[6px]" data-testid="wallet-filter">
          <h2 className="text-caption leading-[14px] font-semibold tracking-[0.06em] text-[var(--ph-ink-3)] uppercase">
            {FILTER_LABELS[filtering]} · {shownCards.length}
          </h2>
          <button type="button" onClick={() => setFilter(null)} className="ph-focus ph-tap text-subheadline leading-[20px] text-[var(--ph-tint)]">
            Show all
          </button>
        </div>
      )}
      {ready && (raised || (wallet.length > 0 && view === 'stack')) && (
        <CardStack
          label="Cards"
          // An open card stands alone, from whichever view it was opened: the pile left over its page was clutter.
          cards={raised ? [raised] : wallet}
          raised={raised?.key ?? null}
          onClose={close}
          onOpen={(key) => void navigate({ to: '/accounts/$accountId', params: { accountId: key } })}
          onReorder={raised ? undefined : reorder}
        >
          <Outlet />
        </CardStack>
      )}
      {ready && boxRead && wallet.length > 0 && !raised && view === 'grid' && <WalletGrid cards={shownCards} onReorder={reorder} />}
      {ready && wallet.length > 0 && !raised && view === 'carousel' && <WalletCarousel cards={wallet} accounts={everything} onReorder={reorder} />}
      {/* A bank account's debit card rewards are set up from the account's Settings (`DebitRewardsGroup`), not from here. */}
      {/*
       * With separate tax IDs, the other members' shared items (joint-net-worth §8.2): listed under "Andi's, shared",
       * to see and open, and counted in nothing on this page. With one tax ID they are the household's Net worth.
       */}
      {!raised &&
        sharedGroups.map((section) => (
          <InsetGroup key={section.owner} wide header={section.title}>
            {section.items.map((item) => (
              <InsetRow
                key={item.itemId}
                /* The kind's drawing, ringed in its owner's colour, as the same item wears it on Net worth (D12). */
                icon={<item.tile size={16} aria-hidden />}
                iconRing={section.ring ?? undefined}
                // Owned together (2026-11-13): the two-person mark, as the item wears it on Net worth.
                iconMark={together(item.itemId)}
                title={
                  <>
                    {item.name}
                    <span className="sr-only">, {section.ownerName}'s</span>
                  </>
                }
                subtitle={item.kindLabel}
                value={<Money minor={item.minor} currency={item.currency} />}
                valueTone="ink"
                to="/net-worth/shared/$itemId"
                params={{ itemId: item.itemId }}
                testId={`shared-item-${item.itemId}`}
              />
            ))}
          </InsetGroup>
        ))}
    </Screen>
  );
}
