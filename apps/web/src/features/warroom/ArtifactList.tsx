// ArtifactList — shared artifacts in the participants'/sub-investigation window
// (feature 025, US1). Each row is attributed to the sharer by name + initials
// (never a raw id, feature 024) and opens in the locked-down ArtifactViewer.
// Folded live from `artifact.shared` timeline events the room already polls, so
// a newly shared artifact appears for everyone in realtime.
import React from 'react';
import { Card, SectionLabel } from '../../ds';
import { type ArtifactVM, humanArtifactSize } from '../../widgets';
import { fmtTime, participantName } from '../../lib/format';
import { ArtifactViewer } from './ArtifactViewer';

const RENDER_HINT: Record<ArtifactVM['safeRenderMode'], string> = {
  'sandboxed-iframe': 'opens sandboxed',
  inline: 'preview',
  text: 'text',
  download: 'download',
};

interface ArtifactListProps {
  artifacts: ArtifactVM[];
  /** Heading — e.g. "Shared artifacts" (shared canvas) or a participant name. */
  title?: string;
}

export function ArtifactList({ artifacts, title = 'Shared artifacts' }: ArtifactListProps): React.ReactElement | null {
  const [open, setOpen] = React.useState<ArtifactVM | null>(null);
  if (artifacts.length === 0) return null;

  return (
    <Card rail="strong" style={{ flex: '1 1 320px' }}>
      <SectionLabel>
        {title} · {artifacts.length}
      </SectionLabel>
      <div className="wr-artifact-list">
        {artifacts.map((a) => (
          <button
            type="button"
            key={a.artifactId}
            className="wr-artifact-row"
            onClick={() => setOpen(a)}
            title={`Open ${a.filename}`}
          >
            <span className="wr-artifact-avatar" aria-hidden>{a.initials}</span>
            <span className="wr-artifact-main">
              <span className="wr-artifact-name">{a.filename}</span>
              <span className="wr-artifact-sub">
                {participantName({ displayName: a.displayName })}
                {a.kind === 'guest' ? ' (guest)' : a.kind === 'agent' ? ' (agent)' : ''}
                {a.sharedAt ? ` · ${fmtTime(a.sharedAt)}` : ''}
              </span>
            </span>
            <span className="wr-artifact-tags">
              <span className="wr-artifact-size">{humanArtifactSize(a.size)}</span>
              <span className="wr-artifact-mode">{RENDER_HINT[a.safeRenderMode]}</span>
            </span>
          </button>
        ))}
      </div>
      {open && <ArtifactViewer artifact={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}
