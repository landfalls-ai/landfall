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
//   specs/20261018-ui-overhaul (T060) regrouped them: a grouped `SettingsLayout`
//   (People and access, Incidents, Agents, Records) replaced the row of tabs, and
//   the sections and the old names that still open them live in
//   `settingsSections.ts`.
// - "Declare incident" is a persistent, primary, top-right action — the
//   product's entire purpose is spinning up a war room, and until this there
//   was nothing on this screen that started one.
// - The active tab is readable from `?tab=`, so `AppRail`'s Home/Incidents/
//   Settings links (which point at exactly that query shape) work; in-page
//   tab clicks stay snappy by using `history.replaceState` instead of a full
//   navigation.
//
// ── specs/20261018-ui-overhaul (T051, T052), DAILY PAGES ──────────────────
//
// - Home: titled "Home" like the rail. Three numbers (Open loudest, MTTR,
//   MTTA, `OverviewKpis`), three panels in a row (`OverviewPanels`), and the
//   guided demo only as a one-line strip for a first run or a demo in progress
//   (`features/org/guidedDemo.tsx`); replaying it is the header's "More
//   actions" menu. "+ Declare incident" is the header's `primary` action, its
//   dialog opened from this page's own state.
// - Incidents: the list is `features/org/IncidentsTab.tsx` (a `DataTable` with
//   Open / Closed / All and a search kept in the address).
import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { finishDemo, getDemoStatus } from '../api';
import { Notice } from '@landfall/warroom-ui';
import { href, orgHost, readSection, setSection } from '../host';
import { MembersPanel } from '../members/MembersPanel';
import { SloPanel } from '../features/org/SloPanel';
import { OverviewKpis } from '../features/org/OverviewKpis';
import { OverviewPanels } from '../features/org/OverviewPanels';
import { DeclareIncidentDialog } from '../features/org/DeclareIncidentDialog';
import { GuidedDemoStrip, useGuidedDemo } from '../features/org/guidedDemo';
import { IncidentsTab } from '../features/org/IncidentsTab';
import { ApiErrorNotice, SkeletonLines } from '../features/org/apiErrors';
// Integrations catalog + the data source Marketplace as two tabs
// (20260906-204144-data-source-sdk, US5); was `IntegrationsPanel` directly.
import { IntegrationsTabs } from '../features/integrations/IntegrationsTabs';
import { SecurityPanel } from '../features/settings/SecurityPanel';
import { SettingsManagedByAdmins } from '../features/settings/SettingsManagedByAdmins';
import { AgentInstructionsSettings } from '../features/settings/AgentInstructionsSettings';
import { AuditLogPanel } from '../features/settings/AuditLogPanel';
import { useMyRole } from '../hooks/useMyRole';
import { useOrgName } from '../hooks/useOrgName';
import { GrandboPage, SecondBrainTitleInfo } from '../features/grandbo/GrandboPage';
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
import { MaintenanceWindowsConfig } from '../admin/MaintenanceWindowsConfig';
import { WorkflowSettings } from '../features/workflows/WorkflowSettings';
import { useOrgOverview } from '../features/org/useOrgOverview';
import { PageHeader } from '../features/shared/PageHeader';
import { SettingsLayout } from '../features/shared/SettingsLayout';
import { resolveSettingsSection, settingsGroups, type SettingsSection } from './settingsSections';
import '../features/org/org.css';

type Tab = 'overview' | 'incidents' | 'integrations' | 'settings' | 'grandbo' | 'architecture' | 'resources' | 'oncall';
const TAB_IDS: Tab[] = ['overview', 'incidents', 'integrations', 'settings', 'grandbo', 'architecture', 'resources', 'oncall'];

/** The top bar's section title. The rail is the ONE navigation (feature 048
 * follow-up): this page no longer renders its own duplicate tab row, so the
 * top bar's job narrows to naming where you are + holding the primary action. */
