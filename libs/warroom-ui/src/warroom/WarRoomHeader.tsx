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
import { fmtClock } from '../lib/format';
import { useElapsed } from '../lib/useElapsed';
import { DIAGNOSIS_FOCUS_MAX } from '../api/warroom';
import { CategoryBadge } from './CategoryBadge';
import { severityChip, severityChipTitle, severityLabel } from '../lib/severity';
import './context.css';

// --- "what do you suspect?" (feature 20260921-101054, FR-027, research R14)
//
// Starting an investigation accepts an optional suspicion line. The first
// press on "Start investigation" opens a small inline field; Enter in the
// field, or the button again, starts the run — with the focus when one was
// typed, immediately and without one when the field is empty. Escape closes
// the field. The same control is the canvas empty state's call to action
// (`CanvasPanel`), so the two never drift.

/** What `onStart` receives: `{ focus }` when a suspicion was typed, else nothing. */
export interface StartInput {
  focus?: string;
}

export const START_FOCUS_PLACEHOLDER = 'what do you suspect? (optional)';

/** The start input for a typed focus: trimmed and capped; `undefined` when empty. */
export function startInput(focus: string): StartInput | undefined {
  const f = focus.replace(/\s+/g, ' ').trim().slice(0, DIAGNOSIS_FOCUS_MAX).trim();
  return f ? { focus: f } : undefined;
}

export interface StartInvestigationProps {
  /** A method signature on purpose (bivariant): a page's pre-feature
   * `() => void` handler still fits; a page that forwards the focus reads it. */
  onStart(input?: StartInput): void;
  variant: 'primary' | 'outline';
  label: string;
  title?: string;
  small?: boolean;
  /** Open with the field showing (the canvas empty state has the room for it). */
  defaultOpen?: boolean;
}

