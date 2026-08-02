// OrgDashboardPage — the org one-stop-shop home (feature 019a): operational
// metrics up top, tab nav to incidents/integrations. Data via TanStack Query
// (lazy per tab), styling on the global design tokens.
import React, { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  getOrgMetrics,
  getIncidentState,
  getSelfMonitoringCoverage,
  listIncidents,
  listProviders,
  getDemoStatus,
  type Incident,
} from '../api';
import { Badge, Brand, Button, LinkButton, severityTone } from '../ds';
import { href } from '../app/routes';
import { fmtDuration } from '../lib/format';
import { effectiveTheme, toggleTheme } from '../theme/theme';
import { DemoWizard } from '../features/demo-wizard/DemoWizard';
import { Invitations } from '../members/Invitations';
import { SloPanel } from '../features/org/SloPanel';
import { SwitchOrgMenu } from '../features/auth/SwitchOrgMenu';
import '../features/org/org.css';

type Tab = 'overview' | 'incidents' | 'postmortems' | 'integrations' | 'settings';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'incidents', label: 'Incidents & War Rooms' },
  { id: 'postmortems', label: 'Postmortems' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'settings', label: 'Settings' },
];

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'good' | 'warn' | 'crit';
}): React.ReactElement {
  return (
    <div className="od-stat">
      <span className="ds-label">{label}</span>
      <div className={`od-stat-value${tone ? ` od-stat-value--${tone}` : ''}`}>{value}</div>
    </div>
  );
}

function Breakdown({
  title,
  entries,
}: {
  title: string;
  entries: Record<string, number>;
}): React.ReactElement {
  const keys = Object.keys(entries);
  return (
    <div className="od-breakdown">
      <span className="ds-label" style={{ display: 'block', marginBottom: 8 }}>
        {title}
      </span>
      {keys.length === 0 ? (
        <div className="od-muted">—</div>
      ) : (
        Object.entries(entries).map(([k, v]) => (
          <div key={k} className="od-breakdown-row">
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))
      )}
    </div>
  );
}

/**
 * Feature 040 (FR-015): a single incident-list row. The list endpoint stays a
 * cheap denormalized read (`title`/`status`/`severity` only — see
 * `IncidentsService.listIncidents`'s doc comment), so `selfMonitoring` isn't on
 * it; this reuses the same per-incident projected-state read the war-room
 * header uses (`GET .../incidents/:id/state`) to badge it. Self-monitoring
 * incidents are rare, so one small extra request per visible row is a
 * reasonable trade for not adding a timeline replay to every list load.
 */
function IncidentRow({ slug, incident }: { slug: string; incident: Incident }): React.ReactElement {
  const stateQuery = useQuery({
    queryKey: ['incident-state', slug, incident.id],
    queryFn: () => getIncidentState(slug, incident.id),
  });
  const selfMonitoring = stateQuery.data?.state?.selfMonitoring === true;
  return (
    <a className="od-row" href={href.warroom(slug, incident.id)}>
      <span className="od-row-title">{incident.title ?? 'Untitled incident'}</span>
      {selfMonitoring && (
        <Badge
          small
          tone="neutral"
          title="This incident is about Landfall's own infrastructure, not a customer incident"
        >
          Self-monitoring
        </Badge>
      )}
      {incident.severity && (
        <Badge small tone={severityTone(incident.severity)}>
          {incident.severity.toUpperCase()}
        </Badge>
      )}
      <span
        style={{
          fontSize: 12,
          fontWeight: 600,
          color:
            incident.status && /resolv|closed|mitigat|recover/i.test(incident.status)
              ? 'var(--gn)'
              : 'var(--am)',
        }}
      >
        {incident.status ?? 'open'}
      </span>
      <span className="od-row-date">{new Date(incident.createdAt).toLocaleDateString()}</span>
    </a>
  );
}

