// PullRoster — who is working from the current main context
// (Main-Context Governance, feature 20260903-101046, US3 / FR-016; task T041).
//
// One row per joined member, never per agent: a member with two agents is one
// row with two agent lines (US3 scenario 3). "Current" means some agent or
// companion bound to them received a main context at or after the last change;
// a member reading the room by hand is NOT current, and the footnote says so,
// because the roster answers "whose harness has the picture", not "who is
// paying attention" (spec clarification, session 2026-09-03).
//
// Pure over the roster it is given; `now` is injected so a render is
// reproducible.
import React from 'react';

import { Badge, StatusDot } from '../ds';
import type { RosterEntry } from '../api/governance';
import { actorName, clockTime, relativeTime } from './format';

export function latestPullAt(entry: RosterEntry): string | undefined {
  let latest: string | undefined;
  for (const a of entry.agents) {
    if (a.lastPullAt && (!latest || Date.parse(a.lastPullAt) > Date.parse(latest))) latest = a.lastPullAt;
  }
  return latest;
}

/** The one-phrase state of a roster entry, exactly as FR-016 lists them. */
export function rosterStateText(entry: RosterEntry, nowIso: string): string {
  if (entry.current) return 'current';
  if (entry.noAgentBound) return 'no agent or companion bound';
  const last = latestPullAt(entry);
  return last ? `behind · last pull ${relativeTime(last, nowIso)}` : 'behind · never pulled';
}

function RosterRow({ entry, nowIso }: { entry: RosterEntry; nowIso: string }): React.ReactElement {
  const state = rosterStateText(entry, nowIso);
  const tone = entry.current ? 'success' : entry.noAgentBound ? 'neutral' : 'warning';
  return (
    <li className="gov-roster-row" data-current={entry.current} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 12 }}>
      <StatusDot tone={entry.leaseLive ? 'success' : 'neutral'} pulse={entry.leaseLive} />
      <b>{actorName(entry.member)}</b>
      <Badge small tone="neutral">{entry.member.kind}</Badge>
      <Badge small tone={tone}>{state}</Badge>
      {entry.agents.length > 0 && (
        <ul style={{ flexBasis: '100%', margin: 0, paddingLeft: 18, color: 'var(--t2)' }}>
          {entry.agents.map((a) => (
            <li key={a.agentInstanceId}>
              {a.label || 'agent'} · {a.channel === 'edge-companion' ? 'edge companion' : a.channel === 'agent-session' ? 'agent session' : a.channel === 'connector' ? 'Claude.ai connector' : 'channel unknown'} ·{' '}
              {a.lastPullAt ? `last pull ${clockTime(a.lastPullAt)} (${relativeTime(a.lastPullAt, nowIso)})` : 'never pulled'}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function PullRoster({ roster, now }: { roster: RosterEntry[]; now?: string }): React.ReactElement {
  const nowIso = now ?? new Date().toISOString();
  return (
    <div data-testid="pull-roster">
      {roster.length === 0 ? (
        <span className="ds-muted" style={{ fontSize: 12 }}>
          No joined members yet.
        </span>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {roster.map((e) => (
            <RosterRow key={e.member.humanActorId} entry={e} nowIso={nowIso} />
          ))}
        </ul>
      )}
      <p className="ds-muted" style={{ fontSize: 11, margin: '4px 0 0' }}>
        A pull is counted only when a member’s agent session or edge companion receives the main context; reading the room in
        the web app does not count.
      </p>
    </div>
  );
}
