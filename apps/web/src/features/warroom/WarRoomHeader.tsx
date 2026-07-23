// Thin war-room header: brand · LIVE · severity · title · status pill, then
// ELAPSED, nav links, voice, and the Start-investigation action. Everything is
// data-driven — missing fields are omitted, never invented.
import React from 'react';
import { AgentMark, Badge, Brand, Button, LinkButton, StatusDot, severityTone, statusTone } from '../../ds';
import { href } from '../../app/routes';
import { fmtClock } from '../../lib/format';
import { useElapsed } from '../../lib/useElapsed';
import type { IncidentMeta } from './hooks/useIncidentMeta';

interface WarRoomHeaderProps {
  slug: string;
  incident: string;
  meta: IncidentMeta;
  /** occurredAt of the first timeline event (detection time). */
  openedAt: string | null;
  investigation: 'idle' | 'running' | 'concluded';
  onStart: () => void;
  onVoice: () => void;
  onShareAgent: () => void;
}

export function WarRoomHeader({
  slug,
  incident,
  meta,
  openedAt,
  investigation,
  onStart,
  onVoice,
  onShareAgent,
}: WarRoomHeaderProps): React.ReactElement {
  const elapsed = useElapsed(openedAt);
  const title = meta.title ?? `Incident ${incident.slice(0, 8)}`;
  return (
    <header className="wr-header">
      <Brand />
      <span className="wr-live">
        <span className="wr-live-dot" /> LIVE
      </span>
      <span className="ds-divider-v" />
      {meta.severity && (
        <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>
      )}
      <div className="wr-title" title={title}>
        {title} <span className="wr-entity">/ {incident.slice(0, 8)}</span>
      </div>
      {meta.status && (
        <span className="wr-status-pill">
          <StatusDot tone={statusTone(meta.status)} /> {meta.status}
        </span>
      )}
      <div className="wr-header-right">
        {elapsed !== null && (
          <div className="wr-stat">
            <div className="wr-stat-label">Elapsed</div>
            <div className="wr-stat-value">{fmtClock(elapsed)}</div>
          </div>
        )}
        <span className="ds-divider-v" />
        <LinkButton href={href.status(slug, incident)}>Status page</LinkButton>
        <LinkButton href={href.postmortem(slug, incident)}>Postmortem</LinkButton>
        <LinkButton href={href.comms(slug, incident)}>Comms</LinkButton>
        <LinkButton href={href.integrations(slug)}>Integrations</LinkButton>
        <Button variant="outline" onClick={onShareAgent}>
          ›_ Share with agent
        </Button>
        <Button variant="outline" onClick={onVoice}>
          🎙 Voice
        </Button>
        <Button variant="primary" onClick={onStart} disabled={investigation !== 'idle'}>
          {investigation === 'idle' && '▶ Start investigation'}
          {investigation === 'running' && (
            <>
              <AgentMark /> Agent investigating…
            </>
          )}
          {investigation === 'concluded' && '✓ Investigation complete'}
        </Button>
      </div>
    </header>
  );
}
