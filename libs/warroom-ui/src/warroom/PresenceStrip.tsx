// The war-room presence header: "WAR ROOM · N ACTIVE · M CLI" + collapse
// action. The per-member tiles were removed as redundant (feature 024) — the
// crew chips below (CrewFilter) are the compact live-active roster.
//
// #1029: this used to also carry its own "Voice room" mic button, duplicating
// the one in WarRoomHeader's incident-actions row — both opened the identical
// VoicePanel modal. Per AppRail's placement rule ("incident-scoped controls
// belong in the war room's own header"), voice stays a WarRoomHeader action
// only; this strip keeps just the collapse toggle.
import React from 'react';
import { IconButton, SectionLabel } from '../ds';
import type { Presence } from '../api/warroom';
import { useWarroomStore } from './state/warroomStore';

interface PresenceStripProps {
  presence: Presence[];
  agentActive: boolean;
}

export function PresenceStrip({ presence, agentActive }: PresenceStripProps): React.ReactElement | null {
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
          <IconButton title="Collapse the war-room panel" onClick={toggleRoom}>
            ‹
          </IconButton>
        </span>
      </div>
    </div>
  );
}
