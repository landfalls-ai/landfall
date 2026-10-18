// The one tab strip for the four views OF an incident: Canvas, Context,
// Postmortem, Comms (specs/20261018-ui-overhaul, T044: Status merged into
// Comms; `'status'` stays an IncidentTab member for one release as an alias and
// renders no tab). It used to exist only inside the war-room canvas
// (`CanvasSubTabs`), as plain `<a href>` anchors — so every tab click was a
// full document reload, and the doc pages had no tabs at all (getting from
// Postmortem to Comms meant going back through the war room). Now it renders
// on all surfaces and navigates client-side (`handleLinkClick`), so moving
// between views is a same-page transition with the query caches warm.
//
// Context (Main-Context Governance, feature 20260903-101046, operator
// direction 2026-09-03) carries a badge: the standing count of items waiting
// for a vote, and a dot when something entered, left or is newly waiting since
// this viewer last opened the tab.
import React from 'react';
import { href } from '../navigation';
import { handleLinkClick } from '../navigation';
import { useContextTabBadge } from '../governance/useContextTabBadge';
import { roomLayoutMode } from '../warroom/roomLayout';
import { useWarroomStore } from '../warroom/state/warroomStore';
import './subtabs.css';

/**
 * The views of an incident. `'status'` is kept for one release (routes-and-aliases
 * contract): an old link or a stored Edge route may still name it, and it means
 * Comms on its Sent view. It is never rendered as a tab.
 */
export type IncidentTab = 'canvas' | 'context' | 'postmortem' | 'comms' | 'status';

const TABS: readonly { key: Exclude<IncidentTab, 'status'>; label: string; url: (slug: string, incident: string) => string }[] = [
  { key: 'canvas', label: 'Canvas', url: href.warroom },
  { key: 'context', label: 'Context', url: href.context },
  { key: 'postmortem', label: 'Postmortem', url: href.postmortem },
  { key: 'comms', label: 'Comms', url: href.comms },
];

/** The tab a stored or linked tab key lands on: the retired Status tab is Comms. */
export function tabFor(tab: IncidentTab): Exclude<IncidentTab, 'status'> {
  return tab === 'status' ? 'comms' : tab;
}

function ContextBadge({ slug, incident }: { slug: string; incident: string }): React.ReactElement | null {
  const badge = useContextTabBadge(slug, incident);
  if (badge.waiting === 0 && badge.unseen === 0) return null;
  return (
    <span className="wr-subtab-badge" data-testid="context-tab-badge" title={`${badge.waiting} waiting for a vote${badge.unseen ? ` · ${badge.unseen} new since you last looked` : ''}`}>
      {badge.waiting > 0 && <span className="wr-subtab-count">{badge.waiting}</span>}
      {badge.unseen > 0 && <span className="wr-subtab-dot" aria-label="new changes" />}
    </span>
  );
}

export interface IncidentSubTabsProps {
  slug: string;
  incident: string;
  active: IncidentTab;
  /** The view's own controls, at the right end of the strip instead of on a
   * row of their own: the canvas's time chip and menu, a sub-investigation's
   * back control. (Until 2026-10-18 this also carried a one-line helper note;
   * a tab strip carries tabs, count badges and the tab's actions only.) */
  trailing?: React.ReactNode;
  /** How many widgets the canvas holds, shown as a badge on the Canvas tab
   * ("Canvas 4") the way Context shows its waiting count. Zero or absent: no badge. */
  canvasCount?: number;
  /** The trailing element itself, for a document tab that portals its note
   * and actions into it (2026-09-27: the web war room stays mounted across
   * tab switches, so a document page renders INSIDE it rather than around it).
   * Rendered even when empty; the stylesheet hides it until something lands. */
  trailingRef?: React.Ref<HTMLSpanElement>;
}

/**
 * The strip, or in one-pane mode (the room is under 880px wide) a slim row holding only the
 * trailing controls. One pane at a time is switched by `RoomPaneSwitch`, which already offers
 * Canvas, Context, Postmortem and Comms, so a second row of the same four tabs repeated them on
 * a phone, and the trailing controls collided with the tab labels at 390px. The trailing slot
 * (the time chip and menu, a document tab's actions, a sub-investigation's back control) stays
 * reachable: it is the slim row, hidden by the stylesheet while it is empty.
 */
export function IncidentSubTabs(props: IncidentSubTabsProps): React.ReactElement | null {
  const onePane = roomLayoutMode(useWarroomStore((s) => s.roomWidth)) === 'one-pane';
  return <IncidentSubTabsView {...props} onePane={onePane} />;
}

/** The strip for a given mode. Split from `IncidentSubTabs` so a test can render one-pane mode. */
export function IncidentSubTabsView({
  slug,
  incident,
  active,
  trailing,
  trailingRef,
  canvasCount,
  onePane,
}: IncidentSubTabsProps & { onePane: boolean }): React.ReactElement | null {
  if (onePane) {
    if (!trailing && !trailingRef) return null;
    return (
      <div className="wr-subtabs wr-subtabs--slim" data-testid="subtabs-slim">
        <span className="wr-subtab-trailing" ref={trailingRef}>
          {trailing}
        </span>
      </div>
    );
  }
  const current = tabFor(active);
  return (
    <nav className="wr-subtabs" aria-label="Incident views">
      {TABS.map((t) => {
        const badge =
          t.key === 'context' ? (
            <ContextBadge slug={slug} incident={incident} />
          ) : t.key === 'canvas' && canvasCount ? (
            <span className="wr-subtab-badge" data-testid="canvas-tab-count" title={`${canvasCount} widget${canvasCount === 1 ? '' : 's'} on the canvas`}>
              <span className="wr-subtab-num">{canvasCount}</span>
            </span>
          ) : null;
        return t.key === current ? (
          <span key={t.key} className="wr-subtab wr-subtab--active" aria-current="page">
            {t.label}
            {badge}
          </span>
        ) : (
          <a
            key={t.key}
            className="wr-subtab"
            href={t.url(slug, incident)}
            onClick={(e) => handleLinkClick(e, t.url(slug, incident))}
          >
            {t.label}
            {badge}
          </a>
        );
      })}
      {(trailing || trailingRef) && (
        <span className="wr-subtab-trailing" ref={trailingRef}>
          {trailing}
        </span>
      )}
    </nav>
  );
}
