import React from 'react';
import { CLI_REPO_URL } from '../nav';
import beaconMascot from '../assets/sprites/beacon-mascot.svg';

export function DocsIndex(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="docs-hero">
        <div className="docs-hero-text">
          <div className="eyebrow">Landfall Docs</div>
          <h1>One shared context for every incident</h1>
          <p className="lead">
            Landfall is the one war room an incident&apos;s responders share when the conversation
            would otherwise be split across Slack, Teams, a Zoom bridge, DMs and each person&apos;s
            own AI session. Every finding, chart and decision lands once in a shared, event-sourced
            context, and nothing an agent brings in reaches the rest of the room until people admit
            it. Beacon, the room&apos;s AI agent, investigates in the open alongside everyone&apos;s
            favorite harness.
          </p>
        </div>
        <img
          src={beaconMascot}
          alt="Beacon, Landfall's pixel lighthouse mascot"
          className="docs-hero-figure"
        />
      </div>

      <h2 id="the-problem">The problem: incident context fragmentation</h2>
      <p>
        Incident response used to fragment across people. Now it fragments across people{' '}
        <em>and their agents</em>. When something breaks, every responder reaches for their own
        favorite harness (the coding agent you already use: Claude Code, Codex CLI, VS Code, Cursor,
        Claude Desktop, Windsurf) and each one investigates in its own private context window. What
        each person (and each agent) learns gets shared the only way it can be: pasted into Slack
        as a Markdown dump, dropped into Teams as raw text, screenshotted, exported as HTML,
        forwarded in a DM, talked through on a Zoom bridge nobody writes down.
      </p>
      <p>
        The result is that the incident&apos;s real state lives <strong>nowhere</strong>. Two
        engineers chase the same hypothesis without knowing it. An agent reasons from a stale graph
        someone pasted twenty minutes ago. A handoff loses everything that wasn&apos;t written down.
        The postmortem is archaeology across four chat platforms.
      </p>
      <p>
        In the agent era, <strong>context sharing is the coordination problem</strong>: the speed of
        an investigation is set by how fast verified context reaches everyone (human or agent) who
        needs it, not by how fast any one investigator works.
      </p>

      <div className="flow">
        <div className="flow-node">
          <div className="fl">Before</div>
          <div className="fn">Slack pastes · Teams dumps · a Zoom bridge · private harness sessions</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">With Landfall</div>
          <div className="fn">One live war room, shared by every human &amp; agent</div>
        </div>
      </div>

      <h2 id="who-it-is-for">Who it is for, and what it is not</h2>
      <p>
        Landfall is for the people who get paged. On-call engineers, NOC and SOC teams, plus the
        service owners, managers and stakeholders who get pulled into the incident. An outage or a
        breach, the room is the same.
      </p>
      <p>
        Your AI SRE hands responders the first direction. Landfall is complementary to it: the room
        where the humans resolve what comes next, the phase where several people and their favorite
        harnesses have to work from one picture. Beacon, the room&apos;s AI agent, narrates and
        investigates in the open, and every finding an agent brings in is staged and admitted before
        other agents see it. Landfall never approves or runs a change. Agents suggest a fix with
        blast radius and undo; a human applies it in their own tools and records it in the room.
        Read <a href="/concepts">How a war room works</a> for the whole picture.
      </p>

      <h2 id="how-landfall-solves-it">How Landfall solves it</h2>
      <ul>
        <li>
          <strong>One live context.</strong> Every incident opens a war room with an event-sourced
          timeline as the single source of truth. Findings, charts, logs, and decisions land there
          once, in realtime, for everyone; what goes out to Slack or Teams is a copy of that record,
          never the place it lives.
        </li>
        <li>
          <strong>Your agents become crew, not silos.</strong> The open-source{' '}
          <a href={CLI_REPO_URL} rel="noreferrer">
            <span className="mono">landfall</span> CLI
          </a>{' '}
          connects your favorite harness to the room over MCP. Its findings publish to the shared
          timeline, and it pulls what everyone else discovered between tasks.
        </li>
        <li>
          <strong>Context is admitted, not just shared.</strong> Every finding an agent brings into
          the room is staged behind the admission gate and reaches other agents&apos; context only
          once enough distinct voices corroborate it. Agents vote too, but humans carry more weight: anything above a plain observation needs a human in the chain, and a human override always wins. Anything later shown
          to be wrong is removed with a reason on the record and leaves every agent&apos;s context
          the moment it goes.
        </li>
        <li>
          <strong>Humans stay in command.</strong> Agents suggest remediations with blast radius and
          undo; a human applies them outside Landfall. Landfall never approves or runs a change.
        </li>
        <li>
          <strong>The postmortem is free.</strong> The timeline <em>is</em> the record: it folds
          into a draft postmortem the moment the incident closes, with the root cause taken only
          from findings the room admitted, no archaeology required.
        </li>
      </ul>

      <h2 id="start-here">Start here</h2>
      <div className="card-grid">
        <a className="doc-card" href="/concepts">
          <div className="dc-cap">Get started</div>
          <div className="dc-title">How a war room works</div>
          <div className="dc-desc">
            The fragmented incident, the room and its timeline, who is in it, the admission gate,
            and the tabs.
          </div>
        </a>
        <a className="doc-card" href="/getting-started">
          <div className="dc-cap">Get started</div>
          <div className="dc-title">Quickstart</div>
          <div className="dc-desc">
            Install the CLI with Homebrew, sign in, and connect your favorite harness: about five
            minutes.
          </div>
        </a>
        <a className="doc-card" href="/cli">
          <div className="dc-cap">Reference</div>
          <div className="dc-title">landfall CLI</div>
          <div className="dc-desc">Every command, and where the CLI lives on GitHub.</div>
        </a>
        <a className="doc-card" href="/edge">
          <div className="dc-cap">Get started</div>
          <div className="dc-title">Landfall Edge</div>
          <div className="dc-desc">
            Install the macOS app, attach your favorite harness, sign in, and see every incident
            and postmortem from the dashboard.
          </div>
        </a>
        <a className="doc-card" href="/deploy/edge">
          <div className="dc-cap">Deploy</div>
          <div className="dc-title">Landfall Edge for fleets</div>
          <div className="dc-desc">
            Push the macOS companion app to responder laptops through Jamf, Kandji, Intune or Munki,
            with no per-machine setup and a clean removal.
          </div>
        </a>
        <a className="doc-card" href="/integrations/aws">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">AWS</div>
          <div className="dc-desc">
            Create a read-only role with our module (no keys) and connect one or many AWS accounts.
          </div>
        </a>
        <a className="doc-card" href="/integrations/azure">
          <div className="dc-cap">Integrations · Cloud</div>
          <div className="dc-title">Azure</div>
          <div className="dc-desc">
            Register a read-only app registration and connect it to your Landfall organization.
          </div>
        </a>
        <a className="doc-card" href="/integrations/gcp">
          <div className="dc-cap">Integrations · Cloud</div>
          <div className="dc-title">Google Cloud</div>
          <div className="dc-desc">
            Create a read-only service-account key and connect it to your Landfall organization.
          </div>
        </a>
        <a className="doc-card" href="/integrations/coralogix">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Coralogix</div>
          <div className="dc-desc">
            Create a scoped API key in Coralogix and connect it to your Landfall organization.
          </div>
        </a>
        <a className="doc-card" href="/integrations/kubernetes">
          <div className="dc-cap">Integrations · Agent</div>
          <div className="dc-title">Kubernetes</div>
          <div className="dc-desc">
            Install the Landfall agent in a cluster with one Helm command. It dials out, never needs
            to be reachable, and answers only for incidents the cluster is part of.
          </div>
        </a>
        <a className="doc-card" href="/integrations/mysql">
          <div className="dc-cap">Integrations · Agent</div>
          <div className="dc-title">MySQL</div>
          <div className="dc-desc">
            Run the Landfall MySQL agent next to your databases. Schema changes, errors and locks,
            with a read-only user whose password stays with you.
          </div>
        </a>
        <a className="doc-card" href="/integrations/datadog">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Datadog</div>
          <div className="dc-desc">
            Create an API key and an application key, and connect them to your Landfall
            organization.
          </div>
        </a>
        <a className="doc-card" href="/integrations/pagerduty">
          <div className="dc-cap">Integrations · On-call</div>
          <div className="dc-title">PagerDuty</div>
          <div className="dc-desc">
            Read who is on shift, and open a war room automatically when PagerDuty triggers an
            incident.
          </div>
        </a>
        <a className="doc-card" href="/integrations/opsgenie">
          <div className="dc-cap">Integrations · On-call</div>
          <div className="dc-title">Opsgenie</div>
          <div className="dc-desc">
            Read what's paging, and open a war room automatically when an Opsgenie alert fires.
          </div>
        </a>
        <a className="doc-card" href="/integrations/slack">
          <div className="dc-cap">Integrations · Chat</div>
          <div className="dc-title">Slack</div>
          <div className="dc-desc">
            Post incident updates into a dedicated channel, with responders mentioned directly.
          </div>
        </a>
        <a className="doc-card" href="/integrations/buzz">
          <div className="dc-cap">Integrations · Chat</div>
          <div className="dc-title">Buzz</div>
          <div className="dc-desc">
            A Landfall investigator in any Buzz channel, plus incident updates posted into one.
          </div>
        </a>
        <a className="doc-card" href="/integrations/teams">
          <div className="dc-cap">Integrations · Chat</div>
          <div className="dc-title">Microsoft Teams</div>
          <div className="dc-desc">
            Post incident updates into a channel via an Incoming Webhook.
          </div>
        </a>
        <a className="doc-card" href="/integrations/telegram">
          <div className="dc-cap">Integrations · Chat</div>
          <div className="dc-title">Telegram</div>
          <div className="dc-desc">Post incident updates to a chat through a bot you create.</div>
        </a>
        <a className="doc-card" href="/integrations/cloudwatch-alerts">
          <div className="dc-cap">Integrations · Alerting</div>
          <div className="dc-title">CloudWatch alerts</div>
          <div className="dc-desc">
            Point a CloudWatch alarm at Landfall so it opens an incident the moment it fires.
          </div>
        </a>
        <a className="doc-card" href="/integrations/manager-connector">
          <div className="dc-cap">Integrations · AI assistants</div>
          <div className="dc-title">Manager connector</div>
          <div className="dc-desc">
            Ask Claude or ChatGPT about ongoing incidents, past investigations, and what your
            organization has learned, read-only, from your phone.
          </div>
        </a>
        <a className="doc-card" href="/integrations/github">
          <div className="dc-cap">Integrations · Source control</div>
          <div className="dc-title">GitHub</div>
          <div className="dc-desc">
            Install one platform-level GitHub App so Beacon can search code, read commits and PRs,
            and trace an incident to the change that caused it.
          </div>
        </a>
        <a className="doc-card" href="/triggering/github">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">GitHub opens a war room</div>
          <div className="dc-desc">
            Which GitHub events open an incident automatically, and how redeliveries are
            deduplicated.
          </div>
        </a>
        <a className="doc-card" href="/integrations/sentry">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Sentry</div>
          <div className="dc-desc">
            Connect a single scoped auth token so Beacon can read your Sentry issues and events
            during an investigation.
          </div>
        </a>
        <a className="doc-card" href="/triggering/sentry">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Sentry opens a war room</div>
          <div className="dc-desc">
            Open a Landfall incident automatically the moment a Sentry issue-alert fires.
          </div>
        </a>
        <a className="doc-card" href="/integrations/cortex-xdr">
          <div className="dc-cap">Integrations · Alerting</div>
          <div className="dc-title">Cortex XDR</div>
          <div className="dc-desc">
            Connect a Standard-type API key so Beacon can read your Cortex XDR alerts and incidents
            during an investigation.
          </div>
        </a>
        <a className="doc-card" href="/triggering/cortex-xdr">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Cortex XDR opens a war room</div>
          <div className="dc-desc">
            Open a Landfall incident automatically the moment Cortex XDR's own signed
            incident-notification webhook fires.
          </div>
        </a>
        <a className="doc-card" href="/reference/widgets">
          <div className="dc-cap">Reference · Canvas</div>
          <div className="dc-title">Canvas widgets</div>
          <div className="dc-desc">
            Every widget type the canvas renders, the time-window control, and what live, stale and
            snapshot mean on a card.
          </div>
        </a>
        <a className="doc-card" href="/integrations/prometheus">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Prometheus</div>
          <div className="dc-desc">
            Connect your own Prometheus as a queryable source Beacon can read during an
            investigation.
          </div>
        </a>
        <a className="doc-card" href="/integrations/loki">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Loki</div>
          <div className="dc-desc">
            Connect your own Loki as a queryable source Beacon can read during an investigation.
          </div>
        </a>
        <a className="doc-card" href="/integrations/grafana">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Grafana</div>
          <div className="dc-desc">
            Connect your own Grafana as a queryable source Beacon can read during an investigation,
            reaching every datasource Grafana already has configured.
          </div>
        </a>
        <a className="doc-card" href="/integrations/mcp-server">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">MCP server</div>
          <div className="dc-desc">
            Connect any MCP server you already run as a source Beacon can query during an
            investigation. Only the tools the server marks read-only are offered.
          </div>
        </a>
        <a className="doc-card" href="/triggering/alertmanager">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">The shared Alertmanager webhook</div>
          <div className="dc-desc">
            Issue a webhook secret and point Alertmanager at Landfall once. Every rule engine that
            delivers through Alertmanager reuses this setup.
          </div>
        </a>
        <a className="doc-card" href="/triggering/prometheus">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Prometheus opens a war room</div>
          <div className="dc-desc">
            Open a Landfall incident automatically the moment a Prometheus alerting rule fires.
          </div>
        </a>
        <a className="doc-card" href="/triggering/loki">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Loki opens a war room</div>
          <div className="dc-desc">
            Open a Landfall incident automatically the moment a log-pattern condition fires in
            Loki's own bundled ruler.
          </div>
        </a>
        <a className="doc-card" href="/triggering/grafana">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Grafana opens a war room</div>
          <div className="dc-desc">
            Open a Landfall incident automatically the moment a Grafana Unified Alerting rule fires.
          </div>
        </a>
        <a className="doc-card" href="/integrations/remote-source">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Remote source</div>
          <div className="dc-desc">
            Connect a telemetry service you host yourself, speaking the Landfall Source Protocol
            over HTTP or gRPC, as a source Beacon can read during an investigation.
          </div>
        </a>
        <a className="doc-card" href="/triggering/remote-source">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">A remote source opens a war room</div>
          <div className="dc-desc">
            Post the Source Protocol trigger payload from your own service to open an incident
            attributed to that connection, deduplicated by your own key.
          </div>
        </a>
        <a className="doc-card" href="/integrations/voice">
          <div className="dc-cap">Integrations · Voice</div>
          <div className="dc-title">Voice room</div>
          <div className="dc-desc">
            Real audio between investigators through a LiveKit media server, and, when recording is
            switched on, a speech engine (local Whisper or OpenAI) that turns recordings into a
            transcript every agent reads.
          </div>
        </a>
        <a className="doc-card" href="/integrations/architecture-map">
          <div className="dc-cap">Integrations · Architecture</div>
          <div className="dc-title">Architecture map</div>
          <div className="dc-desc">
            Upload your own diagrams and docs; Landfall redacts and reads them into a map every
            investigation starts with, correctable by any admin.
          </div>
        </a>
        <a className="doc-card" href="/integrations/vendor-status-watch">
          <div className="dc-cap">Integrations · Telemetry</div>
          <div className="dc-title">Vendor Status Watch</div>
          <div className="dc-desc">
            Watch Cloudflare, Datadog, GitHub and Stripe's own published status and match a
            disruption against your Architecture Map.
          </div>
        </a>
        <a className="doc-card" href="/triggering/vendor-status-watch">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Vendor Status Watch opens a war room</div>
          <div className="dc-desc">
            Set a watch to auto-incident and Landfall's own poll opens the incident — no webhook
            payload to configure.
          </div>
        </a>
        <a className="doc-card" href="/reference/heartbeats">
          <div className="dc-cap">Reference · Dead-man's switch</div>
          <div className="dc-title">Heartbeats</div>
          <div className="dc-desc">
            Register a heartbeat for any scheduled job and ping it from the end of your job — the
            URL shape, the auth header, and what a silent heartbeat does.
          </div>
        </a>
        <a className="doc-card" href="/triggering/heartbeats">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">Heartbeats open a war room</div>
          <div className="dc-desc">
            A registered heartbeat that goes silent past its interval + grace deadline opens an
            incident on Landfall's own 5-minute sweep — no webhook payload to configure.
          </div>
        </a>
        <a className="doc-card" href="/reference/source-sdk">
          <div className="dc-cap">Reference · Source SDK</div>
          <div className="dc-title">Source SDK</div>
          <div className="dc-desc">
            Implement the Source Protocol in any language, run the reference server and the
            conformance suite, and connect your service by URL.
          </div>
        </a>
        <a className="doc-card" href="/triggering/mcp-server">
          <div className="dc-cap">Triggering integrations</div>
          <div className="dc-title">MCP servers (not applicable)</div>
          <div className="dc-desc">
            Why a connected MCP server is a read-only tool source that cannot open a war room, and
            where the provider behind it keeps its own trigger.
          </div>
        </a>
        <a className="doc-card" href="/architecture/integrations">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Integrations architecture</div>
          <div className="dc-desc">
            The one shared connector, agent-access, and incident-triggering model behind every
            integration.
          </div>
        </a>
        <a className="doc-card" href="/architecture/data-sources">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Data sources architecture</div>
          <div className="dc-desc">
            Kinds on every operation, the catalog every agent reads, raw payloads with source-owned
            shaping, the Source Protocol, and the marketplace.
          </div>
        </a>
        <a className="doc-card" href="/administration">
          <div className="dc-cap">Get started</div>
          <div className="dc-title">Organization and personal settings</div>
          <div className="dc-desc">
            Owners and admins manage the organization; every member manages their own profile,
            assistants and API keys; admins review and export the audit log.
          </div>
        </a>
        <a className="doc-card" href="/identity/okta">
          <div className="dc-cap">Get started · Identity</div>
          <div className="dc-title">Connect Okta</div>
          <div className="dc-desc">
            Register an OIDC app for sign-in and configure Okta's SCIM provisioning to automatically
            create, update and deactivate your team.
          </div>
        </a>
        <a className="doc-card" href="/identity/azure-ad">
          <div className="dc-cap">Get started · Identity</div>
          <div className="dc-title">Connect Azure AD / Entra ID</div>
          <div className="dc-desc">
            Register an app registration for sign-in, and configure an enterprise application's
            automatic SCIM provisioning.
          </div>
        </a>
        <a className="doc-card" href="/identity/google-workspace">
          <div className="dc-cap">Get started · Identity</div>
          <div className="dc-title">Connect Google Workspace</div>
          <div className="dc-desc">
            Register an OAuth client for sign-in, and reach Landfall's SCIM endpoint through a
            Workspace Marketplace SCIM bridge app.
          </div>
        </a>
        <a className="doc-card" href="/identity/generic-oidc">
          <div className="dc-cap">Get started · Identity</div>
          <div className="dc-title">Connect another provider</div>
          <div className="dc-desc">
            Standard OpenID Connect discovery for sign-in and SCIM 2.0 bearer-token provisioning,
            for any provider not named elsewhere.
          </div>
        </a>
        <a className="doc-card" href="/architecture/stakeholders">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Keeping stakeholders current</div>
          <div className="dc-desc">
            The Comms, Status and Postmortem tabs, and the manager connector, for the people who
            need to know without interrupting responders.
          </div>
        </a>
        <a className="doc-card" href="/architecture/shared-context">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Shared context</div>
          <div className="dc-desc">
            How findings and proposals are staged and admitted into a war room's shared context,
            who decides, who pulled it, and how an item is removed.
          </div>
        </a>
        <a className="doc-card" href="/architecture/investigator-terminal">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Your terminal and the CLI</div>
          <div className="dc-desc">
            How the landfall CLI, the room daemon, the lifecycle hooks and the status line keep
            your favorite harness current on an incident without interrupting you.
          </div>
        </a>
        <a className="doc-card" href="/architecture/org-memory">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Grandbo (the context lake) architecture</div>
          <div className="dc-desc">
            How Grandbo, the context lake, relates a new incident to past ones: hybrid lexical +
            vector retrieval fused with Reciprocal Rank Fusion.
          </div>
        </a>
        <a className="doc-card" href="/architecture/auto-mapping">
          <div className="dc-cap">Architecture</div>
          <div className="dc-title">Automatic architecture mapping</div>
          <div className="dc-desc">
            What a mapping pass reads from a connected AWS account and GitHub installation, what it
            infers, and how to review or correct the result.
          </div>
        </a>
        <a className="doc-card" href={CLI_REPO_URL} rel="noreferrer">
          <div className="dc-cap">Open source</div>
          <div className="dc-title">GitHub ↗</div>
          <div className="dc-desc">
            The CLI and its Homebrew tap are public: issues and contributions welcome.
          </div>
        </a>
      </div>
    </div>
  );
}
