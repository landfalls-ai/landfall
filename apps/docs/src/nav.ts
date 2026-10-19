// The single ordered registry of docs pages. The sidebar groups by `section`,
// prev/next footer navigation follows array order, App.tsx derives its
// route table from `path`, head.ts sets each page's <title>/description/
// canonical/JSON-LD from `title`+`description`, and scripts/gen-sitemap.mjs
// emits sitemap.xml from `path` at build time: one list, many consumers, so
// a new page cannot appear in the sidebar without also getting routing,
// prev/next, per-page head metadata, and a sitemap entry for free.
export interface DocPage {
  path: string;
  /** Sidebar + prev/next label. */
  label: string;
  /**
   * Sidebar group heading, in the reading order leading docs sites use.
   *
   * `Deploy` was added deliberately rather than folded into `Get started`
   * (Landfall Edge T140). It is the only section written for a different reader:
   * everything under `Get started` is for the person who will investigate an
   * incident, and this is for whoever owns their laptops. Filing an MDM guide
   * under a quickstart buries it for the audience it is for and interrupts the
   * audience it is not.
   */
  section:
    | 'Get started'
    | 'Deploy'
    | 'Integrations'
    | 'Triggering integrations'
    | 'Architecture'
    | 'Reference'
    | 'Legal';
  /**
   * An optional label grouping pages inside a long section. The sidebar
   * prints it whenever it changes between consecutive pages, so the
   * Integrations catalog (28 pages) reads by purpose: cloud and telemetry,
   * paging, chat, and so on, the way Sentry's and Stripe's docs group theirs
   * (specs/20261019-site-alignment/plan.md, D6). Pages of one group must sit
   * together in this array; the array order is the sidebar order and the
   * prev/next order, as everywhere else.
   */
  group?: string;
  /**
   * The browser-tab / search-result <title>, set per route by head.ts.
   * Derived from the page's own <h1>, with the site name as a suffix so
   * results still read as Landfall's when the h1 alone is generic.
   */
  title: string;
  /**
   * One-sentence <meta name="description">, set per route by head.ts.
   * Written from the page's actual opening content, never aspirationally:
   * before this field existed every route shipped the homepage description,
   * so Google showed identical snippets for all 12 pages.
   */
  description: string;
}

