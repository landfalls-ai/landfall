// The design's presence strip: a tile grid driven by REAL edge presence data
// (feature 006). Agent tile appears while a diagnosis run is active; member
// tiles carry initials + presence dot + their edge-agent label when present.
// No fake video — voice actions open the voice panel.
import React from 'react';
import { IconButton, SectionLabel, StatusDot, type Tone } from '../../ds';
import { initials, participantName } from '../../lib/format';
import type { Presence } from '../../api';
import { useWarroomStore } from './state/warroomStore';
import { agentColor } from './agentColor';

function presenceTone(status: Presence['status']): Tone {
  if (status === 'present') return 'success';
  if (status === 'away') return 'warning';
  return 'neutral';
}

interface PresenceStripProps {
  presence: Presence[];
  agentActive: boolean;
  onVoice: () => void;
}

export function PresenceStrip({ presence, agentActive, onVoice }: PresenceStripProps): React.ReactElement | null {
  const videoOpen = useWarroomStore((s) => s.videoOpen);
  const toggleVideo = useWarroomStore((s) => s.toggleVideo);
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  const subTab = useWarroomStore((s) => s.subTab);
  const setSubTab = useWarroomStore((s) => s.setSubTab);

  const active = presence.filter((p) => p.status === 'present').length;
  const cliCount = presence.filter((p) => p.edgeAgentLabel).length;
  const label = [
    `WAR ROOM · ${active} ACTIVE`,
    agentActive ? '1 AGENT' : null,
    cliCount ? `${cliCount} CLI` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="wr-presence">
      <div className="wr-presence-head">
        <SectionLabel>{label}</SectionLabel>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <IconButton title={videoOpen ? 'Hide presence tiles' : 'Show presence tiles'} onClick={toggleVideo}>
            {videoOpen ? '▾' : '▸'}
          </IconButton>
          <IconButton title="Voice room" onClick={onVoice}>
            🎙
          </IconButton>
          <IconButton title="Collapse the war-room panel" onClick={toggleRoom}>
            ‹
          </IconButton>
        </span>
      </div>
      {videoOpen && (
        <div className="wr-tiles">
          {agentActive && (
            <div className="wr-tile wr-tile--agent" title="Diagnosis Agent">
              <span className="wr-tile-glyph">✦</span>
              <span className="wr-tile-name" style={{ opacity: 0.85 }}>
                <StatusDot tone="success" /> Diagnosis Agent
              </span>
            </div>
          )}
          {presence.map((p) => {
            const color = agentColor(p.humanActorId);
            const name = participantName(p);
            return (
              <button
                key={p.humanActorId}
                type="button"
                className={`wr-tile wr-tile--clickable${subTab === p.humanActorId ? ' wr-tile--selected' : ''}`}
                style={{ borderColor: color, boxShadow: subTab === p.humanActorId ? `0 0 0 1px ${color} inset` : undefined }}
                title={`${name}${p.kind === 'guest' ? ' (guest)' : ''} — view their sub-investigation`}
                onClick={() => setSubTab(subTab === p.humanActorId ? 'all' : p.humanActorId)}
              >
                <span className="wr-tile-initials" style={{ background: `${color}22`, borderColor: color, color }}>
                  {initials(name)}
                </span>
                <span className="wr-tile-name">
                  <StatusDot tone={presenceTone(p.status)} /> {name}
                  {p.kind === 'guest' && <span className="wr-guest-badge">guest</span>}
                </span>
                {p.edgeAgentLabel && (
                  <span className="wr-tile-cli" style={{ background: `${color}22`, borderColor: color, color }}>
                    ›_ {p.edgeAgentLabel}
                  </span>
                )}
              </button>
            );
          })}
          {!agentActive && presence.length === 0 && (
            <div className="wr-tile" style={{ gridColumn: '1 / -1', aspectRatio: 'auto', padding: 10 }}>
              <span className="wr-tile-name">No one in the room yet</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
