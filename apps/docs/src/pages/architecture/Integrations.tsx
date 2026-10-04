import React from 'react';

export function IntegrationsArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>Integrations architecture</h1>
      <p className="lead">
        Every integration Landfall ships (AWS, Datadog, Coralogix, PagerDuty, GitHub, Sentry, Cortex XDR,
        Buzz, and whatever comes after) is built on one shared model, not a parallel one-off per provider.
        This page describes that model once; each integration's own setup guide links back here
        for the shared parts, using <strong>GitHub</strong> as the worked example throughout.
      </p>

      <h2 id="why-one-page">Why this is one page, not one per integration</h2>
      <p>
        A connected system the room's agents can't see, or that can't itself raise an incident,
        is a second-class integration: it undermines both premises the platform is built on, that
        every responder, every responder's favorite harness and Beacon, the room's AI agent, work
        from one shared, admitted context, and that any signal can start a war room. So every
        integration is held to the same four
        requirements: a documented setup guide with real screenshots, automatic agent access with
        no per-provider code, the ability to open an incident, and (this page) one current, shared
        description of how all of that actually works, updated as integrations are added rather
        than forked into a new document each time.
      </p>

      <h2 id="connector-framework">The connector framework</h2>
      <p>
        Every provider (a telemetry source, a cloud account, a comms/paging provider, a
        source-control provider) implements the same small contract:
      </p>
      <ul>
        <li>
          <strong>
            <span className="mono">IntegrationAdapter</span>
          </strong>
          : declares the provider's id, its config schema (which fields are secret, which
          aren't), and a <span className="mono">verify()</span> that checks a set of credentials
          actually authenticate before anything is saved. A credential that can't authenticate is
          refused, not silently stored as "configured."
        </li>
        <li>
          <strong>
            <span className="mono">ConfigStore</span>
          </strong>
          : the durable, per-tenant, RLS-protected record of what's connected. Non-secret fields
          (org login, installation id, account id) live in Postgres; secret values live in a
          separate secrets backend and are never returned to any client, ever.
        </li>
        <li>
          <strong>
            <span className="mono">SecretsBackend</span>
          </strong>
          : AWS Secrets Manager in every real environment (LocalStack locally/in CI). Most
          providers store a per-tenant secret here. GitHub is the one structural exception: see{' '}
          <a href="#one-platform-app">below</a>.
        </li>
      </ul>
      <p>
        Adding a provider means implementing this contract, not inventing a new connection model.
        GitHub's adapter is the same shape as AWS's or Datadog's; only what it stores and how it
        authenticates differ.
      </p>
      <p>
        {/* pluggable-core US4 (research R16): the source-factory registry replaced the two
            per-source chains (the resolver's arms and the proxy's constructor ladder). */}
        A telemetry source has one more piece beside its adapter: a <strong>source factory</strong>{' '}
        (<span className="mono">SourcePluginFactory</span>), shipped next to the source's read
        plugin. It declares the schema of the stored connection and the one step that turns that
        stored connection into a credentialed, read-only plugin. A registry of these factories,
        keyed by source, is the only thing the per-tenant credential resolver consults: there is
        no per-source branch anywhere in the resolution path, so a new source is one factory
        file registered once, and it becomes queryable everywhere the existing sources already
        are. Anything a factory needs from the running service (the AWS role assumption, the
        platform GitHub App) is handed to it, so the factories themselves hold no credential and
        no service code.
      </p>
      <p>
        {/* 627-aws-security-signals (FR-017): GuardDuty/Security Hub/WAFv2 documented as an
            additional read scope of the existing AWS connector, not a forked description. */}
        One integration can back more than one source: AWS's own connection is read by{' '}
        <strong>four</strong> source factories today — <span className="mono">cloudwatch</span>{' '}
        (metrics, logs, CloudTrail events), and, added without any new connection step,{' '}
        <span className="mono">guardduty</span>, <span className="mono">securityhub</span>, and{' '}
        <span className="mono">wafv2</span> (threat-detection findings, aggregated security
        findings, and WAF sampled/blocked requests, respectively). Each is its own factory and
        its own read plugin — the split every multi-service provider in this catalog already
        uses — sharing the one stored connection and its resolved credentials. See{' '}
        <a href="/integrations/aws">Connecting AWS</a> for the setup (unchanged) and each
        source's own read surface.
      </p>
      <p>
        {/* 641-cortex-xdr-integration (epic #641): documented alongside GuardDuty/Security Hub/
            Sentry, not forked into a parallel description. */}
        <strong>Cortex XDR</strong>, unlike AWS's shared connection above, has its own dedicated
        per-organization connection (API key + API key ID + tenant API base URL — a real
        static-credential model, not OAuth2) and its own <span className="mono">cortex-xdr</span>{' '}
        read plugin, the same one-connection-per-integration shape Sentry uses. Its three read
        operations (<span className="mono">listAlerts</span>, <span className="mono">listIncidents</span>,{' '}
        <span className="mono">getIncidentExtraData</span>) are declared <span className="mono">'changes'</span>-kind,
        matching GuardDuty/Security Hub/WAFv2's own reasoning: discrete, addressable
        alert/incident records with identity and mutable status, not a log stream. See{' '}
        <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a> for the setup.
      </p>

      <h3 id="remote-source-shape">The remote source: a service you host, connected by URL</h3>
      <p>
        {/* 20260906-204144-data-source-sdk (FR-014 item 4): the remote source and the source
            contract are recorded here, in the shared page, rather than forked into a parallel
            description. The full developer architecture is /architecture/data-sources. */}
        Every provider above is a package Landfall ships. The <strong>remote source</strong> is the
        same adapter contract with the vendor knowledge moved out of Landfall: one generic
        adapter (<span className="mono">remote-source</span>) whose config is a base URL, a
        transport (HTTP or gRPC) and a credential (a bearer token, or a client certificate and
        key for mutual TLS), pointed at a service you host that speaks the Landfall Source
        Protocol. Its <span className="mono">verify()</span> calls the service's health endpoint
        and then its capabilities listing, and stores what the service declared on the connection;
        every later health check refreshes it. Landfall never ships code for the system behind the
        service, and connecting a second service is a second connection of the same adapter, the
        way a second AWS account is. See <a href="/integrations/remote-source">Remote source</a>{' '}
        for the setup and the <a href="/reference/source-sdk">Source SDK</a> for the protocol.
      </p>

      <h2 id="agents">Agents: for what Landfall must not reach</h2>
      <p>
        {/* specs/20261003-020000-k8s-cluster-agent, specs/20261003-030000-mysql-signals: the two
            agent products are recorded here, in the shared page. */}
        Every integration above is Landfall calling a provider's API. Some systems should not be
        reachable from a SaaS at all: a cluster's API server, a database inside a private network.
        For those Landfall ships <strong>agents</strong>, separate products you install next to the
        system, each with its own integration, connection and token:
      </p>
      <ul>
        <li>
          <a href="/integrations/kubernetes">The Kubernetes agent</a> runs inside a cluster and reads
          it with a get-and-list-only role.
        </li>
        <li>
          <a href="/integrations/mysql">The MySQL agent</a> runs beside one or more databases
          (<span className="mono">docker run</span> or its own Helm chart) and reads them with a
          published read-only user whose password stays with you.
        </li>
      </ul>
      <p>
        Both speak one protocol, and the direction never reverses: the agent dials out. It registers
        what it can answer, heartbeats every 30 seconds (that is how a connection reads Connected,
        Degraded, Unreachable or Uninstalled, with each MySQL database's own state), and holds a long
        poll on a job queue Landfall keeps for that connection. When something in an incident reads the
        cluster or the database (Beacon, an agent in the room through{' '}
        <span className="mono">query_signals</span>, or a widget refreshing on the canvas), the read
        becomes a job on that queue. The agent runs it from its own closed list of read-only operations,
        caps and redacts the answer, and posts it back; Landfall hands the answer to whoever asked.
        Nothing is pushed unasked.
      </p>
      <p>
        Agent sources are <strong>involvement-gated</strong>: a cluster or a MySQL agent is listed in an
        incident's catalog, and readable, only while a person has added it to that incident. A read with
        no incident (a dashboard outside a room) is refused, and the relay that queues jobs refuses again,
        so no path reaches an agent around the rule. Each agent's token binds to the identity it first
        registers with (the cluster's <span className="mono">kube-system</span> UID, or an agent id the
        MySQL agent generates once and keeps), so a copied token is refused elsewhere.
      </p>
      <p>
        Both agents are OpenTelemetry Collector distributions built from upstream receivers (the
        Kubernetes cluster and objects receivers; the MySQL and SQL query receivers). Landfall's own code
        is a shared core (the protocol, the job runner, redaction, the bounded buffer) and, per agent, the
        module that answers reads.
      </p>

      <h2 id="comms-channels">The comms-channel tier: Slack, Microsoft Teams, Telegram, and Email</h2>
      <p>
        {/* Epic #197, notification channel breadth (2026-09-11): this whole tier previously went
            undescribed on this page — Slack/Teams/Telegram existed only as rows in the summary
            table below, with no explanation of the real-egress gate or how they relate to (and
            differ from) the IntegrationAdapter connector model above. */}
        A comms channel sits one layer below the connector framework above: it is a{' '}
        <span className="mono">CommsAdapter</span>, not an <span className="mono">IntegrationAdapter</span> —
        an outbound notification target for a stakeholder update, a milestone message, or an
        on-call page, never a read/query source the room's agents pull signal from. Slack,
        Microsoft Teams, and Telegram are all real, send-capable channels today, each backed by a
        genuine provider call (a Slack API post, a Teams incoming-webhook Adaptive Card, a
        Telegram Bot API message) gated by the same per-tenant switch: <strong>real egress</strong>{' '}
        (On-call → Real egress in the app), off by default for every tenant. With real egress off,
        every send simulates — nothing reaches a real workspace or inbox. <strong>Email</strong> is
        the fourth channel in this tier, and unlike the other three it needs no per-tenant
        credential or connection at all: it rides Landfall's own always-on outbound mail transport
        (the same one that sends invite and password-reset email), targeting a responder's already-
        known address directly. This has one consequence worth stating plainly: for a tenant that
        already has real egress turned on, enabling it was previously never sufficient by itself to
        send anything real (every other channel still needed its own configured credential) — email
        changes that. The moment a responder has a known email address, real egress alone is enough
        to send them a real page, with no separate opt-in beyond the existing switch. Every comms
        send, on every channel including email, still goes through the same single approval gate:
        a human approves a drafted message before anything is delivered — see{' '}
        <a href="/integrations/pagerduty">PagerDuty</a> for how that plays out specifically for
        on-call paging.
      </p>

      <h2 id="one-platform-app">GitHub's shape: one platform App, not a per-tenant secret</h2>
      <p>
        Most providers ask each tenant for their own API key or role, an independent secret per
        organization. A GitHub App works differently by GitHub's own design: Landfall registers{' '}
        <strong>one</strong> App at the platform level (an App id and a private key), and each
        organization <em>installs</em> that App, choosing which repositories it can see.
        Landfall's <span className="mono">ConfigStore</span> row for a GitHub connection holds only
        two non-secret, tenant-identifying fields, the org login and the installation id, never
        a credential. At call time, a platform-level component signs a JWT with the App's private
        key, exchanges it for a short-lived (about one hour) access token scoped to that one
        installation, and caches it in memory until shortly before it expires. No installation
        token is ever persisted; a process restart just means the next call re-mints one.
      </p>
      <p>
        This is why GitHub's setup guide has no "paste your API key here" step: see{' '}
        <a href="/integrations/github">Connecting GitHub</a>.
      </p>

      <h2 id="agent-access">Dynamic agent access: no per-provider agent code</h2>
      <p>
        Beacon doesn't have a hardcoded list of "sources it knows about." It reads
        one thing: <span className="mono">ctx.scope.capabilities</span>, built fresh for every
        investigation from the tenant's actually-configured connections. The moment a connection
        exists, GitHub or otherwise, three things happen automatically, with zero source-specific
        agent code:
      </p>
      <ol>
        <li>
          It's listed by the signals service's plugin catalog for that tenant, alongside every
          other connected source.
        </li>
        <li>
          It's folded into <span className="mono">ctx.scope.capabilities</span>, carrying its
          real operation descriptors, for GitHub that's search/read-file/list-commits/diff/
          blame/correlate-deploy, each with its own parameter shape.
        </li>
        <li>
          It's given a generic <span className="mono">{'{source}'}/query</span> scope-resource key
          by the same widening step every connected, non-canonical source goes through; GitHub
          gets no special case here at all.
        </li>
      </ol>
      <p>
        In plain terms: connecting GitHub doesn't require shipping a new agent tool or a new
        prompt. The agent's existing generic query mechanism just gains a new source to query,
        exactly the way it gained AWS, Datadog, or Coralogix: a genuinely new integration widens
        what the agent can reach without widening the agent's own code.
      </p>
      <p>
        Each capability entry can also carry a short, trusted <span className="mono">contextHint</span>{' '}
        (plain text, assembled server-side from the tenant's own connection config, never from
        alert or chat text) folded into the agent's opening framing alongside the operation list.
        GitHub is the first source to use this slot: it carries the organization's own
        service-to-repository mapping, so the agent starts an investigation already knowing which
        repository a service lives in instead of guessing from the service's name. Like every
        other field here, it only ever shapes the prompt's framing; it cannot widen{' '}
        <span className="mono">ctx.scope</span> itself, so a hostile or malformed hint can change
        what the agent is told, never what it's allowed to query.
      </p>

      <h3 id="kinds-and-catalog">Kinds: what every operation declares, and who reads the catalog</h3>
      <p>
        {/* 20260906-204144-data-source-sdk (FR-001, FR-016): a typed contract on top of the
            connector framework; the catalog is now read by joining agents too. */}
        The operation descriptors above carry one more field since the Data Source SDK: a{' '}
        <strong>kind</strong>, one of <span className="mono">metrics</span>,{' '}
        <span className="mono">logs</span>, <span className="mono">changes</span> or{' '}
        <span className="mono">chat</span>. A source that declares metrics or logs also provides
        that kind's canonical calls (list what exists, read over a window) and its own window
        declaration, so the investigator's discovery tools reach every connected source in that
        source's own vocabulary with no vendor names in the agent, and the dashboard engine admits
        whatever the catalog lists instead of a fixed provider list. The provider's raw payload
        still passes through verbatim; a source may offer an optional shape adapter for charts,
        and every consumer falls back to raw when it is absent.
      </p>
      <p>
        The same catalog is no longer Beacon's alone. An agent that joins the war room through
        Landfall Edge, the <span className="mono">landfall</span> CLI, or the hosted manager
        connector reads it with <span className="mono">get_signal_catalog</span> and queries it
        with <span className="mono">query_signals</span>, through the existing gated read routes
        under its own grant (see <a href="#investigator-access">below</a>), with every read
        audited under the agent as actor. Which sources appear at all is decided per organization
        by the marketplace: an uninstalled source has no wizard card, no trigger door and no
        catalog entry for that organization. The whole model, including the query round-trip, is
        on <a href="/architecture/data-sources">Data sources architecture</a>.
      </p>
      <p>
        {/* specs/20260914-090029-edge-desktop-parity (T102; FR-036): the desktop app is an
            integration surface too, and it follows the same rule as every connector above:
            reach the harness through its own door, write nothing it did not ask for. */}
        <a href="/edge">Landfall Edge</a> is the same idea pointed at the responder&apos;s own
        machine. It attaches to a coding harness at one of three levels (running the agent
        through Landfall&apos;s bundled ACP adapter, one journaled capture hook in the
        harness&apos;s own configuration, or the <span className="mono">landfall</span> CLI&apos;s
        tools unchanged), and for a third-party host such as Buzz Desktop it prepares an import
        file the owner imports once, never writing into the host&apos;s files or holding its
        identity. What it needs to run ships inside the app; the one thing it can install, the
        CLI, is a pinned, checksum-verified release, and everything it placed is removed by the
        same uninstaller the fleet path uses.
      </p>

      <h2 id="mcp-source">Any MCP server as a source</h2>
      <p>
        {/* pluggable-core US4 (research R16): the generic MCP source, the one integration on
            this page that is a protocol rather than a vendor. */}
        The dynamic-access model above has one consequence worth stating on its own: a source
        does not have to be a provider Landfall wrote a plugin for. The{' '}
        <a href="/integrations/mcp-server">MCP server</a> integration connects any server that
        speaks the Model Context Protocol over Streamable HTTP, and its factory builds the
        catalog entry from the server's own <span className="mono">tools/list</span>: one
        operation per tool, parameter hints from the tool's input schema, and the connection's
        label so two servers stay distinguishable. The filter is the protocol's own annotation:
        only tools the server marks <span className="mono">readOnlyHint: true</span> are offered,
        and an unannotated tool is treated as not read-only, which is the MCP specification's
        default rather than a Landfall guess. A call is <span className="mono">tools/call</span>{' '}
        with the result passed through verbatim as data; a transport or tool error degrades that
        one read, never the catalog. The credential is the bearer token the server requires, if
        any, sent on every request and stored like any other secret. Connecting Grafana's own
        MCP server, for instance, gives the agent its 53 read-only tools with no Grafana-specific
        code added to Landfall; Grafana's native connection above remains the narrower, typed
        path.
      </p>

      <h2 id="incident-triggering">The incident-triggering model</h2>
      <p>
        A source that can only be <em>queried</em> during an investigation is half an integration:
        the platform's other premise is that any signal can open the investigation in the first
        place. Every trigger source, GitHub included, goes through the same pipeline
        (<span className="mono">libs/triggers</span>):
      </p>
      <ol>
        <li>
          <strong>Signature verification first.</strong> A dedicated guard checks the delivery's
          signature before anything else runs; an unverified delivery never reaches parsing, let
          alone incident creation.
        </li>
        <li>
          <strong>Uniform rejection.</strong> A bad signature and a signature that's valid but
          names a tenant that isn't actually connected get the <em>identical</em> refusal from the
          outside. The distinct reason is recorded only in an internal audit trail, never in the
          response, so the endpoint can't be used to enumerate which organizations are connected.
        </li>
        <li>
          <strong>Normalize, then resolve entity/severity.</strong> The provider-specific payload
          becomes the same shared trigger shape every source produces, with severity derived from
          that provider's own native severity field where one exists.
        </li>
        <li>
          <strong>
            <span className="mono">externalRef</span> dedup.
          </strong>{' '}
          Before creating an incident, the delivery's own identifier (a GitHub delivery id and
          alert/run id, a PagerDuty incident id, …) is checked against existing incidents. A
          match means "already handled," accepted and ignored, never a second incident. This is
          the same mechanism PagerDuty and Opsgenie already use, not a new one built for GitHub.
        </li>
      </ol>
      <p>
        See <a href="/triggering/github">Triggering Integrations: GitHub</a> for the event types
        GitHub routes through this pipeline, and how the deploy-critical-workflow opt-in keeps a
        flaky CI run from opening a war room on its own.
      </p>
      <h3 id="open-attach-record">One room per alert: open, attach, record, ignore</h3>
      <p>
        A delivery that carries an alert identity (a Datadog <span className="mono">alert_id</span>,
        or the monitor title and tags when the webhook predates it; a CloudWatch alarm ARN; an
        Alertmanager group key; a PagerDuty or Opsgenie incident id) is decided one at a time per
        alert, against the rooms that are still open:
      </p>
      <ul>
        <li>
          <strong>Open</strong>: a trigger for an alert with no open room opens one, exactly as
          before.
        </li>
        <li>
          <strong>Attach</strong>: a trigger or re-notification for an alert whose room is open is
          recorded on that room as a repeat; nothing else changes.
        </li>
        <li>
          <strong>Record</strong>: a recovery (Datadog <span className="mono">Recovered</span>,
          CloudWatch <span className="mono">OK</span>) is written on the open room as a fact. The
          room stays open: a provider saying its alert stopped is not the same as the incident
          being over, and resolving is a person's decision, the same rule PagerDuty resolutions
          follow.
        </li>
        <li>
          <strong>Ignore</strong>: a recovery or no-data notification for an alert with no open
          room is accepted and does nothing; a redelivered notification is recognised by its
          provider event id and never recorded twice.
        </li>
      </ul>
      <p>
        Once a person resolves or archives a room, the next trigger for the same alert is a new
        situation and opens a new room.
      </p>
      <p>
        {/* 20260824-otel-collector: Opsgenie's own credential is a static per-organization shared
            secret header, not a signature — grouped with the signature-verified family below
            because both share the "own dedicated webhook route" shape (as opposed to the shared
            /triggers route the paragraph after this one describes), not because both compute a
            signature. Alertmanager joins Opsgenie specifically: it is the other source whose
            receiver can set a static header but cannot compute an HMAC. */}
        The steps above describe the family with its own dedicated webhook route and its own
        per-organization credential. PagerDuty, GitHub, and Cortex XDR (see{' '}
        <a href="/triggering/cortex-xdr">Triggering Integrations: Cortex XDR</a>) each verify a
        signature — Cortex XDR's own <span className="mono">X-XDR-HMAC-SHA256</span> header,
        checked against a per-organization secret the same way PagerDuty's per-tenant secret is,
        deliberately NOT the shared bearer-token surface below (its own incident objects carry a{' '}
        <span className="mono">tags</span> field that would otherwise collide with Datadog's own
        detector there). Opsgenie and
        Alertmanager (Prometheus's own alerting companion, see{' '}
        <a href="/triggering/prometheus">Triggering Integrations: Prometheus</a>) present a static
        per-organization shared-secret header instead, since neither's own webhook receiver can
        compute an HMAC. A second family, Datadog, Coralogix, CloudWatch, and Sentry, shares one
        route instead
        (<span className="mono">POST /triggers</span>), authenticated by a per-tenant bearer
        ingest token rather than a per-delivery signature, with the provider identified from the
        body's own shape. Steps 1-2 are the ingest token's uniform-401 refusal rather than a
        signature check; step 3 (normalize, then resolve) is identical; and step 4 is the
        open / attach / record / ignore decision below for Datadog and CloudWatch, which state an
        alert identity (Coralogix and Sentry do not yet, so a redelivery from those two still opens
        a second incident). See{' '}
        <a href="/integrations/datadog">Datadog</a>,{' '}
        <a href="/integrations/coralogix">Coralogix</a>,{' '}
        <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>, or{' '}
        <a href="/triggering/sentry">Triggering Integrations: Sentry</a> for that family's own
        setup.
      </p>
      <p>
        {/* 20260906-204144-data-source-sdk (FR-014a): the remote source joins the shared-route
            family with its own payload and its own connection-bound identity; no new route. */}
        A <a href="/integrations/remote-source">remote source</a> joins the shared-route family
        with its own payload rather than borrowing another provider's: a body carrying{' '}
        <span className="mono">landfallSource: "remote"</span> and the connection it belongs to,
        recognized last in the chain so nothing above changes. Its severity is read from the
        payload directly, its dedup key gives it the open / attach / record / ignore handling
        above, and the named connection must exist, be installed and be connected before an
        incident opens; otherwise the delivery is rejected and audited, never attributed to another
        source. See <a href="/triggering/remote-source">Triggering Integrations: Remote source</a>.
      </p>
      <p>
        {/* specs/20260825-vendor-status-watch (epic #2029): a THIRD kind of internal source,
            alongside manual and edge-investigation — not a person, but a background poller, so
            it has no webhook route and no auth mode at all, unlike every family above. */}
        <a href="/integrations/vendor-status-watch">Vendor Status Watch</a> is neither webhook
        family above — it is an internal source, joining <span className="mono">manual</span> and{' '}
        <span className="mono">edge-investigation</span> as a trigger origin with no inbound HTTP
        door at all, because there is no external caller to authenticate: Landfall's own poll
        reads a third party's public status feed, matches it against the organization's
        Architecture Map, and calls straight into the same open / attach / record / ignore core
        above with the matched advisory's own id as the attach identity and its last-updated
        timestamp folded into the replay identity. See{' '}
        <a href="/triggering/vendor-status-watch">Triggering Integrations: Vendor Status Watch</a>.
      </p>
      <p>
        {/* 20260821-160438-loki: no new code-level family here at all, Loki's own bundled ruler
            is a second CALLER into the already-existing Alertmanager route above, not a new
            route. Recorded here rather than adding a third family, per this page's own "update,
            don't fork" charter. 20260822-124217-grafana / 2026-08-23 operator directive: Loki and
            Grafana each now get their OWN dedicated triggering doc (not shared with Prometheus),
            even though the underlying delivery mechanism is the same Alertmanager route. */}
        <a href="/integrations/loki">Loki</a>'s own bundled ruler adds no new family here either.
        It is a second caller into the Alertmanager route already described above, using the same
        Prometheus-compatible alerting API. See{' '}
        <a href="/triggering/loki">Triggering Integrations: Loki</a> for its own setup and worked
        example.
      </p>
      <p>
        {/* 20260822-124217-grafana: same reasoning as Loki above, Grafana's own Unified Alerting
            "Alertmanager" contact point is a THIRD caller into the same route, not a new one.
            Despite the name, it pushes directly into Alertmanager's own ingestion API rather than
            calling a Landfall-controlled URL. */}
        <a href="/integrations/grafana">Grafana</a>'s own Unified Alerting adds no new family
        either. Its "Alertmanager" contact point pushes fired alerts directly into the same
        already-running Alertmanager's ingestion API, the identical entry point Prometheus and
        Loki's ruler already use. This is also the mechanism behind Grafana's read side: a
        connected Grafana lets Beacon query through it to any datasource Grafana
        itself has configured, not only Prometheus or Loki. See{' '}
        <a href="/triggering/grafana">Triggering Integrations: Grafana</a> for its own setup and
        worked example.
      </p>

      <p>
        {/* pluggable-core US4: item 3 of the integration requirement, recorded as not
            applicable with the reason rather than as an open gap. */}
        One connected source belongs to no trigger family at all, by design rather than by
        omission: an <a href="/integrations/mcp-server">MCP server</a> answers tool calls and
        never initiates a delivery, and Landfall only calls the tools it marks read-only, so
        there is no event it could send that the pipeline above would receive. The provider
        behind such a server keeps its own trigger (Grafana's alerting, Sentry's issue alerts).
        See <a href="/triggering/mcp-server">Triggering Integrations: MCP servers</a>.
      </p>

      <h2 id="inbound-decisions">Inbound is a separate, narrower door than triggering</h2>
      <p>
        {/* Landfall Edge US8 (T205/FR-058): the shared architecture page is UPDATED to describe
            the inbound chat path, rather than a parallel description being forked onto the Slack
            page. This is the one place the difference between "a signal opens an incident" and "a
            person acts on an already-open incident from outside the app" is stated. */}
        Everything above describes a signal <em>opening</em> an incident. A connected chat
        workspace can also do something narrower and quite different: let a person who is already
        in the loop <em>act</em> on an incident that is already open, without leaving the tool they
        are watching. Today that means one action — voting on an open decision from Slack (see{' '}
        <a href="/integrations/slack">Slack</a>) — and it deliberately does not extend the
        incident-triggering model above: Slack cannot open a war room, and it is not a trigger
        source.
      </p>
      <p>
        It reuses the trigger family's trust boundary wholesale rather than inventing one. The route
        is public and unauthenticated by URL; a dedicated guard verifies the delivery's signature
        against a per-organization secret before anything else runs; every refusal is the same
        reason-free rejection, so the endpoint cannot be used to enumerate which organizations have
        connected anything; and the distinct reason is recorded only in an internal audit trail. Two
        things differ, and both follow from what is behind the door being a decision rather than an
        alert:
      </p>
      <ol>
        <li>
          <strong>A replay window is part of the signature check.</strong> The signature covers a
          timestamp as well as the body, and a delivery more than five minutes old is refused. A
          captured alert replayed later is a duplicate; a captured <em>vote</em> replayed later is a
          person's position re-cast at a moment they did not choose, on a decision whose standing has
          since moved.
        </li>
        <li>
          <strong>The click must resolve to a real Landfall person, or nothing happens.</strong> The
          chat account is resolved to the same identity a vote cast inside the app would carry. If it
          cannot be — no matching account, no membership in that organization — the vote is refused,
          and the refusal is recorded on the incident's own timeline rather than disappearing. It is
          never recorded under an invented, chat-scoped identity: that would let one person count
          twice under two names, and the resulting failure would look like agreement rather than like
          a bug.
        </li>
      </ol>
      <p>
        In the other direction, entries posted <em>into</em> a chat workspace go through the same
        human-approval gate as every other outbound message Landfall sends. Posting each entry
        without a per-message click is authorized by a standing approval bound to a content hash of
        the exact bridge configuration a human approved — so re-pointing the channel, or turning
        voting on, invalidates it immediately and entries go back to waiting for a person. Nothing
        reaches a customer's workspace on nobody's authority.
      </p>

      <h2 id="read-only">Read-only is enforced at the credential, not by convention</h2>
      <p>
        For every integration on this platform, "the agent only reads" is not a prompt instruction,
        it's a property of the credential itself. GitHub's App has no write scope at all in its
        registration; there is no code path capable of issuing a write call, because the token
        GitHub issues literally cannot perform one. The same bar applies across every provider:
        the credential can't write, so there's nothing relying on application-layer discipline
        alone to keep it that way.
      </p>

      <p>
        {/* 195-paging-sync: PagerDuty and Opsgenie are the one deliberate exception to the
            paragraph above, and it is scoped narrowly and explicitly rather than left implicit. */}
        <strong>PagerDuty and Opsgenie are the one deliberate exception</strong> — and only for a
        human, never for the investigator agent (which still only reads either, unchanged, per{' '}
        <a href="#agent-access">dynamic agent access</a> above). An org admin can separately opt a
        connection into <em>writes</em>: a room member can acknowledge or resolve/close the linked
        incident/alert, and Landfall posts a room-link note back into it. Every such write rides
        the same <span className="mono">draft → approve → send</span> gate a Slack/Teams/Buzz
        message already goes through — a human approves the specific action before it leaves
        Landfall, there is no standing/automatic-approval path available for it at all, and the
        write is limited to the paging tool's own bookkeeping (never the customer's monitored
        infrastructure — Landfall's suggest-only remediation posture is unchanged). See the{' '}
        <a href="/integrations/pagerduty#enabling-writes">PagerDuty</a> and{' '}
        <a href="/integrations/opsgenie#enabling-writes">Opsgenie</a> setup guides for the toggle.
      </p>

      <h2 id="investigator-access">Who can actually reach a connection during an incident</h2>
      <p>
        {/* 20260823-105523: FR-013. Everything above this section describes how an org connects a
            provider; this describes who, once connected, is actually allowed to query it — a
            separate axis the earlier sections didn't cover. */}
        Everything above describes how an organization <em>connects</em> a provider. Separately,
        every read the investigator agent (or a human, through the app) makes against a connected
        provider passes through one proxy: the caller never receives the underlying credential,
        only the result. That was already true for a signed-in member using the app directly. It
        is now equally true for an <strong>Edge Bridge</strong> investigator, a human's own local
        coding agent joined to a specific war room (see{' '}
        <a href="/claude-code">Using Claude Code</a>) — closing a real gap: an edge-session token
        used to carry enough implicit trust to reach a connected
        provider's data without Landfall separately checking that the specific investigator behind
        it was still an authorized participant in that specific war room.
      </p>
      <p>
        The fix is a <span className="mono">SignalsProxyGrant</span>: minted the moment an
        investigator (not a guest — see below) joins a war room, checked fresh on every proxied
        call, and revoked the moment they leave or the incident resolves. Two properties fall out
        of that shape directly:
      </p>
      <ul>
        <li>
          <strong>Scoped to the war room, not the organization.</strong> Joining one incident's
          room grants proxied read access to that incident's context only, for exactly as long as
          the investigator is present in it — narrower and shorter-lived than the organization
          membership a signed-in member already has.
        </li>
        <li>
          <strong>A guest gets the room, not the data.</strong> A war room can admit an
          unauthenticated guest (a named, view-and-contribute participant with no organization
          membership at all) so people outside the org can help investigate. A guest's session
          never gets a <span className="mono">SignalsProxyGrant</span> — they can see and
          contribute to the room's own conversation and timeline, but cannot pull fresh data from
          a connected provider through it.
        </li>
      </ul>
      <p>
        Every proxied call, allowed or denied, is attributed to both the human who authorized it
        and the specific agent instance that placed it, appended to the same audit trail every
        other security-relevant action in the platform already uses — not a parallel log. A denied
        call also appears as a visible event on the war room's own timeline, so "why didn't that
        query return anything" is answerable without leaving the conversation to go read an audit
        log.
      </p>

      <h2 id="summary">In one sentence, per integration</h2>
      <p>
        {/* Feature 20260818 (US4, FR-015): this table used to imply every listed integration gets
            automatic agent access, per this page's own "the moment a connection exists" claim
            above — not true even for PagerDuty here. The Agent-readable column makes that honest
            for every row, not only the six added below. */}
        "Agent-readable" means Beacon can query this source today, through the
        dynamic discovery mechanism described above; not every configurable integration is wired
        into it yet.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Integration</th>
              <th>Credential shape</th>
              <th>Agent-readable?</th>
              <th>Can trigger?</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>AWS</td>
              <td>
                Per-tenant IAM role (recommended — a guided wizard generates a high-entropy
                external id, the trust policy, and a least-privilege permission policy scoped to
                Landfall's actual CloudWatch usage, so no broad AWS-managed policy is required) or
                static keys
              </td>
              <td>Yes: CloudWatch, GuardDuty, Security Hub, WAF</td>
              <td>
                Yes for CloudWatch (alarm → SNS → webhook); GuardDuty/Security Hub/WAF have no
                trigger path yet — they're read-only findings today, not pushed alerts
              </td>
            </tr>
            <tr>
              <td>Azure</td>
              <td>Per-tenant app registration (tenant/client id + secret)</td>
              <td>Yes: Azure Monitor metrics + Log Analytics logs (epic #275)</td>
              <td>
                No — Azure Monitor Action Groups could feed a webhook trigger, but that's
                separate, not-yet-built provider-integration work (tracked as a follow-up)
              </td>
            </tr>
            <tr>
              <td>Google Cloud</td>
              <td>Per-tenant service-account key</td>
              <td>Yes: Cloud Monitoring metrics + Cloud Logging entries (epic #275)</td>
              <td>
                No — Cloud Monitoring notification channels could feed a webhook trigger, but
                that's separate, not-yet-built provider-integration work (tracked as a follow-up)
              </td>
            </tr>
            <tr>
              <td>Datadog</td>
              <td>Per-tenant API + application key</td>
              <td>Yes</td>
              <td>Yes: monitor alert webhook</td>
            </tr>
            <tr>
              <td>Coralogix</td>
              <td>Per-tenant API key</td>
              <td>Yes</td>
              <td>Yes: alert webhook</td>
            </tr>
            <tr>
              <td>PagerDuty</td>
              <td>Per-tenant read-only API key + webhook</td>
              <td>No</td>
              <td>Yes: incident.triggered/escalated/resolved</td>
            </tr>
            <tr>
              <td>Opsgenie</td>
              <td>Per-tenant API key + webhook shared secret</td>
              <td>No</td>
              <td>Yes: POST /triggers/opsgenie (Create/Acknowledge/Close)</td>
            </tr>
            <tr>
              <td>Slack</td>
              <td>Per-tenant bot OAuth token</td>
              <td>No: outbound notification channel only</td>
              <td>No</td>
            </tr>
            <tr>
              <td>Microsoft Teams</td>
              <td>Per-tenant incoming webhook URL</td>
              <td>No: outbound notification channel only</td>
              <td>No</td>
            </tr>
            <tr>
              <td>Telegram</td>
              <td>Per-tenant bot token</td>
              <td>No: outbound notification channel only</td>
              <td>No</td>
            </tr>
            <tr>
              <td>Email</td>
              <td>
                None — no per-tenant credential or connection; rides Landfall's own always-on
                outbound mail transport, gated only by the tenant's existing real-egress switch
              </td>
              <td>No: outbound notification channel only</td>
              <td>No</td>
            </tr>
            <tr>
              <td>GitHub</td>
              <td>One platform App; per-tenant installation id only</td>
              <td>Yes</td>
              <td>Yes: security alerts + deploy-critical workflow failures</td>
            </tr>
            <tr>
              <td>Sentry</td>
              <td>Per-tenant auth token (org + optional project slug)</td>
              <td>Yes</td>
              <td>Yes: issue-alert webhook</td>
            </tr>
            <tr>
              <td>Cortex XDR</td>
              <td>Per-tenant API key + API key ID (Standard type only) + tenant API base URL</td>
              <td>Yes: alerts + incidents + incident extra data</td>
              <td>Yes: signed incident-notification webhook (own hmac-sha256 route)</td>
            </tr>
            <tr>
              <td>Prometheus</td>
              <td>Per-tenant base URL + optional bearer/basic auth</td>
              <td>Yes</td>
              <td>Yes: alerting rule fires, delivered through Alertmanager (see below)</td>
            </tr>
            <tr>
              <td>Alertmanager</td>
              <td>Per-organization shared-secret webhook header (own dedicated route, Opsgenie's model)</td>
              <td>No; reads go through the Prometheus connection above, not this route</td>
              <td>Yes: firing/resolved notifications, deduplicated by groupKey</td>
            </tr>
            <tr>
              <td>Loki</td>
              <td>Per-tenant base URL + optional tenant id (X-Scope-OrgID) + optional bearer/basic auth</td>
              <td>Yes</td>
              <td>Yes: its own ruler notifies through the Alertmanager route above, not a new one</td>
            </tr>
            <tr>
              <td>Grafana</td>
              <td>Per-tenant base URL + service account token (Viewer role)</td>
              <td>Yes; reaches any datasource Grafana itself has configured, not just Prometheus/Loki</td>
              <td>Yes: its own Unified Alerting notifies through the Alertmanager route above, not a new one</td>
            </tr>
            <tr>
              <td>Buzz</td>
              <td>Server-generated Nostr identity (public key shown, private key kept) + per-organization secret header for the trigger route</td>
              <td>Yes: channel messages and threads through the same signal catalog</td>
              <td>Yes: a Buzz workflow's call_webhook, deduplicated per message id</td>
            </tr>
            <tr>
              <td>Remote source</td>
              <td>Per-connection base URL + transport + bearer token or mTLS client certificate; capabilities stored on the connection</td>
              <td>Yes: the service's own operations, with kinds, through the same signal catalog</td>
              <td>Yes: the Source Protocol trigger payload on POST /triggers, attributed to the connection, deduplicated by its own key</td>
            </tr>
            <tr>
              <td>MCP server (any)</td>
              <td>Per-tenant endpoint URL + optional bearer token + label; several may be connected</td>
              <td>Yes: the server's tools annotated readOnlyHint, through the same signal catalog</td>
              <td>Not applicable: a read-only tool source has no outbound signal (see above)</td>
            </tr>
                      <tr>
              <td>Kubernetes (agent)</td>
              <td>A per-cluster agent token; the agent dials out, Landfall holds no cluster credential</td>
              <td>Yes, only for incidents the cluster is added to</td>
              <td>No, not yet</td>
            </tr>
            <tr>
              <td>MySQL (agent)</td>
              <td>A per-agent token; the database password stays in your network</td>
              <td>Yes, only for incidents the databases are added to</td>
              <td>No, not yet</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
