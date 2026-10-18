// RoomBar — ONE row at the head of the war-room column (2026-09-21 design
// correction to feature 20260921-101054).
//
// What it replaces, and why. FR-001..FR-003, FR-019 and FR-023 each landed as
// their own full-width strip: `.wr-roster` (92px), the top `.wr-ctxstrip`
// (93px), `.wr-search` (33px) and `.wr-crew` (43px) — 261px of permanent
// chrome above the first message, which left the conversation 426px of an
// 874px panel. The information is all useful, but it is REFERENCE: consulted
// occasionally, not read continuously. The product's own principle is that the
// conversation is the hero and everything else is its output, so the reference
// becomes glanceable and on demand:
//
//   [stacked avatars +N] [✦ Beacon · idle] [◈ scope · 3] ⋯ [⌕] [⋯] [›]
//
// specs/20261018-ui-overhaul (T042): the bar keeps people, Beacon, scope and
// search. The investigator FILTER folds into a ⋯ menu that exists only while there is
// someone to filter to; the people popover gains an "Invite" section (the header's share
// actions, passed by RoomPanel), the on-call join state that lived on the retired Status
// tab and the VOICE control (join, mute, unmute). The microphone is on the bar only while
// it has something to say: joined and unmuted, or someone is speaking (`micOnBar`), because
// a muted red microphone was the loudest item in the row and voice auto-joins in every room.
// Search is drawn once the room has something to search. Both keep an empty room within
// SC-005's fifteen controls without removing a capability.
//
//   avatars  people and external agents folded by `foldPeople`/`foldAgents`,
//            overlapped, four at most, then "+N"; the popover lists everyone.
//   Beacon   one chip with its state and, while investigating, the current
//            step on one ellipsised line; the popover carries the full step,
//            when Beacon answers (`BEACON_ADDRESSING_TIP`) and the "Beacon is
//            listening" toggle (FR-003), which keeps its exact event append and
//            its read-only gating.
//   scope    attachments + sources as one count (or, when a component is
//            pinned, that component's label — the single most useful fact);
//            the popover lists the attachments (removable, same `onDetach`)
//            and the sources the roster's Sources group used to carry.
//   ⌕        expands `RoomSearch` inline over the bar's own content; Escape
//            or the close control returns to the bar. Drawn once the room has
//            something to search (`searchable`).
//   filter   `CrewFilter` in compact mode: the same control, its chips in a
//            popover instead of a 43px row of its own.
//   ›        the collapse chevron, where it has always been.
//
// The compact context strip above the composer STAYS — that is where the "+"
// that creates an attachment lives, and it is the one that earns its height
// while you are typing.
//
// Everything renders closed at rest: the popovers are state, never measured,
// so a static string render (the suite's only renderer) is deterministic.
// Every popover closes on Escape and on an outside click, and every control in
// the bar is a real `<button>` with a real label.
//
// Tokens only — `--hair`, `--t1..3`, `--ac*`, `--gn`, `--hue-N`, `--sf`,
// `--bd`, `--wl`, `--mono` — all of which exist in `ds/tokens.css` in both
// themes. (The strip this replaces reached for `var(--font-mono)`, which does
// not exist; `--mono` is the real token.)
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconButton, Menu, type MenuItemSpec } from '../ds';
import { appendIncidentEvent, type IncidentEvent } from '../api/incidents';
import { getOnCallJoinStates, type OnCallJoinState } from '../api/oncall';
import type { Activity, Presence } from '../api/warroom';
import { warRoomHost } from '../host';
import { AGENT_NAME, initials, participantName } from '../lib/format';
import type { RoomAttachment } from '../lib/projections/attachments';
import { activeRun, beaconState, type BeaconState } from '../lib/projections/runs';
import { BEACON_LISTENING_CHANGED, projectListening } from '../lib/projections/listening';
import { agentColor } from './agentColor';
import { ContextStrip, attachmentLabel } from './ContextStrip';
import { CrewFilter } from './CrewFilter';
import { joinDisplay } from './onCallJoin';
import { projectInvestigators } from './investigators';
import { roomLayoutMode } from './roomLayout';
import { RoomSearch } from './RoomSearch';
import { useDismiss } from './hooks/useDismiss';
import { eventsKey } from './hooks/useIncidentEvents';
import { useRoomSources } from './hooks/useRoomSources';
import { useWarroomStore } from './state/warroomStore';
import './roster.css';

