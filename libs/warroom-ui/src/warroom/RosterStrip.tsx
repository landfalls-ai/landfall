// RosterStrip — who and what is in the room, on one row (feature
// 20260921-101054-war-room-chat-context, FR-001..FR-003, research R16).
//
// Replaces `PresenceStrip` ("agent online · 2 here · 1 CLI") and absorbs the
// count line `CrewFilter` used to carry. The 2026-09-03 restraint holds — one
// row, no uppercase counters — and the row now says what the spec asks for:
//
//   People   every present human, folded to one person across their web tabs
//            and their edge agents, with a presence dot (present / away);
//   Beacon   idle / investigating (+ its last step) / replying, folded from
//            the timeline by `projections/runs.ts` — the server's own
//            `isRunActive` is not importable here;
//   Agents   every joined external agent, named after its owner and the host
//            it runs in ("Maya's Claude Code");
//   Sources  the organization memory in play, each connected integration,
//            each mapped repository — one read, `useRoomSources`;
//   a "Beacon is listening" pill, recorded as `beacon.listening.changed` on
//   the timeline so every participant sees the same answer (FR-003), hidden
//   for a read-only viewer (FR-034).
//
// Presence dots and hues are tokens (`--gn`, `--t3`, `--hue-N`), never
// literals; `agentColor` returns a `var()` and the avatar tints itself with
// `color-mix` in `roster.css`, so no hex-alpha suffix is ever appended.
import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { IconButton } from '../ds';
import type { IncidentEvent } from '../api/incidents';
import { appendIncidentEvent } from '../api/incidents';
import type { Presence } from '../api/warroom';
import { warRoomHost } from '../host';
import { AGENT_NAME, initials, participantName } from '../lib/format';
import { activeRun, beaconState, type BeaconState } from '../lib/projections/runs';
import { BEACON_LISTENING_CHANGED, projectListening } from '../lib/projections/listening';
import { agentColor } from './agentColor';
import { eventsKey } from './hooks/useIncidentEvents';
import { useRoomSources } from './hooks/useRoomSources';
import { useWarroomStore } from './state/warroomStore';
import './roster.css';

export interface RosterStripProps {
  presence: Presence[];
  events: IncidentEvent[];
  slug: string;
  incident: string;
  /** FR-034: a viewer who may not write sees the row and none of its controls.
   * Defaults to the host's `canWrite === false`. */
  readOnly?: boolean;
}

export interface RosterPerson {
  humanActorId: string;
  name: string;
  status: 'present' | 'away';
}

