import { assetItemOfCode, formatMinor, matchesSearch, statementCycleFor } from '@expanses/core';
import { type AccountRow, billOnNextStatement, cardPaymentSource, cardStatement, cardStatementLines, type CardRow, carriesPaidOffMark, isCardCharge, setPlanPaidSoFar, setPostedOn, setSettledBeforeApp, setTransactionsCard, type StatementLine } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowDown, Banknote, CalendarArrowUp, CalendarRange, Check, CircleCheck, CircleX, CreditCard, Receipt, RotateCcw, Undo2, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { Sheet } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { cx, ErrorBox } from '../../ui';
import { ToastCard, UndoToast } from '../../ui/UndoToast';
import { InsetGroup, InsetRow, Panel } from '../../ui/native';
import { ActionRow, EARLIER, GlyphButton, Line, StepperRow, SUBTITLE, TITLE } from './rows';
import { CategoryIcon, MarkChip } from '../categories/CategoryIcon';
import { ASSET_TILES } from '../ownables/catalogue-view';
import { NameWithMarks, WorkspaceBadge } from '../workspaces/WorkspaceBadge';
import { useWorkspaceBadges } from '../workspaces/queries';
import { StatementBand } from './StatementBand';
import { cycleBack } from './statement-dates';
import { groupStatementLines, shownStatementLine } from './statement-groups';
import { isCharge, type LineCover, paidCountText, paidHowText, payableTogether, showsPaid, statementCover, tickableLine, tickTogether } from './statement-cover';
import { statementPayLink, statementPayOffered } from './card-pay';
import { CardSheet } from './CardSheet';
import { type BubbleAction, PaidBubble } from './PaidBubble';
import { isPaymentLine, type PaidEntry, paidFootText, statementPaid } from './statement-payments';
import { SELECT_CIRCLE, SelectBarFrame } from '../transactions/SelectBar';
import { formatPoints } from './useCardPoints';
import { takeCheckedNote } from '../statement-check/batch';

/** The tint of a holding bought on the card: its circle on the statement, beside the purchases' category colours. */
const HOLDING_COLOUR = '#0a84a8';

/** Points worked out for one purchase, with its merchant category code, for the statement's points column. */
export interface StatementPoints {
  points: number;
  approximate: boolean;
  mcc: string | null;
  cardFee: boolean;
}

/**
 * The one paid look (owner, 21 Nov 2026): a solid green circle with a white ✓, whether the purchase was paid one by one,
 * covered by a payment, paid off before the app, settled or ticked paid on its plan. How it was paid is not on the row:
 * a tap on the ✓ opens a small bubble that says it (`paidHowText`, mockup A), and the ✓ wears a faint ring meanwhile.
 */
function PaidTick({ open = false }: { open?: boolean }) {
  return (
    <span aria-hidden className={cx('flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[var(--ph-up-tone)] text-white', open && 'shadow-[0_0_0_4px_var(--ph-up-tone-ring)]')}>
      <Check size={11} strokeWidth={3.5} aria-hidden />
    </span>
  );
}

const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const dayYear = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** What Assign card does, said under its list of cards. */
const assignFooter = (count: number) =>
  count === 1 ? 'The purchase under Card not recorded is set to the card picked.' : `The ${count} purchases under Card not recorded are set to the card picked.`;

/**
 * A card's statements: what each one charged and closed at, what is left to pay, purchases the bank billed
 * a statement late, and purchases paid before their statement came.
 */
