// OrgDashboardPage — the org one-stop-shop home (feature 019a), reworked by
// feature 048. Operational metrics up top, tab nav to incidents/integrations/
// settings. Data via TanStack Query (lazy per tab), styling on the global
// design tokens.
//
// ── FEATURE 048 CHANGES, IN ONE PLACE ─────────────────────────────────────
//
// - The old top bar (Brand wordmark, raw lowercase slug, `SwitchOrgMenu`,
//   theme toggle button) is GONE. `AppRail` (`shell/AppRail.tsx`) is now
//   mounted here instead and owns all of that: the org monogram + switcher,
//   Home/Incidents/Settings nav, and the user avatar + profile (which is
//   where the theme toggle now lives — see `features/settings/ProfileSettings`).
//   `SwitchOrgMenu` itself is untouched and still used elsewhere; this page
//   just stopped rendering it.
// - The chrome shows the organization's DISPLAY NAME (`useOrgName`, sourced
//   from the existing `GET /me` → `sessionOrganization`), never the raw slug —
//   the slug still lives in the URL, which is where it belongs.
// - "Postmortems" is GONE. It used to be a nav tab that rendered nothing but
//   an apology sentence redirecting elsewhere — worse than no tab at all. The
//   API has no per-postmortem status (draft/in review/published; see
//   `api/warroom.ts`'s `Postmortem` type — there is no such field, and no
//   event that would produce one), so a real list of exactly what this tab
//   was supposed to show cannot be built without new backend work. Deleted
//   rather than shipped as another redirect.
// - "Integrations" is now the ONE real surface for that concept
//   (`IntegrationsPanel`, folded in directly) instead of a lede + a button
//   out to a second copy of the same catalog.
// - "Settings" gained real sub-sections (General/Members/Security & SSO/
//   Integrations/Billing) wiring in components that were previously built but
//   reachable from nowhere in the navigation.
// - "Declare incident" is a persistent, primary, top-right action — the
//   product's entire purpose is spinning up a war room, and until this there
//   was nothing on this screen that started one.
// - The active tab is readable from `?tab=`, so `AppRail`'s Home/Incidents/
//   Settings links (which point at exactly that query shape) work; in-page
//   tab clicks stay snappy by using `history.replaceState` instead of a full
//   navigation.
import React, { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getSelfMonitoringCoverage,
  getActiveMaintenanceWindows,
  listIncidents,
  getDemoStatus,
  startDemo,
  finishDemo,
  type Incident,
} from '../api';
import { Badge, Button, LinkButton, severityTone, sortBySeverity, CategoryBadge, EntityChip, entityKeyOf } from '@landfall/warroom-ui';
import { href, orgHost, readSection, setSection } from '../host';
import { fmtDuration } from '@landfall/warroom-ui';
import { alertSourceLabel } from '../lib/alertSourceLabel';
import { Invitations } from '../members/Invitations';
import { SloPanel } from '../features/org/SloPanel';
import { ExclusionNote } from '../features/org/ExclusionNote';
import { OverviewPanels } from '../features/org/OverviewPanels';
import { DeclareIncidentButton } from '../features/org/DeclareIncidentButton';
import { ApiErrorNotice, SkeletonLines } from '../features/org/apiErrors';
// Integrations catalog + the data source Marketplace as two tabs
// (20260906-204144-data-source-sdk, US5); was `IntegrationsPanel` directly.
import { IntegrationsTabs } from '../features/integrations/IntegrationsTabs';
import { SecurityPanel } from '../features/settings/SecurityPanel';
import { SettingsManagedByAdmins } from '../features/settings/SettingsManagedByAdmins';
import { InstructionsSettings } from '../features/settings/InstructionsSettings';
import { AuditLogPanel } from '../features/settings/AuditLogPanel';
import { useMyRole } from '../hooks/useMyRole';
import { useOrgName } from '../hooks/useOrgName';
import { GuestJoinConfig } from '../admin/GuestJoinConfig';
import { GrandboPage } from '../features/grandbo/GrandboPage';
// specs/20260825-architecture-map (epic #2027): the map view + upload flow —
// a dedicated top-level tab (mirrors Grandbo's own precedent immediately
// above: a browsable knowledge surface, member-readable, not a Settings
// sub-section that would hide it from everyone but an admin).
import { ArchitectureMapPage } from '../features/architecture-map/ArchitectureMapPage';
import { ResourcePage } from '../features/resources/ResourcePage';
import { OnCallTab } from '../features/oncall/OnCallTab';
import { AdmissionPolicyConfig } from '../admin/AdmissionPolicyConfig';
import { RetractionDeliveryConfig } from '../admin/RetractionDeliveryConfig';
import { AdminAdmitConfig } from '../admin/AdminAdmitConfig';
import { ChatQuestionGraceConfig } from '../admin/ChatQuestionGraceConfig';
import { MaintenanceWindowsConfig } from '../admin/MaintenanceWindowsConfig';
import { BeaconSettings } from '../admin/BeaconSettings';
import { WorkflowSettings } from '../features/workflows/WorkflowSettings';
import { handleLinkClick, navigate } from '../host';
import { useOrgOverview } from '../features/org/useOrgOverview';
import { PageHeader } from '../features/shared/PageHeader';
import '../features/org/org.css';

