// OverviewPanels: what the Overview home shows beyond the five numbers. Four
// short panels, each answering a question a person opens the home page with:
// what is on fire now, what happened lately, what should we fix, and what has
// Landfall learned about us. Each panel reads on its own and fails on its own,
// so one slow or refused read never blanks the page. Every panel links to the
// full surface it summarises; nothing here changes anything.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, severityTone } from '@landfall/warroom-ui';
import { listIncidents, listImprovements, type Incident } from '../../api';
import { handleLinkClick, href } from '../../host';
import { useGrandbo } from '../grandbo/useGrandbo';
import { IMPROVEMENT_KIND_LABEL, MATURITY_LABEL, MATURITY_ORDER, PRIORITY_LABEL } from '../grandbo/belief';
import { ORG_READ_STALE_MS, OPEN_INCIDENTS_STALE_MS } from '../../lib/staleness';
import { SkeletonLines } from './apiErrors';
import { ageLabel, leadingImprovements, openIncidents, recentlySettled, summarizeBrain } from './overviewModel';

function Panel({
  title,
  seeAll,
  children,
}: {
  title: string;
  seeAll?: { label: string; to: string };
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="od-panel">
      <header className="od-panel-head">
        <span className="ds-label">{title}</span>
        {seeAll && (
          <a className="od-panel-link" href={seeAll.to} onClick={(e) => handleLinkClick(e, seeAll.to)}>
            {seeAll.label}
          </a>
        )}
      </header>
      {children}
    </section>
  );
}

function PanelNote({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="od-muted">{children}</div>;
}

function IncidentLine({ slug, incident }: { slug: string; incident: Incident }): React.ReactElement {
  const to = href.warroom(slug, incident.id);
  return (
    <a className="od-panel-row" href={to} onClick={(e) => handleLinkClick(e, to)}>
      <span className="od-panel-row-title">{incident.title ?? incident.displayId ?? 'Untitled incident'}</span>
      {incident.severity && (
        <Badge small tone={severityTone(incident.severity)}>
          {incident.severity.toUpperCase()}
        </Badge>
      )}
      <span className="od-row-date">{ageLabel(incident.createdAt)}</span>
    </a>
  );
}

/** Open incidents first, then the last few that settled. One read feeds both panels. */
function IncidentPanels({ slug }: { slug: string }): React.ReactElement {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['overview-incidents', slug],
    queryFn: () => listIncidents(slug, { limit: 50 }),
    staleTime: OPEN_INCIDENTS_STALE_MS,
    retry: false,
  });
  const items = data?.items ?? [];
  const open = openIncidents(items, 4);
  const settled = recentlySettled(items, 5);
  return (
    <>
      <Panel title="Happening now" seeAll={{ label: 'All incidents', to: href.incidents(slug) }}>
        {isLoading && <SkeletonLines count={2} />}
        {isError && <PanelNote>Could not load incidents.</PanelNote>}
        {data && open.length === 0 && (
          <PanelNote>
            Nothing open.{settled[0] ? ` The latest incident started ${ageLabel(settled[0].createdAt)}.` : ''}
          </PanelNote>
        )}
        {open.map((i) => (
          <IncidentLine key={i.id} slug={slug} incident={i} />
        ))}
      </Panel>
      <Panel title="Recently settled" seeAll={{ label: 'History', to: href.incidents(slug) }}>
        {isLoading && <SkeletonLines count={2} />}
        {data && settled.length === 0 && <PanelNote>No settled incidents yet. They appear here once resolved.</PanelNote>}
        {settled.map((i) => (
          <IncidentLine key={i.id} slug={slug} incident={i} />
        ))}
      </Panel>
    </>
  );
}

function ImprovementsPanel({ slug }: { slug: string }): React.ReactElement {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['overview-improvements', slug],
    queryFn: () => listImprovements(slug, 'open'),
    staleTime: ORG_READ_STALE_MS,
    retry: false,
  });
  const lead = leadingImprovements(data ?? [], 4);
  return (
    <Panel title="Suggested improvements" seeAll={{ label: 'All in the second brain', to: href.grandbo(slug) }}>
      {isLoading && <SkeletonLines count={2} />}
      {isError && <PanelNote>Could not load improvements.</PanelNote>}
      {data && lead.length === 0 && (
        <PanelNote>No open improvements. One appears when a learning review recommends it after an incident.</PanelNote>
      )}
      {lead.map((imp) => (
        <div key={imp.id} className="od-panel-row od-panel-row--static">
          <span className="od-panel-row-title">{imp.title}</span>
          <Badge small tone={imp.priority === 'p1' ? 'danger' : 'neutral'}>
            {PRIORITY_LABEL[imp.priority]}
          </Badge>
          <span className="od-row-date">{IMPROVEMENT_KIND_LABEL[imp.kind]}</span>
        </div>
      ))}
      {data && data.length > lead.length && <PanelNote>{data.length - lead.length} more open.</PanelNote>}
    </Panel>
  );
}

function LearnedPanel({ slug }: { slug: string }): React.ReactElement {
  const { entries, isLoading, error } = useGrandbo(slug);
  const summary = summarizeBrain(entries, 3);
  return (
    <Panel title="What Landfall has learned about you" seeAll={{ label: 'Company second brain', to: href.grandbo(slug) }}>
      {isLoading && <SkeletonLines count={2} />}
      {Boolean(error) && <PanelNote>Could not load what has been learned.</PanelNote>}
      {!isLoading && !error && summary.total === 0 && (
        <PanelNote>Nothing yet. The second brain learns on its own after each resolved incident.</PanelNote>
      )}
      {summary.total > 0 && (
        <>
          <div className="od-panel-figures">
            <span>
              <b>{summary.total}</b> {summary.total === 1 ? 'thing' : 'things'} known
            </span>
            <span>
              <b>{summary.fromIncidents}</b> from incidents
            </span>
            {MATURITY_ORDER.filter((m) => m !== 'retired' && summary.byMaturity[m] > 0).map((m) => (
              <span key={m}>
                <b>{summary.byMaturity[m]}</b> {MATURITY_LABEL[m].toLowerCase()}
              </span>
            ))}
          </div>
          {summary.top.map((e) => (
            <div key={e.id} className="od-panel-lesson">
              <div className="od-panel-lesson-title">{e.title}</div>
              <div className="od-muted">{e.summary}</div>
            </div>
          ))}
        </>
      )}
    </Panel>
  );
}

export function OverviewPanels({ slug }: { slug: string }): React.ReactElement {
  return (
    <div className="od-panels">
      <IncidentPanels slug={slug} />
      <ImprovementsPanel slug={slug} />
      <LearnedPanel slug={slug} />
    </div>
  );
}
