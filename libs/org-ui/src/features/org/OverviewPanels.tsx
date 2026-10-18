// OverviewPanels: what Home shows beyond its three numbers. Three short panels,
// each answering a question a person opens the home page with: what is on fire
// now, what should we fix, and what has Landfall learned about us. Each panel
// reads on its own and fails on its own, so one source failing never blanks the
// page: the server settles its four reads on their own and names any it could
// not read (`api/overview.ts`). Every panel links to the full surface it
// summarises; nothing here changes anything.
//
// specs/20261018-ui-overhaul (T051, review "Home"): "Recently settled" is gone
// (the Incidents list's Closed view is where history lives, and four panels
// left a lone orphan at 1440), so three panels fit one row. An empty panel
// says "None yet." and puts its one explanatory sentence in an InfoTip beside
// the title; the lessons list shows titles only, because the summaries doubled
// the panel's height and repeated what the second brain page says.
import React from 'react';
import { Badge, InfoTip, severityTone } from '@landfall/warroom-ui';
import type { Incident } from '../../api';
import { handleLinkClick, href } from '../../host';
import { IMPROVEMENT_KIND_LABEL, MATURITY_LABEL, MATURITY_ORDER, PRIORITY_LABEL } from '../grandbo/belief';
import { useOrgOverview } from './useOrgOverview';
import { SkeletonLines } from './apiErrors';
import { ageLabel, leadingImprovements, openIncidents, recentlySettled, summarizeBrain } from './overviewModel';

function Panel({
  title,
  info,
  seeAll,
  children,
}: {
  title: string;
  /** An InfoTip beside the title: the sentence that used to fill an empty panel. */
  info?: React.ReactNode;
  /** The link to the full surface. `label` is what it says, `name` what a screen reader hears. */
  seeAll?: { label: string; name: string; to: string };
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className="od-panel">
      <header className="od-panel-head">
        <span className="od-panel-title">
          <span className="ds-label">{title}</span>
          {info}
        </span>
        {seeAll && (
          <a
            className="od-panel-link"
            href={seeAll.to}
            aria-label={seeAll.name}
            onClick={(e) => handleLinkClick(e, seeAll.to)}
          >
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

/** Open incidents, most severe first. The latest settled one only dates the "Nothing open." line. */
function IncidentPanel({ slug }: { slug: string }): React.ReactElement {
  const { data, isLoading, isError } = useOrgOverview(slug);
  const items = data?.incidents ?? [];
  const failed = isError || (data !== undefined && data.incidents === null);
  const open = openIncidents(items, 4);
  const settled = recentlySettled(items, 1);
  return (
    <Panel
      title="Happening now"
      seeAll={{ label: 'View', name: 'View all incidents', to: href.incidents(slug) }}
    >
      {isLoading && <SkeletonLines count={2} />}
      {failed && <PanelNote>Could not load incidents.</PanelNote>}
      {data && !failed && open.length === 0 && (
        <PanelNote>
          Nothing open.
          {settled[0] ? ` The latest incident started ${ageLabel(settled[0].createdAt)}.` : ''}
        </PanelNote>
      )}
      {open.map((i) => (
        <IncidentLine key={i.id} slug={slug} incident={i} />
      ))}
    </Panel>
  );
}

function ImprovementsPanel({ slug }: { slug: string }): React.ReactElement {
  const { data: overview, isLoading, isError } = useOrgOverview(slug);
  const data = overview?.improvements ?? undefined;
  const failed = isError || (overview !== undefined && overview.improvements === null);
  const lead = leadingImprovements(data ?? [], 4);
  return (
    <Panel
      title="Suggested improvements"
      info={
        <InfoTip label="About suggested improvements">Added when a review recommends one.</InfoTip>
      }
      seeAll={{
        label: 'View',
        name: 'View all improvements in the second brain',
        to: href.grandbo(slug),
      }}
    >
      {isLoading && <SkeletonLines count={2} />}
      {failed && <PanelNote>Could not load improvements.</PanelNote>}
      {data && lead.length === 0 && <PanelNote>None yet.</PanelNote>}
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
  const { data, isLoading, isError } = useOrgOverview(slug);
  const failed = isError || (data !== undefined && data.memory === null);
  const summary = summarizeBrain(data?.memory ?? [], 3);
  return (
    <Panel
      title="Company second brain"
      info={<InfoTip label="About the second brain">Written after each resolved incident.</InfoTip>}
      seeAll={{ label: 'View', name: 'View the company second brain', to: href.grandbo(slug) }}
    >
      {isLoading && <SkeletonLines count={2} />}
      {failed && <PanelNote>Could not load what has been learned.</PanelNote>}
      {!isLoading && !failed && summary.total === 0 && <PanelNote>None yet.</PanelNote>}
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
      <IncidentPanel slug={slug} />
      <ImprovementsPanel slug={slug} />
      <LearnedPanel slug={slug} />
    </div>
  );
}