/** How many avatars the cluster shows before it folds the rest into "+N". */
export const MAX_AVATARS = 4;

export interface RosterPerson {
  humanActorId: string;
  name: string;
  status: 'present' | 'away';
}

export interface RosterAgent {
  key: string;
  humanActorId: string;
  /** "<owner>'s <host>", e.g. "Maya K's Claude Code". */
  label: string;
  /** The host the agent runs in on its own, e.g. "Claude Code". */
  host: string;
  status: 'present' | 'away';
}

/** People: one per human, present if any of their entries is. A `web:` tab
 * and an edge agent of the same person are the same person. */
export function foldPeople(presence: readonly Presence[]): RosterPerson[] {
  const byHuman = new Map<string, RosterPerson>();
  for (const p of presence) {
    if (p.status === 'left' || !p.humanActorId) continue;
    const cur = byHuman.get(p.humanActorId);
    const name = p.displayName?.trim() ? p.displayName.trim() : undefined;
    if (!cur) {
      byHuman.set(p.humanActorId, {
        humanActorId: p.humanActorId,
        name: name ?? participantName({ kind: p.kind }),
        status: p.status,
      });
      continue;
    }
    if (p.status === 'present') cur.status = 'present';
    // Prefer a real name over the role word a nameless entry fell back to.
    if (name && cur.name === participantName({ kind: p.kind })) cur.name = name;
  }
  return [...byHuman.values()].sort(
    (a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'present' ? -1 : 1),
  );
}

/** Agents: every presence entry that IS an external agent, named after its
 * owner ("Maya's Claude Code"). */
export function foldAgents(presence: readonly Presence[]): RosterAgent[] {
  const out: RosterAgent[] = [];
  for (const p of presence) {
    if (p.status === 'left' || !p.edgeAgentLabel) continue;
    const owner = p.displayName?.trim() ? p.displayName.trim() : 'Someone';
    const host = p.edgeAgentLabel.trim();
    out.push({
      key: `${p.humanActorId}::${p.agentInstanceId}`,
      humanActorId: p.humanActorId,
      label: `${owner}'s ${host}`,
      host,
      status: p.status,
    });
  }
  return out;
}

const STATE_TEXT: Record<BeaconState, string> = {
  idle: 'idle',
  investigating: 'investigating',
  replying: 'replying',
};

/** One avatar in the cluster: a person's initials, or an agent's ◆, both in
 * the owner's participant hue. */
export interface ClusterAvatar {
  key: string;
  hue: string;
  text: string;
  title: string;
  status: 'present' | 'away';
  agent: boolean;
}

/**
 * Who `@` can name (FR-012): the people and agents in the room, from the same
 * presence the bar folds, minus the viewer. The composer always offered this
 * picker, but the room never gave it anyone, so typing "@maya" found nobody
 * and a person could only be named by typing their name out.
 */
export function mentionRoster(
  presence: readonly Presence[],
  viewerId?: string,
): { people: Array<{ id: string; name: string }>; agents: Array<{ id: string; name: string }> } {
  return {
    people: foldPeople(presence)
      .filter((p) => p.humanActorId !== viewerId)
      .map((p) => ({ id: p.humanActorId, name: p.name })),
    agents: foldAgents(presence).map((a) => ({ id: a.key, name: a.label })),
  };
}

/** The cluster: present people first, then agents, `MAX_AVATARS` at most with
 * the remainder folded into "+N". */
export function clusterAvatars(people: readonly RosterPerson[], agents: readonly RosterAgent[]): {
  shown: ClusterAvatar[];
  overflow: number;
  total: number;
} {
  const all: ClusterAvatar[] = [
    ...people.map((p) => ({
      key: `p:${p.humanActorId}`,
      hue: agentColor(p.humanActorId),
      text: initials(p.name),
      title: `${p.name} · ${p.status}`,
      status: p.status,
      agent: false,
    })),
    ...agents.map((a) => ({
      key: `a:${a.key}`,
      hue: agentColor(a.humanActorId),
      text: '◆',
      title: `${a.label} · ${a.status}`,
      status: a.status,
      agent: true,
    })),
  ];
  const shown = all.slice(0, MAX_AVATARS);
  return { shown, overflow: all.length - shown.length, total: all.length };
}

