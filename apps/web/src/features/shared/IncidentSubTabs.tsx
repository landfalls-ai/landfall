// The one tab strip for the four views OF an incident: Canvas, Postmortem,
// Comms, Status. It used to exist only inside the war-room canvas
// (`CanvasSubTabs`), as plain `<a href>` anchors — so every tab click was a
// full document reload, and the doc pages had no tabs at all (getting from
// Postmortem to Comms meant going back through the war room). Now it renders
// on all four surfaces and navigates client-side (`handleLinkClick`), so
// moving between views is a same-page transition with the query caches warm.
import React from 'react';
import { href } from '../../app/routes';
import { handleLinkClick } from '../../app/navigate';
import './subtabs.css';

export type IncidentTab = 'canvas' | 'postmortem' | 'comms' | 'status';

const TABS: readonly { key: IncidentTab; label: string; url: (slug: string, incident: string) => string }[] = [
  { key: 'canvas', label: 'Canvas', url: href.warroom },
  { key: 'postmortem', label: 'Postmortem', url: href.postmortem },
  { key: 'comms', label: 'Comms', url: href.comms },
  { key: 'status', label: 'Status', url: href.status },
];

export function IncidentSubTabs({
  slug,
  incident,
  active,
}: {
  slug: string;
  incident: string;
  active: IncidentTab;
}): React.ReactElement {
  return (
    <nav className="wr-subtabs" aria-label="Incident views">
      {TABS.map((t) =>
        t.key === active ? (
          <span key={t.key} className="wr-subtab wr-subtab--active" aria-current="page">
            {t.label}
          </span>
        ) : (
          <a
            key={t.key}
            className="wr-subtab"
            href={t.url(slug, incident)}
            onClick={(e) => handleLinkClick(e, t.url(slug, incident))}
          >
            {t.label}
          </a>
        ),
      )}
    </nav>
  );
}