export function StartInvestigation({ onStart, variant, label, title, small = false, defaultOpen = false }: StartInvestigationProps): React.ReactElement {
  const [open, setOpen] = React.useState(defaultOpen);
  const [focus, setFocus] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open && !defaultOpen) inputRef.current?.focus();
  }, [open, defaultOpen]);

  const start = (): void => {
    onStart(startInput(focus));
    setFocus('');
  };

  if (!open) {
    return (
      <Button variant={variant} small={small} onClick={() => setOpen(true)} title={title}>
        {label}
      </Button>
    );
  }
  return (
    <span className="wr-start" data-testid="start-investigation">
      <input
        ref={inputRef}
        className="wr-start-focus"
        type="text"
        value={focus}
        maxLength={DIAGNOSIS_FOCUS_MAX}
        placeholder={START_FOCUS_PLACEHOLDER}
        aria-label="What do you suspect? (optional)"
        onChange={(e) => setFocus(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            start();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setOpen(false);
          }
        }}
      />
      <Button variant={variant} small={small} onClick={start} title={focus.trim() ? 'Start, focused on what you typed' : (title ?? 'Start now')}>
        {label}
      </Button>
    </span>
  );
}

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
  /**
   * 2026-09-28 (room copy and declare): a trigger's proposed severity. Shown
   * as "SEV2 proposed" only while there is no severity of record — never as if
   * someone had decided it.
   */
  proposedSeverity?: string | null;
  /** Why the proposal said what it did (hover text). */
  proposedSeverityBasis?: string | null;
  /**
   * What opened the room (`incident.triggered.source`), so the hover says
   * where the proposal came from rather than assuming an alert.
   */
  proposedSeveritySource?: string | null;
  /**
   * 2026-09-28: the severity control (`SeverityControl`). When given it IS
   * the severity chip; without it the header shows a static chip.
   */
  severitySlot?: React.ReactNode;
  /**
   * 2026-09-28: the incident's name, beside its id ("Acme 42 · Checkout
   * errors"). A declared incident has the one its declarer typed; a
   * triggered one has the alert's.
   */
  title?: string | null;
  /** 2026-09-28: the declared description, as the title's hover text. */
  description?: string | null;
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
  /** Feature 20260921-101054 (FR-027): carries `{ focus }` when the member
   * typed a suspicion. A method signature so a `() => void` page handler
   * still fits. */
  onStart(input?: StartInput): void;
  /** #1031: the server refused the manual start (e.g. a guided demo whose
   * dual-connection gate — FR-009 — is not yet satisfied). Already a human
   * sentence (see apiErrors.tsx's raw-code convention); rendered verbatim. */
  startError?: string | null;
  onShareAgent: () => void;
  onShareIncident: () => void;
  /** Feature 042 — hand this incident's connector URL to a phone assistant. */
  onConnectAssistant: () => void;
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
  /** 2026-09-13: the waiting items' own words, for the badge's tooltip. */
  attentionItems?: readonly string[];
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
  items = [],
}: {
  count: number;
  onOpen?: () => void;
  /** 2026-09-13: WHAT is waiting, so the badge never reads as a stale count
   * after the item someone remembers was admitted — the tooltip names the
   * items themselves. */
  items?: readonly string[];
}): React.ReactElement | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const label = `${votesLabel(count)} item${count === 1 ? '' : 's'} waiting on you`;
  const named = items.slice(0, 3).map((s) => `• ${s.length > 90 ? `${s.slice(0, 89)}…` : s}`);
  const title = named.length > 0 ? `${label}:\n${named.join('\n')}${items.length > 3 ? `\n• +${items.length - 3} more` : ''}\nOpen the Context tab to vote` : `${label} — open the vetting surface`;
  return (
    <button
      type="button"
      className="wr-votes-needed"
      onClick={onOpen}
      disabled={!onOpen}
      aria-label={label}
      title={title}
    >
      <span aria-hidden="true">⚠</span> {votesLabel(count)} waiting on you
    </button>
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
  proposedSeverity = null,
  proposedSeverityBasis = null,
  proposedSeveritySource = null,
  severitySlot,
  title = null,
  description = null,
  status,
  openedAt,
  endedAt = null,
  investigation,
  onStart,
  onShareAgent,
  onShareIncident,
  onConnectAssistant,
  selfMonitoring = false,
  votesNeeded = 0,
  attentionItems = [],
  onOpenAttention,
  startError = null,
  stageSlot,
  resolveSlot,
  category = null,
  categoryConfirmed = false,
  categorySlot,
}: WarRoomHeaderProps): React.ReactElement {
  const elapsed = useElapsed(openedAt, endedAt);
  const chip = severityChip(severity, proposedSeverity);
  const name = title?.trim() || null;
  const titleHover = displayId === null ? undefined : [displayId, name, description?.trim() || null].filter(Boolean).join(' · ');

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
      <div className="wr-title" title={titleHover} aria-busy={displayId === null}>
        {displayId === null ? (
          <span className="wr-title-skeleton" role="status" aria-label="Loading incident" />
        ) : (
          <>
            {displayId}
            {/* `data-content`: a person (or the alert) wrote this, it is not chrome. */}
            {name && (
              <span className="wr-title-name" data-content="">
                {' · '}
                {name}
              </span>
            )}
          </>
        )}
      </div>
      {severitySlot ??
        (chip && (
          <span
            className={`ds-badge wr-severity-chip${chip.proposed ? ' wr-severity-chip--proposed' : severityTone(chip.value) !== 'neutral' ? ` ds-badge--${severityTone(chip.value)}` : ''}`}
            data-testid="severity-chip"
            title={severityChipTitle(chip, proposedSeverityBasis, proposedSeveritySource)}
          >
            {severityLabel(chip.value)}
            {chip.proposed ? ' proposed' : ''}
          </span>
        ))}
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
        <VotesNeededBadge count={votesNeeded} onOpen={onOpenAttention} items={attentionItems} />
        {/* 2026-09-13 (operator directive): no presence discs and no
            microphone up here — who is in the room, who is speaking, and the
            voice control all live on the roster line at the top of the chat
            (CrewFilter), so the same people are not shown twice. */}
        {elapsed !== null && (
          <span className="wr-elapsed" title={endedAt ? 'How long the incident was open' : 'Elapsed since detection'} aria-label="Elapsed">
            {fmtClock(elapsed)}
          </span>
        )}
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
          <StartInvestigation
            onStart={onStart}
            variant="outline"
            small
            label="↻ Investigate again"
            title="The last run ended without finding a root cause — add context in chat or connect more sources, then run it again"
          />
        ) : investigation === 'idle' ? (
          <StartInvestigation onStart={onStart} variant="primary" label="▶ Start investigation" />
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
