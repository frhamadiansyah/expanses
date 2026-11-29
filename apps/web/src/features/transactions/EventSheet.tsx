import { Link } from '@tanstack/react-router';
import { Check, Plane } from 'lucide-react';
import { Sheet } from '../../app/Sheet';
import { RowGlyph } from './FormRow';
import { useEvents } from '../events/queries';
import { useSharedEventSummaries } from '../events/shared-queries';

/**
 * Which event this spending belongs to — §4's Event row, as its own screen.
 *
 * "None" is a row rather than a cross in the corner: taking a transaction back out of an event is as ordinary
 * as putting it in, and a choice that can only be made and never unmade is a trap.
 *
 * `useEvents` is read rather than a second query of its own: an event spans workspaces, and `useEvents` is the one
 * place that knows to read it owner-wide.
 *
 * Shared events come first, under their own heading, then the private ones (owner, 26 Nov 2026): a shared event turns
 * the Add form's rows to the event's, a private one only fills the Event row, and the list says which is which. A local `useQuery(['events', …])` would answer from the same cache key
 * with different rows, and the two screens would then disagree about which events exist.
 *
 * The list's select mode opens it too, for "Add to event…": there the choice is only which event, so it is titled for
 * that and has no "None" row — taking rows out is the bar's own "Remove from event", beside it.
 */
export function EventSheet({
  value,
  onPick,
  onClose,
  title = 'Event',
  withNone = true,
  sharedOnly = false,
}: {
  value: string;
  onPick: (eventId: string) => void;
  onClose: () => void;
  title?: string;
  /** The "None" row, for a form whose Event can be cleared. */
  withNone?: boolean;
  /**
   * A shared workspace's spending: only shared events are offered (sync gaps D1). A tag to a private event would stay on
   * this phone alone and take the purchase out of this phone's totals only; into a shared event it moves instead.
   */
  sharedOnly?: boolean;
}) {
  const query = useEvents();
  const shared = useSharedEventSummaries().data ?? {};
  const events = (query.data ?? []).filter((event) => !sharedOnly || shared[event.id] !== undefined);
  // Newest first: the trip you are on is the one you are recording against, and it is the last one opened.
  const newestFirst = [...events].sort((a, b) => (a.startsOn < b.startsOn ? 1 : a.startsOn > b.startsOn ? -1 : 0));
  const sharedEvents = newestFirst.filter((event) => shared[event.id] !== undefined);
  const privateEvents = newestFirst.filter((event) => shared[event.id] === undefined);
  const none = withNone ? [{ id: '', name: 'None', startsOn: '' }] : [];
  // Headed only once there is a shared event to tell apart; a list of private events alone is one list, as it was.
  const groups =
    sharedEvents.length === 0
      ? [{ key: 'private', title: undefined, events: [...none, ...privateEvents] }]
      : [
          ...(none.length > 0 ? [{ key: 'none', title: undefined, events: none }] : []),
          { key: 'shared', title: 'Shared', events: sharedEvents },
          ...(privateEvents.length > 0 ? [{ key: 'private', title: 'Private', events: privateEvents }] : []),
        ];
  const choose = (eventId: string) => {
    onPick(eventId);
    onClose();
  };
  return (
    <Sheet grouped title={title} onClose={onClose}>
      {sharedOnly && <p className="px-1 pb-2 text-footnote text-[var(--ph-ink-3)]">A shared workspace’s spending goes only into a shared event, the same on every phone.</p>}
      {!withNone && query.isSuccess && events.length === 0 && (
        <p className="px-1 text-subheadline text-[var(--ph-ink-3)]">
          No events yet.{' '}
          <Link to="/events" className="font-medium text-[var(--ph-tint)]">
            Make one under Events<span aria-hidden> ›</span>
          </Link>
        </p>
      )}
      <div className="flex flex-col gap-[18px]">
        {groups.map((group) => (
          <section key={group.key} aria-label={group.title}>
            {group.title && <h3 className="mb-[6px] px-[14px] text-caption font-semibold tracking-[0.06em] text-[var(--ph-ink-3)] uppercase">{group.title}</h3>}
            <ul className="overflow-hidden rounded-[11px] bg-[var(--ph-surface)] [&>li+li>button>.ph-row-body]:border-t-[0.5px] [&>li+li>button>.ph-row-body]:border-[var(--ph-hair)]">
              {group.events.map((event) => (
                <li key={event.id || 'none'}>
                  <button
                    type="button"
                    aria-label={event.name}
                    aria-pressed={value === event.id}
                    onClick={() => choose(event.id)}
                    className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
                  >
                    <RowGlyph tone={group.key === 'shared' ? 'trip' : 'fill'}>
                      <Plane size={15} />
                    </RowGlyph>
                    <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center gap-3 pr-[14px]">
                      <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">{event.name}</span>
                      {event.startsOn && (
                        <span aria-hidden className="shrink-0 text-footnote text-[var(--ph-ink-3)]">
                          {event.startsOn}
                        </span>
                      )}
                      {value === event.id && <Check size={18} aria-label="Chosen" className="shrink-0 text-[var(--ph-tint)]" />}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
