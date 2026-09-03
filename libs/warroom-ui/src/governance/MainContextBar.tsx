// MainContextBar — the ONE line the canvas keeps about the main context
// (Main-Context Governance, feature 20260903-101046; operator direction
// 2026-09-03: the full view lives on the Context tab, not in a canvas widget).
//
// Mounted in `CanvasWall`'s protected lane, so it is first on every viewer's
// canvas and cannot be removed or reordered (FR-003a's always-visible status
// line). It shows the counts, the gate, the waiting badge, and, when something
// changed since this viewer last opened the Context tab, a notice, plus a link
// to the tab. It never marks anything seen: that happens on the Context tab.
import React from 'react';

import { Badge } from '../ds';
import { handleLinkClick, href } from '../navigation';
import { loadSeen, unseenSince, unseenText, type SeenMarker } from './seen';
import { statusLine } from './status';
import { useGovernance } from './useGovernance';
import './governance.css';

export interface MainContextBarProps {
  slug: string;
  incident: string;
  now?: string;
  /** Test seam: the seen marker instead of localStorage. */
  initialSeen?: SeenMarker | null;
}

export function MainContextBar({ slug, incident, now, initialSeen }: MainContextBarProps): React.ReactElement {
  const gov = useGovernance(slug, incident);
  const nowIso = now ?? new Date().toISOString();
  const seen = initialSeen !== undefined ? initialSeen : loadSeen(slug, incident);
  const view = gov.view;
  const target = href.context(slug, incident);
  const unseen = view ? unseenSince(view, seen) : { entered: 0, removed: 0, waiting: 0, total: 0 };

  return (
    <div className="gov-bar" data-testid="main-context-bar">
      <span className="ds-label">Main context</span>
      {view ? (
        <>
          <span className="ds-muted" style={{ fontSize: 12 }}>
            {statusLine(view.status, nowIso)}
          </span>
          <Badge small tone={view.status.waiting ? 'warning' : 'neutral'} title="Items waiting to join the main context">
            {view.status.waiting} waiting
          </Badge>
          <Badge small tone={view.status.gateMode === 'on' ? 'success' : 'warning'}>gate {view.status.gateMode === 'shadow' ? 'report-only' : view.status.gateMode}</Badge>
          {unseen.total > 0 && (
            <span className="gov-bar-notice" role="status" data-testid="main-context-notice">
              <span aria-hidden="true">●</span> {unseenText(unseen)}
            </span>
          )}
        </>
      ) : (
        <span className="ds-muted" style={{ fontSize: 12 }}>
          {gov.error ? `could not load: ${gov.error.message}` : 'loading…'}
        </span>
      )}
      <a href={target} onClick={(e) => handleLinkClick(e, target)} style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 600 }} data-testid="open-context-tab">
        Open Context →
      </a>
    </div>
  );
}
