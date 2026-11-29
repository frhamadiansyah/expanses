import { ownerScope, type PreviewedInvite } from '@expanses/db';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, ReadOnlyRow, SubmitRow, TextRow } from '../../ui/native';
import { JoinEvent } from './JoinEvent';
import { copyLabel, currencyRefusal, otherCopyLine, replaceConfirm, sayError } from './sharing-copy';
import { thisDeviceName } from './SharingSection';
import { mirrorPref } from '../../lib/synced-prefs';

/*
 * Join a workspace (household sharing spec §8.2, §11): a code pasted or arrived by a `cicis://join/…` link, then the
 * preview — the workspace, who invited you, and the currency check — and only then Join, which claims the invite. A
 * workspace in another currency is refused with §8.2's sentence before anything is claimed, so the invite stays good
 * for someone else. A join that would move this device's copy of the workspace onto another share asks first
 * (recovery review, N1). Another copy here from the same owner is said before the join (sharing resilience D-A7): a
 * warning only — the join beside it is safe and leaves out what that copy holds; the safe order is join first, then
 * delete the old copy, then Place them now.
 */

const NAME_KEY = 'cicis.sharing.name';

function rememberedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function JoinWorkspace({
  initialCode = '',
  onJoined,
  onJoinedEvent,
  onPreview,
}: {
  initialCode?: string;
  onJoined: (bookId: string) => void;
  /** An event's invite joins the event, which is not a workspace: the host opens its page. */
  onJoinedEvent: (eventId: string) => void | Promise<void>;
  /** The invite looked at, or null: an event's invite retitles the host ("Join Coast week"). */
  onPreview?: (preview: PreviewedInvite | null) => void;
}) {
  const { ws, sync } = useApp();
  const [code, setCode] = useState(initialCode);
  const [preview, setPreview] = useState<PreviewedInvite | null>(null);
  const [name, setName] = useState(rememberedName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const asked = useRef(false);

  async function look(text: string) {
    setBusy(true);
    setError(null);
    setPreview(null);
    onPreview?.(null);
    try {
      const found = await sync.preview(text);
      setPreview(found);
      onPreview?.(found);
    } catch (failure) {
      setError(sayError(failure));
    } finally {
      setBusy(false);
    }
  }

  // Arriving by a link: the code is already here, so the preview is asked for at once.
  useEffect(() => {
    if (initialCode && !asked.current) {
      asked.current = true;
      void look(initialCode);
    }
    // Once, for the code this screen arrived with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  async function join(event?: FormEvent, confirmed = false) {
    event?.preventDefault();
    if (!preview || busy) return;
    // Moving this copy onto another share replaces the one it was on (N1): said, and asked, before anything is claimed.
    if (preview.replaces && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    const linking = preview.terms.sameMember;
    const memberName = linking ? (preview.memberName ?? preview.inviterName) : name.trim();
    if (!memberName) return;
    setBusy(true);
    setError(null);
    try {
      if (!linking) {
        try {
          localStorage.setItem(NAME_KEY, memberName);
          mirrorPref(NAME_KEY, memberName);
        } catch {
          // Remembered only as a convenience.
        }
      }
      const { bookId } = await sync.join(code, { ws: ownerScope(ws), memberName, deviceName: thisDeviceName() });
      onJoined(bookId);
    } catch (failure) {
      setError(sayError(failure));
    } finally {
      setBusy(false);
    }
  }

  const refusal = preview && !preview.event && preview.baseCurrency !== ws.baseCurrency ? currencyRefusal(preview.baseCurrency, ws.baseCurrency) : null;
  const otherCopies = preview?.otherCopies ?? [];
  const unusable = preview?.claimed ? 'Someone has already used this invite. Ask for a new one.' : preview?.expired ? 'This invite has expired. Ask for a new one.' : null;

  return (
    <div data-testid="join-workspace">
      <ErrorBox error={error} />
      <form
        aria-label="Find an invite"
        onSubmit={(event) => {
          event.preventDefault();
          if (code.trim()) void look(code);
        }}
      >
        <InsetGroup wide header="Invite" footer="Paste the code or the link sent. Nothing is joined until Join is chosen.">
          <TextRow
            label="Code"
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setPreview(null);
              onPreview?.(null);
            }}
            placeholder="XXXX-XXXX-…"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
          />
        </InsetGroup>
        {preview ? null : (
          <InsetGroup wide>
            <SubmitRow label={busy ? 'Looking…' : 'Continue'} disabled={busy || !code.trim()} />
          </InsetGroup>
        )}
      </form>

      {preview?.event ? <JoinEvent code={code} preview={preview} onJoined={onJoinedEvent} /> : preview ? (
        <form aria-label="Join with a code" onSubmit={(event) => void join(event)}>
          <InsetGroup
            wide
            header="Invited to"
            footer={
              refusal ? (
                <span data-testid="currency-refusal" className="text-[var(--ph-warn)]">
                  {refusal}
                </span>
              ) : (
                (unusable ?? (preview.terms.sameMember ? `This device joins as ${preview.memberName ?? preview.inviterName}.` : 'Seen and recorded into together with the others.'))
              )
            }
          >
            <ReadOnlyRow label="Workspace" value={preview.bookName} />
            <ReadOnlyRow label="Invited by" value={preview.inviterName} />
          </InsetGroup>
          {refusal || unusable ? null : (
            <InsetGroup wide>
              {preview.terms.sameMember ? null : (
                <TextRow label="Name" value={name} onChange={(event) => setName(event.target.value)} placeholder="As the others will see it" required autoComplete="name" />
              )}
            </InsetGroup>
          )}
          {refusal || unusable ? null : (
            <InsetGroup wide footer={otherCopies.length > 0 ? <span data-testid="join-other-copies">{otherCopyLine(otherCopies.map((copy) => ({ label: copyLabel(copy, Date.now()), active: copy.state === 'active' })))}</span> : undefined}>
              <SubmitRow label={busy ? 'Joining…' : 'Join'} disabled={busy || (!preview.terms.sameMember && !name.trim())} />
            </InsetGroup>
          )}
          {refusal || unusable ? (
            <InsetGroup wide>
              <InsetRow title="Try another code" action onClick={() => {
                  setPreview(null);
                  onPreview?.(null);
                }} />
            </InsetGroup>
          ) : null}
        </form>
      ) : null}
      {confirming && preview?.replaces ? (
        <Sheet
          title="Replace this workspace’s sharing?"
          onClose={() => setConfirming(false)}
          confirm={{ label: 'Replace and join', disabled: busy, run: () => void join(undefined, true) }}
        >
          <p className="text-subheadline leading-[20px]">{replaceConfirm(preview.replaces.bookName, preview.inviterName)}</p>
        </Sheet>
      ) : null}
    </div>
  );
}
