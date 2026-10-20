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
// Everything that is left is INCIDENT-scoped.
//
// specs/20261018-ui-overhaul (T037, research R4, US3): the header is ONE row from
// 828 px of header width up (the room beside an expanded rail at 1024 px):
//
//   [back] id · title  [state pill]  timer  [classification]     [votes] [Resolve|Reopen] [Start investigation] [⋯]
//
// Severity, stage or status, classification and the LIVE marker are the one state
// pill (`StatePill`). Start investigation is the only filled button, and its optional
// "what do you suspect?" line opens in a popover instead of reflowing the row. Share,
// Share with agent, Connect an assistant and Investigate again live in the ⋯ menu; the
// people-popover in the chat bar carries the same share actions. The width the row is
// measured against is the room's (`roomWidth` in the warroom store), so the same header
// fits the web app and the Edge panel beside either rail. Narrower rows give up, in
// order: the back link's word and the classification chip's words (it keeps one short word to 828 px,
// then moves into the pill's popover), the votes chip's words, the timer (into the pill's popover),
// and under 720 px everything but back, title, pill, one action and ⋯.
// The one action on a phone is Start (an idle room) or Resolve (an open one), so each is a
// visible control there (FR-015); with Start in the row, Resolve is the first line of the pill's
// popover instead, never both. The title is what gives way.
import React from 'react';
import {
  AgentMark,
  Badge,
  Button,
  InfoTip,
  LinkButton,
  Menu,
  Popover,
  Tooltip,
  type MenuItemSpec,
} from '../ds';
import { warRoomHost } from '../host';
import { href } from '../navigation';
import { fmtClock, fmtDuration, fmtTime } from '../lib/format';
import { isEndedStatus } from '../lib/incidentEnd';
import { READ_ONLY_HINT } from '../lib/readOnly';
import { useElapsed } from '../lib/useElapsed';
import { DIAGNOSIS_FOCUS_MAX } from '../api/warroom';
import type { LifecycleStage } from '../api/incidents';
import type { AlertRecovery } from '../lib/alertRecovery';
import { CategoryBadge } from './CategoryBadge';
import { StatePill } from './StatePill';
import { headerDensity, type HeaderDensity } from './roomLayout';
import { useWarroomStore } from './state/warroomStore';
import './context.css';

// --- "what do you suspect?" (feature 20260921-101054, FR-027, research R14)
//
// Starting an investigation accepts an optional suspicion line. The first
// press on "Start investigation" opens a small inline field; Enter in the
// field, or the button again, starts the run — with the focus when one was
// typed, immediately and without one when the field is empty. Escape closes
// the field. The same control is the canvas empty state's call to action
// (`CanvasPanel`), so the two never drift.
//
// specs/20261018-ui-overhaul: the HEADER no longer uses the inline form below (it
// reflowed the row on the first press); it uses `StartInvestigationButton`, whose field
// opens in a popover. `StartInvestigation` stays exported for the canvas empty state
// until that duplicate is removed (T038).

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