type Tab = 'overview' | 'incidents' | 'integrations' | 'settings' | 'grandbo' | 'architecture' | 'resources' | 'oncall';
const TAB_IDS: Tab[] = ['overview', 'incidents', 'integrations', 'settings', 'grandbo', 'architecture', 'resources', 'oncall'];

/** The top bar's section title. The rail is the ONE navigation (feature 048
 * follow-up): this page no longer renders its own duplicate tab row, so the
 * top bar's job narrows to naming where you are + holding the primary action. */
const TAB_TITLE: Record<Tab, string> = {
  overview: 'Overview',
  incidents: 'Incidents',
  integrations: 'Integrations',
  settings: 'Settings',
  // Grandbo epic (FR-001): a dedicated top-level tab, branded — not "Org
  // Memory" (that name stays only as the internal/054 terminology).
  grandbo: 'Company second brain',
  architecture: 'Architecture map',
  // 20260921-112107: one entity's page (reached by link from an entity chip).
  resources: 'Resources',
  // specs/20261017-130858-native-oncall: schedules, overrides, escalation policies.
  oncall: 'On-call',
};

// The rail's active-section mapping for `?tab=…` lives in
// `shell/railSection.ts` now — `App.tsx` owns the rail.

/** Feature 20260904-091743: the settings section lives in the address (`&section=`)
 * so an audit-log view can be shared; written with `replaceState`, never a
 * navigation (which would remount the page). */
function readSectionFromUrl(): SettingsSection {
  // The host owns the address (P3b): `&section=` on the web, the destination
  // state in the Edge panel.
  const requested = readSection();
  return SETTINGS_SECTIONS.some((s) => s.id === requested) ? (requested as SettingsSection) : 'general';
}
function writeSectionToUrl(section: SettingsSection): void {
  setSection(section === 'general' ? undefined : section);
}

/** `?tab=` on the web (read by the host's page wrapper), a destination in
 * the Edge panel — either way the page receives it as a prop. */
export function coerceTab(requested: string | null | undefined): Tab {
  return TAB_IDS.some((t) => t === requested) ? (requested as Tab) : 'overview';
}