const TAB_TITLE: Record<Tab, string> = {
  // The rail says Home; the page used to say Overview (specs/20261018-ui-overhaul, T051).
  overview: 'Home',
  incidents: 'Incidents',
  integrations: 'Integrations',
  settings: 'Settings',
  // Grandbo epic (FR-001): a dedicated top-level tab, branded — not "Org
  // Memory" (that name stays only as the internal/054 terminology).
  grandbo: 'Company second brain',
  architecture: 'Architecture',
  // 20260921-112107: one entity's page (reached by link from an entity chip).
  resources: 'Resources',
  // specs/20261017-130858-native-oncall: schedules, overrides, escalation policies.
  oncall: 'On-call',
};

// The rail's active-section mapping for `?tab=…` lives in
// `shell/railSection.ts` now — `App.tsx` owns the rail.

/** Feature 20260904-091743: the settings section lives in the address (`&section=`)
 * so an audit-log view can be shared; written with `replaceState`, never a
 * navigation (which would remount the page). specs/20261018-ui-overhaul (T060):
 * old section names resolve through `resolveSettingsSection` (`general` opens
 * Sign-in and SSO, `beacon` and `instructions` open Agent instructions, and no
 * section opens Members). */
function readSectionFromUrl(): SettingsSection {
  // The host owns the address (P3b): `&section=` on the web, the destination
  // state in the Edge panel.
  return resolveSettingsSection(readSection());
}
function writeSectionToUrl(section: SettingsSection): void {
  setSection(section);
}

/** `?tab=` on the web (read by the host's page wrapper), a destination in
 * the Edge panel — either way the page receives it as a prop. */
