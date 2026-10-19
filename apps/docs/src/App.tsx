import React from 'react';
import { Layout } from './Layout';
import { DocsIndex } from './pages/DocsIndex';
import { ConceptsDoc } from './pages/Concepts';
import { LimitsDoc } from './pages/Limits';
import { GettingStarted } from './pages/GettingStarted';
import { ClaudeCode } from './pages/ClaudeCode';
import { ClaudeDesktop } from './pages/ClaudeDesktop';
import { EdgeDoc } from './pages/Edge';
import { CliReference } from './pages/CliReference';
import { CoralogixDoc } from './pages/integrations/Coralogix';
import { KubernetesDoc } from './pages/integrations/Kubernetes';
import { MysqlDoc } from './pages/integrations/Mysql';
import { DatadogDoc } from './pages/integrations/Datadog';
import { PagerDutyDoc } from './pages/integrations/PagerDuty';
import { JiraDoc } from './pages/integrations/Jira';
import { NativeOnCallDoc } from './pages/integrations/NativeOnCall';
import { AwsDoc } from './pages/integrations/Aws';
import { AzureDoc } from './pages/integrations/Azure';
import { GcpDoc } from './pages/integrations/Gcp';
import { OpsgenieDoc } from './pages/integrations/Opsgenie';
import { SlackDoc } from './pages/integrations/Slack';
import { TeamsDoc } from './pages/integrations/Teams';
import { TelegramDoc } from './pages/integrations/Telegram';
import { CloudwatchAlertsDoc } from './pages/integrations/CloudwatchAlerts';
import { CoralogixTriggeringDoc } from './pages/triggering/Coralogix';
import { DatadogTriggeringDoc } from './pages/triggering/Datadog';
import { PagerDutyTriggeringDoc } from './pages/triggering/PagerDuty';
import { OpsgenieTriggeringDoc } from './pages/triggering/Opsgenie';
import { ManagerConnectorDoc } from './pages/integrations/ManagerConnector';
import { GithubDoc } from './pages/integrations/Github';
import { GithubTriggeringDoc } from './pages/triggering/Github';
import { SentryDoc } from './pages/integrations/Sentry';
import { SentryTriggeringDoc } from './pages/triggering/Sentry';
import { CortexXdrDoc } from './pages/integrations/CortexXdr';
import { CortexXdrTriggeringDoc } from './pages/triggering/CortexXdr';
import { PrometheusDoc } from './pages/integrations/Prometheus';
import { WidgetsDoc } from './pages/reference/Widgets';
import { LokiDoc } from './pages/integrations/Loki';
import { GrafanaDoc } from './pages/integrations/Grafana';
import { AlertmanagerTriggeringDoc } from './pages/triggering/Alertmanager';
import { PrometheusTriggeringDoc } from './pages/triggering/Prometheus';
import { LokiTriggeringDoc } from './pages/triggering/Loki';
import { GrafanaTriggeringDoc } from './pages/triggering/Grafana';
import { BuzzDoc } from './pages/integrations/Buzz';
import { BuzzTriggeringDoc } from './pages/triggering/Buzz';
import { RemoteSourceDoc } from './pages/integrations/RemoteSource';
import { RemoteSourceTriggeringDoc } from './pages/triggering/RemoteSource';
import { VoiceDoc } from './pages/integrations/Voice';
import { VendorStatusWatchDoc } from './pages/integrations/VendorStatusWatch';
import { VendorStatusWatchTriggeringDoc } from './pages/triggering/VendorStatusWatch';
import { HeartbeatsDoc } from './pages/reference/Heartbeats';
import { HeartbeatsTriggeringDoc } from './pages/triggering/Heartbeats';
import { DataSourcesArchitectureDoc } from './pages/architecture/DataSources';
import { SourceSdkDoc } from './pages/reference/SourceSdk';
import { McpServerDoc } from './pages/integrations/McpServer';
import { McpServerTriggeringDoc } from './pages/triggering/McpServer';
import { ArchitectureMapDoc } from './pages/integrations/ArchitectureMap';
import { StakeholdersDoc } from './pages/architecture/Stakeholders';
import { IntegrationsArchitectureDoc } from './pages/architecture/Integrations';
import { AutoMappingArchitectureDoc } from './pages/architecture/AutoMapping';
import { OrgMemoryArchitectureDoc } from './pages/architecture/OrgMemory';
import { MainContextArchitectureDoc } from './pages/architecture/MainContext';
import { WarRoomChatArchitectureDoc } from './pages/architecture/WarRoomChat';
import { InvestigationContextArchitectureDoc } from './pages/architecture/InvestigationContext';
import { InvestigatorTerminalArchitectureDoc } from './pages/architecture/InvestigatorTerminal';
import { AdministrationDoc } from './pages/Administration';
import { OktaDoc } from './pages/identity/Okta';
import { AzureAdDoc } from './pages/identity/AzureAd';
import { GoogleWorkspaceDoc } from './pages/identity/GoogleWorkspace';
import { GenericOidcDoc } from './pages/identity/GenericOidc';
import { EdgeManagedDeploymentDoc } from './pages/deploy/EdgeManagedDeployment';
import { Privacy } from './pages/Privacy';
import { track } from './analytics/client';
import { PAGES } from './nav';
import { syncHead } from './head';