type SettingsSection = 'general' | 'members' | 'security' | 'workflows' | 'beacon' | 'instructions' | 'governance' | 'audit' | 'maintenance-windows';
const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'members', label: 'Members' },
  { id: 'security', label: 'Security & SSO' },
  // 2026-10-06 (operator decision, plan language D4): no Billing entry. It
  // offered a self-serve plan switch with no price behind it, which nobody can
  // buy. The component (`billing/Billing.tsx`) and the billing routes are kept;
  // only this entry and its render line are gone, so `&section=billing` now
  // lands on General like any unknown section.
  // specs/20260910-222116-maintenance-suppression-windows (epic #201, S2): a section of this
  // existing settings tab, not a page of its own — the same mechanism every other admin config
  // surface on this page uses.
  { id: 'maintenance-windows', label: 'Maintenance windows' },
  // Feature 20260903-101046 (Main-Context Governance): the admission gate's
  // mode and the retraction delivery mode are one governance decision, so they
  // live together here rather than under General.
  { id: 'governance', label: 'Governance' },
  // Feature 20260818 (incident-lifecycle-workflows, User Story 5): admin
  // configuration, same shape as Security/Billing above — not a rail-level
  // destination (research.md R7's settings-vs-rail distinction).
  { id: 'workflows', label: 'Workflows' },
  // Feature 20260819 (Org-Editable Agent Definitions): a dedicated
  // destination for Beacon's default/custom instructions, not nested inside
  // General — a first-class, discoverable settings area, matching the
  // original ask ("org ability to control its agents definitions").
  { id: 'beacon', label: 'Beacon' },
  // Feature 20260921-101054 (FR-025): the organization's instructions
  // document — the standing guidance every agent receives, with per-component
  // sections and a version history. Admins write; members read it at this
  // address (and from the roster's Sources group).
  { id: 'instructions', label: 'Investigation' },
  // Feature 20260904-091743: the organization's audit log with export, for
  // owners and admins (the whole settings area is theirs now).
  { id: 'audit', label: 'Audit log' },
  // Feature 054's "memory" tab lived here (Story 6). Grandbo epic (FR-003):
  // relocated to its own top-level `grandbo` tab — this content has exactly
  // one home now, not two.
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

/** Keep the selected tab visible when the tab row scrolls (narrow windows). */
function scrollIntoViewOnMount(el: HTMLElement | null): void {
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function Breakdown({
  title,
  entries,
  order,
}: {
  title: string;
  entries: Record<string, number>;
  /** Puts the keys in a meaningful order (severity: SEV1 to SEV4) instead of insertion order. */
  order?: (keys: string[]) => string[];
}): React.ReactElement {
  const keys = order ? order(Object.keys(entries)) : Object.keys(entries);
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
 * Feature 040 (FR-015) + the incident tile feature: a single incident tile.
 * The tile fields (`selfMonitoring` + the alert source/context/entity line)
 * now RIDE ON the list response itself — `IncidentsService.listIncidents`
 * folds them server-side from each page's creation-time marker events in one
 * batched query. This row deliberately makes NO request of its own: the
 * previous per-row `GET .../incidents/:id/state` fired ~50 concurrent
 * requests per page load, which alone tripped the deployed per-IP edge rate
 * limit (60 req/10s) and surfaced as spurious CORS/429 console failures.
 *
 * The second line — integration badge + entity + context summary — only
 * renders for a TRIGGER-created incident (one with an `incident.triggered`
 * event on its timeline). A hand-declared incident has none of the three
 * fields and the tile silently stays one line, exactly as before this
 * feature.
 */
function IncidentRow({ slug, incident }: { slug: string; incident: Incident }): React.ReactElement {
  const selfMonitoring = incident.selfMonitoring === true;
  const alertSource = incident.alertSource ?? null;
  const alertContext = incident.alertContext ?? null;
  const alertEntity = incident.alertEntity ?? null;
  const warroomHref = href.warroom(slug, incident.id);
  return (
    <a className="od-row" href={warroomHref} onClick={(e) => handleLinkClick(e, warroomHref)}>
      <div className="od-row-top">
        <span className="od-row-title">{incident.title ?? incident.displayId ?? 'Untitled incident'}</span>
        {selfMonitoring && (
          <Badge
            small
            tone="neutral"
            title="This incident is about Landfall's own infrastructure, not a customer incident"
          >
            Self-monitoring
          </Badge>
        )}
        {/* specs/20261002-124029-practice-rooms: a demo room is marked wherever it
            is listed. The field rides the list response and may be absent. */}
        {incident.synthetic === true && (
          <Badge small tone="accent" title="A demo room on a simulated system. Nothing in it is real.">
            Demo
          </Badge>
        )}
        {incident.severity && (
          <Badge small tone={severityTone(incident.severity)}>
            {incident.severity.toUpperCase()}
          </Badge>
        )}
        {/* 639-incident-classification (FR-009, Acceptance Scenario 2.3): unlike
            the self-monitoring/severity badges above, this one ALWAYS renders,
            including the unclassified state — it must never be conditionally
            hidden the way the optional alertSource badge below is. */}
        <CategoryBadge small category={incident.category ?? null} confirmed={incident.categoryConfirmed === true} />
        <span
          style={{
            fontSize: 12,
            fontWeight: 600,
            color:
              incident.status && /resolv|closed|mitigat|recover|archiv/i.test(incident.status)
                ? 'var(--gn)'
                : 'var(--am)',
          }}
        >
          {incident.status ?? 'open'}
        </span>
        <span className="od-row-date">{new Date(incident.createdAt).toLocaleDateString()}</span>
      </div>
      {(alertSource || alertContext) && (
        <div className="od-row-alert">
          {alertSource && (
            <Badge small tone="neutral" title={`Alert came from ${alertSourceLabel(alertSource)}`}>
              {alertSourceLabel(alertSource)}
            </Badge>
          )}
          {alertEntity && (
            <span className="od-row-alert-entity">
              {/* 20260921-112107: the row is itself a link, so the chip navigates on activation */}
              <EntityChip entity={alertEntity} onActivate={() => orgHost().navigate(href.resources(slug, entityKeyOf(alertEntity)))} />
            </span>
          )}
          {alertContext && <span className="od-row-alert-context">{alertContext}</span>}
        </div>
      )}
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
          Self-monitoring coverage unverified {fmtSweepTime(coverage.lastSweepAt)}. Alerts may
          have fired without being recorded.
        </>
      ) : (
        <>
          Self-monitoring detected {coverage.gapsLast24h} coverage gap
          {coverage.gapsLast24h === 1 ? '' : 's'} in the last 24h. Some alerts may have fired
          without being recorded.
        </>
      )}{' '}
      This is not a health check: Landfall cannot confirm the separate email fallback is
      working.
    </div>
  );
}

