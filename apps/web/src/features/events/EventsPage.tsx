import { isoDate } from '@expanses/core';
import { type EventRow, type SharedEventSummary } from '@expanses/db';
import { Link } from '@tanstack/react-router';
import { CalendarRange, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { usePhone, useSideways } from '../../app/use-phone';
import { Empty, ErrorBox, Money } from '../../ui';
import {
  type GroupChild,
  InsetGroup,
  LargeTitle,
  ProgressBar,
  ROW_ICON,
  ROW_PAD_X,
  ROW_PAD_Y,
  rowHeight,
  SCREEN,
} from '../../ui/native';
import { EventModeGroup } from './EventMode';
import { takesEventMode } from './event-mode';
import { eventListLine } from './plan-view';
import { useEventPlan, useEvents } from './queries';
import { useSharedEventSummaries, useSharedEventView } from './shared-queries';
import { useOpenBookReadOnly } from '../sharing/queries';
import { DesktopEvents } from './DesktopEvents';
import { useNewEvent } from './NewEventFlow';
import { eventDates, eventStatus } from './event-dates';

/** How long a press on an event is held before it opens the event's Event mode. */
const HOLD_MS = 450;

// Where an event's dates and standing are written: kept in their own module so the Mac pages read them without a cycle.
export { eventDates, eventStatus };

/**
 * One event as a card: what it is still to buy, what it has spent against the plan, and a thin bar when it has one.
 *
 * Every word and every figure is `eventListLine`'s — the same reading the event's own screens use, so a card and the
 * page it opens can never disagree. No items is no plan at all, not a plan of nought: such an event says what it
 * cost, says "spent", and is measured against nothing, because there is nothing to measure it against.
 */
function EventListRow({ event, today, position, shared, ready }: GroupChild & { event: EventRow; today: string; shared?: SharedEventSummary; ready: boolean }) {
  const { ws } = useApp();
  // Until the shared events are known, a shared one is not yet told apart: its local plan is not read meanwhile.
  const plan = useEventPlan(shared || !ready ? null : event.id).data;
  const line = plan ? eventListLine(plan, ws.baseCurrency, event.planOff) : null;
  // A shared event's figure is what the trip spent, in its own currency (shared events §6), as its page's header says.
  const spent = useSharedEventView(shared ? event.id : null).data;
  const of = line?.ofMinor ?? null;
  /*
   * Hold an event: its Event mode, in a sheet over the list (screen 1's group, as on the event's page). A hold's release
   * is the hold's, never a tap that opens the event; a long press the system reads as its own is a hold too.
   */
  const [holding, setHolding] = useState(false);
  // A shared event that is Done, left or read-only here takes nothing new, so holding it offers no switch (fix round 1, M3).
  const readOnly = useOpenBookReadOnly();
  const offersMode = !readOnly && (!shared || (!!spent && takesEventMode(spent)));
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const stopHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  useEffect(() => stopHold, []);
  return (
    <div className="relative">
      {position?.separator && (
        <span aria-hidden className="pointer-events-none absolute top-0 right-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: ROW_PAD_X + ROW_ICON + 10 }} />
      )}
      {/* The kit's row, with room for the lines an event carries: the dates and where it stands, what the plan still
          wants, what came back — each its own line rather than one truncated subtitle, since every one is a figure. */}
      <Link
        to="/events/$eventId"
        params={{ eventId: event.id }}
        className="ph-focus-inset block w-full select-none"
        style={{ minHeight: rowHeight(true), padding: `${ROW_PAD_Y}px ${ROW_PAD_X}px`, WebkitTouchCallout: 'none' }}
        data-testid="event-row"
        onPointerDown={(e) => {
          if (e.button !== 0 || !offersMode) return;
          held.current = false;
          stopHold();
          holdTimer.current = setTimeout(() => {
            holdTimer.current = null;
            held.current = true;
            setHolding(true);
          }, HOLD_MS);
        }}
        onPointerUp={stopHold}
        onPointerCancel={stopHold}
        onPointerLeave={stopHold}
        onContextMenu={(e) => {
          if (!offersMode) return;
          e.preventDefault();
          stopHold();
          held.current = true;
          setHolding(true);
        }}
        onClick={(e) => {
          if (!held.current) return;
          e.preventDefault();
          held.current = false;
        }}
      >
        <span className="flex w-full items-center gap-[10px]">
          <span
            aria-hidden
            className="flex shrink-0 items-center justify-center rounded-full bg-[var(--ph-info-panel)] text-[var(--ph-info-ink)]"
            style={{ width: ROW_ICON, height: ROW_ICON }}
          >
            <CalendarRange size={15} strokeWidth={2.2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-subheadline leading-[20px] font-medium text-[var(--ph-ink)]">{event.name}</span>
            <span className="mt-[2px] flex items-center gap-[6px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">
              <span className="truncate">{eventDates(event)}</span>
            </span>
            {/* The figure on the right is clamped at nought, so what the clamp swallowed is said here rather than
                left as a silent nought — the same both-sided rule the event's own screens keep under their ring. */}
            {line?.backLine && <span className="block truncate text-footnote leading-[16px] text-[var(--ph-up-tone)]">{line.backLine}</span>}
          </span>
          {line && (
            <span className="tabular shrink-0 text-right">
              <Money minor={line.amountMinor} currency={ws.baseCurrency} className="block text-subheadline leading-[20px] text-[var(--ph-ink)]" />
              <span className="block text-footnote leading-[16px] text-[var(--ph-ink-3)]">
                {of === null ? 'spent' : <>of <Money minor={of} currency={ws.baseCurrency} /></>}
              </span>
            </span>
          )}
          {shared && spent && (
            <span className="tabular shrink-0 text-right" data-testid="event-shared-spent">
              <Money minor={spent.spentMinor} currency={spent.currency} className="block text-subheadline leading-[20px] text-[var(--ph-ink)]" />
              <span className="block text-footnote leading-[16px] text-[var(--ph-ink-3)]">spent</span>
            </span>
          )}
          <span aria-hidden className="shrink-0 text-body leading-none text-[var(--ph-chevron)]">
            {'›'}
          </span>
        </span>
        {/* A plan can add up to nought — a list of things each priced at nothing — and nothing is not a bar that is
            full. The kit's bar reads the fraction itself and never divides by nought; the figure arrives clamped
            from `eventListLine`, so this screen has no clamp of its own to remember. */}
        {plan?.hasPlan && line && (
          <span className="mt-[8px] block" style={{ marginLeft: ROW_ICON + 10, marginRight: 16 }}>
            <ProgressBar currentMinor={line.amountMinor} targetMinor={of ?? 0} label={`${event.name} against its plan`} />
          </span>
        )}
      </Link>
      {holding && (
        <Sheet grouped title={event.name} onClose={() => setHolding(false)}>
          <EventModeGroup event={event} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * Events: on a wide screen (not a phone, not a phone held sideways) the Mac cards page (`DesktopEvents`), else the phone's
 * list below.
 */
export function EventsPage() {
  const phone = usePhone();
  const sideways = useSideways();
  return !phone && !sideways ? <DesktopEvents /> : <PhoneEventsPage />;
}

/**
 * Events: a birth, a wedding, a renovation, a trip, Lebaran.
 *
 * Spending on an event lands across many categories and a few weeks, so no monthly line ever sees the whole of it.
 * Each event is read on its own screen, built like Cashflow; this one lists them, the running ones first.
 */
function PhoneEventsPage() {
  const events = useEvents();
  const summaryRead = useSharedEventSummaries();
  const summaries = summaryRead.data ?? {};
  const today = isoDate();
  const phone = usePhone();
  const create = useNewEvent();

  const all = events.data ?? [];
  const current = all.filter((event) => eventStatus(event, today) !== 'Done');
  // The most recent first: last month's trip is what is looked back on, not the one from years ago.
  const past = all.filter((event) => eventStatus(event, today) === 'Done').reverse();

  return (
    <div className={SCREEN}>
      <LargeTitle
        title="Events"
        // The same glyph at every width, under the name each width has always announced: a phone's "New event",
        // a desktop's "Add an event".
        actions={[{ key: 'new', label: phone ? 'New event' : 'Add an event', glyph: <Plus size={22} aria-hidden />, run: create.start }]}
      />
      <ErrorBox error={create.error ?? events.error} />

      {create.overlay}

      {events.isSuccess && all.length === 0 && (
        <Empty action={{ label: 'New event', run: create.start }}>
          No events yet. A birth, a wedding, a renovation, a trip — anything that spends across categories.
        </Empty>
      )}

      {current.length > 0 && (
        <InsetGroup header="Now and next">
          {current.map((event) => (
            <EventListRow key={event.id} event={event} today={today} shared={summaries[event.id]} ready={!summaryRead.isPending} />
          ))}
        </InsetGroup>
      )}
      {past.length > 0 && (
        <InsetGroup header="Past">
          {past.map((event) => (
            <EventListRow key={event.id} event={event} today={today} shared={summaries[event.id]} ready={!summaryRead.isPending} />
          ))}
        </InsetGroup>
      )}
    </div>
  );
}
