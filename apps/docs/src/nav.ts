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
      'Setup guides for Landfall, the shared war room where on-call, NOC and SOC responders, their favorite harnesses and Beacon work the same incident from one admitted context instead of pasting between Slack, Teams, Zoom and private AI sessions.',
  },
  {
    path: '/concepts',
    label: 'How a war room works',
    section: 'Get started',
    title: 'How a war room works: one room, many responders, one admitted context · Landfall Docs',
    description:
      'The fragmented incident (Slack, Teams, Zoom, DMs, private harness sessions), the war room and its timeline, who is in it (people, favorite harnesses, Beacon, Grandbo the context lake), the admission gate, suggest-only remediation, and the Canvas, Context, Comms, Status and Postmortem tabs.',
  },
  {
    path: '/getting-started',
    label: 'Quickstart',
    section: 'Get started',
    title: 'Quickstart: from install to a live war room · Landfall Docs',
    description:
      'Three commands and about five minutes to turn your favorite harness (the coding agent you already use: Claude Code, Codex CLI, VS Code, Cursor, Claude Desktop, Windsurf) into a live investigator in your team’s shared war room.',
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
    path: '/edge',
    label: 'Landfall Edge (macOS app)',
    section: 'Get started',
    title: 'Landfall Edge for macOS · Landfall Docs',
    description:
      'Install the Landfall Edge macOS app from its DMG, attach your favorite harness (the coding agent you already use), sign in to your organization, and use the dashboard to see every incident and postmortem without a browser.',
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
      'Register Landfall as an Okta OIDC app for sign-in, and configure Okta’s SCIM provisioning to automatically create, update and deactivate your team.',
  },
  {
    path: '/identity/azure-ad',
    label: 'Connect Azure AD / Entra ID',
    section: 'Get started',
    title: 'Connecting Azure AD / Entra ID to Landfall · Landfall Docs',
    description:
      'Register Landfall as an app registration for sign-in, and configure a Microsoft Entra ID enterprise application’s automatic SCIM provisioning.',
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
    title: 'Connect any OIDC + SCIM 2.0 identity provider · Landfall Docs',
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
  {
    path: '/integrations/aws',
    label: 'AWS',
    section: 'Integrations',
    title: 'Connect AWS to Landfall · Landfall Docs',
    description:
      'Let Beacon, the room’s AI agent, read your CloudWatch metrics, logs, and resource state through a read-only IAM role you create with a ready-made module and can revoke instantly, with no key handed over.',
  },
  {
    path: '/integrations/azure',
    label: 'Azure',
    section: 'Integrations',
    title: 'Connect Azure to Landfall · Landfall Docs',
    description:
      'Let Landfall read your Azure resource state through a single app registration (service principal) you create and scope yourself: a tenant ID, client ID, and client secret, nothing else.',
  },
  {
    path: '/integrations/gcp',
    label: 'Google Cloud',
    section: 'Integrations',
    title: 'Connect Google Cloud to Landfall · Landfall Docs',
    description:
      'Let Landfall read your GCP resource state through a single read-only service-account key you create and scope yourself.',
  },
  {
    path: '/integrations/coralogix',
    label: 'Coralogix',
    section: 'Integrations',
    title: 'Connect Coralogix to Landfall · Landfall Docs',
    description:
      'Connect Coralogix in two independent directions: as a source Beacon, the room’s AI agent, queries for logs, and as a trigger that opens a Landfall incident the moment an alert fires.',
  },
  {
    path: '/integrations/datadog',
    label: 'Datadog',
    section: 'Integrations',
    title: 'Connect Datadog to Landfall · Landfall Docs',
    description:
      'Connect Datadog in two independent directions: as a source Beacon, the room’s AI agent, queries for metrics and logs, and as a trigger that opens a Landfall incident the moment a monitor alerts.',
  },
  {
    path: '/integrations/pagerduty',
    label: 'PagerDuty',
    section: 'Integrations',
    title: 'Connect PagerDuty to Landfall · Landfall Docs',
    description:
      'Connect PagerDuty in two independent directions: on-call reading so the war room knows who is on shift, and a webhook trigger that opens a Landfall war room the moment a PagerDuty incident fires.',
  },
  {
    path: '/integrations/opsgenie',
    label: 'Opsgenie',
    section: 'Integrations',
    title: 'Connect Opsgenie to Landfall · Landfall Docs',
    description:
      'Connect Opsgenie in two independent directions: an API key so Landfall knows what’s paging, and an action webhook that opens a Landfall war room the moment an Opsgenie alert fires.',
  },
  {
    // 20260905-104436-buzz-acp-integration (FR-022): the Buzz setup guide. Three independent
    // directions on one page (agent in Buzz, Edge attach, channel updates); triggering has its
    // own page under Triggering integrations, per the one-page-per-integration directive.
    path: '/integrations/buzz',
    label: 'Buzz',
    section: 'Integrations',
    title: 'Connect Buzz to Landfall · Landfall Docs',
    description:
      'Put a Landfall investigator in a Buzz channel from the persona pack or through Landfall Edge, and post incident updates and a canvas summary into one Buzz channel with an identity Landfall generates and keeps.',
  },
  {
    path: '/integrations/slack',
    label: 'Slack',
    section: 'Integrations',
    title: 'Connect Slack to Landfall · Landfall Docs',
    description:
      'Post incident updates into a dedicated Slack channel per incident, with responders mentioned directly when their email matches a Slack account. Landfall never reads your workspace’s message history.',
  },
  {
    path: '/integrations/teams',
    label: 'Microsoft Teams',
    section: 'Integrations',
    title: 'Connect Microsoft Teams to Landfall · Landfall Docs',
    description:
      'Post incident updates into a Microsoft Teams channel through a simple Incoming Webhook. Landfall never reads your workspace’s message history.',
  },
  {
    path: '/integrations/telegram',
    label: 'Telegram',
    section: 'Integrations',
    title: 'Connect Telegram to Landfall · Landfall Docs',
    description:
      'Post incident updates to a Telegram chat through a bot you create with @BotFather. Landfall never reads your message history.',
  },
  {
    path: '/integrations/manager-connector',
    label: 'Manager connector',
    section: 'Integrations',
    title: 'The manager connector (remote MCP) · Landfall Docs',
    description:
      'Point Claude or ChatGPT at your Landfall organization and ask in plain language what is burning now, what happened last month, and what is waiting on a decision, through a strictly read-only remote MCP connector.',
  },
  {
    path: '/integrations/github',
    label: 'GitHub',
    section: 'Integrations',
    title: 'Connect GitHub to Landfall · Landfall Docs',
    description:
      'Install one platform-level GitHub App on your organization so Beacon, the room’s AI agent, can search code, read commits and pull requests, and trace an incident to the change that caused it.',
  },
  {
    path: '/integrations/sentry',
    label: 'Sentry',
    section: 'Integrations',
    title: 'Connect Sentry to Landfall · Landfall Docs',
    description:
      'Connect Sentry with a single scoped auth token so Beacon, the room’s AI agent, can read your error issues and events during an investigation, and open a war room automatically from an issue-alert webhook.',
  },
  {
    // 641-cortex-xdr-integration (epic #641, issue #646). Triggering has its own page below.
    path: '/integrations/cortex-xdr',
    label: 'Cortex XDR',
    section: 'Integrations',
    title: 'Connect Cortex XDR to Landfall · Landfall Docs',
    description:
      "Connect Palo Alto Cortex XDR with a Standard-type API key so Beacon, the room’s AI agent, can read your alerts and incidents during an investigation, and open a war room automatically from Cortex XDR's own signed incident-notification webhook.",
  },
  {
    // 20260824-otel-collector (FR-009). Retitled/rescoped by fix/split-otel-prometheus-docs:
    // this page previously bundled Landfall's own internal OTel Collector pipeline together with
    // the customer-facing Prometheus connection — split apart since there is no customer-facing
    // action for the Collector itself (VPC-internal only, no public ingest endpoint).
    path: '/integrations/prometheus',
    label: 'Prometheus',
    section: 'Integrations',
    title: 'Connect Prometheus to Landfall · Landfall Docs',
    description:
      'Connect your own Prometheus as a source Beacon, the room’s AI agent, can query during an investigation.',
  },
  {
    // 20260821-160438-loki (FR-006).
    path: '/integrations/loki',
    label: 'Loki',
    section: 'Integrations',
    title: 'Connect Loki to Landfall · Landfall Docs',
    description:
      'Connect your own Loki as a source Beacon, the room’s AI agent, can query during an investigation.',
  },
  {
    // 20260822-124217-grafana (FR-005). Fourth and final feature in the self-hosted observability
    // sequence, reaching not just Grafana itself but every datasource it already has configured.
    path: '/integrations/grafana',
    label: 'Grafana',
    section: 'Integrations',
    title: 'Connect Grafana to Landfall · Landfall Docs',
    description:
      'Connect your own Grafana as a source Beacon, the room’s AI agent, can query during an investigation, reaching every datasource Grafana already has configured, not just Grafana itself.',
  },
  {
    // specs/20261003-020000-k8s-cluster-agent: the in-cluster agent.
    path: '/integrations/kubernetes',
    label: 'Kubernetes',
    section: 'Integrations',
    title: 'Connect a Kubernetes cluster to Landfall · Landfall Docs',
    description:
      'Install the Landfall Kubernetes agent with one Helm command. It dials out to Landfall, never needs to be reachable, and answers read-only questions only for incidents the cluster is part of.',
  },
  {
    // specs/20261003-030000-mysql-signals: the standalone MySQL agent.
    path: '/integrations/mysql',
    label: 'MySQL',
    section: 'Integrations',
    title: 'Connect MySQL to Landfall · Landfall Docs',
    description:
      'Run the Landfall MySQL agent next to your databases with docker run or Helm. It reads with a read-only user whose password stays with you: schema changes, error spikes, statement digests, sessions and locks, never a table row.',
  },
  {
    // 20260906-204144-data-source-sdk (FR-014): a developer-hosted service speaking the Landfall
    // Source Protocol, connected by base URL. Triggering has its own page below.
    path: '/integrations/remote-source',
    label: 'Remote source',
    section: 'Integrations',
    title: 'Connect a remote source to Landfall · Landfall Docs',
    description:
      'Connect a telemetry service you host yourself, in any language, as a source Beacon, the room’s AI agent, can query during an investigation: it speaks the Landfall Source Protocol over HTTP or gRPC and Landfall connects to it by base URL.',
  },
  {
    // 20260914-real-voice-adapters: the war room's voice room with a real media server
    // (LiveKit) and a real speech engine (any OpenAI-compatible speech API, local or hosted).
    path: '/integrations/voice',
    label: 'Voice room',
    section: 'Integrations',
    title: 'Real audio and transcription in the war room · Landfall Docs',
    description:
      "Carry audio between investigators through a LiveKit media server and, when recording is switched on, turn recordings into a transcript every agent reads, with a speech engine you host or OpenAI's; recording is off by default and both providers default to safe stand-ins.",
  },
  {
    // specs/20260825-architecture-map (epic #2027, constitution Integration DoD item 1): upload
    // your own docs/diagrams; a background worker redacts and reads them into the map. The
    // automatic counterpart (AWS/GitHub-derived, no upload) has its own page under Architecture.
    // No triggering page — an uploaded document is not a live signal (see the page's own
    // "Opening an incident automatically" section for why, matching the MCP-servers precedent of
    // recording non-applicability rather than silently omitting it).
    path: '/integrations/architecture-map',
    label: 'Architecture map',
    section: 'Integrations',
    title: 'Architecture map · Landfall Docs',
    description:
      'Upload your own diagrams and docs — Landfall redacts and reads them into a structured map of services, dependencies, and external systems every investigation starts with, correctable by any admin.',
  },
  {
    // specs/20260825-vendor-status-watch (epic #2029): watch third-party status feeds and match
    // them against the Architecture Map. Triggering has its own page below.
    path: '/integrations/vendor-status-watch',
    label: 'Vendor Status Watch',
    section: 'Integrations',
    title: 'Vendor Status Watch · Landfall Docs',
    description:
      "Watch Cloudflare, Datadog, GitHub and Stripe's own published status feeds and match a disruption against your Architecture Map — naming the affected dependency, never just the vendor's name.",
  },
  {
    // pluggable-core US4 (research R16, constitution integration DoD item 1): the generic MCP
    // source. Not one vendor: any MCP server over Streamable HTTP, read-only tools only.
    path: '/integrations/mcp-server',
    label: 'MCP server',
    section: 'Integrations',
    title: 'Connect an MCP server to Landfall · Landfall Docs',
    description:
      'Connect any MCP server you already run as a source Beacon, the room’s AI agent, can query during an investigation. Landfall offers only the tools the server marks read-only.',
  },
  {
    // Feature 20260818 (US2): moved here from 'Integrations' — this page has
    // always described a trigger mechanism, it just predates the
    // 'Triggering integrations' section (added by the concurrent GitHub
    // feature). URL unchanged; only section + array position (for prev/next,
    // see FR-006) moved.
    path: '/integrations/cloudwatch-alerts',
    label: 'CloudWatch alerts',
    section: 'Triggering integrations',
    title: 'CloudWatch alerts into Landfall incidents · Landfall Docs',
    description:
      'Open Landfall incidents automatically the moment a CloudWatch alarm fires, by forwarding the alarm’s SNS notification through a small Lambda to Landfall’s trigger webhook.',
  },
  {
    path: '/triggering/github',
    label: 'GitHub',
    section: 'Triggering integrations',
    title: 'GitHub opens a war room · Landfall Docs',
    description:
      'Which GitHub events (code scanning, Dependabot, secret scanning, and deploy-critical workflow failures) open a Landfall incident automatically, and how redeliveries are deduplicated.',
  },
  {
    path: '/triggering/sentry',
    label: 'Sentry',
    section: 'Triggering integrations',
    title: 'Sentry opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a Sentry issue-alert fires, using the same shared trigger endpoint and ingest token as Datadog and Coralogix.',
  },
  {
    // 641-cortex-xdr-integration (epic #641, issue #647): hmac-sha256, own signed route —
    // NOT the shared ingest-token endpoint Datadog/Coralogix/CloudWatch/Sentry use.
    path: '/triggering/cortex-xdr',
    label: 'Cortex XDR',
    section: 'Triggering integrations',
    title: 'Cortex XDR opens a war room · Landfall Docs',
    description:
      "Open a Landfall incident automatically the moment Cortex XDR's own signed incident-notification webhook fires, category auto-suggested security.",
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
    title: 'The shared Alertmanager webhook · Landfall Docs',
    description:
      'Issue a per-organization webhook secret and point Alertmanager at Landfall once. Every rule engine that delivers through Alertmanager (Prometheus, Loki, Grafana) reuses this exact setup.',
  },
  {
    path: '/triggering/prometheus',
    label: 'Prometheus',
    section: 'Triggering integrations',
    title: 'Prometheus opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a Prometheus alerting rule fires, through the shared Alertmanager webhook.',
  },
  {
    path: '/triggering/loki',
    label: 'Loki',
    section: 'Triggering integrations',
    title: 'Loki opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a log-pattern condition fires in Loki’s own bundled ruler, through the shared Alertmanager webhook.',
  },
  {
    path: '/triggering/grafana',
    label: 'Grafana',
    section: 'Triggering integrations',
    title: 'Grafana opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically the moment a Grafana Unified Alerting rule fires, through the shared Alertmanager webhook.',
  },
  {
    // 20260905-104436-buzz-acp-integration (FR-023): its own triggering page.
    path: '/triggering/buzz',
    label: 'Buzz',
    section: 'Triggering integrations',
    title: 'Buzz opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically from a Buzz workflow: a reaction, a keyword or a manual run calls Landfall with a per-organization secret, one incident per distinct message.',
  },
  {
    // 20260906-204144-data-source-sdk (FR-014a): its own triggering page.
    path: '/triggering/remote-source',
    label: 'Remote source',
    section: 'Triggering integrations',
    title: 'A remote source opens a war room · Landfall Docs',
    description:
      'Open a Landfall incident automatically from a service you host: post the Source Protocol trigger payload to the shared trigger endpoint with the organization ingest token, attributed to the remote connection and deduplicated by your own key.',
  },
  {
    // specs/20260825-vendor-status-watch (epic #2029): poller-originated, not webhook-originated
    // — a first for this section, documented explicitly.
    path: '/triggering/vendor-status-watch',
    label: 'Vendor Status Watch',
    section: 'Triggering integrations',
    title: 'Vendor Status Watch opens a war room · Landfall Docs',
    description:
      "Open a Landfall incident automatically once a watch is set to auto-incident: Landfall's own poll detects the match against your Architecture Map — there is no webhook payload to configure.",
  },
  {
    // specs/067-heartbeat-sweep (epic #199, story #226): poller-originated (a periodic sweep),
    // not webhook-originated — the same shape as Vendor Status Watch's own entry above.
    path: '/triggering/heartbeats',
    label: 'Heartbeats',
    section: 'Triggering integrations',
    title: 'Heartbeats open a war room · Landfall Docs',
    description:
      "Open a Landfall incident automatically when a registered heartbeat goes silent past its interval + grace deadline — Landfall's own 5-minute sweep detects it; there is no webhook payload to configure.",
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
      'The Comms tab (a templated draft a human approves, sent at most once), the Status tab, the Postmortem tab (a fold of the timeline with the root cause from admitted findings only) and the manager connector for read-only questions from Claude or ChatGPT.',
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
      'How a war room’s shared context works: how findings and proposals are staged and admitted, who decides, how agent and human votes are weighed (agents vote too; a human in the chain above a plain observation; a human override that always wins), who pulled the current picture, how an item is removed and how the agents that had it are told.',
  },
  {
    // specs/20260921-101054-war-room-chat-context (T059, US4)
    path: '/architecture/war-room-chat',
    label: 'The war room chat',
    section: 'Architecture',
    title: 'The war room chat · Landfall Docs',
    description:
      'Who shares a room (people, Beacon, each responder’s favorite harness, and Grandbo, the context lake, as a source that never speaks), how a message is read, the live run row, when Beacon replies, threads and reactions, unread and search, and what a read-only viewer sees.',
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
    title: 'Your terminal, the CLI, and how the room reaches you · Landfall Docs',
    description:
      'What runs on an investigator’s machine: the landfall CLI as an MCP front end, the room daemon with one room per machine and a cursor per reader, the four lifecycle hooks, the status line, and the three moments at which a war room’s context can reach a coding agent.',
  },
  {
    path: '/architecture/org-memory',
    label: 'Grandbo (the context lake) architecture',
    section: 'Architecture',
    title: 'Grandbo: the context lake · Landfall Docs',
    description:
      'How Grandbo, the context lake, decides which past incidents are relevant to a new one: hybrid lexical + vector retrieval fused with Reciprocal Rank Fusion.',
  },
  {
    // 20260825-architecture-auto-mapping: Integration DoD item 1, adapted — a transparency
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
    title: 'Canvas widgets: types, time windows, live and snapshot · Landfall Docs',
    description:
      'Every widget type the war-room canvas can render (stat, time series, table, log view, timeline, world map, code finding, events, graph), the time-window control, the live and snapshot badges, and how agents add widgets.',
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
    // third-party connector — Reference, not Integrations (see plan.md's Constitution Check).
    path: '/reference/heartbeats',
    label: 'Heartbeats',
    section: 'Reference',
    title: 'Heartbeats: register + ping · Landfall Docs',
    description:
      "Register a dead-man's-switch for any scheduled job outside Landfall and ping it from the end of your job — the URL shape, the auth header, and what a silent heartbeat does.",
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