/**
 * specs/20260910-222116-maintenance-suppression-windows (epic #201, story #230, US3). The
 * "suppression active" indicator, FR-009/FR-010 — silence must never read as health. Follows
 * `CoverageBanner`'s own precedent exactly (S4/S5, senior design review): a `useQuery` mounted
 * only on the `incidents` tab, rendering `null` when there is nothing to show. Unlike
 * `CoverageBanner`, this one polls (`refetchInterval`) — FR-010 requires the indicator to appear
 * and disappear "with no manual step required," which a load-once query cannot satisfy.
 */
function MaintenanceWindowBanner({ slug, isAdmin }: { slug: string; isAdmin: boolean }): React.ReactElement | null {
  const activeQuery = useQuery({
    queryKey: ['maintenance-windows-active', slug],
    queryFn: () => getActiveMaintenanceWindows(slug),
    refetchInterval: 30_000,
  });
  const windows = activeQuery.data?.windows ?? [];
  if (windows.length === 0) return null;
  return (
    <div className="od-coverage-banner" role="status">
      <span aria-hidden="true">⏸</span>{' '}
      {windows.length === 1 ? (
        <>
          Maintenance window active: <strong>{windows[0].name}</strong>
          {windows[0].scopeSource || windows[0].scopeServiceId ? (
            <> ({[windows[0].scopeSource, windows[0].scopeServiceId].filter(Boolean).join(', ')})</>
          ) : null}
          . Matching alerts are being silenced, not ignored.
        </>
      ) : (
        <>
          {windows.length} maintenance windows active: {windows.map((w) => w.name).join(', ')}. Matching alerts
          are being silenced, not ignored.
        </>
      )}{' '}
      {/* S7: a real entry point, only for the audience that can actually open it — a member's
          own click on this link would 403. */}
      {isAdmin && (
        <a
          href={`${href.org(slug)}&tab=settings&section=maintenance-windows`}
          onClick={(e) => handleLinkClick(e, `${href.org(slug)}&tab=settings&section=maintenance-windows`)}
        >
          View suppression history
        </a>
      )}
    </div>
  );
}

