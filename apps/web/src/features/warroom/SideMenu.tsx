// Feature 031 US2: the left-edge collapsible side menu. It hosts everything
// that used to crowd the top bar — incident meta (severity / status / elapsed),
// the nav links (Status page / Postmortem / Comms / Integrations), and the
// Share-with-agent / Voice / Start-investigation actions.
//
// It is CLOSED by default (FR-010) and reuses the chat's collapse/persist/resize
// mechanics (useWarroomStore + menuLayout localStorage + a pointer-capture
// resizer + a thin collapsed rail). It sits at the EXTREME left edge, so it and
// the right-docked chat never occlude each other (FR-011): the menu panel +
// canvas + chat panel all reflow in-flow on wide viewports, and on narrow
// viewports the menu overlays as a left-edge drawer (see warroom.css).
import React from 'react';
import {
  AgentMark,
  Badge,
  Button,
  LinkButton,
  StatusDot,
  severityTone,
  statusTone,
} from '../../ds';
import { href } from '../../app/routes';
import { fmtClock } from '../../lib/format';
import { useElapsed } from '../../lib/useElapsed';
import { useWarroomStore } from './state/warroomStore';
import { clampMenuWidth } from './state/menuLayout';
import type { IncidentMeta } from './hooks/useIncidentMeta';

interface SideMenuProps {
  slug: string;
  incident: string;
  meta: IncidentMeta;
  /** occurredAt of the first timeline event (detection time). */
  openedAt: string | null;
  investigation: 'idle' | 'running' | 'concluded';
  onStart: () => void;
  onVoice: () => void;
  onShareAgent: () => void;
  onShareIncident: () => void;
  /** Feature 042 — hand this incident's connector URL to a phone assistant. */
  onConnectAssistant: () => void;
}

export function SideMenu({
  slug,
  incident,
  meta,
  openedAt,
  investigation,
  onStart,
  onVoice,
  onShareAgent,
  onShareIncident,
  onConnectAssistant,
}: SideMenuProps): React.ReactElement {
  const collapsed = useWarroomStore((s) => s.menuCollapsed);
  const toggleMenu = useWarroomStore((s) => s.toggleMenu);
  const menuWidth = useWarroomStore((s) => s.menuWidth);
  const setMenuWidth = useWarroomStore((s) => s.setMenuWidth);
  const [dragging, setDragging] = React.useState(false);
  const elapsed = useElapsed(openedAt);

  // Drag the menu's right edge to resize (it is docked at the extreme LEFT, so
  // width = the cursor x). Clamped + pointer-capture, mirroring the chat's resizer.
  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDragging(true);
  };
  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return;
    setMenuWidth(clampMenuWidth(e.clientX, window.innerWidth));
  };
  const endResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging) return;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
    setDragging(false);
  };
  React.useEffect(() => {
    if (menuWidth == null) return;
    const onResize = (): void => setMenuWidth(clampMenuWidth(menuWidth, window.innerWidth));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [menuWidth, setMenuWidth]);

  if (collapsed) {
    return (
      <button
        type="button"
        className="wr-sidemenu wr-sidemenu--collapsed"
        onClick={toggleMenu}
        aria-expanded={false}
        aria-label="Open the menu"
        title="Open the menu"
      >
        <span aria-hidden="true">›</span>
        <span className="wr-rail-text">Menu</span>
      </button>
    );
  }

  return (
    <nav
      className="wr-sidemenu"
      aria-label="War room menu"
      style={menuWidth != null ? { flex: `0 0 ${menuWidth}px`, maxWidth: 'none' } : undefined}
    >
      <div
        className={`wr-resizer${dragging ? ' wr-resizer--active' : ''}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the menu"
        title="Drag to resize"
        onPointerDown={onResizePointerDown}
        onPointerMove={onResizePointerMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}
      />
      <div className="wr-sidemenu-head">
        <span className="wr-sidemenu-title">Menu</span>
        <button
          type="button"
          className="wr-collapse-btn"
          onClick={toggleMenu}
          aria-expanded
          aria-label="Close the menu"
          title="Close the menu"
        >
          ‹
        </button>
      </div>

      <div className="wr-sidemenu-meta">
        {meta.severity && <Badge tone={severityTone(meta.severity)}>{meta.severity.toUpperCase()}</Badge>}
        {meta.status && (
          <span className="wr-status-pill">
            <StatusDot tone={statusTone(meta.status)} /> {meta.status}
          </span>
        )}
        {elapsed !== null && (
          <div className="wr-stat">
            <div className="wr-stat-label">Elapsed</div>
            <div className="wr-stat-value">{fmtClock(elapsed)}</div>
          </div>
        )}
      </div>

      <div className="wr-sidemenu-nav">
        <LinkButton href={href.status(slug, incident)}>Status page</LinkButton>
        <LinkButton href={href.postmortem(slug, incident)}>Postmortem</LinkButton>
        <LinkButton href={href.comms(slug, incident)}>Comms</LinkButton>
        <LinkButton href={href.integrations(slug)}>Integrations</LinkButton>
      </div>

      <div className="wr-sidemenu-actions">
        <Button variant="outline" onClick={onShareIncident}>
          ↗ Share
        </Button>
        <Button variant="outline" onClick={onShareAgent}>
          ›_ Share with agent
        </Button>
        <Button variant="outline" onClick={onConnectAssistant}>
          ⌁ Connect an assistant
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
    </nav>
  );
}
