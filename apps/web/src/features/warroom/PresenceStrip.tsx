// The war-room presence header: "WAR ROOM · N ACTIVE · M CLI" + voice/collapse
// actions. The per-member tiles were removed as redundant (feature 024) — the
// crew chips below (CrewFilter) are the compact live-active roster.
import React from 'react';
import { IconButton, SectionLabel } from '../../ds';
import type { Presence } from '../../api';
import { useWarroomStore } from './state/warroomStore';

interface PresenceStripProps {
  presence: Presence[];
  agentActive: boolean;
  onVoice: () => void;
}

export function PresenceStrip({ presence, agentActive, onVoice }: PresenceStripProps): React.ReactElement | null {
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);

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
          <IconButton title="Voice room" onClick={onVoice}>
            🎙
          </IconButton>
          <IconButton title="Collapse the war-room panel" onClick={toggleRoom}>
            ‹
          </IconButton>
        </span>
      </div>
    </div>
  );
}
