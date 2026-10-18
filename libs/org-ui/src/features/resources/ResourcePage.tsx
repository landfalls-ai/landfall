// ResourcePage — feature 20260921-112107 (resource identity, US3). The
// organisation's page for ONE entity: what it is, the architecture element it
// matches, the incidents triggered about it, the incidents in which a widget
// read it (each widget linking straight to its card), and a pointer into
// Grandbo. Reached by link from an entity chip, never browsed: without a
// `resource` key it explains itself and lists nothing.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { EntityChip } from '@landfall/warroom-ui';
import { getResourcePage, type IncidentRefView, type ResourcePageView } from '../../api/resources';
import { handleLinkClick, href, orgHost } from '../../host';
import { ApiErrorNotice } from '../org/apiErrors';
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

function fmtDate(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms).toLocaleString() : iso;
}

function IncidentRow({ slug, incident, children }: { slug: string; incident: IncidentRefView; children?: React.ReactNode }): React.ReactElement {
  const to = href.warroom(slug, incident.id);
  return (
    <li className="rp-incident" data-incident={incident.id}>
      <a className="rp-incident-link" href={to} onClick={(e) => handleLinkClick(e, to)}>
        <span className="rp-incident-id">{incident.displayId}</span>
        <span className="rp-incident-title">{incident.title}</span>
        <span className={`rp-incident-status rp-incident-status--${incident.status}`}>{incident.status}</span>
        <span className="rp-incident-date">{fmtDate(incident.createdAt)}</span>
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
        <h2 className="rp-h">Resources</h2>
        <p className="od-muted">
          A resource page is reached from an entity: the chip in a widget's Info view, or the alert line of an incident. It lists
          every incident triggered about that entity and every widget that read it.
        </p>
      </section>
    );
  }

  const view: ResourcePageView | undefined = query.data;
  const grandbo = `${href.grandbo(slug)}&q=${encodeURIComponent(parsed.id)}`;
  const arch = href.architecture(slug);
  return (
    <section className="rp" data-resource-key={key}>
      <header className="rp-head">
        {/* The chip already names the kind; the label beside it is the entity's own, when it has one. */}
        <EntityChip entity={view?.entity ?? parsed} className="rp-chip" />
        {view?.entity.label && <span className="rp-kind">{view.entity.label}</span>}
      </header>
      {query.isError && <ApiErrorNotice error={query.error} fallback="Could not load this resource." what="the resource page" />}
      {query.isLoading && <p className="od-muted">Loading…</p>}
      {view && (
        <>
          {view.architecture && (
            <section className="rp-section" data-rp-section="architecture">
              <h3 className="rp-h3">In the architecture map</h3>
              <a className="rp-arch" href={arch} onClick={(e) => handleLinkClick(e, arch)}>
                <span className="rp-arch-type">{view.architecture.elementType.replace(/_/g, ' ')}</span>
                <span className="rp-arch-title">{view.architecture.title}</span>
                {view.architecture.summary && <span className="rp-arch-summary">{view.architecture.summary}</span>}
                <span className="rp-arch-conf">{view.architecture.confidence}</span>
              </a>
            </section>
          )}
          <section className="rp-section" data-rp-section="triggered">
            <h3 className="rp-h3">Triggered these incidents</h3>
            {view.triggered.length === 0 ? (
              <p className="od-muted">No incident was triggered about this entity.</p>
            ) : (
              <ul className="rp-list">
                {view.triggered.map((inc) => (
                  <IncidentRow key={inc.id} slug={slug} incident={inc} />
                ))}
              </ul>
            )}
            {view.totals.triggered > view.triggered.length && <p className="od-muted">and {view.totals.triggered - view.triggered.length} more</p>}
          </section>
          <section className="rp-section" data-rp-section="widgets">
            <h3 className="rp-h3">Read by widgets in</h3>
            {view.widgets.length === 0 ? (
              <p className="od-muted">No widget has read this entity yet.</p>
            ) : (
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
                              <span className="rp-widget-date">{fmtDate(w.builtAt)}</span>
                            </a>
                          </li>
                        );
                      })}
                    </ul>
                  </IncidentRow>
                ))}
              </ul>
            )}
            {view.totals.widgets > view.widgets.length && <p className="od-muted">and {view.totals.widgets - view.widgets.length} more</p>}
          </section>
          <section className="rp-section" data-rp-section="memory">
            <a className="rp-memory" href={grandbo} onClick={(e) => handleLinkClick(e, grandbo)}>
              Search the Company second brain for {parsed.id} →
            </a>
          </section>
        </>
      )}
    </section>
  );
}
