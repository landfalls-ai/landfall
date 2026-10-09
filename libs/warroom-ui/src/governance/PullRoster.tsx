// PullRoster.tsx — who has the current shared context (Main-Context
// Governance FR-016; spec 20260929-201526, FR-021: now the body of the
// header's sync pill rather than a card of its own). One entry per member,
// each agent with its channel and last pull. A pull counts only when a
// member's agent receives the context; reading the room in the web app does not.
import React from 'react';

import { StatusDot } from '../ds';
import type { RosterEntry } from '../api/governance';
import { actorName, clockTime, relativeTime } from './format';

export function latestPullAt(entry: RosterEntry): string | undefined {
  let latest: string | undefined;
  for (const a of entry.agents) {
    if (a.lastPullAt && (!latest || Date.parse(a.lastPullAt) > Date.parse(latest))) latest = a.lastPullAt;
  }
  return latest;
}

/** The one-phrase state of a roster entry. */
export function rosterStateText(entry: RosterEntry, nowIso: string): string {
  if (entry.current) return 'current';
  if (entry.noAgentBound) return 'no agent or companion bound';
  const last = latestPullAt(entry);
  return last ? `behind · last pull ${relativeTime(last, nowIso)}` : 'behind · never pulled';
}

/** For the pill: how many members with an agent are up to date. */
export function syncSummary(roster: readonly RosterEntry[]): { current: number; total: number } {
  const withAgent = roster.filter((e) => !e.noAgentBound);
  return { current: withAgent.filter((e) => e.current).length, total: withAgent.length };
}

function channelName(c: string | undefined): string {
  return c === 'edge-companion' ? 'edge companion' : c === 'agent-session' ? 'agent session' : c === 'connector' ? 'Claude.ai connector' : 'channel unknown';
}

function RosterRow({ entry, nowIso }: { entry: RosterEntry; nowIso: string }): React.ReactElement {
  const state = rosterStateText(entry, nowIso);
  const word = entry.current ? 'gov-word--in' : entry.noAgentBound ? 'gov-word--not' : 'gov-word--waiting';
  return (
    <li className="gov-roster-row" data-current={entry.current}>
      <StatusDot tone={entry.leaseLive ? 'success' : 'neutral'} pulse={entry.leaseLive} />
      <b>{actorName(entry.member)}</b>
      <span className={`gov-word ${word}`}>{state}</span>
      {entry.agents.map((a) => (
        <span key={a.agentInstanceId} className="gov-roster-agents" style={{ flexBasis: '100%', paddingLeft: 18 }}>
          {a.label || 'agent'} · {channelName(a.channel)} · {a.lastPullAt ? `last pull ${clockTime(a.lastPullAt)} (${relativeTime(a.lastPullAt, nowIso)})` : 'never pulled'}
        </span>
      ))}
    </li>
  );
}

export function PullRoster({ roster, now }: { roster: RosterEntry[]; now?: string }): React.ReactElement {
  const nowIso = now ?? new Date().toISOString();
  return (
    <div data-testid="pull-roster" className="gov-panel">
      {roster.length === 0 ? (
        <span>No joined members yet.</span>
      ) : (
        <ul className="gov-roster">
          {roster.map((e) => (
            <RosterRow key={e.member.humanActorId} entry={e} nowIso={nowIso} />
          ))}
        </ul>
      )}
      <p className="gov-panel-note">
        A pull counts only when a member’s agent session or edge companion receives the shared context; reading the room in the web app does not count.
      </p>
    </div>
  );
}