// No router dependency (apps/marketing has none either, by the same minimalist choice). This
// is a handful of static content pages, not an app with dynamic navigation state. CloudFront's
// SPA fallback (404/403 -> /index.html, deploy/aws/modules/static_site) means any path below
// resolves here client-side; a path not listed falls through to the index. Paths must match
// the page registry in nav.ts, which drives the sidebar and prev/next navigation.
const ROUTES: Record<string, () => React.ReactElement> = {
  '/': () => <DocsIndex />,
  '/concepts': () => <ConceptsDoc />,
  '/limits': () => <LimitsDoc />,
  '/getting-started': () => <GettingStarted />,
  '/claude-code': () => <ClaudeCode />,
  '/claude-desktop': () => <ClaudeDesktop />,
  '/edge': () => <EdgeDoc />,
  '/cli': () => <CliReference />,
  '/deploy/edge': () => <EdgeManagedDeploymentDoc />,
  '/integrations/coralogix': () => <CoralogixDoc />,
  '/integrations/kubernetes': () => <KubernetesDoc />,
  '/integrations/mysql': () => <MysqlDoc />,
  '/integrations/datadog': () => <DatadogDoc />,
  '/integrations/pagerduty': () => <PagerDutyDoc />,
  '/integrations/jira': () => <JiraDoc />,
  '/integrations/native-oncall': () => <NativeOnCallDoc />,
  '/integrations/aws': () => <AwsDoc />,
  '/integrations/azure': () => <AzureDoc />,
  '/integrations/gcp': () => <GcpDoc />,
  '/integrations/opsgenie': () => <OpsgenieDoc />,
  '/integrations/slack': () => <SlackDoc />,
  '/integrations/teams': () => <TeamsDoc />,
  '/integrations/telegram': () => <TelegramDoc />,
  '/integrations/cloudwatch-alerts': () => <CloudwatchAlertsDoc />,
  '/triggering/coralogix': () => <CoralogixTriggeringDoc />,
  '/triggering/datadog': () => <DatadogTriggeringDoc />,
  '/triggering/pagerduty': () => <PagerDutyTriggeringDoc />,
  '/triggering/opsgenie': () => <OpsgenieTriggeringDoc />,
  '/integrations/manager-connector': () => <ManagerConnectorDoc />,
  '/integrations/github': () => <GithubDoc />,
  '/triggering/github': () => <GithubTriggeringDoc />,
  '/integrations/sentry': () => <SentryDoc />,
  '/triggering/sentry': () => <SentryTriggeringDoc />,
  '/integrations/cortex-xdr': () => <CortexXdrDoc />,
  '/triggering/cortex-xdr': () => <CortexXdrTriggeringDoc />,
  '/integrations/prometheus': () => <PrometheusDoc />,
  '/integrations/loki': () => <LokiDoc />,
  '/integrations/grafana': () => <GrafanaDoc />,
  '/triggering/alertmanager': () => <AlertmanagerTriggeringDoc />,
  '/triggering/prometheus': () => <PrometheusTriggeringDoc />,
  '/triggering/loki': () => <LokiTriggeringDoc />,
  '/triggering/grafana': () => <GrafanaTriggeringDoc />,
  '/integrations/buzz': () => <BuzzDoc />,
  '/triggering/buzz': () => <BuzzTriggeringDoc />,
  '/integrations/remote-source': () => <RemoteSourceDoc />,
  '/triggering/remote-source': () => <RemoteSourceTriggeringDoc />,
  '/integrations/voice': () => <VoiceDoc />,
  '/integrations/architecture-map': () => <ArchitectureMapDoc />,
  '/integrations/vendor-status-watch': () => <VendorStatusWatchDoc />,
  '/triggering/vendor-status-watch': () => <VendorStatusWatchTriggeringDoc />,
  '/reference/heartbeats': () => <HeartbeatsDoc />,
  '/triggering/heartbeats': () => <HeartbeatsTriggeringDoc />,
  '/architecture/data-sources': () => <DataSourcesArchitectureDoc />,
  '/architecture/auto-mapping': () => <AutoMappingArchitectureDoc />,
  '/reference/source-sdk': () => <SourceSdkDoc />,
  '/integrations/mcp-server': () => <McpServerDoc />,
  '/triggering/mcp-server': () => <McpServerTriggeringDoc />,
  '/architecture/stakeholders': () => <StakeholdersDoc />,
  '/architecture/integrations': () => <IntegrationsArchitectureDoc />,
  '/architecture/shared-context': () => <MainContextArchitectureDoc />,
  '/architecture/war-room-chat': () => <WarRoomChatArchitectureDoc />,
  '/architecture/investigation-context': () => <InvestigationContextArchitectureDoc />,
  '/architecture/investigator-terminal': () => <InvestigatorTerminalArchitectureDoc />,
  '/administration': () => <AdministrationDoc />,
  '/identity/okta': () => <OktaDoc />,
  '/identity/azure-ad': () => <AzureAdDoc />,
  '/identity/google-workspace': () => <GoogleWorkspaceDoc />,
  '/identity/generic-oidc': () => <GenericOidcDoc />,
  '/reference/widgets': () => <WidgetsDoc />,
  '/architecture/org-memory': () => <OrgMemoryArchitectureDoc />,
  '/privacy': () => <Privacy />,
};