/** The sources the scope popover lists: organization memory, each connected
 * integration, each mapped repository. */
export interface ScopeSource {
  key: string;
  text: string;
  title: string;
}

export function scopeSources(sources: ReturnType<typeof useRoomSources>): ScopeSource[] {
  if (!sources) return [];
  const out: ScopeSource[] = [
    {
      key: 'memory',
      text: `Second brain · ${sources.memoryInPlay} ${sources.memoryInPlay === 1 ? 'memory' : 'memories'} in play`,
      title: 'Company second brain entries this investigation can draw on',
    },
  ];
  for (const i of sources.integrations) {
    out.push({ key: `int:${i.source}:${i.connection}`, text: i.label || i.source, title: `${i.source} integration` });
  }
  for (const r of sources.repos) {
    out.push({
      key: `repo:${r.owner}/${r.repo}`,
      text: `${r.owner}/${r.repo}`,
      title: r.service ? `Repository for ${r.service}` : 'Repository',
    });
  }
  return out;
}

/** What the scope chip says: always the count of everything the popover holds
 * (attachments + sources), plus — when a component is pinned — that
 * component's label, which is the single most useful fact about the room's
 * scope. With nothing attached and no sources the count is simply 0. */
export function scopeChipText(
  attachments: readonly RoomAttachment[],
  sourceCount: number,
): { text: string; pinned: boolean; count: number } {
  const count = attachments.length + sourceCount;
  const component = attachments.find((a) => a.kind === 'component');
  const label = component ? attachmentLabel(component).trim() : '';
  return { text: label, pinned: label !== '', count };
}

/**
 * The ⋯ menu's items (T042). Pure so they can be asserted without opening a menu.
 *
 *  - Filter: narrows the feed to one investigator's trail; its chips open in a popover. Only
 *    when there is someone to filter to, so a room with nobody to filter to draws no menu.
 *
 * The item is always "Filter by investigator", never "Hide the filter": the menu's own
 * outside press collapses an open filter before the menu renders, so a "Hide" item could not
 * be reached. The voice control is in the people popover (`voiceAction`), not here.
 */
export interface RoomBarMenuInput {
  canFilter: boolean;
  onFilter: () => void;
}

export function roomBarMenuItems(i: RoomBarMenuInput): MenuItemSpec[] {
  const items: MenuItemSpec[] = [];
  if (i.canFilter) items.push({ id: 'filter', label: 'Filter by investigator', onSelect: i.onFilter });
  return items;
}

/**
 * What the voice row in the people popover says and does, or null when the room has no voice.
 * Joining and muting are one control: joined and muted offers to unmute, joined offers to mute,
 * not joined offers to join. The same words the microphone button on the bar uses when it shows.
 */
export function voiceAction({
  canVoice,
  voiceJoined,
  voiceMicMuted,
  onVoice,
}: {
  canVoice: boolean;
  voiceJoined: boolean;
  voiceMicMuted: boolean;
  onVoice: () => void;
}): { label: string; onSelect: () => void } | null {
  if (!canVoice) return null;
  return {
    label: !voiceJoined ? 'Join the voice conversation' : voiceMicMuted ? 'Unmute my microphone' : 'Mute my microphone',
    onSelect: onVoice,
  };
}

/**
 * When the on-call roster's join states are read: only while the People popover (the one place they
 * show) is open, polling then, and never for a viewer who may not write (a guest's share link is
 * refused by the endpoint's member permission). Closed, nothing is requested.
 */
export function joinStatesPolling(open: boolean, readOnly: boolean): { enabled: boolean; refetchInterval: number | false } {
  const enabled = open && !readOnly;
  return { enabled, refetchInterval: enabled ? 5000 : false };
}

function nextSeq(events: readonly IncidentEvent[]): number {
  let max = -1;
  for (const e of events) if (typeof e.seq === 'number' && e.seq > max) max = e.seq;
  return max + 1;
}

