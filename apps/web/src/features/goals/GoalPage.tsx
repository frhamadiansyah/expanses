import { formatMinor, isoDate, sheetSectionOf } from '@expanses/core';
import { type GoalLinkRow, leaveSharedGoal, retagTrade, setStagePaid } from '@expanses/db';
import { useNavigate, useParams } from '@tanstack/react-router';
import { ArrowRightLeft, CalendarClock, Check, DoorOpen, HandCoins, MoreHorizontal, Pencil, PiggyBank, Plus, ShoppingBag, Tag, Undo2 } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { useInvalidateAll } from '../../lib/queries';
import { ErrorBox, Money } from '../../ui';
import { ActionButtons, type CornerAction, InsetGroup, InsetRow, Panel, PushedTitle, type RoundAction, SCREEN } from '../../ui/native';
import { UseBar } from '../budget/budget-rows';
import { KeyItem } from '../bills/RepeatingBills';
import { useAssetValues, useTrades } from '../networth/queries';
import { rowKindOf } from '../networth/sheet-drawers';
import { assetKindTile } from '../ownables/catalogue-view';
import { FundingAccountRow, FundingCurrencyRow, FundingRow } from './funding';
import { fundingLines } from './funding-lines';
import { TagPurchaseSheet } from './FundingSheet';
import { applyTagChanges } from './goal-tags';
import { SetAsideSheet } from './SetAside';
import { MonthlySheet, MoveSheet, TakeBackSheet, useHasTaggedPurchase, UseSheet } from './GoalSheets';
import { setAsideOf } from './goal-actions';
import { cardHistory, dayMonth, fundedWindow, type GoalCard, goalCard, historyDay, monthsLeftLabel, stageShares } from './goal-cards';
import { fundingGroups, type FundingGroup, GOAL_SHARING_COPY, heroSegments } from './goal-sharing';
import { useDraws, useEarmarks, useGoalDue, useGoalHistory, useGoalPlans, useGoalShare, usePrivateCopy, useReserveGoalMonths } from './queries';
import { keptInRow, notInYet } from './goal-monthly';
import { useAccounts } from '../../lib/queries';
import { bareFigure } from '../networth/debt-rows';

/** A goal's saved part, on track: the goals' colour in the chosen palette (owner, 28 Nov 2026); behind is the warn orange. */
const GOAL_COLOUR = 'var(--chart-goal)';
/** How much of the goal colour each other member's shade keeps, the partner first: lighter for each one after. */
const MEMBER_SHADES = [50, 32, 20, 12] as const;
/** A shared goal's other member's colour: the goal colour mixed toward white, the partner half of the way. */
const memberShade = (place: number): string => `color-mix(in srgb, ${GOAL_COLOUR} ${MEMBER_SHADES[Math.min(place, MEMBER_SHADES.length - 1)]}%, white)`;

export function GoalRoute() {
  const { goalId } = useParams({ from: '/goals/$goalId' });
  return <GoalPage goalId={goalId} />;
}

/**
 * Under the figure, when the goal was whole before it lent money — when it was whole before it lent money — the days it stood whole,
 * said as a fact rather than a failure (spec §7.2). The figures are the readers' own; nothing is worked out here.
 */
function ShortNote({ card, stood }: { card: GoalCard; stood: ReturnType<typeof fundedWindow> }) {
  // What an account is missing is the red part of the bar and its key line, never words here (owner, 28 Nov 2026).
  if (card.shortLines.length === 0) return null;
  return (
    <>
      {stood && (
        <span className="mt-[2px] block text-[var(--ph-ink-3)]">
          <span className="block">
            {stood.from === null
              ? `Fully funded until ${dayMonth(stood.until)}`
              : stood.from === stood.until
                ? `Fully funded on ${dayMonth(stood.until)}`
                : `Fully funded ${dayMonth(stood.from)} – ${dayMonth(stood.until)}`}
          </span>
          <span className="block">
            <Money minor={stood.amountMinor} currency={stood.currency} /> went to {stood.description}. Put it back and the fund is complete again.
          </span>
        </span>
      )}
    </>
  );
}

