// ResourcePage — feature 20260921-112107 (resource identity, US3). The
// organisation's page for ONE entity: what it is, the architecture element it
// matches, the incidents triggered about it, the incidents in which a widget
// read it (each widget linking straight to its card), and a pointer into the
// Company second brain. Reached by link from an entity chip, never browsed:
// without a `resource` key it says so and lists nothing.
//
// specs/20261018-ui-overhaul (T076): the header is the entity chip (and the
// entity's own name when it has one); the sections are Architecture, Incidents
// and Read by widgets, with times as "3 days ago" and the exact time on hover; a
// section with nothing in it is left out, and when neither Incidents nor Widgets
// has anything the page says so once. Section labels are 11px, the smallest size
// the type scale allows.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { EmptyState, EntityChip } from '@landfall/warroom-ui';
import { getResourcePage, type IncidentRefView, type ResourcePageView } from '../../api/resources';
import { handleLinkClick, href, orgHost } from '../../host';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { exactTime, relativeTime } from '../shared/relativeTime';
import { ExactTimeSr } from '../shared/ExactTimeSr';
import './resources.css';

export interface ResourcePageProps {
  slug: string;
  /** `<kind>:<id>`; the host reads it from the address (`resource`) or the destination. */
  resourceKey?: string | null;
}

function parseKey(key: string): { kind: string; id: string } | null {
  const i = key.indexOf(':');
  if (i <= 0 || i === key.length - 1) return null;
  return { kind: key.slice(0, i), id: key.slice(i + 1) };
}

/** "3 days ago", with the exact time on hover and as hidden text for assistive technology. */
function When({ iso, className }: { iso: string; className: string }): React.ReactElement {
  return (
    <time className={className} dateTime={iso} title={exactTime(iso)}>
      {relativeTime(iso) || iso}
      <ExactTimeSr iso={iso} />
    </time>
  );
}

function IncidentRow({ slug, incident, children }: { slug: string; incident: IncidentRefView; children?: React.ReactNode }): React.ReactElement {
  const to = href.warroom(slug, incident.id);
  return (
    <li className="rp-incident" data-incident={incident.id}>
      <a className="rp-incident-link" href={to} onClick={(e) => handleLinkClick(e, to)}>
        <span className="rp-incident-id">{incident.displayId}</span>
        <span className="rp-incident-title">{incident.title}</span>
        <span className={`rp-incident-status rp-incident-status--${incident.status}`}>{incident.status}</span>
        <When iso={incident.createdAt} className="rp-incident-date" />
      </a>
      {children}
    </li>
  );
}

export function ResourcePage({ slug, resourceKey }: ResourcePageProps): React.ReactElement {
  const key = resourceKey ?? orgHost().readQuery('resource') ?? null;
  const parsed = key ? parseKey(key) : null;
  const query = useQuery({
    queryKey: ['resource-page', slug, key ?? ''],
    queryFn: () => getResourcePage(slug, key as string),
    enabled: Boolean(parsed),
    staleTime: 30_000,
  });

  if (!key || !parsed) {
    return (
      <section className="rp">
        <EmptyState title="No resource selected." hint="Open one from an entity chip in a widget or an incident alert." />
      </section>
    );
  }

  const view: ResourcePageView | undefined = query.data;
  const grandbo = `${href.grandbo(slug)}&q=${encodeURIComponent(parsed.id)}`;
  const arch = href.architecture(slug);
  const nothingElse = view !== undefined && view.triggered.length === 0 && view.widgets.length === 0;
  return (
    <section className="rp" data-resource-key={key}>
      <header className="rp-head">
        {/* The chip names the kind and the id; the entity's own name, when it has one, is the heading beside it. */}
        <EntityChip entity={view ? { kind: view.entity.kind, id: view.entity.id } : parsed} className="rp-chip" />
        {view?.entity.label && <h2 className="rp-name">{view.entity.label}</h2>}
      </header>
      {query.isError && <ApiErrorNotice error={query.error} fallback="Could not load this resource." what="the resource page" />}
      {query.isLoading && <SkeletonLines count={2} />}
      {view && (
        <>
          {view.architecture && (
            <section className="rp-section" data-rp-section="architecture">
              <h3 className="rp-h3">Architecture</h3>
              <a className="rp-arch" href={arch} onClick={(e) => handleLinkClick(e, arch)}>
                <span className="rp-arch-type">{view.architecture.elementType.replace(/_/g, ' ')}</span>
                <span className="rp-arch-title">{view.architecture.title}</span>
                {view.architecture.summary && <span className="rp-arch-summary">{view.architecture.summary}</span>}
                <span className="rp-arch-conf">{view.architecture.confidence}</span>
              </a>
            </section>
          )}
          {view.triggered.length > 0 && (
            <section className="rp-section" data-rp-section="triggered">
              <h3 className="rp-h3">Incidents</h3>
              <ul className="rp-list">
                {view.triggered.map((inc) => (
                  <IncidentRow key={inc.id} slug={slug} incident={inc} />
                ))}
              </ul>
              {view.totals.triggered > view.triggered.length && <p className="rp-more">and {view.totals.triggered - view.triggered.length} more</p>}
            </section>
          )}
          {view.widgets.length > 0 && (
            <section className="rp-section" data-rp-section="widgets">
              <h3 className="rp-h3">Read by widgets</h3>
              <ul className="rp-list">
                {view.widgets.map(({ incident, widgets }) => (
                  <IncidentRow key={incident.id} slug={slug} incident={incident}>
                    <ul className="rp-widgets">
                      {widgets.map((w) => {
                        const to = `${href.warroom(slug, incident.id)}&widget=${encodeURIComponent(w.widgetId)}`;
                        return (
                          <li key={w.widgetId}>
                            <a className="rp-widget" href={to} onClick={(e) => handleLinkClick(e, to)} data-widget={w.widgetId}>
                              <span className="rp-widget-type">{w.type}</span>
                              <span className="rp-widget-title">{w.title}</span>
                              <When iso={w.builtAt} className="rp-widget-date" />
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </IncidentRow>
                ))}
              </ul>
              {view.totals.widgets > view.widgets.length && <p className="rp-more">and {view.totals.widgets - view.widgets.length} more</p>}
            </section>
          )}
          {nothingElse && (
            <p className="rp-empty" data-rp-section="empty">
              No incident or widget has used this yet.
            </p>
          )}
          <section className="rp-section" data-rp-section="memory">
            <a className="rp-memory" href={grandbo} onClick={(e) => handleLinkClick(e, grandbo)}>
              Open in Company second brain
            </a>
          </section>
        </>
      )}
    </section>
  );
}