export const PAGES: DocPage[] = [
  {
    path: '/',
    label: 'What is Landfall?',
    section: 'Get started',
    title: 'Landfall Docs: one shared context for every incident',
    description:
      // The canonical one-liner, verbatim (apps/marketing/src/config.ts ONE_LINER lists this copy).
      "Incidents fragment across Slack, Teams, Zoom, DMs and every responder's own coding agent. Landfall is the one war room where the whole crew works from the same live context.",
  },
  {
    path: '/concepts',
    label: 'How a war room works',
    section: 'Get started',
    title: 'How a war room works: one room, many responders, one shared context · Landfall Docs',
    description:
      'The fragmented incident (Slack, Teams, Zoom, DMs, private coding-agent sessions), the war room and its timeline, who is in it (people, each responder’s coding agent, Beacon and the Company second brain), the admission gate, suggest-only remediation, and the Canvas, Context, Comms and Postmortem tabs.',
  },
  {
    // specs/20261019-site-alignment (D6): the limits page, so an evaluator reads where the
    // product stops before connecting anything. Every line on it is checked against the code.
    path: '/limits',
    label: 'What Landfall does and does not do',
    section: 'Get started',
    title: 'What Landfall does and does not do · Landfall Docs',
    description:
      'Where Landfall stops, stated plainly: it never runs a change, what is staged and what is not, Slack and Teams are outbound only, no Zoom or Meet, not a phone pager, the CLI on macOS and Linux, a read-only manager connector, and reads-only access to your telemetry.',
  },
  {
    path: '/getting-started',
    label: 'Quickstart',
    section: 'Get started',
    title: 'Quickstart: from install to a live war room · Landfall Docs',
    description:
      'Three commands to turn the coding agent you already use (Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf) into a live investigator in your team’s shared war room.',
  },
  {
    path: '/claude-code',
    label: 'Using Claude Code',
    section: 'Get started',
    title: 'Using Claude Code with Landfall · Landfall Docs',
    description:
      'How the landfall CLI’s MCP Edge Bridge gives every Claude Code session twelve incident-scoped tools and a realtime link to the war room, without changing how you use Claude Code.',
  },
  {
    path: '/claude-desktop',
    label: 'Using the Claude desktop app',
    section: 'Get started',
    title: 'Using the Claude desktop app with Landfall · Landfall Docs',
    description:
      'The Code tab of the Claude desktop app loads the Landfall mod and its /landfall console, from sign-in to a vote, the wall and the timeline. Chat reaches Landfall through the hosted connector, which draws open incidents, a room and its canvas as cards.',
  },
  {
    path: '/edge',
    label: 'Landfall Edge (macOS app)',
    section: 'Get started',
    title: 'Landfall Edge for macOS · Landfall Docs',
    description:
      'Install the Landfall Edge macOS app from its DMG, attach the coding agent you already use (your favorite harness), sign in to your organization, and use the dashboard to see every incident and postmortem without a browser.',
  },
  {
    path: '/administration',
    label: 'Organization and personal settings',
    section: 'Get started',
    title: 'Organization and personal settings · Landfall Docs',
    description:
      'Who can reach organization settings (owners and admins), what every member manages under Your settings, and how admins review and export the audit log.',
  },
  {
    path: '/identity/okta',
    label: 'Connect Okta',
    section: 'Get started',
    title: 'Connecting Okta to Landfall · Landfall Docs',
    description:
      'Register an Okta OIDC app for sign-in, and add SCIM provisioning on a SAML or SWA app to create and deactivate your team.',
  },
  {
    path: '/identity/azure-ad',
    label: 'Connect Azure AD / Entra ID',
    section: 'Get started',
    title: 'Connecting Azure AD / Entra ID to Landfall · Landfall Docs',
    description:
      'Set up automatic SCIM provisioning from a Microsoft Entra ID enterprise application, and register an app for sign-in. Validate and save refuses Entra ID sign-in today, and provisioning does not depend on it.',
  },
  {
    path: '/identity/google-workspace',
    label: 'Connect Google Workspace',
    section: 'Get started',
    title: 'Connecting Google Workspace to Landfall · Landfall Docs',
    description:
      'Register an OAuth client for sign-in, and reach Landfall’s SCIM endpoint through a Google Workspace Marketplace SCIM bridge app.',
  },
  {
    path: '/identity/generic-oidc',
    label: 'Connect another provider (OIDC + SCIM)',
    section: 'Get started',
    title: 'Connecting any OIDC and SCIM provider to Landfall · Landfall Docs',
    description:
      'Standard OpenID Connect discovery for sign-in and SCIM 2.0 (RFC 7643/7644) bearer-token provisioning, for any provider not named elsewhere.',
  },
  {
    path: '/deploy/edge',
    label: 'Landfall Edge for fleets (MDM)',
    section: 'Deploy',
    title: 'Deploy Landfall Edge to a fleet · Landfall Docs',
    description:
      'Push the Landfall Edge macOS companion app to responder laptops through Jamf, Kandji, Intune or Munki with no per-machine setup, and remove it just as cleanly.',
  },
  // The Integrations catalog, grouped by what each page is for (the `group` label). Pages of a
  // group sit together; the order here is the sidebar's and prev/next's. Regrouped 2026-10-19
  // (specs/20261019-site-alignment, D6); no URL changed.
  {
    path: '/integrations/aws',
    label: 'AWS',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting AWS to Landfall · Landfall Docs',
    description:
      'Let Beacon, the room’s AI agent, read your CloudWatch metrics and logs through a read-only IAM role that Landfall’s wizard writes the policies for. No long-lived key leaves your account, and deleting the role ends Landfall’s access.',
  },
  {
    path: '/integrations/azure',
    label: 'Azure',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Azure to Landfall · Landfall Docs',
    description:
      'Let Beacon, the room’s AI agent, read Azure Monitor metrics and Log Analytics logs through one app registration (service principal) you create and scope yourself.',
  },
  {
    path: '/integrations/gcp',
    label: 'Google Cloud',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Google Cloud to Landfall · Landfall Docs',
    description:
      'Let Beacon, the room’s AI agent, read Cloud Monitoring metrics and Cloud Logging entries for one Google Cloud project through a service account key you create and scope yourself.',
  },
  {
    path: '/integrations/datadog',
    label: 'Datadog',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Datadog to Landfall · Landfall Docs',
    description:
      'Connect Datadog with an API key and an application key so Beacon, the room’s AI agent, can query your metrics and logs during an investigation.',
  },
  {
    path: '/integrations/coralogix',
    label: 'Coralogix',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Coralogix to Landfall · Landfall Docs',
    description:
      'Connect Coralogix with one Team API key so Beacon, the room’s AI agent, can query your logs during an investigation.',
  },
  {
    // 20260822-124217-grafana (FR-005). Fourth and final feature in the self-hosted observability
    // sequence, reaching not just Grafana itself but every datasource it already has configured.
    path: '/integrations/grafana',
    label: 'Grafana',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Grafana to Landfall · Landfall Docs',
    description:
      'Connect your own Grafana as a source Beacon, the room’s AI agent, can query during an investigation, reaching every datasource Grafana already has configured, not just Grafana itself.',
  },
  {
    // 20260824-otel-collector (FR-009). Retitled/rescoped by fix/split-otel-prometheus-docs:
    // this page previously bundled Landfall's own internal OTel Collector pipeline together with
    // the customer-facing Prometheus connection, split apart since there is no customer-facing
    // action for the Collector itself (VPC-internal only, no public ingest endpoint).
    path: '/integrations/prometheus',
    label: 'Prometheus',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Prometheus to Landfall · Landfall Docs',
    description:
      'Connect your own Prometheus as a source Beacon, the room’s AI agent, can query during an investigation.',
  },
  {
    // 20260821-160438-loki (FR-006).
    path: '/integrations/loki',
    label: 'Loki',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Loki to Landfall · Landfall Docs',
    description:
      'Connect your own Loki as a source Beacon, the room’s AI agent, can query during an investigation.',
  },
  {
    path: '/integrations/sentry',
    label: 'Sentry',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting Sentry to Landfall · Landfall Docs',
    description:
      'Connect Sentry with an Internal Integration token so Beacon, the room’s AI agent, can read your issues and their error events during an investigation.',
  },
  {
    // 20260906-204144-data-source-sdk (FR-014): a developer-hosted service speaking the Landfall
    // Source Protocol, connected by base URL. Triggering has its own page below.
    path: '/integrations/remote-source',
    label: 'Remote source',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting a remote source to Landfall · Landfall Docs',
    description:
      'Connect a telemetry service you host yourself, written in any language, as a source Beacon, the room’s AI agent, can query during an investigation. It speaks the Landfall Source Protocol over HTTP or gRPC, and Landfall connects to it by base URL.',
  },
  {
    // pluggable-core US4 (research R16, constitution integration DoD item 1): the generic MCP
    // source. Not one vendor: any MCP server over Streamable HTTP, read-only tools only.
    path: '/integrations/mcp-server',
    label: 'MCP server',
    section: 'Integrations',
    group: 'Cloud and telemetry',
    title: 'Connecting an MCP server to Landfall · Landfall Docs',
    description:
      'Connect any MCP server you already run as a source Beacon, the room’s AI agent, can query during an investigation. Landfall offers only the tools the server marks read-only.',
  },
  {
    // specs/20261003-020000-k8s-cluster-agent: the in-cluster agent.
    path: '/integrations/kubernetes',
    label: 'Kubernetes',
    section: 'Integrations',
    group: 'Agents you run',
    title: 'Connecting a Kubernetes cluster to Landfall · Landfall Docs',
    description:
      'Install the Landfall Kubernetes agent with one Helm command. It dials out to Landfall, never needs to be reachable, and answers read-only questions only for incidents the cluster is part of.',
  },
  {
    // specs/20261003-030000-mysql-signals: the standalone MySQL agent.
    path: '/integrations/mysql',
    label: 'MySQL',
    section: 'Integrations',
    group: 'Agents you run',
    title: 'Connecting MySQL to Landfall · Landfall Docs',
    description:
      'Run the Landfall MySQL agent next to your databases with docker run or Helm. It reads schema changes, error spikes, statement digests, sessions and lock waits through a read-only user whose password stays with you, and it never reads a table row.',
  },
  {
    path: '/integrations/pagerduty',
    label: 'PagerDuty',
    section: 'Integrations',
    group: 'Paging and on-call',
    title: 'Connecting PagerDuty to Landfall · Landfall Docs',
    description:
      'Connect PagerDuty with a read-only REST API token so the war room knows who is on call and, once you name an escalation policy, who comes next.',
  },
  {
    // specs/20261017-130858-native-oncall: schedules and escalation policies built in Landfall.
    path: '/integrations/native-oncall',
    label: 'Native on-call',
    section: 'Integrations',
    group: 'Paging and on-call',
    title: 'Native on-call: schedules and escalation policies · Landfall Docs',
    description:
      'Build on-call schedules with layers, restrictions and overrides, and escalation policies with steps and repeats, inside Landfall, then switch your organization to answer from them.',
  },
  {
    path: '/integrations/opsgenie',
    label: 'Opsgenie',
    section: 'Integrations',
    group: 'Paging and on-call',
    title: 'Connecting Opsgenie to Landfall · Landfall Docs',
    description:
      'Save an Opsgenie API key (GenieKey) for Test connection and for optional writes that acknowledge or close a linked alert from the room, each approved by a person. Landfall reads no alerts or schedules from Opsgenie.',
  },
  {
    path: '/integrations/slack',
    label: 'Slack',
    section: 'Integrations',
    group: 'Chat, voice and updates',
    title: 'Connecting Slack to Landfall · Landfall Docs',
    description:
      'Post approved incident updates into a Slack channel, and optionally let people vote on a decision from Slack. Landfall never reads your workspace’s message history.',
  },
  {
    path: '/integrations/teams',
    label: 'Microsoft Teams',
    section: 'Integrations',
    group: 'Chat, voice and updates',
    title: 'Connecting Microsoft Teams to Landfall · Landfall Docs',
    description:
      'Post approved incident updates into one Microsoft Teams channel through the webhook URL a Teams workflow gives you. Landfall never reads your Teams messages.',
  },
  {
    path: '/integrations/telegram',
    label: 'Telegram',
    section: 'Integrations',
    group: 'Chat, voice and updates',
    title: 'Connecting Telegram to Landfall · Landfall Docs',
    description:
      'Post incident updates to a Telegram chat through a bot you create with @BotFather. Landfall never reads your message history.',
  },
  {
    // 20260905-104436-buzz-acp-integration (FR-022): the Buzz setup guide. Three independent
    // directions on one page (agent in Buzz, Edge attach, channel updates); triggering has its
    // own page under Triggering integrations, per the one-page-per-integration directive.
    path: '/integrations/buzz',
    label: 'Buzz',
    section: 'Integrations',
    group: 'Chat, voice and updates',
    title: 'Connecting Buzz to Landfall · Landfall Docs',
    description:
      'Put a Landfall investigator in a Buzz channel from the persona pack or through Landfall Edge, and post incident updates and a canvas summary into one Buzz channel with an identity Landfall generates and keeps.',
  },
  {
    // 20260914-real-voice-adapters: the war room's voice room with a real media server
    // (LiveKit) and a real speech engine (any OpenAI-compatible speech API, local or hosted).
    path: '/integrations/voice',
    label: 'Voice room',
    section: 'Integrations',
    group: 'Chat, voice and updates',
    title: 'Voice room · Landfall Docs',
    description:
      'Carry audio between the people in a war room through a LiveKit media server and, when recording is on, turn the recording into a transcript every agent reads, with a speech engine that speaks the OpenAI transcription API. Recording is off by default.',
  },
  {
    path: '/integrations/github',
    label: 'GitHub',
    section: 'Integrations',
    group: 'Code and tickets',
    title: 'Connecting GitHub to Landfall · Landfall Docs',
    description:
      'Install one platform-level GitHub App on your organization so Beacon, the room’s AI agent, can search code, read commits and pull requests, and trace an incident to the change that caused it.',
  },
  {
    // specs/20261017-120818-jira-follow-ups (constitution v1.2.0 DoD item 1): follow-ups to Jira tickets.
    path: '/integrations/jira',
    label: 'Jira',
    section: 'Integrations',
    group: 'Code and tickets',
    title: 'Connecting Jira to Landfall · Landfall Docs',
    description:
      'Connect Jira with an API token so a person can turn an incident follow-up into a Jira ticket with one click, and the room can see how that ticket is going. Status flows from Jira to Landfall only.',
  },
  {
    // 641-cortex-xdr-integration (epic #641, issue #646). Triggering has its own page below.
    path: '/integrations/cortex-xdr',
    label: 'Cortex XDR',
    section: 'Integrations',
    group: 'Security',
    title: 'Connecting Palo Alto Cortex XDR to Landfall · Landfall Docs',
    description:
      'Connect Palo Alto Cortex XDR with a Standard API key and its key ID so Beacon, the room’s AI agent, can read your alerts and incidents during an investigation.',
  },
  {
    path: '/integrations/manager-connector',
    label: 'Manager connector',
    section: 'Integrations',
    group: 'AI assistants',
    title: 'The manager connector (remote MCP) · Landfall Docs',
    description:
      'Point Claude at your Landfall organization and ask in plain language what is burning now, what happened last month, and what is waiting on a decision, through a read-only remote MCP connector.',
  },
  {
    // specs/20260825-architecture-map (epic #2027, constitution Integration DoD item 1): upload
    // your own docs/diagrams; a background worker redacts and reads them into the map. The
    // automatic counterpart (AWS/GitHub-derived, no upload) has its own page under Architecture.
    // No triggering page: an uploaded document is not a live signal (see the page's own
    // "Opening an incident automatically" section for why, matching the MCP-servers precedent of
    // recording non-applicability rather than silently omitting it).
    path: '/integrations/architecture-map',
    label: 'Architecture map',
    section: 'Integrations',
    group: 'Architecture and status',
    title: 'Architecture map · Landfall Docs',
    description:
      'Upload your own diagrams and docs. Landfall redacts them and reads them into a structured map of services, dependencies and external systems that every investigation starts with, and any admin can correct it.',
  },
  {
    // specs/20260825-vendor-status-watch (epic #2029): watch third-party status feeds and match
    // them against the Architecture Map. Triggering has its own page below.
    path: '/integrations/vendor-status-watch',
    label: 'Vendor Status Watch',
    section: 'Integrations',
    group: 'Architecture and status',
    title: 'Vendor Status Watch · Landfall Docs',
    description:
      'Watch the published status feeds of Cloudflare, Datadog, GitHub and Stripe and match a disruption against your Architecture Map, naming the affected dependency rather than only the vendor.',
  },
  {
    // Feature 20260818 (US2): moved here from 'Integrations'. This page has always
    // described a trigger mechanism; it predates the 'Triggering integrations'
    // section. URL unchanged; only section and array position (prev/next, FR-006)
    // moved. The four pages after it hold the trigger halves split out of the
    // Coralogix, Datadog, PagerDuty and Opsgenie setup pages (2026-10-06), in the
    // same order as those pages under 'Integrations'.
    path: '/integrations/cloudwatch-alerts',
    label: 'CloudWatch',
    section: 'Triggering integrations',
    title: 'Opening a war room from a CloudWatch alarm · Landfall Docs',
    description:
      'Open a war room when a CloudWatch alarm goes into ALARM, forwarded through SNS and a small Lambda to Landfall’s trigger endpoint, with later alarms and the OK recovery recorded on the room it opened.',
  },
  {
    path: '/triggering/coralogix',
    label: 'Coralogix',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Coralogix alert · Landfall Docs',
    description:
      'Open a Landfall incident the moment a Coralogix alert fires, through an outbound webhook on the shared trigger endpoint and ingest token.',
  },
  {
    path: '/triggering/datadog',
    label: 'Datadog',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Datadog monitor · Landfall Docs',
    description:
      'Open a Landfall incident the moment a Datadog monitor alerts, with repeats and the recovery landing in the room the first alert opened.',
  },
  {
    path: '/triggering/pagerduty',
    label: 'PagerDuty',
    section: 'Triggering integrations',
    title: 'Opening a war room from a PagerDuty incident · Landfall Docs',
    description:
      'Open a Landfall war room the moment a PagerDuty incident triggers, through a signed Webhooks v3 subscription, and record its escalations and resolution on that room.',
  },
  {
    path: '/triggering/opsgenie',
    label: 'Opsgenie',
    section: 'Triggering integrations',
    title: 'Opening a war room from an Opsgenie alert · Landfall Docs',
    description:
      'Open a Landfall war room when an Opsgenie alert is created, through a Webhook integration that sends a per-organization secret header, and record Acknowledge and Close on that room.',
  },
  {
    path: '/triggering/github',
    label: 'GitHub',
    section: 'Triggering integrations',
    title: 'Opening a war room from a GitHub alert or failed deploy · Landfall Docs',
    description:
      'Which GitHub events open a Landfall incident (code scanning, secret scanning and Dependabot alerts, and failed runs of workflows you mark deploy-critical), how to turn each one on, and how redeliveries are deduplicated.',
  },
  {
    path: '/triggering/sentry',
    label: 'Sentry',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Sentry alert · Landfall Docs',
    description:
      'Open a Landfall incident when a Sentry issue alert fires, through a relay you run that adds your organization’s ingest token and forwards Sentry’s webhook to the shared trigger endpoint.',
  },
  {
    // 641-cortex-xdr-integration (epic #641, issue #647): hmac-sha256, own signed route,
    // NOT the shared ingest-token endpoint Datadog/Coralogix/CloudWatch/Sentry use.
    path: '/triggering/cortex-xdr',
    label: 'Cortex XDR',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Cortex XDR incident · Landfall Docs',
    description:
      'Open a Landfall incident, suggested as a security incident, from a Cortex XDR incident notification signed with HMAC-SHA256 on its own per-organization route. The route has not yet been tested against a live Cortex XDR delivery.',
  },
  {
    // 20260824-otel-collector (FR-009a, constitution v1.2.0 item 3, its own subsection, not
    // folded into the setup page). 20260822-124217-grafana split the original combined page: this
    // is now the shared webhook mechanics only, with Prometheus/Loki/Grafana each getting their
    // own dedicated triggering page below, per operator directive 2026-08-23 (each integration
    // gets its own doc, not shared).
    path: '/triggering/alertmanager',
    label: 'Alertmanager (shared setup)',
    section: 'Triggering integrations',
    title: 'Opening a war room from an Alertmanager notification · Landfall Docs',
    description:
      'Issue a per-organization webhook secret and point Alertmanager at Landfall once. Every rule engine that delivers through Alertmanager (Prometheus, Loki, Grafana) reuses this exact setup.',
  },
  {
    path: '/triggering/prometheus',
    label: 'Prometheus',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Prometheus alerting rule · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a Prometheus alerting rule fires, through the shared Alertmanager webhook.',
  },
  {
    path: '/triggering/loki',
    label: 'Loki',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Loki ruler alert · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a log-pattern condition fires in Loki’s own bundled ruler, through the shared Alertmanager webhook.',
  },
  {
    path: '/triggering/grafana',
    label: 'Grafana',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Grafana alert rule · Landfall Docs',
    description:
      'Open a Landfall incident the moment a Grafana alert rule fires, through Alertmanager or through a webhook contact point that posts straight to Landfall.',
  },
  {
    // 20260905-104436-buzz-acp-integration (FR-023): its own triggering page.
    path: '/triggering/buzz',
    label: 'Buzz',
    section: 'Triggering integrations',
    title: 'Opening a war room from a Buzz message · Landfall Docs',
    description:
      'Open a Landfall incident from a Buzz workflow, started by a reaction, a keyword or a manual run. The workflow calls Landfall with a per-organization secret, and each distinct message opens one incident.',
  },
  {
    // 20260906-204144-data-source-sdk (FR-014a): its own triggering page.
    path: '/triggering/remote-source',
    label: 'Remote source',
    section: 'Triggering integrations',
    title: 'Opening a war room from a remote source alert · Landfall Docs',
    description:
      'Open a Landfall incident from a service you host by posting the Source Protocol trigger payload to the shared trigger endpoint with your ingest token. The incident is attributed to the remote connection and deduplicated by your own key.',
  },
  {
    // specs/20260825-vendor-status-watch (epic #2029): poller-originated, not webhook-originated
    // (a first for this section, documented explicitly).
    path: '/triggering/vendor-status-watch',
    label: 'Vendor Status Watch',
    section: 'Triggering integrations',
    title: 'Opening a war room from a vendor status advisory · Landfall Docs',
    description:
      'Open a Landfall incident when a vendor’s status page reports a disruption that touches your Architecture Map and that vendor’s watch is set to open incidents. Landfall’s own poll finds the match, so there is no webhook payload to configure.',
  },
  {
    // specs/067-heartbeat-sweep (epic #199, story #226): poller-originated (a periodic sweep),
    // not webhook-originated, the same shape as Vendor Status Watch's own entry above.
    path: '/triggering/heartbeats',
    label: 'Heartbeats',
    section: 'Triggering integrations',
    title: 'Opening a war room from a silent heartbeat · Landfall Docs',
    description:
      'Open a Landfall incident automatically when a registered heartbeat goes silent past its interval plus grace period. Landfall’s own 5-minute sweep detects it, so there is no webhook payload to configure.',
  },
  {
    // pluggable-core US4 (constitution integration DoD item 3): recorded as NOT APPLICABLE with
    // the reason, in its own subsection of this area, rather than left as an open gap.
    path: '/triggering/mcp-server',
    label: 'MCP servers (not applicable)',
    section: 'Triggering integrations',
    title: 'MCP servers cannot open a war room · Landfall Docs',
    description:
      'Why a connected MCP server is a read-only tool source that cannot open a Landfall incident, and where the provider behind it keeps its own triggering path.',
  },
  {
    path: '/architecture/stakeholders',
    label: 'Keeping stakeholders current',
    section: 'Architecture',
    title: 'Keeping stakeholders current without interrupting responders · Landfall Docs',
    description:
      'The Comms tab (a templated draft a human approves, sent at most once, with a Sent view), the Postmortem tab (a fold of the timeline with the root cause from admitted findings only) and the manager connector for read-only questions from Claude.',
  },
  {
    path: '/architecture/integrations',
    label: 'Integrations architecture',
    section: 'Architecture',
    title: 'Integrations architecture · Landfall Docs',
    description:
      'The one shared model behind every Landfall integration: the connector framework, dynamic agent access with no per-provider code, and the incident-triggering pipeline, with GitHub as the worked example.',
  },
  {
    path: '/architecture/shared-context',
    label: 'Shared context',
    section: 'Architecture',
    title: 'Shared context · Landfall Docs',
    description:
      'How a war room’s shared context works: what is staged (what a responder’s coding agent shares, and what a person proposes), the bar each kind of claim must meet, who votes (the people in the room; a coding agent casts no vote on a default install), the human override that always wins, who pulled the current picture, how an item is removed and how the agents that had it are told.',
  },
  {
    // specs/20260921-101054-war-room-chat-context (T059, US4)
    path: '/architecture/war-room-chat',
    label: 'The war room chat',
    section: 'Architecture',
    title: 'The war room chat · Landfall Docs',
    description:
      'Who shares a room (people, Beacon, each responder’s coding agent, and the Company second brain as a source that never posts), how a message is read, the live run row, when Beacon replies, threads and reactions, unread and search, and the room’s settings.',
  },
  {
    // specs/20260921-101054-war-room-chat-context (T059, US4)
    path: '/architecture/investigation-context',
    label: 'What the investigation knows',
    section: 'Architecture',
    title: 'What the investigation knows · Landfall Docs',
    description:
      'The six kinds of context a room can attach, what pinning an architecture component changes, the organization instructions document, runbook links read from the triggering alert, steering an investigation, and the memory loop.',
  },
  {
    path: '/architecture/investigator-terminal',
    label: 'Your terminal and the CLI',
    section: 'Architecture',
    title: 'Your terminal and the CLI · Landfall Docs',
    description:
      'What runs on an investigator’s machine: the landfall CLI as an MCP front end, the room daemon with one room per machine and a cursor per reader, the four lifecycle hooks, the status line, and the three moments at which a war room’s context can reach a coding agent.',
  },
  {
    path: '/architecture/org-memory',
    label: 'Company second brain',
    section: 'Architecture',
    title: 'Company second brain: how Landfall learns from incidents · Landfall Docs',
    description:
      'How the Company second brain learns from every resolved incident with no accept step, why it believes what it does, and how it finds the past incidents that matter to a new one by fusing lexical and vector search into one ranking.',
  },
  {
    // 20260825-architecture-auto-mapping: Integration DoD item 1, adapted: a transparency
    // page (what auto-mapping reads/infers/how to correct it), not a connection wizard; AWS/
    // GitHub connection setup itself stays on their own /integrations/{aws,github} pages.
    path: '/architecture/auto-mapping',
    label: 'Automatic architecture mapping',
    section: 'Architecture',
    title: 'Automatic architecture mapping · Landfall Docs',
    description:
      'What Landfall reads from a connected AWS account and GitHub installation to derive services, dependencies, and external dependencies with no uploaded document, what permissions improve it, and how a human reviews or corrects the result.',
  },
  {
    // 20260906-204144-data-source-sdk (R10): the developer architecture of telemetry sources.
    path: '/architecture/data-sources',
    label: 'Data sources architecture',
    section: 'Architecture',
    title: 'Data sources architecture · Landfall Docs',
    description:
      'The one typed contract behind every telemetry source Landfall reads: kinds on every operation, the catalog every agent reads, canonical operations over native ones, raw payloads with source-owned shaping, the Source Protocol, and the per-organization marketplace.',
  },
  {
    path: '/reference/widgets',
    label: 'Canvas widgets',
    section: 'Reference',
    title: 'Canvas widgets: types, time windows and freshness · Landfall Docs',
    description:
      'Every widget type the war-room canvas can render (stat, time series, table, log view, timeline, world map, code finding, events, graph), the time-window control, the status dot that says how fresh a card is, the card menu and info view, and how agents add widgets.',
  },
  {
    // 20260906-204144-data-source-sdk (FR-014): the developer guide for protocol authors.
    path: '/reference/source-sdk',
    label: 'Source SDK',
    section: 'Reference',
    title: 'Source SDK: implement the Landfall Source Protocol · Landfall Docs',
    description:
      'Write a telemetry source Landfall can read without a Landfall code change: the protocol endpoints, authentication, the response envelope, the reference server, the conformance suite, the trigger payload and versioning.',
  },
  {
    // specs/066-tenant-heartbeats (epic #199, story #224, FR-013): a native primitive, not a
    // third-party connector, so Reference, not Integrations (see plan.md's Constitution Check).
    path: '/reference/heartbeats',
    label: 'Heartbeats',
    section: 'Reference',
    title: 'Heartbeats: register + ping · Landfall Docs',
    description:
      'Register a dead-man’s switch for any scheduled job outside Landfall and ping it at the end of each run. Covers the URL shape, the auth header, and what a silent heartbeat does.',
  },
  {
    path: '/cli',
    label: 'landfall CLI',
    section: 'Reference',
    title: 'landfall CLI reference · Landfall Docs',
    description:
      'The short map of the open-source landfall CLI: install, login, connect, and the MCP Edge Bridge commands, with the landfalls-ai/landfall-cli README as the always-current reference.',
  },
  {
    path: '/privacy',
    label: 'Privacy notice',
    section: 'Legal',
    title: 'Privacy notice · Landfall',
    description:
      'What Landfall collects, why, who else sees it, and how to have it deleted, written to describe what the product actually does today.',
  },
];

export const SECTIONS: DocPage['section'][] = [
  'Get started',
  'Deploy',
  'Integrations',
  'Triggering integrations',
  'Architecture',
  'Reference',
];

export const GITHUB_ORG_URL = 'https://github.com/landfalls-ai';
export const CLI_REPO_URL = 'https://github.com/landfalls-ai/landfall-cli';
export const TAP_REPO_URL = 'https://github.com/landfalls-ai/homebrew-landfall';
export const BUZZ_PACK_REPO_URL = 'https://github.com/landfalls-ai/landfall-buzz-pack';