/**
 * A goal on its own: the figure, its stages, what funds it and what has happened to it — everything the list
 * had no room for. The list is where goals are read as a set; this is where one is read on its own.
 */
export function GoalPage({ goalId }: { goalId: string }) {
  const { database, ws } = useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const goBack = useBack('/goals');
  const [tagging, setTagging] = useState(false);
  const trades = useTrades().data ?? [];
  const today = isoDate();
  const summary = useGoalPlans(today);
  const earmarks = useEarmarks();
  const history = useGoalHistory().data ?? {};
  // A history line's key is its draw's id, so a borrow can be asked whether the goal was whole when it was taken.
  const wholeBorrows = new Set((useDraws().data ?? []).filter((draw) => draw.intent === 'borrow' && draw.wasWhole).map((draw) => draw.id));
  const [settingAside, setSettingAside] = useState(false);
  // The one sheet open from the round actions or the ⋯, if any.
  const [open, setOpen] = useState<'use' | 'monthly' | 'take-back' | 'move' | null>(null);
  const hasPurchase = useHasTaggedPurchase(goalId);
  const [error, setError] = useState<unknown>(null);
  const share = useGoalShare(goalId).data ?? null;
  useReserveGoalMonths();
  const goalDue = useGoalDue(goalId).data ?? null;
  const accountRows = useAccounts().data ?? [];
  const assetValues = useAssetValues(today).data ?? [];
  // The multicurrency accounts opened on Funded by, by row key: shut to begin with.
  const [openAccounts, setOpenAccounts] = useState<ReadonlySet<string>>(new Set());

  const plans = summary.data?.plans ?? [];
  const plan = plans.find((row) => row.goalId === goalId);
  // A goal stopped being shared while a link to it was kept: this phone's private copy is the way on (C30).
  const copy = usePrivateCopy(goalId, !!summary.data && !plan).data ?? null;

  async function togglePaid(stageId: string, paid: boolean) {
    await setStagePaid(database, ws, stageId, paid ? null : today);
    await invalidate();
  }

  if (!summary.data) {
    return (
      <div className={SCREEN}>
        <ErrorBox error={summary.error} />
      </div>
    );
  }

  if (!plan) {
    // Archived, or a link kept from before it was: the way out is the list, not a dead end.
    return (
      <div className={SCREEN}>
        <PushedTitle title="Goal not here" back="Goals" backTo="/goals" />
        <InsetGroup footer={copy ? GOAL_SHARING_COPY.noLongerShared : 'It may have been archived. Its tagged purchases keep their history.'}>
          {copy && <InsetRow title={GOAL_SHARING_COPY.openCopy} to="/goals/$goalId" params={{ goalId: copy }} />}
          <InsetRow title="Back to Goals" to="/goals" />
        </InsetGroup>
      </div>
    );
  }

  const card = goalCard(plan, { me: share?.state === 'on' ? share.me : null, baseCurrency: ws.baseCurrency });
  const currency = plan.currency;
  const warn = card.statusTone === 'warn';
  const full = history[card.goalId] ?? [];
  const { stood } = cardHistory(full, (key) => wholeBorrows.has(key));
  // A goal of one payment has no Stages group, so its paid mark waits behind the ⋯.
  const only = card.stageLines.length === 1 ? card.stageLines[0]! : null;

  const held = setAsideOf(earmarks.data ?? [], goalId).length > 0;
  const others = plans.filter((row) => row.goalId !== goalId);
  const shared = share !== null && share.state === 'on';
  const leaves = shared && !share.isSharer;
  async function leave() {
    if (!window.confirm(GOAL_SHARING_COPY.leaveConfirm(card.name))) return;
    try {
      await leaveSharedGoal(database, ws, goalId);
      await invalidate();
      await navigate({ to: '/goals' });
    } catch (e) {
      setError(e);
    }
  }
  const menu: CornerAction[] = [
    { key: 'edit', label: 'Edit', glyph: <Pencil size={18} aria-hidden />, run: () => void navigate({ to: '/goals/$goalId/edit', params: { goalId } }) },
    ...(held ? [{ key: 'take-back', label: 'Take back', glyph: <HandCoins size={18} aria-hidden />, run: () => setOpen('take-back') }] : []),
    ...(others.length > 0 && (held || hasPurchase)
      ? [{ key: 'move', label: 'Move to another goal', glyph: <ArrowRightLeft size={18} aria-hidden />, run: () => setOpen('move') }]
      : []),
    ...(only && card.kind !== 'emergency'
      ? [
          only.state === 'paid'
            ? { key: 'unpaid', label: 'Mark not paid', glyph: <Undo2 size={18} aria-hidden />, run: () => void togglePaid(only.stageId, true) }
            : { key: 'paid', label: 'Mark paid', glyph: <Check size={18} aria-hidden />, run: () => void togglePaid(only.stageId, false) },
        ]
      : []),
    ...(leaves ? [{ key: 'leave', label: GOAL_SHARING_COPY.leaveRow, glyph: <DoorOpen size={18} aria-hidden />, run: () => void leave() }] : []),
  ];
  const actions: CornerAction[] = [{ key: 'more', label: 'More', glyph: <MoreHorizontal size={20} aria-hidden />, menu }];

  // Reserve opens the form's set-aside part; tagging happens on a buy, retagged from its ⋮ on the holding's page,
  // so Tag a purchase opens the same list of buys as the form's Funding sheet and tags the pick at once. Use is there
  // only while something is set aside to use.
  const round: RoundAction[] = [
    {
      key: 'set-aside',
      label: 'Reserve',
      glyph: <PiggyBank size={20} aria-hidden />,
      run: () => setSettingAside(true),
    },
    { key: 'tag', label: 'Tag', glyph: <Tag size={20} aria-hidden />, run: () => setTagging(true) },
    ...(held ? [{ key: 'use', label: 'Use', glyph: <ShoppingBag size={20} aria-hidden />, run: () => setOpen('use') }] : []),
    { key: 'monthly', label: 'Monthly', glyph: <CalendarClock size={20} aria-hidden />, run: () => setOpen('monthly') },
  ];

  // The last row of Funded by, private or shared (the member's own group): the ＋ in the same circle the accounts above
  // wear, so the row reads as one of the list (owner, 28 Nov). It opens the same Reserve sheet as the round button.
  const reserveRow = (
    <InsetRow
      key="set-aside"
      testId="goal-set-aside-row"
      icon={<Plus size={16} aria-hidden className="text-[var(--ph-tint)]" />}
      title={<span className="text-[var(--ph-tint)]">{GOAL_SHARING_COPY.setAsideRow}</span>}
      chevron={false}
      onClick={() => setSettingAside(true)}
    />
  );

  const shares = stageShares(card);
  const due = card.kind === 'emergency' ? null : card.targetMinor > 0 || !card.done ? card.dueLabel : null;
  // The three parts of the bar: what is marked paid, what is held, what is left. Held money never pushes past the whole.
  const paidShare = card.targetMinor > 0 ? Math.min(1, card.paidMinor / card.targetMinor) : 0;
  const savedShare = card.targetMinor > 0 ? Math.min(1 - paidShare, card.currentMinor / card.targetMinor) : 0;
  // What the Kept in account is missing of what is reserved there: red after the saved part, out of To go.
  const missingShare = card.targetMinor > 0 ? Math.min(1 - paidShare - savedShare, card.missingMinor / card.targetMinor) : 0;
  const toGoMinor = card.targetMinor > 0 ? Math.max(0, card.targetMinor - card.paidMinor - card.currentMinor - card.missingMinor) : 0;
  const missingSegment = missingShare > 0 ? [{ share: missingShare, colour: 'var(--mean-bad)' }] : [];
  const missingKeys = card.missingLines.map((line) => (
    <KeyItem key={`missing-${line.accountId}`} colour="var(--mean-bad)" label={notInYet(line.accountName)} minor={line.missingMinor} currency={currency} testId="goal-missing" />
  ));
  // A Monthly kept in an account: its figure stands where the months left would, "2.300.000 a month" (mockup §14).
  const keptIn = goalDue?.active && goalDue.keptInAccountId ? goalDue : null;
  const keptInName = keptIn ? (accountRows.find((account) => account.id === keptIn.keptInAccountId)?.name ?? 'Account') : null;
  // A shared goal: one bar segment and one Funded-by group per member with money (C33); a private goal keeps its three parts.
  const otherMembers = share?.members.filter((member) => member.memberId !== share.me) ?? [];
  const groups: FundingGroup[] = shared ? fundingGroups(plan.links, otherMembers, share.me) : [];
  const meGroup: FundingGroup = groups.find((group) => group.memberId === null) ?? { memberId: null, label: 'Me', subtotalMinor: 0, links: [] };
  const sharedGroups = shared ? [meGroup, ...groups.filter((group) => group.memberId !== null)] : [];
  // The other members in lighter shades of the goal colour (owner, 28 Nov 2026, 3c): the bar still reads as one goal.
  const memberPlace = new Map(groups.filter((group) => group.memberId !== null).map((group, place) => [group.memberId!, place]));
  const colourOf = (key: string) =>
    key === 'paid'
      ? 'var(--ph-ink-3)'
      : key === 'to-go'
        ? 'color-mix(in srgb, var(--ph-ink-3) 35%, transparent)'
        : key === 'me'
          ? warn
            ? 'var(--mean-warn)'
            : GOAL_COLOUR
          : memberShade(memberPlace.get(key) ?? 0);
  const segments = shared ? heroSegments(card.paidMinor, groups, card.targetMinor).filter((segment) => segment.minor > 0) : [];
  const right =
    card.coverLabel ??
    (keptIn && plan.goal.standingMonthlyMinor > 0 ? `${bareFigure(plan.goal.standingMonthlyMinor, currency)} a month` : card.monthsLeft !== null ? monthsLeftLabel(card.monthsLeft) : null);

  // A Funded-by row's circle: the drawing Net worth gives the account or holding, read off its kind. Another member's
  // line names an account this phone does not have, so it wears the plain drawing of a money account or a holding.
  const glyph = (accountId: string, kind: GoalLinkRow['kind'] | 'account'): ReactNode => {
    const value = assetValues.find((row) => row.accountId === accountId);
    const subtype = value?.subtype ?? accountRows.find((account) => account.id === accountId)?.subtype;
    const code = value?.coretaxCode ?? null;
    const section = subtype ? sheetSectionOf({ code, subtype }) : kind === 'tagged' ? '' : 'liquid';
    const Glyph = assetKindTile(section, subtype ? rowKindOf(section, { accountId, code }, () => subtype).key : '');
    return <Glyph size={16} aria-hidden />;
  };
  const toggleAccount = (key: string) =>
    setOpenAccounts((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  // One row per account (2026-11-14): a multicurrency account's currencies fold under its own row, opened by a tap.
  const fundingRows = (links: readonly GoalLinkRow[], group: string) =>
    fundingLines(links, accountRows, plan.currency).map((line) => {
      if (line.type === 'link') return <FundingRow key={line.key} link={line.link} goalCurrency={plan.currency} icon={glyph(line.link.accountId, line.link.kind)} />;
      const key = `${group}:${line.key}`;
      const isOpen = openAccounts.has(key);
      return (
        <Fragment key={line.key}>
          <FundingAccountRow line={line} goalCurrency={plan.currency} icon={glyph(line.accountId, 'account')} open={isOpen} onToggle={() => toggleAccount(key)} />
          {isOpen && line.children.map((child, index) => <FundingCurrencyRow key={child.key} child={child} tree={{ first: index === 0, last: index === line.children.length - 1 }} />)}
        </Fragment>
      );
    });

  return (
    <div className={SCREEN} data-testid="goal-page">
      <PushedTitle title={card.name} back="Goals" onBack={goBack} actions={actions} />
      <ErrorBox error={summary.error ?? error} />

      {/* Still needed unclamped: an over-funded goal's take back reads no figure still needed (the bar clamps only for show). */}
      {settingAside && (
        <SetAsideSheet
          goal={plan.goal}
          earmarks={earmarks.data ?? []}
          neededMinor={card.targetMinor > 0 ? card.targetMinor - card.paidMinor - card.currentMinor : null}
          onDone={() => setSettingAside(false)}
        />
      )}

      {tagging && (
        <TagPurchaseSheet
          goalId={goalId}
          tagged={trades.filter((trade) => trade.goalId === goalId).map((trade) => trade.id)}
          onPickMany={(tradeIds) =>
            // Returned, so the sheet stays until the tags are written: leaving the page straight after could drop them.
            applyTagChanges((tradeId, to) => retagTrade(database, ws, tradeId, to), goalId, { tag: tradeIds, untag: [] }).then(({ failed }) => {
              invalidate();
              if (failed.length > 0) setError(new Error(failed[0]!.message));
            })
          }
          onClose={() => setTagging(false)}
        />
      )}
      {open === 'use' && <UseSheet plan={plan} earmarks={earmarks.data ?? []} onClose={() => setOpen(null)} />}
      {open === 'monthly' && <MonthlySheet plan={plan} onClose={() => setOpen(null)} />}
      {open === 'take-back' && <TakeBackSheet plan={plan} earmarks={earmarks.data ?? []} onClose={() => setOpen(null)} />}
      {open === 'move' && <MoveSheet plan={plan} others={others} earmarks={earmarks.data ?? []} onClose={() => setOpen(null)} />}

      <Panel wide className="space-y-3" testId="goal-card">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-caption font-semibold tracking-[0.08em] text-[var(--ph-ink-3)] uppercase">{card.name}</p>
          <span data-testid="goal-status" className={'shrink-0 text-footnote leading-[18px] font-medium ' + (warn ? 'text-[var(--ph-warn-tone)]' : 'text-[var(--ph-up-tone-ink)]')}>
            {card.statusLabel}
          </span>
        </div>
        {/* Who shares it is said by the key under the bar, one line a person (owner, 28 Nov): no line of names here. */}
        <div>
          <p className="tabular truncate text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]" data-testid="goal-target">
            {formatMinor(card.targetMinor > 0 ? card.targetMinor : card.currentMinor, currency)}
          </p>
          {(due || right) && (
            <div className="flex items-baseline justify-between gap-3 text-footnote leading-[18px] text-[var(--ph-ink-3)]">
              {/* An emergency fund has no due date: its cover then stands where the date would, under the figure, as drawn. */}
              <span>{due ?? right}</span>
              {due && right && <span className="shrink-0">{right}</span>}
            </div>
          )}
        </div>
        {/* One bar, left to right: paid, then saved, then what is to go. Saving more than is asked fills it, never past. */}
        <UseBar
          share={card.done ? 1 : Math.min(1, card.progressPercent / 100)}
          height={6}
          warn={warn}
          label={`${card.name} progress`}
          segments={
            shared && card.targetMinor > 0
              ? [...segments.filter((segment) => segment.key !== 'to-go').map((segment) => ({ share: Math.min(1, segment.minor / card.targetMinor), colour: colourOf(segment.key) })), ...missingSegment]
              : card.targetMinor > 0
              ? [
                  { share: paidShare, colour: 'var(--ph-ink-3)' },
                  { share: savedShare, colour: warn ? 'var(--mean-warn)' : GOAL_COLOUR },
                  ...missingSegment,
                ]
              : undefined
          }
        />
        <ul className="flex flex-col text-footnote leading-[26px] text-[var(--ph-ink-3)]">
          {shared &&
            segments.map((segment) => <KeyItem key={segment.key} colour={colourOf(segment.key)} label={segment.label} minor={segment.minor} currency={currency} testId={`goal-seg-${segment.key}`} />)}
          {!shared && card.paidMinor > 0 && <KeyItem colour="var(--ph-ink-3)" label="Paid" minor={card.paidMinor} currency={currency} testId="goal-paid" />}
          {!shared && <KeyItem colour={warn ? 'var(--mean-warn)' : GOAL_COLOUR} label="Saved" minor={card.currentMinor} currency={currency} testId="goal-saved" />}
          {missingKeys}
          {!shared && toGoMinor > 0 && <KeyItem colour="color-mix(in srgb, var(--ph-ink-3) 35%, transparent)" label="To go" minor={toGoMinor} currency={currency} testId="goal-togo" />}
        </ul>
        {card.shortLines.length > 0 && stood && (
          <p className="text-footnote leading-[18px]">
            <ShortNote card={card} stood={stood} />
          </p>
        )}
      </Panel>

      <ActionButtons actions={round} />

      {card.stageLines.length > 1 && (
        <InsetGroup wide header="Stages">
          {card.stageLines.map((line, index) => (
            /* Read-only: a payment is marked paid in Edit goal, on its own sheet. */
            <InsetRow
              key={line.stageId}
              testId="stage-line"
              title={`${line.when} · ${line.name}`}
              // Under the whole row, so every stage's bar ends at the same place whatever its figures' width (owner, 28 Nov).
              below={<UseBar share={shares[index]!} label={`${line.name} progress`} />}
              value={
                <span className="block text-right">
                  <Money minor={line.targetMinor} currency={currency} />
                  <span className="block text-footnote leading-[16px] text-[var(--ph-ink-3)]">
                    {formatMinor(line.todayMinor, currency)} today · {line.stateLabel}
                  </span>
                </span>
              }
              valueTone="ink"
              chevron={false}
            />
          ))}
        </InsetGroup>
      )}

      {/* Monthly (mockup §14): how much, where it waits, which day — reserved by itself, nothing to tap. With none set up
          it says None, and the row still opens the sheet, where Needed a month is read (owner, 28 Nov 2026). */}
      <InsetGroup wide>
        {keptIn && keptInName ? (
          <InsetRow
            title={keptInRow(keptInName, keptIn.day).title}
            subtitle={keptInRow(keptInName, keptIn.day).subtitle}
            value={<Money minor={plan.goal.standingMonthlyMinor} currency={currency} />}
            valueTone="ink"
            onClick={() => setOpen('monthly')}
            testId="goal-monthly-row"
          />
        ) : (
          <InsetRow
            title="Monthly"
            value={plan.goal.standingMonthlyMinor > 0 ? <Money minor={plan.goal.standingMonthlyMinor} currency={currency} /> : 'None'}
            valueTone={plan.goal.standingMonthlyMinor > 0 ? 'ink' : 'ink-3'}
            onClick={() => setOpen('monthly')}
            testId="goal-monthly-row"
          />
        )}
      </InsetGroup>

      {/* What funds the goal, with no header of its own (owner, 28 Nov): a shared goal's groups are headed by whose they are. */}
      <section className="w-full" data-testid="goal-funding">
        {shared ? (
          sharedGroups.map((group) => (
            <InsetGroup key={group.memberId ?? 'me'} wide header={group.label} trailing={<Money minor={group.subtotalMinor} currency={currency} />}>
              {fundingRows(group.links, group.memberId ?? 'me')}
              {group.memberId === null && reserveRow}
            </InsetGroup>
          ))
        ) : (
        <InsetGroup wide>
          {plan.links.length === 0 ? (
            <InsetRow title="Nothing yet" subtitle="Tag a purchase or reserve money." chevron={false} />
          ) : (
            fundingRows(plan.links, 'me')
          )}
          {/* A private goal's list ends as a shared goal's own group does, so every Funded by reads the same (owner, 28 Nov). */}
          {reserveRow}
        </InsetGroup>
        )}
      </section>

      {card.riskWarning && <p className="mb-[10px] px-[4px] text-footnote leading-[16px] text-[var(--ph-warn)]">{card.riskWarning}</p>}
      {/* The short part of the old warning is said under the figure and on the Funded-by row; only the no-rate sentence is left. */}
      {plan.unconvertedWarning && <p className="mb-[10px] px-[4px] text-footnote leading-[16px] text-[var(--ph-warn)]">{plan.unconvertedWarning}</p>}

      {full.length > 0 && (
        <InsetGroup wide>
          <InsetRow
            title="History"
            value={`${full.length} ${full.length === 1 ? 'entry' : 'entries'}`}
            onClick={() => void navigate({ to: '/goals/$goalId/history', params: { goalId } })}
          />
        </InsetGroup>
      )}

    </div>
  );
}