/**
 * A member-initiated replay of the guided demo (`DemoSeedService.startDemo`,
 * `POST /o/:slug/demo/start`) — for showing a teammate the dual-connection
 * join flow outside the org's one-time, automatic first-run seed. While a
 * demo IS in progress this renders a small resume link into its war room
 * (#1241 — the full instructions card lives only there, never floating over
 * org-level pages).
 */
function GuidedDemoPrompt({ slug }: { slug: string }): React.ReactElement | null {
  const queryClient = useQueryClient();
  const demoQuery = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
  });
  const startMutation = useMutation({
    mutationFn: () => startDemo(slug),
    // #985: land in the actual war room, not back on this static dashboard
    // with a blocking overlay now popped on top of it.
    onSuccess: ({ incidentId }) => {
      void queryClient.invalidateQueries({ queryKey: ['demo-status', slug] });
      navigate(href.warroom(slug, incidentId));
    },
  });

  if (demoQuery.isLoading) return null;
  const demo = demoQuery.data;
  if (demo && demo.status !== 'archived') {
    // A demo is in progress — its war room owns the instructions (#1241);
    // here there is only this non-obscuring way back in.
    return (
      <div className="od-demo-prompt">
        <div>
          <div className="od-demo-prompt-title">Guided demo in progress</div>
          <p className="od-muted">
            Your simulated incident is waiting in its war room. The connect steps and the
            investigation both happen there.
          </p>
        </div>
        <LinkButton variant="primary" href={href.warroom(slug, demo.incidentId)}>
          Resume the guided demo →
        </LinkButton>
      </div>
    );
  }

  // #983: `demo === null` means this org has never seeded a guided demo at
  // all; `demo.status === 'archived'` means one ran before (auto first-run,
  // or an earlier replay) and was completed or skipped. Distinguishing these
  // is the whole fix — the card used to show identical first-run copy either
  // way, with no indication that clicking it mints ANOTHER archived incident.
  const hasRunBefore = demo !== null;

  return (
    <div className="od-demo-prompt">
      <div>
        <div className="od-demo-prompt-title">
          {hasRunBefore ? 'Replay the guided demo' : 'Guided demo'}
        </div>
        <p className="od-muted">
          {hasRunBefore
            ? "You've already been through the guided demo. Replaying it spins up a new " +
              'simulated incident (archived again once you finish or skip it). It is handy for ' +
              'showing a teammate the connect flow, not something to click just to look again.'
            : 'Spin up a safe, simulated incident and walk a teammate through connecting their ' +
              'CLI and coding agent. It is the same tour new organizations get on day one.'}
        </p>
        {startMutation.isError && (
          <p className="od-demo-prompt-error">{(startMutation.error as Error).message}</p>
        )}
      </div>
      <Button
        variant="outline"
        onClick={() => startMutation.mutate()}
        disabled={startMutation.isPending}
      >
        {startMutation.isPending ? 'Starting…' : hasRunBefore ? 'Replay the guided demo' : 'Start the guided demo'}
      </Button>
    </div>
  );
}

export type OrgDashboardTab = Tab;

