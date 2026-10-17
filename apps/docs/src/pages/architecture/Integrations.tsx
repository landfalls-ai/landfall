import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function IntegrationsArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>Integrations architecture</h1>
        <p className="lead">
          Every integration Landfall ships (AWS, Datadog, Coralogix, PagerDuty, GitHub, Sentry,
          Cortex XDR, Buzz, the Kubernetes and MySQL agents, and whatever comes after) is built on
          one shared model, not a parallel one-off per provider. This page describes that model
          once; each integration&apos;s own setup guide links back here for the shared parts, using{' '}
          <strong>GitHub</strong> as the worked example throughout.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Connect</div>
              <div className="fn">an admin adds a connection</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Adapter verify</div>
              <div className="fn">refused unless it authenticates</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">ConfigStore + SecretsBackend</div>
              <div className="fn">non-secrets in Postgres, secrets apart</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Source factory registry</div>
              <div className="fn">one factory per source</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Read</div>
              <div className="fn">during an incident</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Signal catalog</div>
              <div className="fn">get_signal_catalog</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Credential proxy</div>
              <div className="fn">query_signals under a SignalsProxyGrant</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Provider</div>
              <div className="fn">read-only credential</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Trigger</div>
              <div className="fn">a provider&apos;s own signal</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Guard</div>
              <div className="fn">verify first, uniform rejection</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Normalize</div>
              <div className="fn">one shared trigger shape</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Decide per alert</div>
              <div className="fn">open, attach, record, ignore</div>
            </div>
          </div>
          <figcaption>
            Three planes every integration uses. Two branches sit beside them: comms channels only
            send, behind a person&apos;s approval, and agents dial out from inside your network.
          </figcaption>
        </figure>
        <p>
          An admin connects a provider once. Its adapter checks the credential before anything is
          stored, and a source factory turns the stored connection into a read-only plugin. During
          an incident, Beacon and every joined agent find that source in one catalog and query it
          through a proxy that never hands them the credential. The same provider can open the
          incident in the first place through one trigger pipeline, which verifies the delivery,
          normalizes it, and decides per alert whether to open a room, attach to one, record a
          fact or ignore it.
        </p>

        <h2 id="coverage">Every integration, and where it is documented</h2>
        <p>
          One row per integration with a page on this site: where to set it up, what agents can
          read from it, and how it opens an incident.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Integration</th>
                <th>Set up</th>
                <th>What agents read</th>
                <th>Opens an incident</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>AWS</td>
                <td>
                  <a href="/integrations/aws">AWS</a>
                </td>
                <td>
                  CloudWatch metrics, logs and CloudTrail events; GuardDuty, Security Hub and WAF
                  when the role allows them
                </td>
                <td>
                  CloudWatch alarms: <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>
                </td>
              </tr>
              <tr>
                <td>Azure</td>
                <td>
                  <a href="/integrations/azure">Azure</a>
                </td>
                <td>Azure Monitor metrics and Log Analytics logs</td>
                <td>Not built yet</td>
              </tr>
              <tr>
                <td>Google Cloud</td>
                <td>
                  <a href="/integrations/gcp">Google Cloud</a>
                </td>
                <td>Cloud Monitoring metrics and Cloud Logging entries</td>
                <td>Not built yet</td>
              </tr>
              <tr>
                <td>Datadog</td>
                <td>
                  <a href="/integrations/datadog">Datadog</a>
                </td>
                <td>Metrics and logs</td>
                <td>
                  <a href="/integrations/datadog#trigger">Monitor webhook</a>
                </td>
              </tr>
              <tr>
                <td>Coralogix</td>
                <td>
                  <a href="/integrations/coralogix">Coralogix</a>
                </td>
                <td>Logs</td>
                <td>
                  <a href="/integrations/coralogix#trigger">Alert webhook</a>
                </td>
              </tr>
              <tr>
                <td>Sentry</td>
                <td>
                  <a href="/integrations/sentry">Sentry</a>
                </td>
                <td>Issues and their events</td>
                <td>
                  <a href="/triggering/sentry">Sentry opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Cortex XDR</td>
                <td>
                  <a href="/integrations/cortex-xdr">Cortex XDR</a>
                </td>
                <td>Alerts, incidents and incident extra data</td>
                <td>
                  <a href="/triggering/cortex-xdr">Cortex XDR opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Prometheus</td>
                <td>
                  <a href="/integrations/prometheus">Prometheus</a>
                </td>
                <td>Metrics</td>
                <td>
                  <a href="/triggering/prometheus">Prometheus opens a war room</a>, through{' '}
                  <a href="/triggering/alertmanager">the shared Alertmanager webhook</a>
                </td>
              </tr>
              <tr>
                <td>Loki</td>
                <td>
                  <a href="/integrations/loki">Loki</a>
                </td>
                <td>Logs</td>
                <td>
                  <a href="/triggering/loki">Loki opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Grafana</td>
                <td>
                  <a href="/integrations/grafana">Grafana</a>
                </td>
                <td>Any datasource Grafana itself has configured</td>
                <td>
                  <a href="/triggering/grafana">Grafana opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>GitHub</td>
                <td>
                  <a href="/integrations/github">GitHub</a>
                </td>
                <td>Code search, files, commits, pull requests, diffs, blame, deploy correlation</td>
                <td>
                  <a href="/triggering/github">GitHub opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Kubernetes</td>
                <td>
                  <a href="/integrations/kubernetes">Kubernetes</a>
                </td>
                <td>The cluster, only for incidents it is added to</td>
                <td>Not yet</td>
              </tr>
              <tr>
                <td>MySQL</td>
                <td>
                  <a href="/integrations/mysql">MySQL</a>
                </td>
                <td>The databases, only for incidents they are added to</td>
                <td>Not yet</td>
              </tr>
              <tr>
                <td>Remote source</td>
                <td>
                  <a href="/integrations/remote-source">Remote source</a>
                </td>
                <td>The service&apos;s own operations, with kinds</td>
                <td>
                  <a href="/triggering/remote-source">A remote source opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>MCP server</td>
                <td>
                  <a href="/integrations/mcp-server">MCP server</a>
                </td>
                <td>The server&apos;s tools that it marks read-only</td>
                <td>
                  Not applicable: <a href="/triggering/mcp-server">MCP servers</a>
                </td>
              </tr>
              <tr>
                <td>Vendor Status Watch</td>
                <td>
                  <a href="/integrations/vendor-status-watch">Vendor Status Watch</a>
                </td>
                <td>Watched providers and their open advisories</td>
                <td>
                  <a href="/triggering/vendor-status-watch">Vendor Status Watch opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Heartbeats</td>
                <td>
                  <a href="/reference/heartbeats">Heartbeats</a>
                </td>
                <td>Not a read source</td>
                <td>
                  <a href="/triggering/heartbeats">Heartbeats open a war room</a>
                </td>
              </tr>
              <tr>
                <td>PagerDuty</td>
                <td>
                  <a href="/integrations/pagerduty">PagerDuty</a>
                </td>
                <td>Not readable by agents</td>
                <td>
                  <a href="/integrations/pagerduty#trigger">Webhooks v3</a>
                </td>
              </tr>
              <tr>
                <td>Opsgenie</td>
                <td>
                  <a href="/integrations/opsgenie">Opsgenie</a>
                </td>
                <td>Not readable by agents</td>
                <td>
                  <a href="/integrations/opsgenie#trigger">Alert action webhook</a>
                </td>
              </tr>
              <tr>
                <td>Native on-call (Landfall)</td>
                <td>
                  <a href="/integrations/native-oncall">Native on-call</a>
                </td>
                <td>Not readable by agents</td>
                <td>
                  Not applicable: it answers who is on call and who is paged next for an incident
                  opened another way
                </td>
              </tr>
              <tr>
                <td>Jira (ticketing)</td>
                <td>
                  <a href="/integrations/jira">Jira</a>
                </td>
                <td>Not readable by agents</td>
                <td>
                  Not applicable: follow-ups go out to Jira, and ticket status comes back; nothing
                  opens an incident
                </td>
              </tr>
              <tr>
                <td>Buzz</td>
                <td>
                  <a href="/integrations/buzz">Buzz</a>
                </td>
                <td>Channel messages and threads</td>
                <td>
                  <a href="/triggering/buzz">Buzz opens a war room</a>
                </td>
              </tr>
              <tr>
                <td>Slack</td>
                <td>
                  <a href="/integrations/slack">Slack</a>
                </td>
                <td>Not a read source: outbound, plus votes on open decisions</td>
                <td>Not applicable: a chat channel</td>
              </tr>
              <tr>
                <td>Microsoft Teams</td>
                <td>
                  <a href="/integrations/teams">Microsoft Teams</a>
                </td>
                <td>Not a read source: outbound only</td>
                <td>Not applicable: a chat channel</td>
              </tr>
              <tr>
                <td>Telegram</td>
                <td>
                  <a href="/integrations/telegram">Telegram</a>
                </td>
                <td>Not a read source: outbound only</td>
                <td>Not applicable: a chat channel</td>
              </tr>
              <tr>
                <td>Email</td>
                <td>No setup: Landfall&apos;s own mail</td>
                <td>Not a read source: outbound only</td>
                <td>Not applicable</td>
              </tr>
              <tr>
                <td>Voice room</td>
                <td>
                  <a href="/integrations/voice">Voice room</a>
                </td>
                <td>Its transcript, written to the timeline when recording is on</td>
                <td>Not applicable</td>
              </tr>
              <tr>
                <td>Manager connector</td>
                <td>
                  <a href="/integrations/manager-connector">Manager connector</a>
                </td>
                <td>It is a read surface itself, for assistants</td>
                <td>Not applicable</td>
              </tr>
              <tr>
                <td>Architecture map</td>
                <td>
                  <a href="/integrations/architecture-map">Architecture map</a>
                </td>
                <td>Elements, through query_org_memory and pinned components</td>
                <td>Not applicable: a document is not a live signal</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="connector-framework">The connector framework</h2>
        <p>
          Every provider (a telemetry source, a cloud account, a comms or paging provider, a
          source-control provider) implements the same small contract:
        </p>
        <ul>
          <li>
            <strong>
              <span className="mono">IntegrationAdapter</span>
            </strong>
            : declares the provider&apos;s id, its config schema (which fields are secret, which
            aren&apos;t), and a <span className="mono">verify()</span> that checks a set of
            credentials actually authenticate before anything is saved. A credential that
            can&apos;t authenticate is refused, not silently stored as &ldquo;configured.&rdquo;
          </li>
          <li>
            <strong>
              <span className="mono">ConfigStore</span>
            </strong>
            : the durable, per-tenant, RLS-protected record of what&apos;s connected. Non-secret
            fields (org login, installation id, account id) live in Postgres; secret values live
            in a separate secrets backend and are never returned to any client, ever.
          </li>
          <li>
            <strong>
              <span className="mono">SecretsBackend</span>
            </strong>
            : AWS Secrets Manager in every real environment (LocalStack locally and in CI). Most
            providers store a per-tenant secret here. GitHub is the one structural exception: see{' '}
            <a href="#one-platform-app">below</a>.
          </li>
        </ul>
        <p>
          Adding a provider means implementing this contract, not inventing a new connection
          model. GitHub&apos;s adapter is the same shape as AWS&apos;s or Datadog&apos;s; only what
          it stores and how it authenticates differ.
        </p>
        <p>
          {/* pluggable-core US4 (research R16): the source-factory registry replaced the two
              per-source chains (the resolver's arms and the proxy's constructor ladder). */}
          A telemetry source has one more piece beside its adapter: a{' '}
          <strong>source factory</strong> (<span className="mono">SourcePluginFactory</span>),
          shipped next to the source&apos;s read plugin. It declares the schema of the stored
          connection and the one step that turns that stored connection into a credentialed,
          read-only plugin. A registry of these factories, keyed by source, is the only thing the
          per-tenant credential resolver consults: there is no per-source branch anywhere in the
          resolution path, so a new source is one factory file registered once, and it becomes
          queryable everywhere the existing sources already are. Anything a factory needs from the
          running service (the AWS role assumption, the platform GitHub App) is handed to it, so
          the factories themselves hold no credential and no service code.
        </p>
        <p>
          {/* 627-aws-security-signals (FR-017): GuardDuty/Security Hub/WAFv2 documented as an
              additional read scope of the existing AWS connector, not a forked description. */}
          One integration can back more than one source. AWS&apos;s own connection is read by
          four source factories today: <span className="mono">cloudwatch</span> (metrics, logs,
          CloudTrail events) and, with no new connection step,{' '}
          <span className="mono">guardduty</span>, <span className="mono">securityhub</span> and{' '}
          <span className="mono">wafv2</span> (threat-detection findings, aggregated security
          findings, and WAF sampled and blocked requests). Each is its own factory and read plugin,
          the split every multi-service provider here uses, and they share the one stored
          connection and its credentials. The policy the AWS wizard generates grants CloudWatch
          metric and log reads, the ECS and load-balancer reads the architecture map uses, and,
          if you tick them, CloudTrail lookups; it grants nothing for GuardDuty, Security Hub or
          WAF, so those three answer once you add their read permissions to the role yourself.
          See{' '}
          <a href="/integrations/aws">Connecting AWS</a> for the setup and each source&apos;s read
          surface.
        </p>
        <p>
          {/* 641-cortex-xdr-integration (epic #641): documented alongside GuardDuty/Security Hub/
              Sentry, not forked into a parallel description. */}
          <strong>Cortex XDR</strong>, unlike AWS&apos;s shared connection above, has its own
          dedicated per-organization connection (API key, API key ID and tenant API base URL: a
          static-credential model, not OAuth2) and its own{' '}
          <span className="mono">cortex-xdr</span> read plugin, the same
          one-connection-per-integration shape Sentry uses. Its three read operations (
          <span className="mono">listAlerts</span>, <span className="mono">listIncidents</span>,{' '}
          <span className="mono">getIncidentExtraData</span>) are declared{' '}
          <span className="mono">changes</span>-kind, matching GuardDuty, Security Hub and
          WAFv2&apos;s own reasoning: discrete, addressable alert and incident records with
          identity and mutable status, not a log stream. See{' '}
          <a href="/integrations/cortex-xdr">Connecting Cortex XDR</a> for the setup.
        </p>

        <h3 id="remote-source-shape">The remote source: a service you host, connected by URL</h3>
        <p>
          {/* 20260906-204144-data-source-sdk (FR-014 item 4): the remote source and the source
              contract are recorded here, in the shared page, rather than forked into a parallel
              description. The full developer architecture is /architecture/data-sources. */}
          Every provider above is a package Landfall ships. The <strong>remote source</strong> is
          the same adapter contract with the vendor knowledge moved out of Landfall: one generic
          adapter (<span className="mono">remote-source</span>) whose config is a base URL, a
          transport (HTTP or gRPC) and a credential (a bearer token, or a client certificate and
          key for mutual TLS), pointed at a service you host that speaks the Landfall Source
          Protocol. Its <span className="mono">verify()</span> calls the service&apos;s health
          endpoint and then its capabilities listing, and stores what the service declared on the
          connection; every later health check refreshes it. Landfall never ships code for the
          system behind the service, and connecting a second service is a second connection of the
          same adapter, the way a second AWS account is. See{' '}
          <a href="/integrations/remote-source">Remote source</a> for the setup and the{' '}
          <a href="/reference/source-sdk">Source SDK</a> for the protocol.
        </p>

        <h2 id="agents">Agents: for systems Landfall must not reach</h2>
        <p>
          {/* specs/20261003-020000-k8s-cluster-agent, specs/20261003-030000-mysql-signals: the two
              agent products are recorded here, in the shared page. */}
          Every integration above is Landfall calling a provider&apos;s API. Some systems should
          not be reachable from a SaaS at all: a cluster&apos;s API server, a database inside a
          private network. For those Landfall ships <strong>agents</strong>, separate products you
          install next to the system, each with its own integration, connection and token:
        </p>
        <ul>
          <li>
            <a href="/integrations/kubernetes">The Kubernetes agent</a> runs inside a cluster and
            reads it with a get-and-list-only role.
          </li>
          <li>
            <a href="/integrations/mysql">The MySQL agent</a> runs beside one or more databases (
            <span className="mono">docker run</span> or its own Helm chart) and reads them with a
            published read-only user whose password stays with you.
          </li>
        </ul>
        <p>
          Both speak one protocol, and the direction never reverses: the agent dials out. It
          registers what it can answer, heartbeats every 30 seconds (that is how a connection reads
          Connected, Degraded, Unreachable or Uninstalled, with each MySQL database&apos;s own
          state), and holds a long poll on a job queue Landfall keeps for that connection. When
          something in an incident reads the cluster or the database (Beacon, an agent in the room
          through <span className="mono">query_signals</span>, or a widget refreshing on the
          canvas), the read becomes a job on that queue. The agent runs it from its own closed list
          of read-only operations, caps and redacts the answer, and posts it back; Landfall hands
          the answer to whoever asked. Nothing is pushed unasked.
        </p>
        <p>
          Agent sources are <strong>involvement-gated</strong>: a cluster or a MySQL agent is
          listed in an incident&apos;s catalog, and readable, only while a person has added it to
          that incident. A read with no incident (a dashboard outside a room) is refused, and the
          relay that queues jobs refuses again, so no path reaches an agent around the rule. Each
          agent&apos;s token binds to the identity it first registers with (the cluster&apos;s{' '}
          <span className="mono">kube-system</span> UID, or an agent id the MySQL agent generates
          once and keeps), so a copied token is refused elsewhere.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">War room · chat</div>
            </div>
            <img
              src="/images/mysql/room-card.png"
              alt="Part of a war room chat. local-harness declared the incident checkout 500s: Unknown column in orders at SEV2, 10:53 PM. Then two rows from local-harness: MySQL orders prod is part of this investigation, with the note that agents in this room can read its databases for this incident only, through a fixed list of read-only queries, never a table row; and Cluster orbstack is part of this investigation, with a similar note. Each row has a Remove from investigation button."
              loading="lazy"
            />
          </div>
          <figcaption>
            A MySQL agent and a cluster added to one incident. local-harness is the account
            Landfall&apos;s test harness signs in as. Each card has its own Remove from
            investigation control.
          </figcaption>
        </figure>
        <p>
          Both agents are OpenTelemetry Collector distributions built from upstream receivers (the
          Kubernetes cluster and objects receivers; the MySQL and SQL query receivers).
          Landfall&apos;s own code is a shared core (the protocol, the job runner, redaction, the
          bounded buffer) and, per agent, the module that answers reads.
        </p>

        <h2 id="comms-channels">The comms-channel tier: Slack, Microsoft Teams, Telegram, and Email</h2>
        <p>
          {/* Epic #197, notification channel breadth (2026-09-11): this tier and its real-egress
              gate, and how it differs from the IntegrationAdapter connector model above. */}
          A comms channel sits one layer below the connector framework above: it is a{' '}
          <span className="mono">CommsAdapter</span>, not an{' '}
          <span className="mono">IntegrationAdapter</span>: an outbound target for a stakeholder
          update, milestone message or on-call page, never a source agents read from. Slack,
          Microsoft Teams and Telegram are all real, send-capable channels today, each backed by a
          genuine provider call (a Slack API post, a Teams incoming-webhook Adaptive Card, a
          Telegram Bot API message) gated by the same per-tenant switch:{' '}
          <strong>real egress</strong>, off by default for every tenant. It has no screen yet: an
          organization admin sets it through the API with{' '}
          <span className="mono">PUT /o/&lt;your-org&gt;/oncall/egress</span>, and the change is
          audited. With real egress off, every send is simulated and nothing reaches a real
          workspace or inbox.
        </p>
        <p>
          <strong>Email</strong> is the fourth channel in this tier, and unlike the other three it
          needs no per-tenant credential or connection at all: it rides Landfall&apos;s own
          outbound mail transport (the same one that sends invite and password-reset email),
          targeting a responder&apos;s already-known address directly. This has one consequence
          worth stating plainly: for a tenant that already has real egress turned on, enabling it
          was previously never sufficient by itself to send anything real (every other channel
          still needed its own configured credential). Email changes that. The moment a responder
          has a known email address, real egress alone is enough to send them a real page, with no
          separate opt-in beyond the existing switch. Every comms send, on every channel including
          email, still goes through the same single approval gate: a human approves a drafted
          message before anything is delivered. See{' '}
          <a href="/integrations/pagerduty">PagerDuty</a> for how that works for on-call paging.
        </p>

        <h2 id="one-platform-app">GitHub&apos;s shape: one platform App, not a per-tenant secret</h2>
        <p>
          Most providers ask each tenant for their own API key or role, an independent secret per
          organization. A GitHub App works differently by GitHub&apos;s own design: Landfall
          registers <strong>one</strong> App at the platform level (an App id and a private key),
          and each organization <em>installs</em> that App, choosing which repositories it can
          see. Landfall&apos;s <span className="mono">ConfigStore</span> row for a GitHub
          connection holds only two non-secret, tenant-identifying fields, the org login and the
          installation id, never a credential. At call time, a platform-level component signs a
          JWT with the App&apos;s private key, exchanges it for a short-lived (about one hour)
          access token scoped to that one installation, and caches it in memory until shortly
          before it expires. No installation token is ever persisted; a process restart just means
          the next call re-mints one.
        </p>
        <p>
          This is why GitHub&apos;s setup guide has no &ldquo;paste your API key here&rdquo; step:
          see <a href="/integrations/github">Connecting GitHub</a>.
        </p>

        <h2 id="mcp-source">Any MCP server as a source</h2>
        <p>
          {/* pluggable-core US4 (research R16): the generic MCP source, the one integration on
              this page that is a protocol rather than a vendor. */}
          A source does not have to be a provider Landfall wrote a plugin for, because agents
          find sources through the catalog rather than through per-provider code (see{' '}
          <a href="#agent-access">What an agent sees</a> below). The{' '}
          <a href="/integrations/mcp-server">MCP server</a> integration connects any server that
          speaks the Model Context Protocol over Streamable HTTP, and its factory builds the
          catalog entry from the server&apos;s own <span className="mono">tools/list</span>: one
          operation per tool, parameter hints from the tool&apos;s input schema, and the
          connection&apos;s label so two servers stay distinguishable. The filter is the
          protocol&apos;s own annotation: only tools the server marks{' '}
          <span className="mono">readOnlyHint: true</span> are offered, and an unannotated tool is
          treated as not read-only, which is the MCP specification&apos;s default rather than a
          Landfall guess. A call is <span className="mono">tools/call</span> with the result
          passed through verbatim as data; a transport or tool error degrades that one read, never
          the catalog. The credential is the bearer token the server requires, if any, sent on
          every request and stored like any other secret. Connecting Grafana&apos;s own MCP server,
          for instance, gives the agent its 53 read-only tools with no Grafana-specific code added
          to Landfall; Grafana&apos;s native connection above remains the narrower, typed path.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Integrations · MCP server</div>
            </div>
            <img
              src="/images/mcp-server/test-connection-ok.jpg"
              alt="The MCP server connection panel after Test connection: Server URL http://127.0.0.1:8931/mcp, an empty bearer token field, Label Grafana MCP, the telemetry scope, a green connected mark, and the line mcp-grafana (devel) reachable: 53 read-only tools of 72 offered will be available to the investigator."
              loading="lazy"
            />
          </div>
          <figcaption>
            Test connection counts the tools the server marks read-only: 53 of the 72 that
            mcp-grafana offers. The server here is a local test setup on this machine (127.0.0.1)
            replaying a real mcp-grafana capture; yours is your server&apos;s own address.
          </figcaption>
        </figure>

        <h2 id="other-integrations">Other integrations</h2>
        <p>
          {/* 2026-10-06 docs structure: the integrations below have their own pages and are
              described here once, briefly, rather than in a parallel document. */}
          Six integrations are not provider connectors in the sense above, and each has its own
          page:
        </p>
        <ul>
          <li>
            <strong>
              <a href="/integrations/voice">Voice room</a>.
            </strong>{' '}
            Every war room has one. A media server carries the audio between people and a speech
            engine turns a recording into text; a deployment chooses them with{' '}
            <span className="mono">VOICE_MEDIA_PROVIDER</span> (LiveKit, or a simulated token) and{' '}
            <span className="mono">VOICE_STT_PROVIDER</span> (any OpenAI-compatible speech API, or
            a mock engine). Recording is off unless{' '}
            <span className="mono">VOICE_AUDIO_ENABLED</span> is true; with it on, the transcript is
            written to the incident timeline as segment events.
          </li>
          <li>
            <strong>
              <a href="/integrations/manager-connector">Manager connector</a>.
            </strong>{' '}
            A remote MCP server at <span className="mono">/o/&lt;your-org&gt;/mcp</span> that
            Claude connects to. It is read-only and scoped to the organization; a member
            signs in with the organization&apos;s usual method.
          </li>
          <li>
            <strong>
              <a href="/integrations/architecture-map">Architecture map uploads</a>.
            </strong>{' '}
            An admin uploads diagrams and docs. A background worker redacts secrets from each
            one&apos;s text, then reads it into the map of services, dependencies and external
            systems; the original file is kept, and only admins can open it. Beacon
            reads the map through <span className="mono">query_org_memory</span>, where its
            elements come back beside the Company second brain&apos;s lessons. The automatic
            counterpart is <a href="/architecture/auto-mapping">Automatic architecture mapping</a>.
          </li>
          <li>
            <strong>
              <a href="/integrations/vendor-status-watch">Vendor Status Watch</a>.
            </strong>{' '}
            Landfall polls the public status feeds of Cloudflare, Datadog, GitHub and Stripe every
            five minutes and matches each disruption against the architecture map. Per provider, an
            admin chooses Notify only, or Open incident automatically above a severity. Agents read
            the watched providers and their open advisories through the catalog.
          </li>
          <li>
            <strong>
              <a href="/reference/heartbeats">Heartbeats</a>.
            </strong>{' '}
            Your scheduled job pings a heartbeat you registered. A sweep inside Landfall checks
            every heartbeat every five minutes. A silent one opens an incident, and while that
            incident is open the same heartbeat does not open another.
          </li>
          <li>
            <strong>
              <a href="/integrations/cloudwatch-alerts">CloudWatch alerts</a>.
            </strong>{' '}
            A CloudWatch alarm publishes to SNS, and a small forwarding Lambda posts it to{' '}
            <span className="mono">POST /triggers</span> with the organization&apos;s ingest token,
            because an SNS subscription cannot add an Authorization header. Landfall recognizes the
            alarm by its shape and keys repeats on the alarm.
          </li>
        </ul>

        <h2 id="edge-components">Edge components: the room where your agent already is</h2>
        <p>
          {/* specs/20261008-150000-edge-components: the Claude Code mod and the Claude desktop
              chat apps. Not a provider connector; recorded here once, in the shared page. The
              full record is docs/architecture/edge-components.md. */}
          Everything above brings a system&apos;s data to the room. Edge components bring the room
          to the person, inside the Claude they already use. They are not provider connectors:
          they add no source, and they open no incident. They draw the room on two surfaces.
        </p>
        <figure>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Room</div>
              <div className="fn">timeline, claims, canvas</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Room daemon</div>
              <div className="fn">one per machine, realtime socket</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">landfall watch</div>
              <div className="fn">one JSON line per change</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Claude Code mod</div>
              <div className="fn">band, console, tool rows</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Room</div>
              <div className="fn">the same incident</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Hosted connector</div>
              <div className="fn">/o/&lt;org&gt;/mcp, read scope</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">MCP App frame</div>
              <div className="fn">self-contained, sandboxed</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Claude desktop chat</div>
              <div className="fn">canvas, incidents, room</div>
            </div>
          </div>
          <figcaption>
            Top: the Claude Code mod, in a terminal or on the Code tab of Claude desktop. Bottom:
            the three MCP App frames in Claude desktop chat.
          </figcaption>
        </figure>
        <ul>
          <li>
            <strong>
              <a href="/claude-code">The Claude Code mod</a>.
            </strong>{' '}
            A person has two connections to the room. Their agent is in it through{' '}
            <span className="mono">landfall serve</span>, the MCP server. The mod reads it through{' '}
            <span className="mono">landfall watch</span>, a stream the room daemon feeds from its
            realtime socket, so room news reaches the band in about a second without anyone typing.
            One command, <span className="mono">/landfall</span>, opens the console: Home, Vote, Context, Wall, People, Timeline, Load balancers, Incidents and More. Joining an incident from it also puts the agent in the room, with no link to paste, and adds the room&apos;s shared context to the conversation without starting a turn. Every key
            runs the <span className="mono">landfall</span> CLI, never an MCP call, so nothing
            raises a permission dialog and nothing starts a turn; keys draft a prompt and never
            send it. A vote is recorded as the person, with their own sign-in.
          </li>
          <li>
            <strong>
              <a href="/integrations/manager-connector">The hosted connector in Claude desktop chat</a>.
            </strong>{' '}
            The connector serves three MCP App frames: the incident&apos;s canvas, a switchboard
            of open incidents, and a room card. A tool result points at its frame; a host that does
            not render MCP Apps shows the same text. A frame carries no identifiers, no network and
            no write tool. The canvas re-reads each widget as the viewer, so the credential wall
            holds in chat as it does in the room.
          </li>
        </ul>
        <p>
          Both surfaces keep the platform&apos;s rules. Suggest only: nothing runs a remediation or
          approves a stakeholder update. Status, severity, focus and pins stay in the web app, and
          an edge session is refused those events. A finding another person staged reaches the
          mod as a vote request only once the admission gate allows it, and the daemon asks for it
          every 1.5 seconds while the mod is watching, because a staged claim is never pushed to an
          edge socket. Measured on a real stack, Beacon&apos;s step reaches the band in 0.29
          seconds, a staged finding becomes a vote card in 1.6 seconds, and a key press becomes an
          admitted vote in 0.70 seconds. The full record, with the join sequence and the open
          gaps, is the repository&apos;s{' '}
          <span className="mono">docs/architecture/edge-components.md</span>.
        </p>

        <h2 id="incident-triggering">The incident-triggering model</h2>
        <p>
          A source that can only be <em>queried</em> during an investigation is half an
          integration: the platform&apos;s other premise is that any signal can open the
          investigation in the first place. Every trigger source, GitHub included, goes through the
          same pipeline (<span className="mono">libs/triggers</span>):
        </p>
        <ol>
          <li>
            <strong>Signature verification first.</strong> A dedicated guard checks the
            delivery&apos;s signature before anything else runs; an unverified delivery never
            reaches parsing, let alone incident creation.
          </li>
          <li>
            <strong>Uniform rejection.</strong> A bad signature and a signature that&apos;s valid
            but names a tenant that isn&apos;t actually connected get the <em>identical</em>{' '}
            refusal from the outside. The distinct reason is recorded only in an internal audit
            trail, never in the response, so the endpoint can&apos;t be used to enumerate which
            organizations are connected.
          </li>
          <li>
            <strong>Normalize, then resolve entity and severity.</strong> The provider-specific
            payload becomes the same shared trigger shape every source produces, with severity
            derived from that provider&apos;s own native severity field where one exists.
          </li>
          <li>
            <strong>
              <span className="mono">externalRef</span> dedup.
            </strong>{' '}
            Before creating an incident, the delivery&apos;s own identifier (a GitHub delivery id
            and alert or run id, a PagerDuty incident id, and so on) is checked against existing
            incidents. A match means &ldquo;already handled,&rdquo; accepted and ignored, never a
            second incident. This is the same mechanism PagerDuty and Opsgenie already use, not a
            new one built for GitHub.
          </li>
        </ol>
        <p>
          See <a href="/triggering/github">Triggering Integrations: GitHub</a> for the event types
          GitHub routes through this pipeline, and how the deploy-critical-workflow opt-in keeps a
          flaky CI run from opening a war room on its own.
        </p>

        <h3 id="open-attach-record">One room per alert: open, attach, record, ignore</h3>
        <p>
          A delivery that carries an alert identity (a Datadog{' '}
          <span className="mono">alert_id</span>, or the monitor title and tags when the webhook
          predates it; a CloudWatch alarm ARN; an Alertmanager group key; a PagerDuty incident id;
          an Opsgenie alert id) is decided one at a time per alert, against the rooms that are
          still open:
        </p>
        <ul>
          <li>
            <strong>Open</strong>: a trigger for an alert with no open room opens one, exactly as
            before.
          </li>
          <li>
            <strong>Attach</strong>: a trigger or re-notification for an alert whose room is open
            is recorded on that room as a repeat; nothing else changes.
          </li>
          <li>
            <strong>Record</strong>: a recovery (Datadog <span className="mono">Recovered</span>,
            CloudWatch <span className="mono">OK</span>) is written on the open room as a fact.
            The room stays open: a provider saying its alert stopped is not the same as the
            incident being over, and resolving is a person&apos;s decision, the same rule PagerDuty
            resolutions follow.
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

        <h3 id="trigger-families">The trigger families</h3>
        <p>
          The pipeline is the same for every source; what differs is the door a delivery comes in
          by and how it proves who sent it.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Family</th>
                <th>Route</th>
                <th>How the sender is checked</th>
                <th>Sources</th>
                <th>What attaches a repeat</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Signed</td>
                <td>
                  <span className="mono">POST /triggers/pagerduty/&lt;org&gt;</span>,{' '}
                  <span className="mono">/triggers/github</span>,{' '}
                  <span className="mono">/triggers/cortex-xdr/&lt;org&gt;</span>
                </td>
                <td>
                  An HMAC-SHA256 signature. PagerDuty and Cortex XDR (its own{' '}
                  <span className="mono">X-XDR-HMAC-SHA256</span> header) use a per-organization
                  secret; GitHub uses the one platform App&apos;s secret and finds the organization
                  from the installation.
                </td>
                <td>PagerDuty, GitHub, Cortex XDR</td>
                <td>
                  The PagerDuty incident id; the GitHub delivery and alert or run id; the Cortex
                  XDR incident id
                </td>
              </tr>
              <tr>
                <td>Shared secret header</td>
                <td>
                  <span className="mono">POST /triggers/opsgenie</span>,{' '}
                  <span className="mono">/triggers/alertmanager</span>,{' '}
                  <span className="mono">/triggers/buzz/&lt;org&gt;</span>,{' '}
                  <span className="mono">/triggers/grafana</span>
                </td>
                <td>
                  A static per-organization secret header, for senders that can set a header but
                  cannot compute a signature. Grafana&apos;s header carries the
                  organization&apos;s ingest token.
                </td>
                <td>
                  Opsgenie; Alertmanager, which Prometheus, Loki&apos;s ruler and Grafana&apos;s
                  Alertmanager contact point all deliver through; Buzz; Grafana&apos;s own webhook
                  contact point
                </td>
                <td>
                  The Opsgenie alert id; the Alertmanager group key; the Buzz message id; the
                  Grafana group key, or the rule name when there is none
                </td>
              </tr>
              <tr>
                <td>Shared bearer route</td>
                <td>
                  <span className="mono">POST /triggers</span>
                </td>
                <td>
                  The organization&apos;s ingest token as a bearer token, refused with one uniform
                  401; the provider is recognized from the body&apos;s shape
                </td>
                <td>CloudWatch, Datadog, Coralogix, Sentry, Remote source</td>
                <td>
                  The CloudWatch alarm ARN; the Datadog alert id; a remote source&apos;s own key,
                  per connection. Coralogix and Sentry state no alert identity yet, so a
                  redelivery from either still opens a second incident.
                </td>
              </tr>
              <tr>
                <td>Internal</td>
                <td>No inbound route</td>
                <td>Nothing to check: no outside caller</td>
                <td>
                  A member declaring an incident, an engineer&apos;s edge investigation, Vendor
                  Status Watch, Heartbeats
                </td>
                <td>The matched advisory&apos;s id; the heartbeat&apos;s id</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          On the shared bearer route, steps 1 and 2 above are the ingest token&apos;s uniform 401
          rather than a signature check, and step 3 is identical. Cortex XDR is kept off that
          route on purpose, because its incident objects carry a{' '}
          <span className="mono">tags</span> field that would collide with Datadog&apos;s detector
          there. A <a href="/integrations/remote-source">remote source</a> is recognized last on
          that route, by a body carrying <span className="mono">landfallSource: &quot;remote&quot;</span>{' '}
          and the connection it belongs to, so nothing above it changes; the named connection must
          exist, be installed and be connected before an incident opens, otherwise the delivery is
          rejected and audited. Loki&apos;s ruler adds no new route: it pushes into an
          already-running Alertmanager, the same entry point Prometheus uses. Grafana can do the
          same through its Alertmanager contact point, and that incident carries Alertmanager
          provenance, or post its own alert body to{' '}
          <span className="mono">POST /triggers/grafana</span>. See{' '}
          <a href="/triggering/grafana">Grafana opens a war room</a> for both.
        </p>
        <p>
          {/* pluggable-core US4: item 3 of the integration requirement, recorded as not
              applicable with the reason rather than as an open gap. */}
          One connected source belongs to no trigger family at all, by design rather than by
          omission: an <a href="/integrations/mcp-server">MCP server</a> answers tool calls and
          never initiates a delivery, and Landfall only calls the tools it marks read-only, so
          there is no event it could send that the pipeline above would receive. The provider
          behind such a server keeps its own trigger (Grafana&apos;s alerting, Sentry&apos;s issue
          alerts). See <a href="/triggering/mcp-server">Triggering Integrations: MCP servers</a>.
        </p>

        <h2 id="inbound-decisions">Inbound is a separate, narrower door than triggering</h2>
        <p>
          {/* Landfall Edge US8 (T205/FR-058): the inbound chat path is described here, in the
              shared page, rather than forked onto the Slack page. */}
          Everything above describes a signal <em>opening</em> an incident. A connected chat
          workspace can also do something narrower and quite different: let a person who is
          already in the loop <em>act</em> on an incident that is already open, without leaving
          the tool they are watching. Today that means one action, voting on an open decision from
          Slack (see <a href="/integrations/slack">Slack</a>), and it deliberately does not extend
          the incident-triggering model: Slack cannot open a war room, and it is not a trigger
          source.
        </p>
        <p>
          It reuses the trigger family&apos;s trust boundary wholesale rather than inventing one.
          The route is public and unauthenticated by URL; a dedicated guard verifies the
          delivery&apos;s signature against a per-organization secret before anything else runs;
          every refusal is the same reason-free rejection, so the endpoint cannot be used to
          enumerate which organizations have connected anything; and the distinct reason is
          recorded only in an internal audit trail. Two things differ, and both follow from what is
          behind the door being a decision rather than an alert:
        </p>
        <ol>
          <li>
            <strong>A replay window is part of the signature check.</strong> The signature covers
            a timestamp as well as the body, and a delivery more than five minutes old is refused.
            A captured alert replayed later is a duplicate; a captured <em>vote</em> replayed later
            is a person&apos;s position re-cast at a moment they did not choose, on a decision whose
            standing has since moved.
          </li>
          <li>
            <strong>The click must resolve to a real Landfall person, or nothing happens.</strong>{' '}
            The chat account is resolved to the same identity a vote cast inside the app would
            carry. If it cannot be (no matching account, or no membership in that organization),
            the vote is refused and the refusal is recorded on the incident&apos;s timeline. It is
            never recorded under an invented, chat-scoped identity: that would let one person count
            twice under two names, and the resulting failure would look like agreement rather than
            like a bug.
          </li>
        </ol>
        <p>
          In the other direction, entries posted <em>into</em> a chat workspace go through the same
          human-approval gate as every other outbound message Landfall sends. Posting each entry
          without a per-message click is authorized by a standing approval bound to a content hash
          of the exact bridge configuration a human approved, so re-pointing the channel or turning
          voting on invalidates it immediately and entries go back to waiting for a person. Nothing
          reaches a customer&apos;s workspace on nobody&apos;s authority.
        </p>

        <h2 id="read-only">Read-only is enforced at the credential, not by convention</h2>
        <p>
          For every integration on this platform, &ldquo;the agent only reads&rdquo; is not a
          prompt instruction, it&apos;s a property of the credential itself. GitHub&apos;s App has
          no write scope at all in its registration; there is no code path capable of issuing a
          write call, because the token GitHub issues literally cannot perform one. The same bar
          applies across every provider: the credential can&apos;t write, so there&apos;s nothing
          relying on application-layer discipline alone to keep it that way.
        </p>
        <p>
          {/* 195-paging-sync: PagerDuty and Opsgenie are the one deliberate exception to the
              paragraph above, scoped narrowly and explicitly rather than left implicit. */}
          <strong>PagerDuty and Opsgenie are the one deliberate exception</strong>, and only for a
          human, never for the investigator agent (which still only reads either, unchanged, per{' '}
          <a href="#agent-access">What an agent sees</a> below). An org admin can separately opt a
          connection into <em>writes</em>: a room member can acknowledge or resolve or close the
          linked incident or alert, and Landfall posts a room-link note back into it. Every such
          write rides the draft, approve and send gate a Slack, Teams or Buzz message uses: a
          person approves the action, there is no automatic approval, and the write only touches
          the paging tool&apos;s own bookkeeping, never the customer&apos;s monitored
          infrastructure; suggest-only is unchanged. See the{' '}
          <a href="/integrations/pagerduty#enabling-writes">PagerDuty</a> and{' '}
          <a href="/integrations/opsgenie#enabling-writes">Opsgenie</a> setup guides for the
          toggle.
        </p>
        <p>
          {/* 20261017-120818-jira-follow-ups: the ticketing write follows the same rule. */}
          <strong>Jira is the same kind of exception for one write.</strong> An org admin can turn on
          creating tickets, and then a room member&apos;s click on <em>Create in Jira</em> creates
          one issue for one follow-up. It rides the same draft, approve and send gate, a person
          approves each one, and neither a rule nor a standing approval can create a ticket. Landfall
          never edits, transitions or deletes a Jira issue afterwards; ticket status only flows from
          Jira to Landfall. See the <a href="/integrations/jira#enabling-writes">Jira</a> guide.
        </p>

        <h2 id="investigator-access">Who can actually reach a connection during an incident</h2>
        <p>
          {/* 20260823-105523: FR-013. Who, once a provider is connected, is allowed to query it:
              a separate axis from how it is connected. */}
          Everything above describes how an organization <em>connects</em> a provider.
          Separately, every read the investigator agent (or a human, through the app) makes against
          a connected provider passes through one proxy: the caller never receives the underlying
          credential, only the result. That was already true for a signed-in member using the app
          directly. It is now equally true for an <strong>Edge Bridge</strong> investigator, a
          human&apos;s own local coding agent joined to a specific war room (see{' '}
          <a href="/claude-code">Using Claude Code</a>). That closed a real gap: an edge-session
          token used to reach a provider&apos;s data without Landfall checking the investigator was
          still an authorized participant.
        </p>
        <p>
          The fix is a <span className="mono">SignalsProxyGrant</span>: minted the moment an
          investigator (not a guest; see below) joins a war room, checked fresh on every proxied
          call, and revoked the moment they leave or the incident resolves. Two properties fall out
          of that shape directly:
        </p>
        <ul>
          <li>
            <strong>Scoped to the war room, not the organization.</strong> Joining one
            incident&apos;s room grants proxied read access to that incident&apos;s context only,
            for as long as the investigator is present in it, which is narrower and shorter-lived
            than organization membership.
          </li>
          <li>
            <strong>A guest gets the room, not the data.</strong> A war room can admit an
            unauthenticated guest (a named, view-and-contribute participant with no organization
            membership at all) so people outside the org can help investigate. A guest&apos;s
            session never gets a <span className="mono">SignalsProxyGrant</span>. Guests can see
            and contribute to the conversation and timeline but cannot pull fresh provider data.
          </li>
        </ul>
        <p>
          Every proxied call, allowed or denied, is attributed to both the human who authorized it
          and the specific agent instance that placed it, appended to the same audit trail every
          other security-relevant action uses, not a parallel log. A denied call also appears as a
          visible event on the war room&apos;s own timeline, so &ldquo;why didn&apos;t that query
          return anything&rdquo; is answerable without leaving the conversation to go read an audit
          log.
        </p>

        <h2 id="where-you-see-it">Where you see it</h2>
        <p>
          <strong>Integrations</strong> in the left menu opens the catalog. It has three tabs:
          Integrations, Marketplace and Vendor Status Watch. The catalog groups its tiles under
          Context sources, Paging &amp; on-call, Chat and Source control, and selecting a tile
          opens its connection panel beside the grid.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Acme · Integrations</div>
            </div>
            <img
              src="/images/mcp-server/integrations-list.jpg"
              alt="The Integrations page for the sample organization Acme. The tabs Integrations, Marketplace and Vendor Status Watch are at the top, with 1 configured and 22 available on the right. The Context sources grid shows Datadog, Coralogix, Sentry, Cortex XDR, Microsoft Azure, Google Cloud, Prometheus, Loki, Grafana, MCP server, Vendor Status Watch, Kubernetes cluster, MySQL, AWS (CloudWatch) and Remote source; only AWS (CloudWatch) reads Configured. The MCP server tile is selected and its empty connection panel is open on the right with Server URL, Bearer token and Label fields and Test connection and Save integration buttons. The Paging and on-call heading starts below the grid."
              loading="lazy"
            />
          </div>
          <figcaption>
            The catalog for the sample organization Acme, with one source connected. The intro
            line above the grid, which says writes stay approval-gated, is older copy. Landfall
            suggests changes to your systems and never makes them.
          </figcaption>
        </figure>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Acme · Integrations · Vendor Status Watch</div>
            </div>
            <img
              src="/images/vendor-status-watch/connect-panel.jpg"
              alt="The Vendor Status Watch tab. A line explains that Landfall watches a third party's own published status and, when it intersects something the Architecture Map says you depend on, tells you, naming the affected dependency. Four rows follow: Cloudflare, Blind since 10/6/2026, Notify only; Datadog, last read 10/6/2026, Open incident automatically at major and above; GitHub, last read, Notify only; Stripe, Blind since 9/13/2026, Notify only. Each row has a Watch button."
              loading="lazy"
            />
          </div>
          <figcaption>
            Vendor Status Watch, one row per provider: when its feed was last read, or since when
            it has been unreadable, and the response an admin chose.
          </figcaption>
        </figure>

        <h2 id="agent-access">What an agent sees: no per-provider agent code</h2>
        <p>
          Beacon doesn&apos;t have a hardcoded list of &ldquo;sources it knows about.&rdquo; It
          reads one thing: <span className="mono">ctx.scope.capabilities</span>, built fresh for
          every investigation from the tenant&apos;s actually-configured connections. The moment a
          connection exists, GitHub or otherwise, three things happen automatically, with zero
          source-specific agent code:
        </p>
        <ol>
          <li>
            It&apos;s listed by the signals service&apos;s plugin catalog for that tenant,
            alongside every other connected source.
          </li>
          <li>
            It&apos;s folded into <span className="mono">ctx.scope.capabilities</span>, carrying
            its real operation descriptors, for GitHub that&apos;s
            search/read-file/list-commits/diff/blame/correlate-deploy, each with its own parameter
            shape.
          </li>
          <li>
            It&apos;s given a generic <span className="mono">{'{source}'}/query</span>{' '}
            scope-resource key by the same widening step every connected, non-canonical source goes
            through; GitHub gets no special case here at all.
          </li>
        </ol>
        <p>
          In plain terms: connecting GitHub doesn&apos;t require shipping a new agent tool or a new
          prompt. The agent&apos;s existing generic query mechanism just gains a new source to
          query, exactly the way it gained AWS, Datadog, or Coralogix: a genuinely new integration
          widens what the agent can reach without widening the agent&apos;s own code.
        </p>
        <p>
          Each capability entry can also carry a short, trusted{' '}
          <span className="mono">contextHint</span> (plain text, assembled server-side from the
          tenant&apos;s own connection config, never from alert or chat text) folded into the
          agent&apos;s opening framing alongside the operation list. GitHub is the first source to
          use this slot: it carries the organization&apos;s own service-to-repository mapping, so
          the agent starts an investigation already knowing which repository a service lives in
          instead of guessing from the service&apos;s name. Like every other field here, it only
          ever shapes the prompt&apos;s framing; it cannot widen{' '}
          <span className="mono">ctx.scope</span> itself, so a hostile or malformed hint can change
          what the agent is told, never what it&apos;s allowed to query.
        </p>

        <h3 id="kinds-and-catalog">Kinds: what every operation declares, and who reads the catalog</h3>
        <p>
          {/* 20260906-204144-data-source-sdk (FR-001, FR-016): a typed contract on top of the
              connector framework; the catalog is now read by joining agents too. */}
          The operation descriptors above carry one more field since the Data Source SDK: a{' '}
          <strong>kind</strong>, one of <span className="mono">metrics</span>,{' '}
          <span className="mono">logs</span>, <span className="mono">changes</span> or{' '}
          <span className="mono">chat</span>. A source that declares metrics or logs also provides
          that kind&apos;s canonical calls (list what exists, read over a window) and its own
          window declaration, so the investigator&apos;s discovery tools reach every connected
          source in that source&apos;s own vocabulary with no vendor names in the agent, and the
          dashboard engine admits whatever the catalog lists instead of a fixed provider list. The
          provider&apos;s raw payload still passes through verbatim; a source may offer an optional
          shape adapter for charts, and every consumer falls back to raw when it is absent.
        </p>
        <p>
          The same catalog is no longer Beacon&apos;s alone. An agent that joins the war room
          through Landfall Edge, the <span className="mono">landfall</span> CLI, or the hosted
          manager connector reads it with <span className="mono">get_signal_catalog</span> and
          queries it with <span className="mono">query_signals</span>, through the existing gated
          read routes under its own grant (see <a href="#investigator-access">above</a>), with
          every read audited under the agent as actor. Which sources appear at all is decided per
          organization by the marketplace: an uninstalled source has no wizard card, no trigger
          door and no catalog entry for that organization. The whole model, including the query
          round-trip, is on <a href="/architecture/data-sources">Data sources architecture</a>.
        </p>
        <p>
          {/* specs/20260914-090029-edge-desktop-parity (T102; FR-036): the desktop app is an
              integration surface too, and it follows the same rule as every connector above:
              reach the harness through its own door, write nothing it did not ask for. */}
          <a href="/edge">Landfall Edge</a> is the same idea pointed at the responder&apos;s own
          machine. It attaches to a coding harness at one of three levels (running the agent
          through Landfall&apos;s bundled ACP adapter, one journaled capture hook in the
          harness&apos;s own configuration, or the <span className="mono">landfall</span>{' '}
          CLI&apos;s tools unchanged), and for a third-party host such as Buzz Desktop it prepares
          an import file the owner imports once, never writing into the host&apos;s files or
          holding its identity. What it needs to run ships inside the app; the one thing it can
          install, the CLI, is a pinned, checksum-verified release, and everything it placed is
          removed by the same uninstaller the fleet path uses.
        </p>

        <h2 id="summary">In one sentence, per integration</h2>
        <p>
          {/* Feature 20260818 (US4, FR-015): the Agent-readable column keeps this table honest
              about which integrations agents can actually query. */}
          &ldquo;Agent-readable&rdquo; means Beacon can query this source today, through the
          dynamic discovery mechanism described above; not every configurable integration is wired
          into it.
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
                  Per-tenant IAM role (recommended: a guided wizard generates the external id,
                  trust policy and a least-privilege policy for Landfall&apos;s CloudWatch use) or
                  static keys
                </td>
                <td>
                  Yes: CloudWatch; GuardDuty, Security Hub and WAF once the role has their read
                  permissions
                </td>
                <td>
                  Yes for CloudWatch (alarm → SNS → webhook). GuardDuty, Security Hub and WAF have
                  no trigger path yet; they are read-only findings today, not pushed alerts
                </td>
              </tr>
              <tr>
                <td>Azure</td>
                <td>Per-tenant app registration (tenant and client id plus a secret)</td>
                <td>Yes: Azure Monitor metrics and Log Analytics logs</td>
                <td>
                  No. Azure Monitor Action Groups could feed a webhook trigger, but that work is
                  not built yet
                </td>
              </tr>
              <tr>
                <td>Google Cloud</td>
                <td>Per-tenant service-account key</td>
                <td>Yes: Cloud Monitoring metrics and Cloud Logging entries</td>
                <td>
                  No. Cloud Monitoring notification channels could feed a webhook trigger, but
                  that work is not built yet
                </td>
              </tr>
              <tr>
                <td>Datadog</td>
                <td>Per-tenant API and application key</td>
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
                <td>Per-tenant read-only API key and webhook</td>
                <td>No</td>
                <td>Yes: incident.triggered, escalated and resolved</td>
              </tr>
              <tr>
                <td>Opsgenie</td>
                <td>Per-tenant API key and webhook shared secret</td>
                <td>No</td>
                <td>Yes: POST /triggers/opsgenie (Create, Acknowledge, Close)</td>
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
                  None: no per-tenant credential or connection. It uses Landfall&apos;s own
                  outbound mail transport, gated only by the real-egress switch
                </td>
                <td>No: outbound notification channel only</td>
                <td>No</td>
              </tr>
              <tr>
                <td>GitHub</td>
                <td>One platform App; per-tenant installation id only</td>
                <td>Yes</td>
                <td>Yes: security alerts and deploy-critical workflow failures</td>
              </tr>
              <tr>
                <td>Sentry</td>
                <td>Per-tenant auth token (org and optional project slug)</td>
                <td>Yes</td>
                <td>Yes: issue-alert webhook</td>
              </tr>
              <tr>
                <td>Cortex XDR</td>
                <td>
                  Per-tenant API key and API key ID (Standard type only) and tenant API base URL
                </td>
                <td>Yes: alerts, incidents and incident extra data</td>
                <td>Yes: signed incident-notification webhook (own hmac-sha256 route)</td>
              </tr>
              <tr>
                <td>Prometheus</td>
                <td>Per-tenant base URL and optional bearer or basic auth</td>
                <td>Yes</td>
                <td>Yes: an alerting rule fires, delivered through Alertmanager (see below)</td>
              </tr>
              <tr>
                <td>Alertmanager</td>
                <td>
                  Per-organization shared-secret webhook header (own dedicated route,
                  Opsgenie&apos;s model)
                </td>
                <td>No; reads go through the Prometheus connection above, not this route</td>
                <td>Yes: firing and resolved notifications, deduplicated by groupKey</td>
              </tr>
              <tr>
                <td>Loki</td>
                <td>
                  Per-tenant base URL, optional tenant id (X-Scope-OrgID) and optional bearer or
                  basic auth
                </td>
                <td>Yes</td>
                <td>Yes: its own ruler notifies through the Alertmanager route above</td>
              </tr>
              <tr>
                <td>Grafana</td>
                <td>Per-tenant base URL and service account token (Viewer role)</td>
                <td>
                  Yes; reaches any datasource Grafana itself has configured, not just Prometheus
                  and Loki
                </td>
                <td>
                  Yes: its Unified Alerting notifies through the Alertmanager route above, or
                  straight to its own route
                </td>
              </tr>
              <tr>
                <td>Buzz</td>
                <td>
                  Server-generated Nostr identity (public key shown, private key kept) and a
                  per-organization secret header for the trigger route
                </td>
                <td>Yes: channel messages and threads through the same signal catalog</td>
                <td>Yes: a Buzz workflow&apos;s call_webhook, deduplicated per message id</td>
              </tr>
              <tr>
                <td>Remote source</td>
                <td>
                  Per-connection base URL, transport, and a bearer token or mTLS client
                  certificate; capabilities stored on the connection
                </td>
                <td>Yes: the service&apos;s own operations, with kinds, through the same signal catalog</td>
                <td>
                  Yes: the Source Protocol trigger payload on POST /triggers, attributed to the
                  connection, deduplicated by its own key
                </td>
              </tr>
              <tr>
                <td>MCP server (any)</td>
                <td>
                  Per-tenant endpoint URL, optional bearer token and a label; several may be
                  connected
                </td>
                <td>Yes: the server&apos;s tools annotated readOnlyHint, through the same signal catalog</td>
                <td>Not applicable: a read-only tool source has no outbound signal (see above)</td>
              </tr>
              <tr>
                <td>Kubernetes (agent)</td>
                <td>
                  A per-cluster agent token; the agent dials out, Landfall holds no cluster
                  credential
                </td>
                <td>Yes, only for incidents the cluster is added to</td>
                <td>No, not yet</td>
              </tr>
              <tr>
                <td>MySQL (agent)</td>
                <td>A per-agent token; the database password stays in your network</td>
                <td>Yes, only for incidents the databases are added to</td>
                <td>No, not yet</td>
              </tr>
              <tr>
                <td>Vendor Status Watch</td>
                <td>None: the vendors&apos; status feeds are public</td>
                <td>Yes: watched providers and their open advisories</td>
                <td>Yes, when an admin chooses Open incident automatically for a provider</td>
              </tr>
              <tr>
                <td>Heartbeats</td>
                <td>A heartbeat you register; your job pings it</td>
                <td>No</td>
                <td>Yes: a silent heartbeat, found by a sweep every five minutes</td>
              </tr>
              <tr>
                <td>CloudWatch alerts</td>
                <td>The organization&apos;s ingest token, sent by a forwarding Lambda</td>
                <td>Not this route; reads go through the AWS connection</td>
                <td>Yes: alarm state changes on POST /triggers, keyed on the alarm</td>
              </tr>
              <tr>
                <td>Voice room</td>
                <td>
                  Deployment settings, not a per-tenant connection: a media server and a speech
                  engine
                </td>
                <td>Its transcript, on the timeline, when recording is on</td>
                <td>No</td>
              </tr>
              <tr>
                <td>Manager connector</td>
                <td>A member&apos;s own sign-in to the organization</td>
                <td>It is a read surface for assistants, not a source</td>
                <td>No</td>
              </tr>
              <tr>
                <td>Architecture map</td>
                <td>None: documents an admin uploads</td>
                <td>Yes: elements come back through query_org_memory</td>
                <td>No: a document is not a live signal</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="why">Why it is built this way</h2>
        <p>
          A connected system the room&apos;s agents can&apos;t see, or that can&apos;t itself raise
          an incident, is a second-class integration: it undermines both premises the platform is
          built on, that every responder, every responder&apos;s favorite harness and Beacon, the
          room&apos;s AI agent, work from the same live context, and that any signal can
          start a war room. So every integration is held to the same four requirements: a
          documented setup guide with real screenshots, automatic agent access with no
          per-provider code, the ability to open an incident, and (this page) one current, shared
          description of how all of that actually works, updated as integrations are added rather
          than forked into a new document each time.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <ul>
          <li>
            Incident triggers for Azure, Google Cloud, GuardDuty, Security Hub, WAF, Kubernetes
            and MySQL.
          </li>
          <li>
            An alert identity for Coralogix and Sentry. Without one, a redelivery from either opens
            a second incident.
          </li>
          <li>A screen for real egress. Today it is the admin API call above.</li>
          <li>
            A control in the room for adding a cluster or a MySQL agent to an incident. Today a
            person adds it with an API call, described on the{' '}
            <a href="/integrations/kubernetes">Kubernetes</a> and{' '}
            <a href="/integrations/mysql">MySQL</a> pages; the room&apos;s card can remove it.
          </li>
          <li>
            Read permissions for GuardDuty, Security Hub and WAF in the role the AWS wizard
            generates.
          </li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