export interface RosterAgent {
  key: string;
  humanActorId: string;
  label: string;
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
    out.push({
      key: `${p.humanActorId}::${p.agentInstanceId}`,
      humanActorId: p.humanActorId,
      label: `${owner}'s ${p.edgeAgentLabel.trim()}`,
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

function Group({
  label,
  count,
  countNoun,
  children,
  className,
  testId,
}: {
  label: string;
  count: number;
  countNoun: string;
  children: React.ReactNode;
  className?: string;
  testId: string;
}): React.ReactElement {
  return (
    <span className={`wr-roster-group${className ? ` ${className}` : ''}`} data-testid={testId} data-count={count}>
      <span className="wr-roster-label">{label}</span>
      <span className="wr-roster-count">
        {count} {countNoun}
      </span>
      <span className="wr-roster-detail">{children}</span>
    </span>
  );
}

export function RosterStrip({ presence, events, slug, incident, readOnly }: RosterStripProps): React.ReactElement {
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  const isReadOnly = readOnly ?? warRoomHost().canWrite === false;

  const people = React.useMemo(() => foldPeople(presence), [presence]);
  const agents = React.useMemo(() => foldAgents(presence), [presence]);
  const state = React.useMemo(() => beaconState(events), [events]);
  const step = React.useMemo(() => {
    if (state !== 'investigating') return undefined;
    const run = activeRun(events);
    const last = run?.steps[run.steps.length - 1];
    return last?.text || undefined;
  }, [events, state]);
  const listening = React.useMemo(() => projectListening(events), [events]);
  const sources = useRoomSources(slug, incident);
  const toggle = useListeningToggle(slug, incident, events);

  const sourceItems: Array<{ key: string; text: string; title: string }> = [];
  if (sources) {
    sourceItems.push({
      key: 'memory',
      // 2026-09-21 review (BLOCKING 3): "Grandbo" was the working rebrand
      // name — it has not merged to `dev` (see `Composer.tsx`'s own guidance
      // line, "past incidents live in Org Memory, not here") and must not
      // appear in shipped UI.
      text: `Org Memory · ${sources.memoryInPlay} ${sources.memoryInPlay === 1 ? 'memory' : 'memories'} in play`,
      title: 'Organization memory entries this investigation can draw on',
    });
    for (const i of sources.integrations) {
      sourceItems.push({ key: `int:${i.source}:${i.connection}`, text: i.label || i.source, title: `${i.source} integration` });
    }
    for (const r of sources.repos) {
      sourceItems.push({ key: `repo:${r.owner}/${r.repo}`, text: `${r.owner}/${r.repo}`, title: r.service ? `Repository for ${r.service}` : 'Repository' });
    }
  }

  return (
    <div className="wr-roster" role="group" aria-label="Who is in the room">
      <Group label="People" count={people.length} countNoun={people.length === 1 ? 'person' : 'people'} testId="roster-people">
        {people.map((p) => (
          <span key={p.humanActorId} className="wr-roster-item" data-status={p.status} title={`${p.name} · ${p.status}`}>
            <span className="wr-roster-avatar" style={{ color: agentColor(p.humanActorId) }} aria-hidden="true">
              {initials(p.name)}
            </span>
            <span className={`wr-roster-dot wr-roster-dot--${p.status}`} aria-hidden="true" />
            <span className="wr-roster-name">{p.name}</span>
          </span>
        ))}
      </Group>

      <Group label={AGENT_NAME} count={1} countNoun={STATE_TEXT[state]} className="wr-roster-beacon" testId="roster-beacon">
        <span className="wr-roster-item" data-state={state} title={`${AGENT_NAME} is ${STATE_TEXT[state]}`}>
          <span className="wr-roster-beacon-mark" aria-hidden="true">
            ✦
          </span>
          <span className={`wr-roster-state wr-roster-state--${state}`}>{STATE_TEXT[state]}</span>
          {step && (
            <span className="wr-roster-step" title={step}>
              · {step}
            </span>
          )}
        </span>
      </Group>

      {agents.length > 0 && (
        <Group label="Agents" count={agents.length} countNoun={agents.length === 1 ? 'agent' : 'agents'} testId="roster-agents">
          {agents.map((a) => (
            <span key={a.key} className="wr-roster-item" data-status={a.status} title={a.label}>
              <span className="wr-roster-agent-mark" style={{ color: agentColor(a.humanActorId) }} aria-hidden="true">
                ◆
              </span>
              <span className="wr-roster-name">{a.label}</span>
            </span>
          ))}
        </Group>
      )}

      {sourceItems.length > 0 && (
        <Group label="Sources" count={sourceItems.length} countNoun={sourceItems.length === 1 ? 'source' : 'sources'} testId="roster-sources">
          {sourceItems.map((s) => (
            <span key={s.key} className="wr-roster-source" title={s.title}>
              {s.text}
            </span>
          ))}
        </Group>
      )}

      <span className="wr-roster-end">
        {!isReadOnly && (
          <label
            className={`wr-roster-listen${listening ? ' wr-roster-listen--on' : ''}`}
            data-testid="roster-listening"
            aria-disabled={toggle.pending ? 'true' : undefined}
            title={listening ? `${AGENT_NAME} reads chat and replies when addressed` : `${AGENT_NAME} is not reading chat`}
          >
            <input
              type="checkbox"
              checked={listening}
              disabled={toggle.pending}
              onChange={(e) => toggle.set(e.target.checked)}
            />
            <span className="wr-roster-listen-dot" aria-hidden="true" />
            {AGENT_NAME} is listening
          </label>
        )}
        <IconButton title="Collapse the war-room panel" onClick={toggleRoom}>
          ›
        </IconButton>
      </span>
    </div>
  );
}