interface AppProps {
  /**
   * The route to render, normalized like NORMALIZE_PATH below. Passed only by
   * the build-time prerenderer (src/entry-prerender.tsx), where there is no
   * `window` to read; the browser entry (main.tsx) renders `<App />` with no
   * prop and the location is read here, exactly as before prerendering
   * existed. Reading `window` lazily (only when the prop is absent) is what
   * lets this component run under `renderToString` in plain Node.
   */
  path?: string;
}

/**
 * Pages that moved, old path to new. A link to the old address renders the new
 * page and rewrites the address bar, so the canonical, the sidebar and the
 * analytics route all name the new path (spec 20260929-201526, FR-033).
 */
const MOVED: Record<string, string> = {
  '/architecture/main-context': '/architecture/shared-context',
  // Two "Setup docs" links in the app name addresses no page ever had
  // (docsPath in libs/integrations/src/prometheus-adapter.ts and
  // vendor-status-adapter.ts). Until those strings change, both land on the
  // right page instead of falling through to the index.
  '/integrations/otel-prometheus': '/integrations/prometheus',
  '/integrations/vendor-status': '/integrations/vendor-status-watch',
};

export function App({ path: pathProp }: AppProps = {}): React.ReactElement {
  const requested = pathProp ?? (window.location.pathname.replace(/\/+$/, '') || '/');
  const path = MOVED[requested] ?? requested;
  React.useEffect(() => {
    if (path !== requested && typeof window !== 'undefined') {
      window.history.replaceState(null, '', `${path}${window.location.search}${window.location.hash}`);
    }
  }, [path, requested]);
  const Page = ROUTES[path] ?? ROUTES['/'];

  // Feature 102 (FR-018): record the ROUTE PATTERN, never `window.location`.
  // `route` is the matched ROUTES key, so it is drawn from the fixed set above
  // and can never carry a query string, a fragment, or a path someone typed.
  // An unrecognised path falls through to the index and is recorded as '/',
  // which is also what the reader is actually shown.
  const route = ROUTES[path] ? path : '/';
  React.useEffect(() => {
    track('docs.page_viewed', { route });
    // Per-route <title>/description/canonical/JSON-LD (head.ts). `route` is
    // the matched key, same guarantee as the analytics line above: drawn from
    // the fixed set, so the canonical can never echo an arbitrary path. The
    // registry lookup cannot miss ('/' is always in PAGES), but degrade to a
    // no-op rather than crash the whole app over head metadata if it ever does.
    const page = PAGES.find((p) => p.path === route);
    if (page) {
      syncHead(route, page.title, page.description);
    }
  }, [route]);

  return (
    <Layout path={path}>
      <Page />
    </Layout>
  );
}
