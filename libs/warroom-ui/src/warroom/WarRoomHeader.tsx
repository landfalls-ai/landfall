// Feature 048 — the incident header. This REVERSES feature 031's decision to
// empty the top bar down to a wordmark + id and file everything else in a
// left-edge drawer. 031's reasoning ("one clean bar, everything else in the
// side menu") produced a real regression once the menu shipped collapsed by
// default (its own documented FR-010): the single action the product exists
// to perform — Start investigation — sat behind a click on an unlabelled
// rail, and severity/status/elapsed were invisible on arrival.
//
// The rule this file now implements: account chrome and org navigation moved
// OUT of the war room entirely into the persistent `AppRail` (mounted by
// `WarRoomPage`), which is why this header no longer carries a brand mark or a
// user icon — that would be a second copy of chrome the rail already owns.
// Everything that is left is INCIDENT-scoped, and all of it is visible without
// a click: severity, status, elapsed, presence, and the three ways to bring
// someone else in, ending in the one primary action.
//
// The side menu (`SideMenu.tsx`) that used to hold this content is deleted —
// once its contents have a home, the drawer that existed only to hold them is
// redundant, not replaced.
import React from 'react';
import {
  AgentMark,
  Badge,
  Button,
  LinkButton,
  StatusDot,
  severityTone,
  statusTone,
} from '../ds';
import { href } from '../navigation';
import { fmtClock, initials, participantName } from '../lib/format';
import { useElapsed } from '../lib/useElapsed';
import { agentColor } from './agentColor';
import { CategoryBadge } from './CategoryBadge';
import type { Presence } from '../api/warroom';

// N3 (senior design review): this interface used to be un-exported, despite
// every other header prop type in this file (`ShareMenuProps`) being a
// private implementation detail while THIS one is the public contract a page
// composing `WarRoomHeader` (`apps/web/src/pages/WarRoomPage.tsx`) types
// against. Exported now so a consumer can actually name it.
export interface WarRoomHeaderProps {
  /** The organization this incident belongs to — for the "← Incidents" link. */
  slug: string;
  /**
   * Human-readable incident id — the only informational title text (never a
   * raw uuid, identity guardrail feature 024). `null` while the incident-state
   * query genuinely has not resolved yet: the header renders a skeleton in
   * that case rather than a fallback string a user could mistake for a real
   * title (feature 048, see `WarRoomPage`'s `displayId` derivation).
   */
  displayId: string | null;
  /** Show the LIVE marker (an incident is being worked). */
  live?: boolean;
  /** #1132: the incident is archived — the primary CTA must not present
   * "Start investigation" as the obvious next step on a room that is done. */
  archived?: boolean;
  severity?: string | null;
  status?: string | null;
  /** occurredAt of the first timeline event (detection time); elapsed is
   * computed from it with the same `useElapsed` hook the side menu used to
   * own. */
  openedAt?: string | null;
  /** occurredAt of the `status.changed` that ended the incident (see
   * `lib/incidentEnd.ts`), or null while it is live. Freezes the elapsed
   * counter — a resolved incident's clock shows how long it WAS open. */
  endedAt?: string | null;
  investigation: 'idle' | 'running' | 'concluded' | 'gaveup';
  onStart: () => void;
  /** #1031: the server refused the manual start (e.g. a guided demo whose
   * dual-connection gate — FR-009 — is not yet satisfied). Already a human
   * sentence (see apiErrors.tsx's raw-code convention); rendered verbatim. */
  startError?: string | null;
  onVoice: () => void;
  /** #1050: persistent "you're still in the voice room" indicator — survives
   * the modal being closed, since being joined no longer lives inside it. */
  voiceJoined?: boolean;
  voiceRecording?: boolean;
  onShareAgent: () => void;
  onShareIncident: () => void;
  /** Feature 042 — hand this incident's connector URL to a phone assistant. */
  onConnectAssistant: () => void;
  /** Everyone currently in the room, for the compact avatar stack. */
  presence?: Presence[];
  /**
   * Feature 040 (FR-015): this incident is about Landfall's own infrastructure,
   * not a customer's — badged right next to the id so it's distinguishable at
   * a glance.
   */
  selfMonitoring?: boolean;
  /**
   * 639-incident-classification (FR-009): the incident's classification —
   * `security`/`infra`/`app` today, or `null`/undefined = unclassified.
   * Rendered as a `CategoryBadge` alongside the severity/status badges.
   */
  category?: string | null;
  /** `false`/undefined = `category` is only an unreviewed auto-suggestion;
   * `true` = a human confirmed or set it. */
  categoryConfirmed?: boolean;
  /**
   * Task #251 — how many items in this room are waiting on THIS viewer
   * (`AttentionProjection.counts.total`): staged claims awaiting their
   * position, their own context the room has since flagged, and their claims
   * about to decay.
   *
   * Lives in the header because the surface that answers it — the vetting and
   * staging panels — is inside the canvas, which can be scrolled away or
   * covered; a quorum that waits on someone who never scrolled down is exactly
   * the failure story #203 exists to end. `0` renders nothing at all: a
   * permanent "0 votes needed" chip is furniture, not a notification.
   */
  votesNeeded?: number;
  /** Reveal the panel holding the pending item. Absent ⇒ the badge is inert
   * (still informative, but not a lie about being clickable). */
  onOpenAttention?: () => void;
  /** Feature 20260818 (lifecycle): the stage control, rendered next to the
   * status pill (current stage + the one step forward). */
  stageSlot?: React.ReactNode;
  /** Feature 20260817-095429 (FR-007): the Resolve / Reopen control, the last
   * item on the row (design revision 2026-09-03). Human-only; see ResolveControl. */
  resolveSlot?: React.ReactNode;
  /** 639-incident-classification (FR-011): the classification override
   * control, rendered directly next to the `CategoryBadge` it changes — see
   * `CategoryOverrideControl`. Human-only. */
  categorySlot?: React.ReactNode;
}

