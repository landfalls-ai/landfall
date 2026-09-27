// The one tab strip for the five views OF an incident: Canvas, Context,
// Postmortem, Comms, Status. It used to exist only inside the war-room canvas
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
import './subtabs.css';

export type IncidentTab = 'canvas' | 'context' | 'postmortem' | 'comms' | 'status';

const TABS: readonly { key: IncidentTab; label: string; url: (slug: string, incident: string) => string }[] = [
  { key: 'canvas', label: 'Canvas', url: href.warroom },
  { key: 'context', label: 'Context', url: href.context },
  { key: 'postmortem', label: 'Postmortem', url: href.postmortem },
  { key: 'comms', label: 'Comms', url: href.comms },
  { key: 'status', label: 'Status', url: href.status },
];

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

export function IncidentSubTabs({
  slug,
  incident,
  active,
  trailing,
  trailingRef,
}: {
  slug: string;
  incident: string;
  active: IncidentTab;
  /** Design revision 2026-09-03: the view's own one-line note (the canvas's
   * "built by the agent · N widgets", a sub-investigation's back control)
   * sits at the right end of the strip instead of on a row of its own. */
  trailing?: React.ReactNode;
  /** The trailing element itself, for a document tab that portals its note
   * and actions into it (2026-09-27: the web war room stays mounted across
   * tab switches, so a document page renders INSIDE it rather than around it).
   * Rendered even when empty; the stylesheet hides it until something lands. */
  trailingRef?: React.Ref<HTMLSpanElement>;
}): React.ReactElement {
  return (
    <nav className="wr-subtabs" aria-label="Incident views">
      {TABS.map((t) => {
        const badge = t.key === 'context' ? <ContextBadge slug={slug} incident={incident} /> : null;
        return t.key === active ? (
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
