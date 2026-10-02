// GrandboEntryDetail.tsx — Grandbo epic Story 4 ("see what memory has
// actually influenced"). Renders an entry's source (FR-014) and, fetched on
// demand (useGrandboCitations, only when expanded), its citation backlinks
// (FR-015) — both as linkable {incidentId, incidentDisplayId} pairs
// (research.md R16/S9). An entry never cited since creation shows an
// honestly empty section, never a fabricated placeholder (FR-016).
import React from 'react';
import { href } from '../../host';
import { handleLinkClick } from '../../host';
import { attributionLabel } from '@landfall/warroom-ui';
import { useGrandboCitations } from './useGrandbo';
import { incidentLabel } from './mindmap';
import type { GrandboEntry } from '../../api';

function IncidentLink({ slug, incidentId, incidentDisplayId }: { slug: string; incidentId: string; incidentDisplayId: string }): React.ReactElement {
  const to = href.warroom(slug, incidentId);
  return (
    <a href={to} onClick={(e) => handleLinkClick(e, to)} className="ds-mono">
      {incidentLabel(incidentDisplayId)}
    </a>
  );
}

export function GrandboEntryDetail({ slug, entry }: { slug: string; entry: GrandboEntry }): React.ReactElement {
  const { citations, isLoading } = useGrandboCitations(slug, entry.id);

  return (
    <div className="doc-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10, background: 'transparent' }}>
      <div>
        <span className="ds-label">Source</span>
        {entry.createdByName ? (
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            Added by {attributionLabel({ displayName: entry.createdByName })}
          </p>
        ) : entry.sourceIncidents.length === 0 ? (
          <p className="muted small" style={{ margin: '4px 0 0' }}>No source on record.</p>
        ) : (
          <p className="muted small" style={{ margin: '4px 0 0', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            Extracted from{' '}
            {entry.sourceIncidents.map((s, i) => (
              <React.Fragment key={s.incidentId}>
                {i > 0 ? ', ' : ''}
                <IncidentLink slug={slug} incidentId={s.incidentId} incidentDisplayId={s.incidentDisplayId} />
              </React.Fragment>
            ))}
          </p>
        )}
      </div>
      <div>
        <span className="ds-label">Used in</span>
        {isLoading ? (
          <p className="muted small" style={{ margin: '4px 0 0' }}>Loading…</p>
        ) : citations.length === 0 ? (
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            Not cited by any later investigation yet.
          </p>
        ) : (
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {citations.map((c) => (
              <li key={c.citingIncidentId} className="muted small">
                <IncidentLink slug={slug} incidentId={c.citingIncidentId} incidentDisplayId={c.citingIncidentDisplayId} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