/** Append `beacon.listening.changed {listening}` with the expectedSeq the
 * caller already knows from the events in hand (`useComposer`'s pattern,
 * minus the pre-read: the timeline is live in the cache). One retry on a
 * seq conflict, from the freshest cache. */
function useListeningToggle(
  slug: string,
  incident: string,
  events: readonly IncidentEvent[],
): { set: (listening: boolean) => void; pending: boolean } {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: async (listening: boolean) => {
      const attempt = async (from: readonly IncidentEvent[]): Promise<void> => {
        await appendIncidentEvent(slug, incident, {
          type: BEACON_LISTENING_CHANGED,
          expectedSeq: nextSeq(from),
          payload: { listening },
        });
      };
      try {
        await attempt(events);
      } catch {
        const fresh = queryClient.getQueryData<IncidentEvent[]>(eventsKey(slug, incident)) ?? events;
        await attempt(fresh);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: eventsKey(slug, incident) }),
  });
  return { set: (listening) => mutation.mutate(listening), pending: mutation.isPending };
}

// ---------------------------------------------------------------------------
// The three popover bodies. Pure over their props on purpose: a static string
// render (the suite's only renderer) cannot click a chip open, so this is how
// the OPEN state — and its FR-034 gating — is actually asserted. The bar keeps
// the state and the hooks; these keep the markup.
// ---------------------------------------------------------------------------

/** The share actions the people popover offers as its "Invite" section. */
export interface InviteActions {
  onShareIncident?: () => void;
  onShareAgent?: () => void;
  onConnectAssistant?: () => void;
}

/** The invite items, in the order the header's old Share menu listed them; only the wired ones. */
export function inviteItems(invite: InviteActions | undefined): Array<{ id: string; label: string; run: () => void }> {
  if (!invite) return [];
  const out: Array<{ id: string; label: string; run: () => void }> = [];
  if (invite.onShareIncident) out.push({ id: 'share-incident', label: 'Share this incident', run: invite.onShareIncident });
  if (invite.onShareAgent) out.push({ id: 'share-agent', label: 'Share with agent', run: invite.onShareAgent });
  if (invite.onConnectAssistant) out.push({ id: 'connect-assistant', label: 'Connect an assistant', run: invite.onConnectAssistant });
  return out;
}

/** Everyone in the room: people with a presence dot, then each external agent
 * named after its owner and the host it runs in. Then, when there are any, the
 * on-call roster with each responder's joined state (the one fact the retired
 * Status tab held that nothing else did), the voice control and the invite
 * actions (T042). */