/** The header's Start investigation: the primary button, with the optional "what do you suspect?" line in a popover. */
export function StartInvestigationButton({
  onStart,
  label,
  icon,
  defaultOpen,
}: {
  onStart(input?: StartInput): void;
  /** The visible word. A short one ("Start") keeps `Start investigation` as its accessible name. */
  label: string;
  /** What a header with no room for the word shows instead (`.wr-header[data-tight]`). */
  icon?: string;
  /** Open on first render. For tests and screenshots. */
  defaultOpen?: boolean;
}): React.ReactElement {
  const [open, setOpen] = React.useState(Boolean(defaultOpen));
  const [focus, setFocus] = React.useState('');
  const start = (): void => {
    onStart(startInput(focus));
    setFocus('');
    setOpen(false);
  };
  return (
    <Popover
      label="Start investigation"
      align="end"
      open={open}
      onOpenChange={setOpen}
      className="wr-start-pop"
      trigger={
        <Button variant="primary" small aria-label={label === 'Start investigation' ? undefined : 'Start investigation'}>
          <span className="wr-act-label">{label}</span>
          {icon && (
            <span className="wr-act-icon" aria-hidden="true">
              {icon}
            </span>
          )}
        </Button>
      }
    >
      <form
        className="wr-start-form"
        data-testid="start-investigation"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        <label className="wr-start-label" htmlFor="wr-start-focus">
          What do you suspect? (optional)
        </label>
        <input
          id="wr-start-focus"
          className="wr-start-focus"
          type="text"
          value={focus}
          maxLength={DIAGNOSIS_FOCUS_MAX}
          placeholder={START_FOCUS_PLACEHOLDER}
          onChange={(e) => setFocus(e.target.value)}
        />
        <div className="wr-start-actions">
          <Button variant="outline" small onClick={() => setOpen(false)}>
            Cancel
          </Button>
          {/* Not `type="submit"`: the web app styles every submit button as its big primary pill
              (`apps/web/src/styles.css`). Enter in the field still starts: a form with one text
              input submits implicitly. */}
          <Button variant="primary" small onClick={start} title={focus.trim() ? 'Start, focused on what you typed' : 'Start now'}>
            Start
          </Button>
        </div>
      </form>
    </Popover>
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
  /** The incident is being worked: the state pill shows its pulsing dot. */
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
   * The severity control in its `layout="list"` form (`SeverityControl`). It
   * lives in the state pill's popover (specs/20261018-ui-overhaul, T036); the pill
   * itself shows the severity and needs no slot to do that.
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
  /** The lifecycle stage ("Triggered"), which the pill shows while the incident is open. */
  stage?: LifecycleStage | null;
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
   * Shown as a chip beside the pill only when there is one (a suggestion or a
   * confirmed value) and the header is wide (its words) or full (one short word);
   * "Unclassified" is no longer a chip.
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
  /** Feature 20260818 (lifecycle): the stage control in its `layout="list"`
   * form, hosted by the state pill's popover (specs/20261018-ui-overhaul, T036). */
  stageSlot?: React.ReactNode;
  /** Feature 20260817-095429 (FR-007): the Resolve / Reopen control, the last
   * button before the menu. Human-only; see ResolveControl. On a phone it moves
   * into the state pill's popover. */
  resolveSlot?: React.ReactNode;
  /** 639-incident-classification (FR-011): the classification override
   * control in its `layout="list"` form, hosted by the state pill's popover.
   * Human-only. */
  categorySlot?: React.ReactNode;
  /** The alert recovered while the room stays open (`alertRecovery(events)`): one line in the pill's popover. */
  recovered?: AlertRecovery | null;
  /** The header's own width in CSS px. Defaults to the room's measured width (`roomWidth`
   * in the warroom store); a test passes one to see a narrower row. */
  width?: number;
  /**
   * A viewer who may not write (landfalls-ai/landfall#2408). The state pill's popover leads with a
   * line that says so, with an InfoTip; Start investigation is not offered; the ⋯ menu keeps only
   * Connect an assistant, which reads. Defaults to the host's `canWrite === false`. The page
   * passes `readOnly` to the Resolve, severity, stage and classification controls it hands in as
   * slots, which stay in view disabled.
   */
  readOnly?: boolean;
  /** Open the state pill's popover on first render. For tests and screenshots. */
  statePillDefaultOpen?: boolean;
}

/** The count, capped so a pathological number cannot reflow the header. */
function votesLabel(n: number): string {
  return n > 99 ? '99+' : String(n);
}

/**
 * "⚠ n waiting on you" — the one piece of room chrome that says something is
 * waiting on YOU specifically. Rendered only when there is something to say.
 * `short` keeps the count and drops the words, for a header with no room to spare.
 */
function VotesNeededBadge({
  count,
  onOpen,
  items = [],
  short = false,
}: {
  count: number;
  onOpen?: () => void;
  /** 2026-09-13: WHAT is waiting, so the badge never reads as a stale count
   * after the item someone remembers was admitted — the tooltip names the
   * items themselves. */
  items?: readonly string[];
  short?: boolean;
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
      <span aria-hidden="true">⚠</span> {short ? votesLabel(count) : `${votesLabel(count)} waiting on you`}
    </button>
  );
}

/**
 * Everything the row has no button for: Investigate again once a run has ended, then the three
 * ways to bring someone in (what the old `Share ▾` held). Start investigation is never here: it
 * is the row's own button on every width, so it appears once. Pure, so a test can read the menu
 * without opening it.
 */
export function headerMenuItems({
  canRetry,
  onStart,
  onShareIncident,
  onShareAgent,
  onConnectAssistant,
  readOnly = false,
}: {
  canRetry: boolean;
  onStart(input?: StartInput): void;
  onShareIncident: () => void;
  onShareAgent: () => void;
  onConnectAssistant: () => void;
  /** A viewer: nothing that starts a run or mints a link. The connector URL grants nothing by itself and reads only, so it stays. */
  readOnly?: boolean;
}): MenuItemSpec[] {
  if (readOnly) return [{ id: 'connect-assistant', label: 'Connect an assistant', onSelect: onConnectAssistant }];
  const items: MenuItemSpec[] = [];
  if (canRetry) items.push({ id: 'investigate-again', label: 'Investigate again', onSelect: () => onStart() });
  items.push(
    { id: 'share', label: 'Share', onSelect: onShareIncident, separatorBefore: items.length > 0 },
    { id: 'share-agent', label: 'Share with agent', onSelect: onShareAgent },
    { id: 'connect-assistant', label: 'Connect an assistant', onSelect: onConnectAssistant },
  );
  return items;
}

/** The elapsed clock. `role="timer"` plus a label that says what it measures. */
function Timer({ elapsed, ended, openedAt }: { elapsed: number; ended: boolean; openedAt?: string | null }): React.ReactElement {
  const detected = fmtTime(openedAt);
  const title = detected ? `Detected ${detected}${ended ? `, lasted ${fmtDuration(elapsed * 1000)}` : ''}` : undefined;
  return (
    <span className="wr-elapsed" role="timer" aria-label={ended ? 'Open for' : 'Elapsed'} title={title}>
      {fmtClock(elapsed)}
    </span>
  );
}

/** The back link: its word from `wide`, an arrow with a tooltip below it. */
function BackLink({ slug, withWord }: { slug: string; withWord: boolean }): React.ReactElement {
  // Says "Incidents", goes to Incidents — this used to point at the bare
  // org URL, which lands on the Overview tab.
  const target = `${href.org(slug)}&tab=incidents`;
  if (withWord) {
    return (
      <LinkButton href={target} variant="ghost" small>
        ← Incidents
      </LinkButton>
    );
  }
  return (
    <Tooltip content="Incidents" side="bottom">
      <LinkButton href={target} variant="ghost" small aria-label="Incidents" className="wr-header-back">
        <span aria-hidden="true">←</span>
      </LinkButton>
    </Tooltip>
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
  stage = null,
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
  recovered = null,
  width,
  readOnly,
  statePillDefaultOpen,
}: WarRoomHeaderProps): React.ReactElement {
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;
  const roomWidth = useWarroomStore((s) => s.roomWidth);
  const density: HeaderDensity = headerDensity(width ?? roomWidth);
  const phone = density === 'phone';
  // A phone row that cannot spare the words: under 380 px, or under 420 once the room has ended (its
  // pill then names the status and the button is the longer "Reopen"). Start and Resolve show an icon,
  // keep their name for assistive tech, and the title keeps its room instead of anything being clipped.
  const rowWidth = width ?? roomWidth;
  const tight = phone && rowWidth > 0 && (rowWidth < 380 || (isEndedStatus(status) && rowWidth < 420));
  const elapsed = useElapsed(openedAt, endedAt);
  const name = title?.trim() || null;
  const titleHover = displayId === null ? undefined : [displayId, name, description?.trim() || null].filter(Boolean).join(' · ');

  // A viewer starts nothing: the run is a write, and its button would only fail.
  const canStart = !isReadOnly && !archived && investigation === 'idle';
  const canRetry = !isReadOnly && !archived && (investigation === 'concluded' || investigation === 'gaveup');

  // The timer is in the row from `full`; narrower, it is the first line of the pill's popover.
  const timer = elapsed !== null ? <Timer elapsed={elapsed} ended={Boolean(endedAt)} openedAt={openedAt} /> : null;
  const timerInPopover = (density === 'compact' || phone) && timer;
  // On a phone the row carries one action: Start while the room is idle, else Resolve. With Start
  // in the row, Resolve moves to the top of the popover (first, where it needs no scrolling; its
  // confirmation opens in flow there), so each appears once.
  const resolveInPopover = phone && canStart && Boolean(resolveSlot);
  const popoverBefore =
    timerInPopover || (phone && selfMonitoring) || resolveInPopover || isReadOnly ? (
      <>
        {isReadOnly && (
          <p className="wr-state-note wr-state-readonly" data-testid="state-read-only">
            <span>Read only</span>
            <InfoTip label="Why these are off" side="bottom">
              {READ_ONLY_HINT}
            </InfoTip>
          </p>
        )}
        {timerInPopover && (
          <p className="wr-state-note">
            <span>{endedAt ? 'Open for' : 'Elapsed'}</span> {timer}
          </p>
        )}
        {phone && selfMonitoring && (
          <p className="wr-state-note">Self-monitoring: this incident is about Landfall&apos;s own infrastructure.</p>
        )}
        {resolveInPopover && resolveSlot}
      </>
    ) : undefined;

  const menuItems = headerMenuItems({ canRetry, onStart, onShareIncident, onShareAgent, onConnectAssistant, readOnly: isReadOnly });

  // Design revision 2026-09-03: the investigation is a BUTTON only when there is
  // something to press. Idle offers the start; a run in progress and a concluded run
  // are one muted status each; a run that gave up says so and its retry is in the
  // menu. An archived room with nothing to show offers nothing here (#1132). A phone keeps only
  // the button, short, and none of the status words (the chat's run row says it).
  const investigationNode = canStart ? (
    <StartInvestigationButton onStart={onStart} label={phone ? 'Start' : 'Start investigation'} icon={phone ? '▶' : undefined} />
  ) : phone ? null : investigation === 'running' ? (
    <span className="wr-investigation" data-state="running" role="status">
      <AgentMark /> Agent investigating…
    </span>
  ) : investigation === 'concluded' ? (
    <span className="wr-investigation" data-state="concluded" role="status">
      ✓ Investigation complete
    </span>
  ) : investigation === 'gaveup' ? (
    <span
      className="wr-investigation"
      data-state="gaveup"
      role="status"
      title="The last run found no root cause. Add context in chat or connect more sources, then run it again from the menu."
    >
      No root cause found
    </span>
  ) : null;

  return (
    <header className="wr-header" data-density={density} data-tight={tight ? 'true' : undefined}>
      <BackLink slug={slug} withWord={density === 'wide'} />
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
      {selfMonitoring && !phone && (
        <Badge small tone="neutral" title="This incident is about Landfall's own infrastructure, not a customer incident">
          Self-monitoring
        </Badge>
      )}
      <StatePill
        severity={severity}
        proposedSeverity={proposedSeverity}
        proposedSeverityBasis={proposedSeverityBasis}
        proposedSeveritySource={proposedSeveritySource}
        status={status}
        stage={stage}
        live={live}
        archived={archived}
        severitySlot={severitySlot}
        stageSlot={stageSlot}
        categorySlot={categorySlot}
        recovered={recovered}
        before={popoverBefore}
        defaultOpen={statePillDefaultOpen}
        compact={phone}
      />
      {!timerInPopover && timer}
      {/* The classification stays in view wherever severity and status are (spec 639 FR-009): the words
          from `wide`, one short word at `full` (828 to 999 px, the room beside an expanded rail), and in
          the pill's popover under that. */}
      {category !== null && (density === 'wide' || density === 'full') && (
        <CategoryBadge category={category} confirmed={categoryConfirmed} small compact={density === 'full'} />
      )}
      <div className="wr-header-right">
        {!phone && <VotesNeededBadge count={votesNeeded} onOpen={onOpenAttention} items={attentionItems} short={density !== 'wide'} />}
        {!resolveInPopover && resolveSlot}
        {investigationNode}
        <Menu label="More actions" items={menuItems} triggerClassName="ds-iconbtn wr-header-more" />
      </div>
      {startError && investigation === 'idle' && !archived && (
        <span className="wr-start-error" role="alert">
          {startError}
        </span>
      )}
    </header>
  );
}