/** `lastSweepAt`/`lastGapDetectedAt` as a short local clock time, or a fallback. */
function fmtSweepTime(iso: string | null): string {
  if (!iso) return 'since this replica started';
  return `since ${new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Feature 040 US3 (FR-011), contracts/coverage-api.md §5: "coverage unknown"
 * banner on the org incident list — deliberately NOT a green tick. It renders
 * only when `sweepStale || gapsLast24h > 0`, and says only what the endpoint
 * can actually vouch for: it never claims the email fallback works (§6 —
 * `independentChannel.assumedActive` is a hardcoded `true` Landfall cannot
 * verify, and is never surfaced here as confirmation of anything).
 */
function CoverageBanner({ slug }: { slug: string }): React.ReactElement | null {
  const coverageQuery = useQuery({
    queryKey: ['selfmon-coverage', slug],
    queryFn: () => getSelfMonitoringCoverage(slug),
    // Best-effort: 404s when self-monitoring isn't enabled for this deployment
    // at all, and the absence of a signal is not itself something to alarm on.
    retry: false,
  });
  const coverage = coverageQuery.data;
  if (!coverage || !(coverage.sweepStale || coverage.gapsLast24h > 0)) {
    return null;
  }
  return (
    <div className="od-coverage-banner" role="status">
      <span aria-hidden="true">⚠</span>{' '}
      {coverage.sweepStale ? (
        <>
          Self-monitoring coverage unverified {fmtSweepTime(coverage.lastSweepAt)} — alerts may
          have fired without being recorded.
        </>
      ) : (
        <>
          Self-monitoring detected {coverage.gapsLast24h} coverage gap
          {coverage.gapsLast24h === 1 ? '' : 's'} in the last 24h — some alerts may have fired
          without being recorded.
        </>
      )}{' '}
      This is not a health check — Landfall cannot confirm the separate email fallback is
      working.
    </div>
  );
}

export function OrgDashboardPage({ slug }: { slug: string }): React.ReactElement {
  const [tab, setTab] = useState<Tab>('overview');
  const [theme, setThemeState] = useState<'light' | 'dark'>(effectiveTheme());

  const metricsQuery = useQuery({
    queryKey: ['org-metrics', slug],
    queryFn: () => getOrgMetrics(slug),
  });
  // Feature 047 (#122): keyset-paginated via useInfiniteQuery — the listing no
  // longer returns the whole tenant in one response, so reaching every page
  // is part of the feature (FR-023/SC-009), not a follow-up.
  const incidentsQuery = useInfiniteQuery({
    queryKey: ['org-incidents', slug],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      listIncidents(slug, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === 'incidents',
  });
  const incidentRows = incidentsQuery.data?.pages.flatMap((p) => p.items) ?? [];
  const providersQuery = useQuery({
    queryKey: ['integrations', slug],
    queryFn: () => listProviders(slug),
    enabled: tab === 'integrations',
  });
  // Feature 036 FR-006: "invite your team" stays hidden until the first-run
  // guided demo completes (or is skipped) — orgs with no demo at all (disabled,
  // or already long finished) are unaffected, since `demo` is simply null/archived.
  const demoQuery = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
    enabled: tab === 'settings',
  });
  const inviteGated = demoQuery.data ? demoQuery.data.status !== 'archived' : false;

  const metrics = metricsQuery.data;

  return (
    <div className="od-root">
      <DemoWizard slug={slug} />
      <header className="od-header">
        <Brand size={18} />
        <span className="od-slug">{slug}</span>
        {/* Feature 045 (FR-024/FR-025): switching organization and signing
            out are DIFFERENT actions and are no longer the same button.
            Clearing a localStorage cache and hoping the next visit lands
            elsewhere is not switching — the session itself is pinned, so
            switching means obtaining a differently-pinned session. */}
        <SwitchOrgMenu currentSlug={slug} />
        <Button
          variant="outline"
          aria-label="Toggle light/dark theme"
          onClick={() => setThemeState(toggleTheme())}
        >
          {theme === 'dark' ? '☀︎ Light' : '☾ Dark'}
        </Button>
      </header>

      <nav className="od-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`od-tab${tab === t.id ? ' od-tab--active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main className="od-main">
        {tab === 'overview' && (
          <>
            <h1 className="od-h1">Operational overview</h1>
            {metricsQuery.isLoading && <div className="od-muted">Loading metrics…</div>}
            {metricsQuery.isError && (
              <div className="ds-error">{(metricsQuery.error as Error).message}</div>
            )}
            {metrics && (
              <>
                <div className="od-cards">
                  <Stat label="MTTR" value={fmtDuration(metrics.mttrMs)} />
                  <Stat label="MTTA" value={fmtDuration(metrics.mttaMs)} />
                  <Stat
                    label="Open"
                    value={String(metrics.openIncidents)}
                    tone={metrics.openIncidents > 0 ? 'warn' : undefined}
                  />
                  <Stat label="Resolved" value={String(metrics.resolvedIncidents)} tone="good" />
                  <Stat label="Total" value={String(metrics.totalIncidents)} />
                </div>
                <div className="od-cards" style={{ marginTop: 16 }}>
                  <Breakdown title="By severity" entries={metrics.bySeverity} />
                  <Breakdown title="By status" entries={metrics.byStatus} />
                </div>
              </>
            )}
            {/* Feature 032 US3: SLOs & error budgets — renders nothing if none defined. */}
            <SloPanel slug={slug} />
          </>
        )}

        {tab === 'incidents' && (
          <>
            <h1 className="od-h1">Incidents &amp; war rooms</h1>
            <CoverageBanner slug={slug} />
            {incidentsQuery.isLoading && <div className="od-muted">Loading…</div>}
            {incidentsQuery.isSuccess && incidentRows.length === 0 && (
              <div className="od-muted">No incidents yet.</div>
            )}
            {incidentRows.map((inc) => (
              <IncidentRow key={inc.id} slug={slug} incident={inc} />
            ))}
            {incidentsQuery.hasNextPage && (
              <Button
                variant="outline"
                onClick={() => incidentsQuery.fetchNextPage()}
                disabled={incidentsQuery.isFetchingNextPage}
              >
                {incidentsQuery.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </Button>
            )}
          </>
        )}

        {tab === 'integrations' && (
          <>
            <h1 className="od-h1">Integrations</h1>
            <p className="od-lede">
              Configure and health-check your third-party integrations. Credentials can expire —
              re-check stale ones.
            </p>
            <LinkButton
              variant="primary"
              href={href.integrations(slug)}
              style={{ marginBottom: 16 }}
            >
              Open Integrations
            </LinkButton>
            {providersQuery.isLoading && <div className="od-muted">Loading…</div>}
            {(() => {
              const configured = (providersQuery.data ?? []).filter((p) => p.configured);
              if (providersQuery.data && configured.length === 0) {
                return <div className="od-muted">No integrations configured yet.</div>;
              }
              return configured.map((p) => {
                const toneCls =
                  p.lastHealthStatus === 'connected'
                    ? 'od-health--good'
                    : p.lastHealthStatus === 'failed'
                      ? 'od-health--crit'
                      : 'od-health--muted';
                const label =
                  p.healthFreshness === 'never'
                    ? 'never checked'
                    : p.healthFreshness === 'stale'
                      ? 'stale — re-check'
                      : p.lastHealthStatus === 'connected'
                        ? 'healthy'
                        : 'failed';
                return (
                  <div key={p.id} className="od-row">
                    <span className="od-row-title">{p.name}</span>
                    {p.healthFreshness === 'stale' && (
                      <Badge small tone="warning">
                        ⚠ stale
                      </Badge>
                    )}
                    <span className={toneCls}>{label}</span>
                    <a
                      href={href.integrations(slug)}
                      style={{ fontSize: 12, fontWeight: 600 }}
                    >
                      Re-check →
                    </a>
                  </div>
                );
              });
            })()}
          </>
        )}

        {tab === 'postmortems' && (
          <p className="od-muted">
            Postmortems live inside each incident — open a war room and use its Postmortem page.
          </p>
        )}
        {tab === 'settings' && (
          <>
            <h1 className="od-h1">Settings</h1>
            {inviteGated ? (
              <p className="od-muted">
                Finish (or skip) the guided demo to invite your team.
              </p>
            ) : (
              <Invitations slug={slug} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