export function PeoplePopover({
  people,
  agents,
  onCall = [],
  invite,
  voice,
}: {
  people: readonly RosterPerson[];
  agents: readonly RosterAgent[];
  onCall?: readonly OnCallJoinState[];
  invite?: InviteActions;
  /** The voice conversation: join it, or mute and unmute this viewer's microphone (`voiceAction`). */
  voice?: { label: string; onSelect: () => void } | null;
}): React.ReactElement {
  const invites = inviteItems(invite);
  return (
    <div className="wr-rb-pop" role="dialog" aria-label="Who is in the room" data-testid="room-bar-people-pop">
      <div className="wr-rb-pop-head">In the room</div>
      {people.length === 0 && agents.length === 0 && <div className="wr-rb-pop-empty">Nobody has joined yet.</div>}
      {people.map((p) => (
        <div key={p.humanActorId} className="wr-rb-row" data-status={p.status}>
          <span className="wr-rb-av" style={{ color: agentColor(p.humanActorId) }} aria-hidden="true">
            {initials(p.name)}
          </span>
          <span className={`wr-rb-dot wr-rb-dot--${p.status}`} aria-hidden="true" />
          <span className="wr-rb-row-name">{p.name}</span>
          <span className="wr-rb-row-meta">{p.status}</span>
        </div>
      ))}
      {agents.map((a) => (
        <div key={a.key} className="wr-rb-row" data-status={a.status} title={`${a.label} · via ${a.host}`}>
          <span className="wr-rb-av wr-rb-av--agent" style={{ color: agentColor(a.humanActorId) }} aria-hidden="true">
            ◆
          </span>
          <span className={`wr-rb-dot wr-rb-dot--${a.status}`} aria-hidden="true" />
          <span className="wr-rb-row-name">{a.label}</span>
          <span className="wr-rb-row-meta">agent</span>
        </div>
      ))}
      {onCall.length > 0 && (
        <>
          <div className="wr-rb-pop-head">On call</div>
          {onCall.map((r) => {
            // Exhaustive over JoinStatus (#453): see onCallJoin.ts.
            const { tone, label } = joinDisplay(r.join);
            return (
              <div key={r.responderId} className="wr-rb-row" data-testid="room-bar-oncall-row" data-join={r.join}>
                <span className="wr-rb-av" aria-hidden="true">
                  {r.initials}
                </span>
                <span className={`wr-rb-dot wr-rb-dot--${tone}`} aria-hidden="true" />
                <span className="wr-rb-row-name" title={`${r.displayName} · ${r.role}`}>
                  {r.displayName}
                </span>
                <span className="wr-rb-row-meta">
                  {r.role} · {label}
                </span>
              </div>
            );
          })}
        </>
      )}
      {voice && (
        <>
          <div className="wr-rb-pop-head">Voice</div>
          <button type="button" className="wr-rb-invite" data-testid="room-bar-voice" onClick={voice.onSelect}>
            {voice.label}
          </button>
        </>
      )}
      {invites.length > 0 && (
        <>
          <div className="wr-rb-pop-head">Invite</div>
          {invites.map((i) => (
            <button key={i.id} type="button" className="wr-rb-invite" data-invite={i.id} onClick={i.run}>
              {i.label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

/** When Beacon answers in the room, in the words the composer's footer and then its InfoTip used. */
export const BEACON_ADDRESSING_TIP = '@Beacon answers when asked or when a question goes unanswered. Past incidents live in the Company second brain.';

/** Beacon's full current step (the chip can only show one line of it), when it answers and the
 * "Beacon is listening" toggle — FR-003's control, unchanged in markup, event
 * append and read-only gating; `onListening` absent IS the read-only case. */
export function BeaconPopover({
  state,
  step,
  listening,
  onListening,
  pending = false,
}: {
  state: BeaconState;
  step?: string;
  listening: boolean;
  onListening?: (listening: boolean) => void;
  pending?: boolean;
}): React.ReactElement {
  return (
    <div className="wr-rb-pop" role="dialog" aria-label={AGENT_NAME} data-testid="room-bar-beacon-pop">
      <div className="wr-rb-pop-head">
        {AGENT_NAME} · {STATE_TEXT[state]}
      </div>
      {step ? (
        <div className="wr-rb-pop-step">{step}</div>
      ) : (
        <div className="wr-rb-pop-empty">{state === 'idle' ? 'No investigation is running.' : 'No step reported yet.'}</div>
      )}
      <div className="wr-rb-pop-empty" data-testid="room-bar-beacon-tip">
        {BEACON_ADDRESSING_TIP}
      </div>
      {onListening && (
        <label
          className={`wr-roster-listen${listening ? ' wr-roster-listen--on' : ''}`}
          data-testid="roster-listening"
          aria-disabled={pending ? 'true' : undefined}
          title={listening ? `${AGENT_NAME} reads chat and replies when addressed` : `${AGENT_NAME} is not reading chat`}
        >
          <input type="checkbox" checked={listening} disabled={pending} onChange={(e) => onListening(e.target.checked)} />
          <span className="wr-roster-listen-dot" aria-hidden="true" />
          {AGENT_NAME} is listening
        </label>
      )}
    </div>
  );
}

/** What the incident is scoped to, and what it can read. The attachments go
 * through `ContextStrip` verbatim — one chip implementation, one detach
 * control, one FR-034 gate — and the sources are the group the roster row
 * used to carry. */
export function ScopePopover({
  attachments,
  sources,
  readOnly = false,
  onDetach,
  pendingSeqs,
}: {
  attachments: readonly RoomAttachment[];
  sources: readonly ScopeSource[];
  readOnly?: boolean;
  onDetach?: (attachedSeq: number) => void;
  pendingSeqs?: ReadonlySet<number>;
}): React.ReactElement {
  return (
    <div className="wr-rb-pop" role="dialog" aria-label="Incident scope" data-testid="room-bar-scope-pop">
      {attachments.length > 0 ? (
        <ContextStrip attachments={attachments} readOnly={readOnly} onDetach={onDetach} pendingSeqs={pendingSeqs} />
      ) : (
        <>
          <div className="wr-rb-pop-head">Context</div>
          <div className="wr-rb-pop-empty">Nothing attached yet. Use “+” by the message box.</div>
        </>
      )}
      <div className="wr-rb-pop-head">Sources</div>
      {sources.length === 0 && <div className="wr-rb-pop-empty">No connected sources.</div>}
      {sources.map((s) => (
        <div key={s.key} className="wr-rb-source" title={s.title}>
          {s.text}
        </div>
      ))}
    </div>
  );
}

/** A bar slot: its trigger, and its popover when open, inside one dismissal
 * boundary. */
function BarSlot({
  open,
  onClose,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  className?: string;
  children: React.ReactNode;
}): React.ReactElement {
  const ref = useDismiss(open, onClose);
  return (
    <div className={`wr-rb-slot${className ? ` ${className}` : ''}`} ref={ref}>
      {children}
    </div>
  );
}

export interface RoomBarProps {
  presence: Presence[];
  events: IncidentEvent[];
  slug: string;
  incident: string;
  /** FR-034: a viewer who may not write sees the bar and every popover, and
   * not one control that changes the room. Defaults to the host's
   * `canWrite === false`. */
  readOnly?: boolean;
  /** specs/20261018-ui-overhaul (T037): the share actions the header's ⋯ menu also holds,
   * for the people popover's invite. Passed through by `RoomPanel`; absent offers none. */
  shareActions?: { onShareIncident?: () => void; onShareAgent?: () => void; onConnectAssistant?: () => void };
  /** Whether the room has anything to search. False draws no ⌕ (an empty room has nothing to find); defaults to true. */
  searchable?: boolean;
  /** FR-023: the room's attachments, folded by the panel. */
  attachments?: readonly RoomAttachment[];
  onDetach?: (attachedSeq: number) => void;
  /** Seqs whose removal is in flight. */
  pendingSeqs?: ReadonlySet<number>;
  /** The crew filter, rendered compact in this same row. */
  summary?: Activity[];
  speakingHumanActorId?: string | null;
  onVoice?: () => void;
  voiceJoined?: boolean;
  voiceMicMuted?: boolean;
  voiceParticipants?: string[];
  speakingIdentities?: string[];
}

type OpenPop = 'people' | 'beacon' | 'scope' | null;

export function RoomBar({
  presence,
  events,
  slug,
  incident,
  readOnly,
  shareActions,
  searchable = true,
  attachments = [],
  onDetach,
  pendingSeqs,
  summary = [],
  speakingHumanActorId = null,
  onVoice,
  voiceJoined = false,
  voiceMicMuted = false,
  voiceParticipants,
  speakingIdentities,
}: RoomBarProps): React.ReactElement {
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  // One pane at a time below 880px of room width: the chat is then the whole pane, so there is
  // nothing to collapse it to and the collapse control is not drawn (T037, the layout's one-pane rule).
  const onePane = roomLayoutMode(useWarroomStore((s) => s.roomWidth)) === 'one-pane';
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;

  const [pop, setPop] = React.useState<OpenPop>(null);
  const [searching, setSearching] = React.useState(false);
  const closePop = React.useCallback(() => setPop(null), []);
  const closeSearch = React.useCallback(() => setSearching(false), []);
  const toggle = (which: Exclude<OpenPop, null>) => (): void => setPop((cur) => (cur === which ? null : which));

  const people = React.useMemo(() => foldPeople(presence), [presence]);
  const agents = React.useMemo(() => foldAgents(presence), [presence]);
  const cluster = React.useMemo(() => clusterAvatars(people, agents), [people, agents]);
  const state = React.useMemo(() => beaconState(events), [events]);
  const step = React.useMemo(() => {
    if (state !== 'investigating') return undefined;
    const run = activeRun(events);
    return run?.steps[run.steps.length - 1]?.text || undefined;
  }, [events, state]);
  const listening = React.useMemo(() => projectListening(events), [events]);
  const sources = useRoomSources(slug, incident);
  const listen = useListeningToggle(slug, incident, events);
  const sourceItems = React.useMemo(() => scopeSources(sources), [sources]);
  const scope = scopeChipText(attachments, sourceItems.length);

  const peopleTitle = cluster.total === 1 ? '1 in the room' : `${cluster.total} in the room`;

  // The on-call roster with each responder's joined state: it lived on the Status tab, which merged
  // into Comms (T043). Fetched when the People popover opens and polled only while it is open (the
  // Status page polled it only while its tab was), so a room nobody inspects asks for nothing.
  const { data: onCall } = useQuery({
    queryKey: ['oncall-join-states', slug, incident],
    queryFn: () => getOnCallJoinStates(slug, incident),
    ...joinStatesPolling(pop === 'people', isReadOnly),
  });
  // A viewer who may not write is offered no invite (FR-034); `shareActions` is also absent in a host that has none.
  const invite = isReadOnly ? undefined : shareActions;

  // T042: the filter is a ⋯ menu that exists only while there is someone to filter to. Its chips still open in a
  // popover (CrewFilter, `viaMenu`). Voice is a row of the people popover; the microphone is on the bar only while
  // it has something to say (CrewFilter, `micOnBar`).
  const setCrewExpanded = useWarroomStore((s) => s.setCrewExpanded);
  const roster = React.useMemo(() => projectInvestigators(events, presence, Date.now()), [events, presence]);
  const moreItems = React.useMemo(
    () =>
      roomBarMenuItems({
        // Someone besides the viewer to filter to (the roster counts the viewer's own tab), or agents at work.
        canFilter: roster.length > 1 || summary.length > 0,
        // Always opens: the menu's outside press has already collapsed an open filter.
        onFilter: () => setCrewExpanded(true),
      }),
    [roster.length, summary.length, setCrewExpanded],
  );
  const voice = voiceAction({ canVoice: Boolean(onVoice), voiceJoined, voiceMicMuted, onVoice: onVoice ?? (() => undefined) });

  return (
    <div className="wr-roombar" role="group" aria-label="Room" data-testid="room-bar" data-searching={searching ? 'true' : undefined}>
      {searching ? (
        <div className="wr-rb-search" data-testid="room-bar-search">
          <RoomSearch slug={slug} incident={incident} autoFocus onClose={closeSearch} />
        </div>
      ) : (
        <>
          {/* People + agents: one overlapping cluster, the popover names them. */}
          <BarSlot open={pop === 'people'} onClose={closePop}>
            <button
              type="button"
              className="wr-rb-people"
              data-testid="room-bar-people"
              aria-haspopup="dialog"
              aria-expanded={pop === 'people'}
              aria-label={`Who is in the room · ${peopleTitle}`}
              title={peopleTitle}
              onClick={toggle('people')}
            >
              <span className="wr-rb-avatars" aria-hidden="true">
                {cluster.shown.map((a) => (
                  <span
                    key={a.key}
                    className={`wr-rb-av${a.agent ? ' wr-rb-av--agent' : ''}`}
                    data-status={a.status}
                    style={{ color: a.hue }}
                    title={a.title}
                  >
                    {a.text}
                  </span>
                ))}
                {cluster.overflow > 0 && <span className="wr-rb-av wr-rb-av--more">+{cluster.overflow}</span>}
              </span>
              <span className="wr-rb-num">{cluster.total}</span>
            </button>
            {pop === 'people' && (
              <PeoplePopover
                people={people}
                agents={agents}
                onCall={onCall ?? []}
                voice={voice ? { label: voice.label, onSelect: () => { closePop(); voice.onSelect(); } } : null}
                invite={
                  invite
                    ? {
                        // Choosing an invite closes the popover first, so the dialog it opens is not behind it.
                        onShareIncident: invite.onShareIncident && (() => { closePop(); invite.onShareIncident?.(); }),
                        onShareAgent: invite.onShareAgent && (() => { closePop(); invite.onShareAgent?.(); }),
                        onConnectAssistant: invite.onConnectAssistant && (() => { closePop(); invite.onConnectAssistant?.(); }),
                      }
                    : undefined
                }
              />
            )}
          </BarSlot>

          {/* Beacon: state, the live step on one line, the listening toggle. */}
          <BarSlot open={pop === 'beacon'} onClose={closePop}>
            <button
              type="button"
              className={`wr-rb-chip wr-rb-beacon wr-rb-beacon--${state}`}
              data-testid="room-bar-beacon"
              data-state={state}
              aria-haspopup="dialog"
              aria-expanded={pop === 'beacon'}
              title={step ? `${AGENT_NAME} is ${STATE_TEXT[state]} · ${step}` : `${AGENT_NAME} is ${STATE_TEXT[state]}`}
              onClick={toggle('beacon')}
            >
              <span className="wr-rb-mark" aria-hidden="true">
                ✦
              </span>
              <span className="wr-rb-name">{AGENT_NAME}</span>
              <span className="wr-rb-state">{STATE_TEXT[state]}</span>
              {step && <span className="wr-rb-step">· {step}</span>}
            </button>
            {pop === 'beacon' && (
              <BeaconPopover
                state={state}
                step={step}
                listening={listening}
                pending={listen.pending}
                onListening={isReadOnly ? undefined : listen.set}
              />
            )}
          </BarSlot>

          {/* Scope: what the incident is about + what it can read. */}
          <BarSlot open={pop === 'scope'} onClose={closePop}>
            <button
              type="button"
              className={`wr-rb-chip wr-rb-scope${scope.pinned ? ' wr-rb-scope--pinned' : ''}`}
              data-testid="room-bar-scope"
              data-count={attachments.length + sourceItems.length}
              aria-haspopup="dialog"
              aria-expanded={pop === 'scope'}
              title="What this incident is scoped to, and what it can read"
              onClick={toggle('scope')}
            >
              <span className="wr-rb-mark" aria-hidden="true">
                ◈
              </span>
              <span className="wr-rb-name">scope</span>
              {/* A pinned component's label is the single most useful fact, so
                  it wins the chip; the count stays behind it (and takes over
                  at phone widths, where labels drop out). */}
              {scope.pinned && <span className="wr-rb-step">· {scope.text}</span>}
              <span className={`wr-rb-num${scope.pinned ? '' : ' wr-rb-num--always'}`}>· {scope.count}</span>
            </button>
            {pop === 'scope' && (
              <ScopePopover
                attachments={attachments}
                sources={sourceItems}
                readOnly={isReadOnly}
                onDetach={onDetach}
                pendingSeqs={pendingSeqs}
              />
            )}
          </BarSlot>
        </>
      )}

      <span className="wr-rb-end">
        {searching ? (
          <button type="button" className="wr-rb-icon" aria-label="Close search" title="Close search (Esc)" onClick={closeSearch}>
            ×
          </button>
        ) : (
          <>
            {searchable && (
              <button
                type="button"
                className="wr-rb-icon"
                data-testid="room-bar-search-open"
                aria-label="Search the room"
                title="Search the room"
                onClick={() => {
                  setPop(null);
                  setSearching(true);
                }}
              >
                ⌕
              </button>
            )}
            <CrewFilter
              compact
              viaMenu
              presence={presence}
              summary={summary}
              events={events}
              speakingHumanActorId={speakingHumanActorId}
              onVoice={onVoice}
              voiceJoined={voiceJoined}
              voiceMicMuted={voiceMicMuted}
              voiceParticipants={voiceParticipants}
              speakingIdentities={speakingIdentities}
            />
            {moreItems.length > 0 && (
              <Menu
                label="More room options"
                items={moreItems}
                triggerClassName="wr-rb-icon wr-rb-more"
                triggerAttrs={{ 'data-testid': 'room-bar-more' }}
              />
            )}
          </>
        )}
        {!onePane && (
          <IconButton label="Collapse the war-room panel" onClick={toggleRoom}>
            ›
          </IconButton>
        )}
      </span>
    </div>
  );
}