/** The count, capped so a pathological number cannot reflow the header. */
function votesLabel(n: number): string {
  return n > 99 ? '99+' : String(n);
}

/**
 * "⚠ n waiting on you" — the one piece of room chrome that says something is
 * waiting on YOU specifically. Rendered only when there is something to say.
 */
function VotesNeededBadge({
  count,
  onOpen,
}: {
  count: number;
  onOpen?: () => void;
}): React.ReactElement | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const label = `${votesLabel(count)} item${count === 1 ? '' : 's'} waiting on you`;
  return (
    <button
      type="button"
      className="wr-votes-needed"
      onClick={onOpen}
      disabled={!onOpen}
      aria-label={label}
      title={`${label} — open the vetting surface`}
    >
      <span aria-hidden="true">⚠</span> {votesLabel(count)} waiting on you
    </button>
  );
}

/** Up to 4 initials discs for who's currently present, "+N" beyond that.
 * Read-only glance — the interactive per-member sub-tab picker stays where it
 * already lived (`CrewFilter`, inside the room panel); this is not a second
 * copy of that control, just a presence indicator visible without opening chat. */
function PresenceAvatars({ presence }: { presence: Presence[] }): React.ReactElement | null {
  const active = presence.filter((p) => p.status === 'present');
  if (active.length === 0) return null;
  const shown = active.slice(0, 4);
  const overflow = active.length - shown.length;
  return (
    <div className="wr-header-presence" title={`${active.length} in the room`}>
      {shown.map((p) => {
        const color = agentColor(p.humanActorId);
        return (
          <span
            key={p.humanActorId}
            className="wr-header-avatar"
            style={{ background: `${color}22`, borderColor: color, color }}
            title={participantName(p)}
          >
            {initials(participantName(p))}
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="wr-header-avatar wr-header-avatar--more" title={`${overflow} more`}>
          +{overflow}
        </span>
      )}
    </div>
  );
}

interface ShareMenuProps {
  onShareIncident: () => void;
  onShareAgent: () => void;
  onConnectAssistant: () => void;
}

/** `↗ Share`, `›_ Share with agent` and `⌁ Connect an assistant` collapsed into
 * one menu — three destinations for the same verb. Every existing handler
 * stays wired to the same dialogs; only the trigger changed. */
function ShareMenu({ onShareIncident, onShareAgent, onConnectAssistant }: ShareMenuProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const choose = (action: () => void): void => {
    setOpen(false);
    action();
  };

  return (
    <div className="wr-sharemenu" ref={rootRef}>
      <Button
        variant="outline"
        small
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        Share ▾
      </Button>
      {open && (
        <div className="wr-sharemenu-list" role="menu" aria-label="Share this incident">
          <button
            type="button"
            role="menuitem"
            className="wr-sharemenu-item"
            onClick={() => choose(onShareIncident)}
          >
            ↗ Share
          </button>
          <button
            type="button"
            role="menuitem"
            className="wr-sharemenu-item"
            onClick={() => choose(onShareAgent)}
          >
            ›_ Share with agent
          </button>
          <button
            type="button"
            role="menuitem"
            className="wr-sharemenu-item"
            onClick={() => choose(onConnectAssistant)}
          >
            ⌁ Connect an assistant
          </button>
        </div>
      )}
    </div>
  );
}

export function WarRoomHeader({
  slug,
  displayId,
  live = true,
  archived = false,
  severity,
  status,
  openedAt,
  endedAt = null,
  investigation,
  onStart,
  onVoice,
  voiceJoined = false,
  voiceRecording = false,
  onShareAgent,
  onShareIncident,
  onConnectAssistant,
  presence = [],
  selfMonitoring = false,
  votesNeeded = 0,
  onOpenAttention,
  startError = null,
  stageSlot,
  resolveSlot,
  category = null,
  categoryConfirmed = false,
  categorySlot,
}: WarRoomHeaderProps): React.ReactElement {
  const elapsed = useElapsed(openedAt, endedAt);

  return (
    <header className="wr-header">
      {/* Says "Incidents", goes to Incidents — this used to point at the bare
          org URL, which lands on the Overview tab. */}
      <LinkButton href={`${href.org(slug)}&tab=incidents`} variant="ghost" small>
        ← Incidents
      </LinkButton>
      <span className="ds-divider-v" />
      {live && (
        <span className="wr-live">
          <span className="wr-live-dot" /> LIVE
        </span>
      )}
      <div className="wr-title" title={displayId ?? undefined} aria-busy={displayId === null}>
        {displayId === null ? (
          <span className="wr-title-skeleton" role="status" aria-label="Loading incident" />
        ) : (
          displayId
        )}
      </div>
      {severity && <Badge tone={severityTone(severity)}>{severity.toUpperCase()}</Badge>}
      {status && (
        <span className="wr-status-pill">
          <StatusDot tone={statusTone(status)} /> {status}
        </span>
      )}
      {stageSlot}
      <CategoryBadge category={category} confirmed={categoryConfirmed} small />
      {categorySlot}
      {selfMonitoring && (
        <Badge
          small
          tone="neutral"
          title="This incident is about Landfall's own infrastructure, not a customer incident"
        >
          Self-monitoring
        </Badge>
      )}
      <div className="wr-header-right">
        <VotesNeededBadge count={votesNeeded} onOpen={onOpenAttention} />
        <PresenceAvatars presence={presence} />
        {elapsed !== null && (
          <span className="wr-elapsed" title={endedAt ? 'How long the incident was open' : 'Elapsed since detection'} aria-label="Elapsed">
            {fmtClock(elapsed)}
          </span>
        )}
        <span className="wr-mic-wrap">
          <Button
            variant="outline"
            small
            onClick={onVoice}
            aria-label={voiceJoined ? 'Toggle voice (currently in the voice room)' : 'Toggle voice'}
          >
            🎙
          </Button>
          {/* #1050: the only persistent trace that you're still in the voice
              room once the modal is closed — otherwise reopening it is the
              only way to find out. Amber while just joined, red while a
              recording is actually active (a stronger, real state). */}
          {voiceJoined && (
            <span
              className={`wr-mic-badge${voiceRecording ? ' wr-mic-badge--recording' : ''}`}
              title={voiceRecording ? 'Recording in the voice room' : 'Joined the voice room'}
              aria-hidden="true"
            />
          )}
        </span>
        <ShareMenu
          onShareIncident={onShareIncident}
          onShareAgent={onShareAgent}
          onConnectAssistant={onConnectAssistant}
        />
        {/* Design revision 2026-09-03: the investigation is a BUTTON only when
            there is something to press. Idle offers the start; a run in
            progress and a concluded run are one muted status each (the
            status pill and the canvas already carry the state); a gave-up run
            offers the retry (#1304). An archived room with nothing to show
            offers nothing here: its status pill says archived, and the canvas
            empty state explains what to do instead (#1132). */}
        {archived && investigation === 'idle' ? null : investigation === 'gaveup' ? (
          <Button
            variant="outline"
            small
            onClick={onStart}
            title="The last run ended without finding a root cause — add context in chat or connect more sources, then run it again"
          >
            ↻ Investigate again
          </Button>
        ) : investigation === 'idle' ? (
          <Button variant="primary" onClick={onStart}>
            ▶ Start investigation
          </Button>
        ) : (
          <span className="wr-investigation" data-state={investigation} role="status">
            {investigation === 'running' ? (
              <>
                <AgentMark /> Agent investigating…
              </>
            ) : (
              '✓ Investigation complete'
            )}
          </span>
        )}
        {resolveSlot}
        {startError && investigation === 'idle' && !archived && (
          <span className="wr-start-error" role="alert">
            {startError}
          </span>
        )}
      </div>
    </header>
  );
}