export function StatementPanel({
  card,
  statementDay,
  accounts,
  plastic,
  today,
  points,
  unit = 'points',
  back,
  onBack,
  query,
  onQuery,
  onOpened,
}: {
  card: AccountRow;
  statementDay: number;
  accounts: readonly AccountRow[];
  plastic: readonly CardRow[];
  today: string;
  /** Points per purchase, when the card has rewards; purchases outside the worked-out cycles show none. */
  points?: Readonly<Record<string, StatementPoints>>;
  unit?: string;
  /** How many statements back from the current one is on screen. Held by the page, whose title links to the check of it. */
  back: number;
  onBack: (back: number | ((was: number) => number)) => void;
  /** The search over every statement, typed in the title bar's field. */
  query: string;
  onQuery: (query: string) => void;
  /** A search hit was opened: the page puts the field away, the bar back. */
  onOpened?: () => void;
}) {
  const { database, ws } = useApp();
  const phone = usePhone();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const setBack = onBack;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const setQuery = onQuery;
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // The paid-off purchase whose ✓ was tapped: the sheet that offers to take it back.
  const [unmarking, setUnmarking] = useState<StatementLine | null>(null);
  // The purchases under Card not recorded, while the sheet that sets their card is up.
  const [assigning, setAssigning] = useState<readonly StatementLine[] | null>(null);
  // The line tapped on a phone (anywhere but its pay circle): the sheet listing what can be done to it.
  const [acting, setActing] = useState<StatementLine | null>(null);
  // The paid line whose ✓ was tapped, and that ✓: the bubble saying how it was paid hangs from it. One at a time.
  const [bubble, setBubble] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  // The sheet the totals box's Paid opens: the statement's payments, kept off its list.
  const [paidOpen, setPaidOpen] = useState(false);

  const cycle = cycleBack(today, statementDay, back);
  const statement = useQuery({
    queryKey: ['card-statement', ws.workspaceId, card.id, cycle.start, today],
    queryFn: () => cardStatement(database, ws, card.id, cycle, today),
  });

  const currency = card.currency ?? ws.baseCurrency;
  const money = (minor: number) => formatMinor(minor, currency);
  /** Money back reads with a true minus, as its row does. */
  const signedMoney = (minor: number) => (minor < 0 ? `−${money(-minor)}` : money(minor));
  // Back from a check: what it came to, said once.
  const [note] = useState(takeCheckedNote);
  const [noteShown, setNoteShown] = useState(note !== null);
  useEffect(() => {
    if (!noteShown) return;
    const timer = window.setTimeout(() => setNoteShown(false), 4000);
    return () => window.clearTimeout(timer);
  }, [noteShown]);
  const last4 = (cardId: string | null) => plastic.find((piece) => piece.id === cardId)?.last4;
  /** A card fee, or an MCC the owner set; nothing for a guessed MCC or a plan's rows. */
  // Short, the way statements print it: 126 PTS.
  const unitShort = unit === 'points' ? 'PTS' : unit.toUpperCase();
  const tagFor = (line: StatementLine) => {
    const info = line.instalment || line.convertedTo ? undefined : points?.[line.transactionId];
    return info?.cardFee ? 'Card fee' : info?.mcc ? `MCC ${info.mcc}` : null;
  };
  // What the card's payments cover, oldest first: worked out by the ledger with the statement, never stored.
  const cover = useMemo<ReadonlyMap<string, LineCover>>(() => (statement.data ? statementCover(statement.data) : new Map()), [statement.data]);
  const coveredWhole = (line: StatementLine) => cover.get(line.key)?.whole === true;
  // Covered in part (a lump payment, or a payment for part of it): still to pay, drawn half paid.
  const partPaid = (line: StatementLine) => {
    const covered = cover.get(line.key);
    return !!covered && !covered.whole && covered.coveredMinor > 0;
  };
  /*
   * An instalment of a plan with no purchase (0124): its ✓ is the plan's Paid list's. Ticked, it and every one before it
   * are paid; only the latest ticked can be unticked, which leaves the ones before it paid.
   */
  const planRow = (line: StatementLine) => line.instalment?.noPurchase === true;
  const latestTicked = (line: StatementLine) => planRow(line) && line.paidOff && line.instalment!.number === line.instalment!.paidSoFar;
  // A charge that shows as paid either way has its amount greyed; so does a plan's instalment ticked paid.
  const done = (line: StatementLine) => (isCharge(line) && showsPaid(line, cover)) || (planRow(line) && line.paidOff);
  // A plan's instalments and the purchase it replaced are paid through the plan, not ticked off here; a purchase a
  // payment already covers is paid, so it cannot be ticked to be paid twice. Money back still standing is ticked
  // beside purchases, to pay them with (owner, 5 Dec 2026); once used, it cannot be ticked again.
  const payable = (line: StatementLine) => tickableLine(line, cover);
  /*
   * What can be marked settled before the app: a purchase there is still something to pay for, or money back (a
   * refund) whose credit was used up before the app — left standing, it would sit on the card as a credit for ever.
   * The receipt asks the ledger the same question (`paidOffMarkOf`), so the two never offer it differently.
   */
  const settleable = (line: StatementLine) => (carriesPaidOffMark(line) || planRow(line)) && !line.paidOff && !coveredWhole(line);
  const settledWord = (line: StatementLine) => (planRow(line) ? 'paid' : line.owedMinor < 0 ? 'settled' : 'paid off');
  /** The swipe's and the ⋯'s word for the mark. */
  const markWord = (line: StatementLine) => (planRow(line) ? 'Paid' : line.owedMinor < 0 ? 'Settled' : 'Paid off');
  /** Whether a line's mark can be taken back here: any paid-off purchase, and a plan's latest ticked instalment. */
  const unmarkable = (line: StatementLine) => line.paidOff && !line.feeSettled && (!planRow(line) || latestTicked(line));
  /** Takes the mark back: a purchase is owed again; a plan's instalment is unticked, those before it stay paid. */
  const unmark = (line: StatementLine) =>
    run(() => (planRow(line) ? setPlanPaidSoFar(database, ws, line.instalment!.planId, line.instalment!.number - 1) : setSettledBeforeApp(database, ws, line.transactionId, false)));
  // Billed a statement late: the bank's posting date put it on a later statement than its purchase date.
  const lateOf = (line: StatementLine) => line.postedOn !== null && line.occurredOn < cycle.start;
  // Whether the fix that moves a purchase to the next statement applies: the phone's icon, the table's and the ⋯ agree.
  const billableNext = (line: StatementLine) => isCardCharge(line) && line.owedMinor > 0 && !lateOf(line) && !line.instalment && !line.convertedTo;
  // Whether Assign card applies: the account has more than one card, and this purchase names none of them.
  // A plan bought before the card's records has no purchase here to set a card on (TF 136).
  const assignable = (line: StatementLine) => isCardCharge(line) && !line.instalment?.noPurchase && plastic.length > 1 && !plastic.some((piece) => piece.id === line.cardId);
  const lines = useMemo(() => (statement.data?.lines ?? []).map(shownStatementLine), [statement.data]);
  const chosen = payableTogether(
    lines.filter((line) => selected.has(line.transactionId) && payable(line)),
    cover,
  );
  // What is left to pay of each, as Pay counts it: a purchase a payment covered in part owes only the rest; money back
  // ticked beside them takes its whole amount off.
  const chosenPay = chosen.map((line) => (line.owedMinor < 0 ? { leftMinor: line.owedMinor, moneyBack: true as const } : { leftMinor: cover.get(line.key)?.leftMinor ?? line.owedMinor }));
  const chosenTotal = chosenPay.reduce((total, line) => total + line.leftMinor, 0);
  const chosenPurchases = chosen.filter((line) => line.owedMinor > 0);
  // Pay needs a purchase ticked and something left to pay once the money back is off.
  const payOffered = statementPayOffered(chosenPay);
  // Payments are kept off the list (owner, 21 Nov 2026): it holds what was charged and money back. Paid opens them.
  const shown = lines.filter((line) => !isPaymentLine(line));
  // One statement, split by card when the account carries more than one, the way the bank prints it.
  const groups = groupStatementLines(shown, plastic);
  const grouped = groups.length > 0 && groups[0]!.title !== null;

  // Ticking a plan's instalment ticks it and every one before it, as its Paid list does.
  const markPaidOff = (line: StatementLine) =>
    void run(() => (planRow(line) ? setPlanPaidSoFar(database, ws, line.instalment!.planId, line.instalment!.number) : setSettledBeforeApp(database, ws, line.transactionId, true)));

  /*
   * Paid off for every ticked purchase at once (owner, 25 Nov 2026): the select bar's ✓ beside Pay. It marks what one
   * row's swipe would — a purchase settled before the app, a plan's instalment ticked with every one before it — and
   * ticked rows already paid cannot be ticked, so there is nothing to take back here but this. Undo puts them back.
   */
  const [paidUndo, setPaidUndo] = useState<{ text: string; purchases: string[]; plans: { planId: string; was: number }[] } | null>(null);
  function markChosenPaidOff(targets: StatementLine[]) {
    if (targets.length === 0) return;
    const purchases = targets.filter((line) => !planRow(line)).map((line) => line.transactionId);
    const plans = new Map<string, { to: number; was: number }>();
    for (const line of targets.filter(planRow)) {
      const plan = line.instalment!;
      const seen = plans.get(plan.planId);
      plans.set(plan.planId, { to: Math.max(seen?.to ?? 0, plan.number), was: plan.paidSoFar ?? 0 });
    }
    let done = false;
    void run(async () => {
      for (const id of purchases) await setSettledBeforeApp(database, ws, id, true);
      for (const [planId, plan] of plans) await setPlanPaidSoFar(database, ws, planId, plan.to);
      done = true;
    }).then(() => {
      if (!done) return;
      setSelected(new Set());
      setPaidUndo({
        text: `${targets.length} ${targets.length === 1 ? 'purchase' : 'purchases'} paid off`,
        purchases,
        plans: [...plans].map(([planId, plan]) => ({ planId, was: plan.was })),
      });
    });
  }
  const undoPaidOff = () => {
    const undo = paidUndo;
    setPaidUndo(null);
    if (!undo) return;
    void run(async () => {
      for (const id of undo.purchases) await setSettledBeforeApp(database, ws, id, false);
      for (const plan of undo.plans) await setPlanPaidSoFar(database, ws, plan.planId, plan.was);
    });
  };

  async function run(work: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await work();
      await invalidate();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  // Money back never goes with a purchase something paid part of: ticking one unticks the other, and a line says so.
  const [clash, setClash] = useState(false);
  useEffect(() => {
    if (!clash) return;
    const timer = window.setTimeout(() => setClash(false), 4000);
    return () => window.clearTimeout(timer);
  }, [clash]);
  const toggle = (id: string) => {
    const next = tickTogether(lines, selected, id, cover);
    setSelected(next.selected);
    if (next.dropped) setClash(true);
  };

  const s = statement.data;

  // Searching looks through every statement the card has had, not only the one on screen.
  const searching = query.trim() !== '';
  const everything = useQuery({
    queryKey: ['card-statement-lines', ws.workspaceId, card.id],
    enabled: searching,
    queryFn: () => cardStatementLines(database, ws, card.id),
  });
  // Instalments are worked out for every month of a plan; only statements that exist so far are searched.
  const currentEnd = cycleBack(today, statementDay, 0).end;
  const found = searching
    ? (everything.data ?? [])
        .map(shownStatementLine)
        .filter((line) => line.statementOn <= currentEnd)
        .filter((line) =>
          matchesSearch(
            {
              text: [line.description, points?.[line.transactionId]?.mcc ? `MCC ${points[line.transactionId]!.mcc}` : null, plastic.find((piece) => piece.id === line.cardId)?.holderName, line.originalCurrency],
              amountMinor: Math.abs(line.owedMinor),
              last4: last4(line.cardId),
            },
            query,
          ),
        )
        .reverse()
    : [];
  const statementOf = (line: StatementLine) => statementCycleFor(line.statementOn, statementDay);
  // A card is yours, not a workspace's, so its statement holds every workspace and each row says which. The
  // searched rows are asked for alongside the statement's, so a hit found under a different workspace says so too.
  const badgeOf = useWorkspaceBadges([...lines, ...found].map((line) => line.transactionId)).mark;
  function openStatementOf(line: StatementLine) {
    // Count back from the statement today is in to the one this line was billed on.
    let steps = 0;
    let cycle = cycleBack(today, statementDay, 0);
    while (line.statementOn < cycle.start && steps < 600) {
      steps += 1;
      cycle = cycleBack(today, statementDay, steps);
    }
    setBack(steps);
    setQuery('');
    onOpened?.();
  }
  /** A line's amount, signed the way a statement prints it: money back is green and has a minus; a paid charge is grey. */
  const amount = (line: StatementLine, done = false) => (
    <>
      <span className={cx('tabular block whitespace-nowrap', line.owedMinor < 0 && 'text-[var(--ph-up-tone)]', done && 'text-[var(--ph-ink-3)]', line.convertedTo && 'line-through')}>
        {line.owedMinor < 0 ? `−${money(-line.owedMinor)}` : money(line.owedMinor)}
      </span>
      {line.originalCurrency && line.originalAmountMinor !== null && (
        <span className="tabular block text-smallest leading-[14px] whitespace-nowrap text-[var(--ph-ink-3)]" data-testid="statement-original">
          {formatMinor(line.originalAmountMinor, line.originalCurrency)}
        </span>
      )}
    </>
  );

  /*
   * A paid line's ✓ is a button, not a switch: a tap opens the bubble saying how it was paid, and taps it shut again.
   * Its name carries the same words, so a screen reader hears them without opening it. Every way of paying wears it.
   */
  const paidButton = (line: StatementLine, testId: string) => {
    const words = paidHowText(line, cover) ?? 'Paid';
    const open = bubble?.key === line.key;
    return (
      <button
        type="button"
        aria-label={`${line.description}, ${words}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        // A mouse can read the words on hover; a click opens the bubble.
        title={phone ? undefined : words}
        data-testid={testId}
        onClick={(event) => {
          const anchor = event.currentTarget;
          setBubble((was) => (was?.key === line.key ? null : { key: line.key, anchor }));
        }}
        className="ph-focus flex h-[44px] w-[32px] shrink-0 items-center justify-center"
      >
        <PaidTick open={open} />
      </button>
    );
  };

  /** A purchase already paid stays ticked and cannot be unticked; deleting its payment frees it again. */
  const tick = (line: StatementLine) =>
    // Covered by a payment, paid off before the app (or settled, or a plan's instalment ticked paid), paid one by one.
    coveredWhole(line) ? (
      paidButton(line, 'statement-covered')
    ) : line.feeSettled ? (
      // An annual fee's money back (and a fee added beside one before the app) is settled on its own (owner, 22 Nov 2026).
      paidButton(line, 'statement-fee-settled')
    ) : line.paidOff ? (
      paidButton(line, 'statement-paid-off')
    ) : line.paidBy ? (
      paidButton(line, 'statement-paid-by')
    ) : (
    // The label is the circle's reach: an 18 px circle inside a 44 pt target, the size of the paid ✓. The checkbox is
    // still the real control, laid invisibly under it; what is drawn is an empty ring, filled with a ✓ once chosen.
    <label className={cx('relative flex h-[44px] w-[32px] shrink-0 items-center justify-center', !payable(line) && 'invisible')}>
      <input
        type="checkbox"
        className="peer ph-focus absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
        disabled={!payable(line)}
        checked={selected.has(line.transactionId)}
        onChange={() => toggle(line.transactionId)}
        aria-label={`${line.owedMinor < 0 ? 'Use' : 'Pay'} ${line.description}`}
      />
      {/* A line picked to pay is an ink ring with a ✓, not filled. One paid in part is half filled green until picked. */}
      <span
        aria-hidden
        {...(partPaid(line) ? { 'data-testid': 'statement-part-paid' } : {})}
        className={cx(
          'flex h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] border-[var(--ph-ink-3)] text-transparent peer-checked:border-[var(--ph-ink)] peer-checked:bg-none peer-checked:text-[var(--ph-ink)] peer-disabled:opacity-60',
          partPaid(line) && 'border-[var(--ph-up-tone)] bg-[linear-gradient(90deg,var(--ph-up-tone)_50%,transparent_50%)]',
        )}
      >
        <Check size={11} strokeWidth={3.5} aria-hidden />
      </span>
    </label>
    );

  const categoryNameOf = (id: string | null | undefined) => (id ? (accounts.find((account) => account.id === id)?.name ?? null) : null);
  /** The plan an instalment row belongs to, on its own page: the row is tapped to get there. */
  const openPlan = (line: StatementLine) => {
    if (line.instalment) void navigate({ to: '/cards/$cardId/settings/instalments/$planId', params: { cardId: card.id, planId: line.instalment.planId } });
  };
  /**
   * The row's category icon, Cashflow's look at the kit's 28 px, with the workspace's letter on its corner when the
   * statement holds more than one workspace (owner, 28 Nov 2026: in place of the letter after the name). An instalment
   * row is drawn by its purchase's category, as its name is; a row with no category (money moved onto the card, an
   * opening balance) wears the arrows Cashflow draws a transfer with.
   */
  const rowIcon = (line: StatementLine, id?: string) => {
    const categoryId = line.instalment ? (line.instalment.categoryId ?? null) : (line.categoryId ?? null);
    const book = badgeOf(line.transactionId);
    // A holding bought on the card wears its kind's drawing (a bond, gold, a fund), as the Assets list draws it (S1).
    const holding = !line.instalment && line.holding ? line.holding : null;
    const icon = holding ? (
      <MarkChip Glyph={ASSET_TILES[assetItemOfCode(holding.code)?.id ?? ''] ?? ASSET_TILES.fund!} colour={HOLDING_COLOUR} size="row" />
    ) : (
      <CategoryIcon categoryId={categoryId} accounts={accounts} transfer={categoryId === null && !line.spending} size="row" />
    );
    return (
      <span id={id} className="relative inline-flex shrink-0">
        {icon}
        <WorkspaceBadge book={book} corner />
      </span>
    );
  };

  /** What else the statement says about a line, after its description: plan, conversion, payment, card, tag. */
  const notes = (line: StatementLine): ReactNode[] => {
    const out: ReactNode[] = [];
    // One purchase split across workspaces is one charge here, as the bank prints it: its line names every part.
    if (line.splitCategories) out.push(line.splitCategories.join(' · '));
    // An instalment row names the purchase's category, as a purchase row on Cashflow does; its "2 of 6" leads (below).
    if (line.instalment) out.push(categoryNameOf(line.instalment.categoryId) ?? 'instalment');
    // Every other row names its category too, right after the date (owner, 28 Nov 2026: 5b), unless its name already
    // says it. A row with no category (a payment, money moved onto the card) keeps the date only.
    else if (line.holding) {
      // A holding bought on the card names its kind ("Government bonds"), where a purchase names its category.
      const kind = assetItemOfCode(line.holding.code)?.label;
      if (kind) out.push(<span data-testid="statement-category">{kind}</span>);
    } else if (!line.splitCategories) {
      const name = categoryNameOf(line.categoryId);
      if (name && name !== line.description) out.push(<span data-testid="statement-category">{name}</span>);
    }
    if (line.convertedTo) out.push(`converted to ${line.convertedTo.months} months, billed monthly`);
    // How a paid line was paid is in its ✓'s bubble; one paid in part (its half-filled ring) says what is left to pay,
    // first, so a phone's narrow row never cuts it off.
    const covered = cover.get(line.key);
    if (covered && !covered.whole && covered.coveredMinor > 0) out.unshift(<span data-testid="statement-left" className="text-[var(--ph-warn-tone-ink)]">{money(covered.leftMinor)} left</span>);
    // A payment made for chosen purchases says so, so a batch can be told from a bill payment.
    if (line.settles > 0) out.push(`for ${line.settles} purchase${line.settles === 1 ? '' : 's'}`);
    else if (line.paysPartOf) out.push('for part of a purchase');
    if (!grouped && last4(line.cardId)) out.push(<span className="tabular font-semibold">···· {last4(line.cardId)}</span>);
    const tag = tagFor(line);
    if (tag) out.push(tag);
    // Which of the plan's months this row bills, in plain grey words right after the date (owner, 28 Nov 2026: no pill),
    // so a long category is what gets cut, never this.
    if (line.instalment)
      out.unshift(
        <span data-testid="instalment-count" className="tabular">
          {line.instalment.number} of {line.instalment.of}
        </span>,
      );
    return out;
  };

  const pointsOf = (line: StatementLine) =>
    !line.instalment && points?.[line.transactionId] ? `${points[line.transactionId]!.approximate ? '≈ ' : ''}${formatPoints(points[line.transactionId]!.points)} ${unitShort}` : '';

  /** The two fixes a line can take: billed a statement late, or back to the day it was bought. */
  const fixes = (line: StatementLine, late: boolean) => (
    <span className="flex shrink-0 justify-end">
      {billableNext(line) && (
        <GlyphButton
          label="Billed next statement"
          hint="Billed next statement: the bank posted it after the statement date"
          glyph={<CalendarArrowUp size={17} aria-hidden />}
          disabled={busy}
          onClick={() => void run(() => billOnNextStatement(database, ws, card.id, line.transactionId))}
        />
      )}
      {line.postedOn && (
        <GlyphButton
          label="Use purchase date"
          hint={`${late ? 'Billed late' : 'Posted'} on ${day(line.postedOn)}. Use purchase date instead`}
          glyph={<Undo2 size={17} aria-hidden />}
          disabled={busy}
          onClick={() => void run(() => setPostedOn(database, ws, line.transactionId, null))}
        />
      )}
    </span>
  );

  /**
   * A line on a phone: one tap target and its pay circle beside it, never inside it (owner, 28 Nov 2026). The row —
   * icon, name, the grey line, the amount and the points under it — opens the sheet of what can be done to the line
   * (the ⋮ that did it is gone); the circle at the far right picks it to pay, or says how it was paid.
   */
  const statementRow = (line: StatementLine) => {
    const extra = notes(line);
    const earned = points ? pointsOf(line) : '';
    const said = `statement-${line.key}-said`;
    return (
      <Line
        key={line.key}
        testId="statement-line"
        pad="0 2px 0 0"
        separatorLeft={50}
        className={cx('flex items-stretch', line.convertedTo && 'opacity-60')}
        // A purchase there is still something to pay for can be marked paid off before the app with a left swipe;
        // a refund whose credit was used before the app is marked settled the same way.
        leftActions={
          settleable(line)
            ? [
                {
                  label: markWord(line),
                  name: `Mark ${line.description} already ${settledWord(line)}`,
                  icon: Check,
                  tone: 'primary',
                  disabled: busy,
                  onPress: () => markPaidOff(line),
                },
              ]
            : undefined
        }
      >
        {(suppressClick) => (
          <>
            <button
              type="button"
              aria-label={`Actions for ${line.description}`}
              // What the row shows beyond its name, for a reader: the workspace, the grey line, the amount and points.
              aria-describedby={`${said}-ws ${said} ${said}-amount`}
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => {
                if (suppressClick()) return;
                setActing(line);
              }}
              className="ph-focus-inset flex min-h-[56px] min-w-0 flex-1 items-center gap-[10px] py-[9px] pr-[4px] pl-[12px] text-left active:bg-[var(--ph-fill)] disabled:cursor-default"
            >
              {rowIcon(line, `${said}-ws`)}
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate', TITLE)}>{line.description}</span>
                <span id={said} className={cx('mt-[2px] block truncate', SUBTITLE)}>
                  <span className="tabular">{day(line.occurredOn)}</span>
                  {extra.map((note, index) => (
                    <span key={index}> · {note}</span>
                  ))}
                </span>
              </span>
              <span id={`${said}-amount`} className="shrink-0 text-right text-subheadline leading-[20px] text-[var(--ph-ink)]">
                {amount(line, done(line))}
                {/* Under the amount, not at the end of the grey line, where they were the first thing cut. */}
                {earned && (
                  <span className={'tabular mt-[2px] block text-footnote leading-[16px] whitespace-nowrap text-[var(--ph-up-tone)]'} data-testid="statement-points">
                    {earned}
                  </span>
                )}
              </span>
            </button>
            <span className="flex shrink-0 items-center">{tick(line)}</span>
          </>
        )}
      </Line>
    );
  };

  /**
   * The lines on a desktop: a table, which is what a statement is. Every column the phone folds into its subtitle
   * has a column of its own here, and the fixes stay at the row's end.
   */
  const table = (lines: readonly StatementLine[]) => (
    <table className="w-full border-collapse text-subheadline">
      <thead>
        <tr className="text-caption font-semibold tracking-[0.06em] text-[var(--ph-ink-3)] uppercase">
          <th scope="col" className="w-[44px] border-b-[0.5px] border-[var(--ph-hair)] py-[8px] pl-[6px]">
            <span className="sr-only">Pay</span>
          </th>
          <th scope="col" className="border-b-[0.5px] border-[var(--ph-hair)] px-[8px] py-[8px] text-left">Date</th>
          <th scope="col" className="border-b-[0.5px] border-[var(--ph-hair)] px-[8px] py-[8px] text-left">Description</th>
          {points && <th scope="col" className="border-b-[0.5px] border-[var(--ph-hair)] px-[8px] py-[8px] text-right">{unit}</th>}
          <th scope="col" className="border-b-[0.5px] border-[var(--ph-hair)] px-[8px] py-[8px] text-right">Amount</th>
          <th scope="col" className="w-[92px] border-b-[0.5px] border-[var(--ph-hair)] py-[8px] pr-[4px]">
            <span className="sr-only">Fix</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => {
          const late = lateOf(line);
          const extra = notes(line);
          return (
            <tr key={line.key} data-testid="statement-line" className={cx('border-t-[0.5px] border-[var(--ph-hair)] first:border-t-0', line.convertedTo && 'opacity-60')}>
              <td className="pl-[6px] align-middle">{tick(line)}</td>
              <td className="tabular px-[8px] align-middle whitespace-nowrap text-[var(--ph-ink-3)]">{day(line.occurredOn)}</td>
              <td className="px-[8px] py-[8px] align-middle">
                {/* The category icon with the workspace's letter on its corner, as the phone's row and Cashflow draw it. */}
                <span className="flex items-center gap-[10px]">
                  {rowIcon(line)}
                  <span className="min-w-0">
                    <span className="block text-subheadline leading-[20px] text-[var(--ph-ink)]">
                      {line.instalment ? (
                        <button type="button" className="ph-focus text-left text-[var(--ph-ink)] hover:underline" onClick={() => openPlan(line)}>
                          {line.description}
                        </button>
                      ) : (
                        line.description
                      )}
                    </span>
                    {extra.length > 0 && (
                      <span className={cx('block', SUBTITLE)}>
                        {extra.map((note, index) => (
                          <span key={index}>
                            {index > 0 && ' · '}
                            {note}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </span>
              </td>
              {points && (
                <td className="tabular px-[8px] text-right align-middle text-footnote whitespace-nowrap text-[var(--ph-up-tone)]" data-testid="statement-points">
                  {pointsOf(line)}
                </td>
              )}
              <td className="px-[8px] text-right align-middle text-subheadline leading-[20px] text-[var(--ph-ink)]">{amount(line, done(line))}</td>
              <td className="pr-[4px] align-middle">
                <span className="flex justify-end">
                  {/* A mouse has no swipe: the phone's left-swipe Paid off sits with the fixes. */}
                  {settleable(line) && (
                    <GlyphButton
                      label={`Mark ${line.description} already ${settledWord(line)}`}
                      hint={
                        planRow(line)
                          ? 'Paid: this instalment and every one before it'
                          : line.owedMinor < 0
                            ? 'Credit already used: nothing to take off the bill'
                            : 'Already paid off: nothing to pay'
                      }
                      glyph={<CircleCheck size={17} aria-hidden />}
                      disabled={busy}
                      onClick={() => markPaidOff(line)}
                    />
                  )}
                  {fixes(line, late)}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const stepper = (
    <StepperRow
      testId="statement-range"
      earlier={{ label: 'Earlier statement', glyph: EARLIER, onClick: () => setBack((b) => b + 1) }}
      later={{ label: 'Later statement', onClick: () => setBack((b) => Math.max(0, b - 1)) }}
      laterDisabled={back === 0}
    >
      {day(cycle.start)} – {dayYear(cycle.end)}
    </StepperRow>
  );

  /*
   * The open bubble's line, and what it says beyond the words: the covering payment's amount and the account it came
   * from, the amount of the payment that paid a purchase one by one, the money back that covered it. Its buttons open
   * that payment, or take a paid-off mark back through the same sheet the ⋯ offers.
   */
  const bubbleLine = bubble ? (lines.find((line) => line.key === bubble.key) ?? null) : null;
  const coverOf = bubbleLine ? cover.get(bubbleLine.key) : undefined;
  const coveredBy = bubbleLine && coverOf?.whole && coverOf.creditCount <= 1 ? coverOf.by : null;
  const paymentId = coveredBy ? (coveredBy.spending ? null : coveredBy.transactionId) : bubbleLine && !coverOf?.whole && !bubbleLine.paidOff ? (bubbleLine.paidBy?.transactionId ?? null) : null;
  const source = useQuery({
    queryKey: ['card-payment-source', ws.workspaceId, card.id, paymentId],
    enabled: paymentId !== null,
    queryFn: () => cardPaymentSource(database, ws, card.id, paymentId!),
  });
  // A line paged or searched away closes its bubble.
  useEffect(() => {
    if (bubble && (!bubbleLine || searching)) setBubble(null);
  }, [bubble, bubbleLine, searching]);
  const from = paymentId && source.data?.fromName ? ` from ${source.data.fromName}` : '';
  const bubbleDetail = coveredBy
    ? coveredBy.spending
      ? `${money(-coveredBy.owedMinor)} · ${coveredBy.description}`
      : `${money(-coveredBy.owedMinor)}${from}`
    : paymentId && source.data
      ? `${money(source.data.amountMinor)}${from}`
      : null;
  const openTx = (transactionId: string) => {
    setBubble(null);
    void navigate({ to: '/transactions/$transactionId', params: { transactionId } });
  };
  const bubbleActions: BubbleAction[] = [];
  if (coveredBy) bubbleActions.push({ label: coveredBy.spending ? 'Open refund' : 'Open payment', onPress: () => openTx(coveredBy.transactionId) });
  else if (paymentId) bubbleActions.push({ label: 'Open payment', onPress: () => openTx(paymentId) });
  if (bubbleLine && !coverOf?.whole && unmarkable(bubbleLine)) {
    const line = bubbleLine;
    bubbleActions.push({
      label: planRow(line) ? 'Not paid' : line.owedMinor < 0 ? 'Not settled' : 'Not paid off',
      tone: 'alarm',
      disabled: busy,
      onPress: () => {
        setBubble(null);
        setUnmarking(line);
      },
    });
  }

  /*
   * What Paid opens: the payments behind the figure and, on a closed statement, the ones made between its dates. Where
   * each came from is asked only once the sheet is open.
   */
  const paid = s ? statementPaid(s) : null;
  const paidCount = paid ? paid.entries.length + paid.during.length : 0;
  const paymentIds = paidOpen && paid ? [...paid.entries, ...paid.during].filter((entry) => !entry.refund).map((entry) => entry.line.transactionId) : [];
  const sources = useQuery({
    queryKey: ['card-payment-sources', ws.workspaceId, card.id, paymentIds],
    enabled: paymentIds.length > 0,
    queryFn: async () => Object.fromEntries(await Promise.all(paymentIds.map(async (id) => [id, await cardPaymentSource(database, ws, card.id, id)] as const))),
  });
  // Another statement, or a search, puts the sheet away.
  useEffect(() => setPaidOpen(false), [cycle.start, searching]);
  const foot = sources.data ? paidFootText(paymentIds.map((id) => sources.data[id]?.fromName ?? null)) : null;
  const openTransaction = (transactionId: string) => {
    setPaidOpen(false);
    void navigate({ to: '/transactions/$transactionId', params: { transactionId } });
  };
  /** One payment or money back in the Paid sheet, and under a payment the bank posted late, the way to put it back. */
  const paidRow = (entry: PaidEntry) => {
    const { line } = entry;
    const from = sources.data?.[line.transactionId]?.fromName;
    const subtitle = [
      day(line.occurredOn),
      entry.refund ? 'counts as paid' : from ? `from ${from}` : null,
      line.settles > 0 ? `for ${line.settles} purchase${line.settles === 1 ? '' : 's'}` : line.paysPartOf ? 'for part of a purchase' : null,
      entry.countedMinor < entry.wholeMinor ? `part of ${money(entry.wholeMinor)}` : null,
      line.postedOn ? `posted ${day(line.postedOn)}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const row = (
      <InsetRow
        key={line.key}
        testId="statement-paid-entry"
        icon={entry.refund ? <RotateCcw size={15} strokeWidth={2.5} aria-hidden /> : <ArrowDown size={15} strokeWidth={2.5} aria-hidden />}
        iconColour={entry.refund ? 'var(--mean-good)' : 'var(--ph-dot)'}
        title={line.description}
        subtitle={subtitle}
        value={entry.refund ? `−${money(entry.countedMinor)}` : money(entry.countedMinor)}
        valueTone="ink"
        plain
        onClick={() => openTransaction(line.transactionId)}
      />
    );
    // The bank's posting date moved it to this statement: the fix its ⋯ offered on the list, kept here.
    return line.postedOn
      ? [
          row,
          <ActionRow
            key={`${line.key}-date`}
            label={`Use payment date for ${line.description}`}
            disabled={busy}
            onClick={() => void run(() => setPostedOn(database, ws, line.transactionId, null))}
          />,
        ]
      : [row];
  };

  const subtotal = (minor: number) => (minor < 0 ? `−${money(-minor)}` : money(minor));

  return (
    <div>
      {/* The stepper is the first row of the band's one box; where there is no band (loading, searching) it is a box alone. */}
      {(searching || !s) && <InsetGroup>{stepper}</InsetGroup>}

      {searching && (
        <div data-testid="statement-search-results">
          {found.length === 0 ? (
            <p className="py-4 text-center text-subheadline text-[var(--ph-ink-3)]">{everything.isLoading ? 'Searching…' : 'No purchase or payment matches.'}</p>
          ) : (
            <InsetGroup header="Found" trailing={`${found.length}`}>
              {found.map((line) => (
                <InsetRow
                  key={line.key}
                  // A payment is not drawn on its statement: its hit opens the payment itself.
                  onClick={() => (isPaymentLine(line) ? openTransaction(line.transactionId) : openStatementOf(line))}
                  title={<NameWithMarks marks={<WorkspaceBadge book={badgeOf(line.transactionId)} />}>{line.description}</NameWithMarks>}
                  subtitle={[
                    line.occurredOn.slice(0, 4) === today.slice(0, 4) ? day(line.occurredOn) : dayYear(line.occurredOn),
                    line.instalment ? `instalment ${line.instalment.number} of ${line.instalment.of}` : null,
                    last4(line.cardId) ? `···· ${last4(line.cardId)}` : null,
                    `Statement ${day(statementOf(line).end)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  value={<span className="block text-right">{amount(line)}</span>}
                  valueTone="ink"
                />
              ))}
            </InsetGroup>
          )}
        </div>
      )}

      {!searching && s && <StatementBand statement={s} currency={currency} lead={stepper} onOpenPaid={paid && paidCount > 0 ? () => setPaidOpen(true) : undefined} paidMinor={paid?.totalMinor} />}

      {searching ? null : shown.length === 0 ? (
        <p className="pb-[18px] text-center text-subheadline text-[var(--ph-ink-3)]">Nothing on this statement.</p>
      ) : (
        groups.map((group) => {
          // How many of the section's charges show paid. A card alone on its account heads its one list Purchases.
          const charges = group.lines.filter(isCharge);
          const count = paidCountText(charges.filter((line) => showsPaid(line, cover)).length, charges.length);
          // One statement, split by card when the account carries more than one, the way the bank prints it.
          const header = group.title ? `${group.title}${group.digits ? ` ${group.digits}` : ''}` : count ? 'Purchases' : undefined;
          const trailing = group.title ? [subtotal(group.totalMinor), count].filter(Boolean).join(' · ') : (count ?? undefined);
          // Purchases whose card was never said are put right all at once, from the top of their own section.
          const assign =
            group.kind === 'unassigned' && plastic.length > 1 ? (
              <ActionRow label="Assign card" icon={<CreditCard size={16} aria-hidden />} disabled={busy} onClick={() => setAssigning(group.lines)} />
            ) : null;
          return (
            <section key={group.key} data-testid="statement-group" aria-label={header}>
              {phone ? (
                <InsetGroup header={header} trailing={trailing}>
                  {assign}
                  {group.lines.map(statementRow)}
                </InsetGroup>
              ) : (
                <Panel header={header} trailing={trailing} pad={false}>
                  {assign && <div className="border-b-[0.5px] border-[var(--ph-hair)]">{assign}</div>}
                  {table(group.lines)}
                </Panel>
              )}
            </section>
          );
        })
      )}

      {assigning && (
        <CardSheet
          title="Assign card"
          cards={plastic}
          footer={assignFooter(new Set(assigning.map((line) => line.transactionId)).size)}
          onPick={(cardId) => {
            // An instalment row names the purchase it came from: each purchase is set once.
            const ids = [...new Set(assigning.map((line) => line.transactionId))];
            setAssigning(null);
            void run(() => setTransactionsCard(database, ws, ids, cardId));
          }}
          onClose={() => setAssigning(null)}
        />
      )}

      {acting && (
        // One line's actions, each only when it applies: what a tap on the row opened before (an instalment's plan, first),
        // the receipt, the swipe's mark (or its taking back, as the ✓'s bubble does) and the two fixes a glyph offers. A
        // choice closes the sheet, then does its work.
        <Sheet grouped title={acting.description} onClose={() => setActing(null)}>
          <InsetGroup wide>
            {acting.instalment && (
              <ActionRow
                label="Open plan"
                icon={<CalendarRange size={16} aria-hidden />}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  openPlan(line);
                }}
              />
            )}
            {/* A plan bought before the card's records has no purchase to open (TF 136). */}
            {!acting.instalment?.noPurchase && (
              <ActionRow
                label={acting.instalment ? 'Open purchase' : 'Open receipt'}
                icon={<Receipt size={16} aria-hidden />}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  void navigate({ to: '/transactions/$transactionId', params: { transactionId: line.transactionId } });
                }}
              />
            )}
            {settleable(acting) && (
              <ActionRow
                label={markWord(acting)}
                icon={<CircleCheck size={16} aria-hidden />}
                disabled={busy}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  markPaidOff(line);
                }}
              />
            )}
            {unmarkable(acting) && (
              <ActionRow
                label={planRow(acting) ? 'Not paid' : acting.owedMinor < 0 ? 'Not settled' : 'Not paid off'}
                icon={<CircleX size={16} aria-hidden />}
                disabled={busy}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  void unmark(line);
                }}
              />
            )}
            {billableNext(acting) && (
              <ActionRow
                label="Billed next statement"
                icon={<CalendarArrowUp size={16} aria-hidden />}
                disabled={busy}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  void run(() => billOnNextStatement(database, ws, card.id, line.transactionId));
                }}
              />
            )}
            {acting.postedOn && (
              <ActionRow
                label="Use purchase date"
                icon={<Undo2 size={16} aria-hidden />}
                disabled={busy}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  void run(() => setPostedOn(database, ws, line.transactionId, null));
                }}
              />
            )}
            {assignable(acting) && (
              <ActionRow
                label="Assign card"
                icon={<CreditCard size={16} aria-hidden />}
                disabled={busy}
                onClick={() => {
                  const line = acting;
                  setActing(null);
                  setAssigning([line]);
                }}
              />
            )}
          </InsetGroup>
        </Sheet>
      )}

      {paidOpen && paid && (
        // The statement's payments: each opens as it does from Cashflow, to be changed or deleted there.
        <Sheet grouped title={`Paid · ${money(paid.totalMinor)}`} onClose={() => setPaidOpen(false)}>
          <div data-testid="statement-paid-sheet">
            {paid.entries.length > 0 && <InsetGroup wide footer={paid.during.length === 0 ? foot : undefined}>{paid.entries.flatMap(paidRow)}</InsetGroup>}
            {paid.during.length > 0 && (
              <InsetGroup wide header="During this statement" footer={[`Paid between its dates, so they came off the bill before it first.`, foot].filter(Boolean).join(' ')}>
                {paid.during.flatMap(paidRow)}
              </InsetGroup>
            )}
          </div>
        </Sheet>
      )}

      {bubbleLine && bubble && (
        <PaidBubble key={bubble.key} anchor={bubble.anchor} words={paidHowText(bubbleLine, cover) ?? 'Paid'} detail={bubbleDetail} actions={bubbleActions} onClose={() => setBubble(null)} />
      )}

      {unmarking && (
        <Sheet grouped title={planRow(unmarking) ? 'Paid' : unmarking.owedMinor < 0 ? 'Already settled' : 'Already paid off'} onClose={() => setUnmarking(null)}>
          <p className="px-[14px] pb-[10px] text-center text-footnote leading-[18px] text-[var(--ph-ink-3)]">
            {planRow(unmarking)
              ? `${unmarking.description} · ${unmarking.instalment!.number} of ${unmarking.instalment!.of} · ${money(unmarking.owedMinor)} is ticked paid. Not paid puts it back on what is owed.`
              : `${unmarking.description} · ${money(Math.abs(unmarking.owedMinor))} is marked ${settledWord(unmarking)}.`}
          </p>
          <button
            type="button"
            data-testid="statement-not-paid-off"
            disabled={busy}
            onClick={() => {
              const line = unmarking;
              setUnmarking(null);
              void unmark(line);
            }}
            className="ph-focus w-full rounded-[11px] bg-[var(--ph-surface)] py-[13px] text-body text-[var(--ph-alarm)]"
          >
            {planRow(unmarking) ? 'Not paid' : unmarking.owedMinor < 0 ? 'Not settled' : 'Not paid off'}
          </button>
        </Sheet>
      )}

      {/* Searching keeps the ticks but stands the bar down: the search field takes the top of the page. */}
      {!searching && chosen.length > 0 && (
        <SelectBarFrame label="Selected purchases" testId="statement-select-bar">
          <button type="button" aria-label="Clear" disabled={busy} onClick={() => setSelected(new Set())} className={`${SELECT_CIRCLE} text-[var(--ph-ink-2)]`}>
            <X size={19} aria-hidden />
          </button>
          {/* The ticked purchases' total, what Pay would pay, rather than how many (owner, 25 Nov 2026); the count stays for a reader. */}
          <span aria-live="polite" aria-label={`${signedMoney(chosenTotal)}, ${chosen.length} selected`} className="tabular min-w-0 flex-1 truncate text-center text-body font-semibold text-[var(--ph-ink)]">
            {signedMoney(chosenTotal)}
          </span>
          {/*
            Pay as the card's own Pay glyph, a circle matching Clear: the name stays for screen readers. It opens the
            same "Pay credit card" screen as the card's Pay, the ticked purchases listed under it (owner, 17 Nov 2026).
          */}
          {/* Purchases only: money back is ticked in Select to pay with, never to be marked settled from here. */}
          {chosenPurchases.some(settleable) && (
            <button type="button" aria-label="Paid off" disabled={busy} onClick={() => markChosenPaidOff(chosenPurchases.filter(settleable))} className={`${SELECT_CIRCLE} text-[var(--ph-tint)] disabled:text-[var(--ph-ink-3)]`}>
              <CircleCheck size={20} aria-hidden />
            </button>
          )}
          {payOffered && (
            <button type="button" aria-label="Pay" disabled={busy} onClick={() => void navigate(statementPayLink(card.id, cycle, today, chosen.map((line) => line.transactionId)))} className={`${SELECT_CIRCLE} text-[var(--ph-tint)] disabled:text-[var(--ph-ink-3)]`}>
              <Banknote size={20} aria-hidden />
            </button>
          )}
        </SelectBarFrame>
      )}

      <ErrorBox error={error ?? statement.error} />
      {noteShown && note && <ToastCard text={note} />}
      {clash && <ToastCard text="Money back pays only purchases nothing has paid part of" />}
      {paidUndo && <UndoToast icon="paid" testId="statement-paid-off-toast" text={paidUndo.text} onUndo={undoPaidOff} onDone={() => setPaidUndo(null)} />}
    </div>
  );
}