export function coerceTab(requested: string | null | undefined): Tab {
  return TAB_IDS.some((t) => t === requested) ? (requested as Tab) : 'overview';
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

  // specs/20261018-ui-overhaul (T051): the guided demo, read only on Home and
  // only when the host does not bring its own affordance (`overviewExtra`).
  const hostDemo = orgHost().overviewExtra;
  const guidedDemo = useGuidedDemo(slug, tab === 'overview' && !hostDemo);
  // Replaying is for someone who has been through it once, so it is a menu entry
  // for a finished demo; a first run or a demo in progress has its strip instead.
  const headerOverflow =
    tab === 'overview' && !hostDemo && !role.isReadOnly && guidedDemo.state.kind === 'finished'
      ? [
          {
            id: 'replay-demo',
            label: 'Replay the guided demo',
            disabled: guidedDemo.starting,
            onSelect: guidedDemo.start,
          },
        ]
      : undefined;
  const [declareOpen, setDeclareOpen] = useState(false);

  // The `.shell` wrapper and `AppRail` are mounted ONCE by `App.tsx` (outside
  // the URL-keyed content), so the rail survives tab navigation. The active
  // rail section is derived there from `?tab=` (`shell/railSection.ts`).
  return (
    <main className="shell-main">
        <div className="od-root">
          {/* #1241: the DemoWizard panel is deliberately NOT mounted here (it
              used to be, and followed the user onto Integrations/Settings,
              covering real form fields). The demo's org-level affordance is
              the one-line strip on Home (`GuidedDemoStrip`, first run or in
              progress only; replay is the header menu); the full instructions
              live only in the demo incident's own war room. */}
        {/* Where you are (the rail is how you move) + the primary action.
              The duplicate tab row that used to sit here is gone — it
              repeated the rail's destinations with different labels.
              Feature 048 (Problem B): the product's entire purpose is
              spinning up a war room, and this used to be nowhere on the
              dashboard at all. Persistent across every tab. */}
        <PageHeader
          title={TAB_TITLE[tab]}
          // specs/20261018-ui-overhaul (T072): the second brain's description is an InfoTip beside the title.
          info={tab === 'grandbo' ? <SecondBrainTitleInfo /> : undefined}
          // specs/20261002-124029-practice-rooms: the host's own addition to
          // the Incidents tab (the web's Demo button). Unset in the panel.
          actions={
            tab === 'incidents'
              ? orgHost().incidentsExtra?.({ slug, placement: 'header' })
              : undefined
          }
          overflow={headerOverflow}
          // A viewer declares nothing: the server refuses it. Hidden while the role is still
          // being read, so the button does not appear and then go (landfalls-ai/landfall#2408).
          primary={
            role.isReadOnly
              ? undefined
              : {
                  label: '+ Declare incident',
                  onClick: () => setDeclareOpen(true),
                  testId: 'declare-incident',
                }
          }
        />
        {declareOpen && !role.isReadOnly && <DeclareIncidentDialog slug={slug} onClose={() => setDeclareOpen(false)} />}

          {/* A `<div>`, not a second `<main>` — `.shell-main` above is already
              the page's one `<main>` landmark. */}
        <div className="od-main ds-page-body">
          {tab === 'overview' && (
            <>
              {hostDemo ?? <GuidedDemoStrip slug={slug} demo={guidedDemo} readOnly={role.isReadOnly} />}
              {guidedDemo.error && (
                <div className="od-inc-banner">
                  <Notice tone="danger">{guidedDemo.error}</Notice>
                </div>
              )}
              {metricsQuery.isLoading && <SkeletonLines count={3} />}
              {metricsQuery.isError && (
                <ApiErrorNotice
                  error={metricsQuery.error}
                  fallback="Could not load your metrics."
                  what="your metrics"
                />
              )}
              {metrics && <OverviewKpis metrics={metrics} />}
              <OverviewPanels slug={slug} />
              {/* Feature 032 US3: SLOs & error budgets — renders nothing if none defined. */}
              <SloPanel slug={slug} />
            </>
          )}

          {tab === 'incidents' && <IncidentsTab slug={slug} isAdmin={role.isAdmin} />}

            {tab === 'integrations' && <IntegrationsTabs slug={slug} />}

            {tab === 'grandbo' && <GrandboPage slug={slug} />}

            {tab === 'architecture' && <ArchitectureMapPage slug={slug} isAdmin={role.isAdmin} />}

            {tab === 'resources' && <ResourcePage slug={slug} />}

            {tab === 'oncall' && <OnCallTab slug={slug} />}

            {tab === 'settings' && role.ready && !role.isAdmin && (
              <>
                <SettingsManagedByAdmins slug={slug} orgName={orgName} />
                {/* FR-025: the one settings document a member may READ. */}
                {settingsSection === 'agent' && <AgentInstructionsSettings slug={slug} isAdmin={false} />}
              </>
            )}
            {tab === 'settings' && role.isAdmin && (
              <SettingsLayout
                groups={settingsGroups((section) => href.settings(slug, section))}
                active={settingsSection}
                onSelect={(id) => setSettingsSection(id as SettingsSection)}
              >
                {settingsSection === 'members' && (
                  <MembersPanel
                    slug={slug}
                    inviteGate={
                      inviteGated
                        ? {
                            // 048: this used to read "Finish (or skip) the guided demo to invite
                            // your team." (a control hidden, with the reason living somewhere else
                            // and no way to act on it from here). The panel gives the reason and
                            // puts both exits at the point of blocking. `finishDemo(…,'skipped')`
                            // is the same call the wizard's own skip button makes.
                            // #1241: the tour lives in the demo incident's own war room now, so
                            // go straight there rather than to Home hoping an overlay appears.
                            tourHref: demoQuery.data?.incidentId ? href.warroom(slug, demoQuery.data.incidentId) : href.org(slug),
                            canSkip: Boolean(demoQuery.data?.incidentId),
                            skipping: skipDemo.isPending,
                            onSkip: () => skipDemo.mutate(),
                          }
                        : undefined
                    }
                  />
                )}
                {settingsSection === 'security' && <SecurityPanel slug={slug} />}
                {settingsSection === 'workflows' && <WorkflowSettings slug={slug} />}
                {settingsSection === 'maintenance-windows' && <MaintenanceWindowsConfig slug={slug} />}
                {settingsSection === 'governance' && (
                  <>
                    <AdmissionPolicyConfig slug={slug} />
                    <AdminAdmitConfig slug={slug} />
                    <RetractionDeliveryConfig slug={slug} />
                  </>
                )}
                {settingsSection === 'agent' && <AgentInstructionsSettings slug={slug} isAdmin />}
                {settingsSection === 'audit' && <AuditLogPanel slug={slug} />}
              </SettingsLayout>
            )}
          </div>
        </div>
    </main>
  );
}
