// Member sub-tab chips (feature 006 US3) + the "who's doing what" summary.
// The chips ARE the compact live-active roster (the big presence tiles were
// removed as redundant, feature 024): each carries a small initials avatar.
import React from 'react';
import { initials, participantName } from '../../lib/format';
import type { Activity, Presence } from '../../api';
import { useWarroomStore } from './state/warroomStore';
import { agentColor } from './agentColor';
import { chipKey } from './chipKey';

interface CrewFilterProps {
  presence: Presence[];
  summary: Activity[];
}

export function CrewFilter({ presence, summary }: CrewFilterProps): React.ReactElement | null {
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);
  if (presence.length === 0 && summary.length === 0) return null;

  const chip = (id: string, label: React.ReactNode): React.ReactElement => (
    <button
      key={id}
      type="button"
      className={`wr-crew-chip${subTab === id ? ' wr-crew-chip--active' : ''}`}
      onClick={() => setSubTab(id)}
    >
      {label}
    </button>
  );

  return (
    <div className="wr-crew">
      <div className="wr-crew-chips">
        {chip('all', 'All')}
        {presence.map((p) => {
          const color = agentColor(p.humanActorId);
          const active = subTab === p.humanActorId;
          // feature 115 (US2 bug fix, research.md R4): humanActorId ALWAYS
          // comes from the verified session, so it is the SAME across every
          // one of a person's connected sessions — multiple concurrent edge
          // agents from one person previously rendered as visually
          // IDENTICAL, indistinguishable chips sharing a colliding React
          // key. Keyed here by the compound `humanActorId::agentInstanceId`
          // (the same identity pair every server-side participant section
          // already keys by) so simultaneous sessions render as distinct
          // rows. Clicking any of them still sets subTab to the shared
          // humanActorId — the merged sub-investigation view is CORRECT
          // behavior (FR-006); only the chip list's own indistinguishability
          // was the bug.
          const sessionKey = chipKey(p.humanActorId, p.agentInstanceId);
          return (
            <button
              key={sessionKey}
              type="button"
              className={`wr-crew-chip${active ? ' wr-crew-chip--active' : ''}`}
              style={{ borderColor: color, color: active ? '#fff' : color, background: active ? color : `${color}18` }}
              onClick={() => setSubTab(p.humanActorId)}
              title={p.agentInstanceId ? `Session ${p.agentInstanceId.slice(0, 8)}` : undefined}
            >
              <span
                className="wr-crew-avatar"
                style={{ background: `${color}22`, borderColor: color, color, opacity: p.status === 'present' ? 1 : 0.5 }}
              >
                {initials(participantName(p))}
              </span>
              {participantName(p)}
              {p.kind === 'guest' ? ' (guest)' : ''}
              {p.edgeAgentLabel ? ` · ${p.edgeAgentLabel}` : ''}
            </button>
          );
        })}
      </div>
      {summary.length > 0 && (
        <div className="wr-activity">
          <b>Who's doing what:</b> {summary.map((s) => `${participantName(s)} ${s.doing}`).join(' · ')}
        </div>
      )}
      {subTab !== 'all' && (
        <div className="wr-subtab-note">
          Showing <b>{participantName(presence.find((p) => p.humanActorId === subTab) ?? { kind: 'member' })}</b>'s
          sub-tab (their edge-agent trail).{' '}
          <button type="button" onClick={() => setSubTab('all')}>
            show all
          </button>
        </div>
      )}
    </div>
  );
}