export function OrgDashboardPage({ slug, tab = 'overview' }: { slug: string; tab?: Tab }): React.ReactElement {
  // The rail owns tab navigation, so the tab arrives as a prop from the host
  // (`?tab=…` on the web, the destination in Edge) — there is no in-page tab
  // switcher to keep in sync.
  const [settingsSection, setSettingsSectionState] = useState<SettingsSection>(readSectionFromUrl);
  const setSettingsSection = (s: SettingsSection): void => {
    writeSectionToUrl(s);
    setSettingsSectionState(s);
  };
  // Feature 20260904-091743: the organization Settings area is for owners and
  // admins; everyone else sees who their admins are. Until the role is known,
  // nothing is shown rather than a form that may then vanish.
  const role = useMyRole(slug);
  const orgName = useOrgName(slug);

  // The stats are the `metrics` part of the one overview read that also feeds
  // the four panels (specs/20261017-request-load-and-caching, phase 5): one
  // request, one cache entry, and only on the Overview tab (this used to be
  // fetched on every tab). The adapter keeps the render below unchanged.
  const overviewQuery = useOrgOverview(slug, { enabled: tab === 'overview' });
  const metricsMissing = overviewQuery.data !== undefined && overviewQuery.data.metrics === null;
  const metricsQuery = {
    isLoading: overviewQuery.isLoading,
    isError: overviewQuery.isError || metricsMissing,
    error: overviewQuery.error ?? (metricsMissing ? new Error('Could not load your metrics.') : null),
    data: overviewQuery.data?.metrics ?? undefined,
  };
  // Keyset-paginated (scale hardening, #122): the listing no longer returns the
  // whole tenant in one response, so reaching every page is part of the feature
  // (FR-023/SC-009), not a follow-up.
  const incidentsQuery = useInfiniteQuery({
    queryKey: ['org-incidents', slug],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      listIncidents(slug, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: tab === 'incidents',
  });
  const incidentRows = incidentsQuery.data?.pages.flatMap((p) => p.items) ?? [];
  // Feature 036 FR-006: "invite your team" stays hidden until the first-run
  // guided demo completes (or is skipped) — orgs with no demo at all (disabled,
  // or already long finished) are unaffected, since `demo` is simply null/archived.
  const demoQuery = useQuery({
    queryKey: ['demo-status', slug],
    queryFn: () => getDemoStatus(slug),
    enabled: tab === 'settings' && settingsSection === 'members',
  });
  const inviteGated = demoQuery.data ? demoQuery.data.status !== 'archived' : false;
  // The same call the demo wizard's own skip button makes — so "Skip" here and
  // "Skip" there mean exactly one thing, rather than two paths that could drift.
  const skipDemo = useMutation({
    mutationFn: () => finishDemo(slug, demoQuery.data!.incidentId, 'skipped'),
    onSuccess: () => demoQuery.refetch(),
  });

  const metrics = metricsQuery.data;

  // The `.shell` wrapper and `AppRail` are mounted ONCE by `App.tsx` (outside
  // the URL-keyed content), so the rail survives tab navigation. The active
  // rail section is derived there from `?tab=` (`shell/railSection.ts`).
  return (
    <main className="shell-main">
        <div className="od-root">
          {/* #1241: the DemoWizard panel is deliberately NOT mounted here (it
              used to be, and followed the user onto Integrations/Settings,
              covering real form fields). The demo's org-level affordance is
              GuidedDemoPrompt's small start/resume card on Overview; the full
              instructions live only in the demo incident's own war room. */}
          {/* Where you are (the rail is how you move) + the primary action.
              The duplicate tab row that used to sit here is gone — it
              repeated the rail's destinations with different labels.
              Feature 048 (Problem B): the product's entire purpose is
              spinning up a war room, and this used to be nowhere on the
              dashboard at all. Persistent across every tab. */}
          <PageHeader
            title={TAB_TITLE[tab]}
            actions={
              <>
                {/* specs/20261002-124029-practice-rooms: the host's own addition to
                    the Incidents tab (the web's Demo button). Unset in the panel. */}
                {tab === 'incidents' && orgHost().incidentsExtra?.({ slug, placement: 'header' })}
                <DeclareIncidentButton slug={slug} />
              </>
            }
          />

          {/* A `<div>`, not a second `<main>` — `.shell-main` above is already
              the page's one `<main>` landmark. */}
          <div className="od-main ds-page-body">
            {tab === 'overview' && (
              <>
                {orgHost().overviewExtra ?? <GuidedDemoPrompt slug={slug} />}
                {metricsQuery.isLoading && <SkeletonLines count={3} />}
                {metricsQuery.isError && (
                  <ApiErrorNotice
                    error={metricsQuery.error}
                    fallback="Could not load your metrics."
                    what="your metrics"
                  />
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
                    <ExclusionNote excludedIncidentCount={metrics.excludedIncidentCount} />
                    <div className="od-cards" style={{ marginTop: 16 }}>
                      <Breakdown title="By severity" entries={metrics.bySeverity} order={sortBySeverity} />
                      <Breakdown title="By status" entries={metrics.byStatus} />
                    </div>
                  </>
                )}
                <OverviewPanels slug={slug} />
                {/* Feature 032 US3: SLOs & error budgets — renders nothing if none defined. */}
                <SloPanel slug={slug} />
              </>
            )}

            {tab === 'incidents' && (
              <>
                <CoverageBanner slug={slug} />
                <MaintenanceWindowBanner slug={slug} isAdmin={role.isAdmin} />
                {incidentsQuery.isLoading && <SkeletonLines count={3} />}
                {incidentsQuery.isError && (
                  <ApiErrorNotice
                    error={incidentsQuery.error}
                    fallback="Could not load your incidents."
                    what="your incidents"
                  />
                )}
                {incidentsQuery.isSuccess && incidentRows.length === 0 && (
                  <div className="od-empty" data-testid="incidents-empty">
                    <div className="od-muted">No incidents yet.</div>
                    {orgHost().incidentsExtra?.({ slug, placement: 'empty' })}
                  </div>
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

            {tab === 'integrations' && <IntegrationsTabs slug={slug} />}

            {tab === 'grandbo' && <GrandboPage slug={slug} />}

            {tab === 'architecture' && <ArchitectureMapPage slug={slug} isAdmin={role.isAdmin} />}

            {tab === 'resources' && <ResourcePage slug={slug} />}

            {tab === 'oncall' && <OnCallTab slug={slug} />}

            {tab === 'settings' && role.ready && !role.isAdmin && (
              <>
                <SettingsManagedByAdmins slug={slug} orgName={orgName} />
                {/* FR-025: the one settings document a member may READ. */}
                {settingsSection === 'instructions' && <InstructionsSettings slug={slug} isAdmin={false} />}
              </>
            )}
            {tab === 'settings' && role.isAdmin && (
              <>
                <nav className="od-tabs od-tabs--scroll" style={{ marginBottom: 16 }}>
                  {SETTINGS_SECTIONS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`od-tab${settingsSection === s.id ? ' od-tab--active' : ''}`}
                      ref={settingsSection === s.id ? scrollIntoViewOnMount : undefined}
                      onClick={() => setSettingsSection(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </nav>

                {settingsSection === 'general' && <GuestJoinConfig slug={slug} />}
                {settingsSection === 'governance' && (
                  <>
                    <AdmissionPolicyConfig slug={slug} />
                    <AdminAdmitConfig slug={slug} />
                    <RetractionDeliveryConfig slug={slug} />
                    <ChatQuestionGraceConfig slug={slug} />
                  </>
                )}
                {settingsSection === 'members' &&
                  (inviteGated ? (
                    /* 048: this used to read "Finish (or skip) the guided demo
                       to invite your team." — a control hidden, with the
                       explanation for the hiding living somewhere else and no
                       way to act on it from here. Give the reason, and put both
                       exits at the point of blocking. `finishDemo(…,'skipped')`
                       is the same call the wizard's own skip button makes. */
                    <div className="od-gate">
                      <p className="od-muted">
                        Take the tour first, so you know what you are inviting people
                        to.
                      </p>
                      <div className="od-gate-actions">
                        {/* #1241: the tour lives in the demo incident's own
                            war room now — go straight there rather than to
                            Home hoping an overlay appears. */}
                        <LinkButton
                          variant="primary"
                          href={
                            demoQuery.data?.incidentId
                              ? href.warroom(slug, demoQuery.data.incidentId)
                              : href.org(slug)
                          }
                        >
                          Start the tour
                        </LinkButton>
                        <Button
                          variant="outline"
                          disabled={skipDemo.isPending || !demoQuery.data?.incidentId}
                          onClick={() => skipDemo.mutate()}
                        >
                          {skipDemo.isPending ? 'Skipping…' : 'Skip'}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Invitations slug={slug} />
                  ))}
                {settingsSection === 'security' && <SecurityPanel slug={slug} />}
                {settingsSection === 'workflows' && <WorkflowSettings slug={slug} />}
                {settingsSection === 'beacon' && <BeaconSettings slug={slug} />}
                {settingsSection === 'instructions' && <InstructionsSettings slug={slug} isAdmin />}
                {settingsSection === 'audit' && <AuditLogPanel slug={slug} />}
                {settingsSection === 'maintenance-windows' && <MaintenanceWindowsConfig slug={slug} />}
              </>
            )}
          </div>
        </div>
    </main>
  );
}
