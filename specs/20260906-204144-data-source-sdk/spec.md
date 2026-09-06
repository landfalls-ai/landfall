# Feature Specification: Data Source SDK

**Feature Branch**: `20260906-204144-data-source-sdk`
**Created**: 2026-09-06
**Status**: Planned, implementation on this branch (2026-09-07) <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Data Source SDK: typed metrics and logs kinds, a remote source
protocol, a marketplace, and signal access for every agent. Follow-on to Pluggable Core (branch
`20260906-202137-pluggable-core`, in flight in a parallel session), which owns the per-source
factory replacing the 9-branch tenant-credential-resolver switch and the trigger provider objects;
this feature builds on that registry and must not re-implement it. (1) A declared kind on every
advertised operation, MetricsSource and LogsSource capability interfaces with canonical
operations, a per-kind window declaration replacing the static window table, plugin-owned optional
shape adapters; raw provider payloads keep passing through verbatim, recorded as a constitution
amendment. (2) Every generic consumer retargeted to the canonical operations. (3) The Landfall
Source Protocol over HTTP and gRPC plus one generic remote-source definition connected by base
URL. (4) Signal catalog and query tools for agents that join an investigation. (5) A marketplace
as per-organization enablement over the bundled registry, designed for a screened third-party
path later. A conformance test and a fake source for the local harness are part of the SDK."

**Design record**: the architecture page published on 2026-09-06 (class relations, registration
paths, query round-trip) is the design this specification turns into requirements. Its research
inventory is summarized under Assumptions so the plan can verify each claim against live source.

**Depends on**: Pluggable Core (`specs/20260906-202137-pluggable-core/`). That feature moves
telemetry-source construction from a provider switch to per-provider registration objects and
registers trigger sources as provider objects. This feature adds typed capability on top of that
registry. Pluggable Core's implementation is not yet written, so this feature is built on
`origin/dev` with additive changes shaped to fold into a per-source definition (kinds on operation
descriptors, canonical operations on the plugins, the remote source added by the existing
per-source construction pattern) and is rebased when Pluggable Core merges; it does not collapse
the construction switch itself.

## Why

Landfall's pitch is solving incident-context fragmentation, and the telemetry an organization
already has is the largest piece of that context. Nine telemetry sources are connected today
through one read contract, yet the contract carries no notion of what an operation reads. Every
consumer that needs to know "is this metrics or logs, and how do I ask" re-derives it per
provider: the investigator's discovery tools speak one vendor's vocabulary, so four connected
sources are invisible to discovery; five separate places parse one vendor's response shape; the
dashboard engine's capability wall is a frozen two-provider list. Agents that join an
investigation from a terminal, a hosted tool gateway or an Edge session see none of the catalog
at all, only the room.

Adding a source therefore touches many files and still leaves it half-connected. This feature
gives the platform one typed interface per kind of data, one wire protocol so a developer can host
a source anywhere and connect it by URL, one marketplace surface so an organization chooses what
is available to it, and one catalog every agent in the room reads.

## Clarifications

### Session 2026-09-06

- Q: Should external developers register sources by dropping packages into a plugin folder, or by
  hosting a service? → A: Hosting. External developers implement the wire protocol over HTTP or
  gRPC and provide a base URL. Packages are for transports that cannot be hosted (vendor SDKs);
  those are built by Landfall now and, later, by screened third parties through a marketplace.
- Q: Does "normalize" contradict features 002 and 013 ("raw, never normalized")? → A: Raw stays on
  the wire for every read. Shape adapters are optional, owned by the source, and consumers fall
  back to raw when one is absent or returns nothing. This is recorded as a constitution amendment
  superseding those two clarifications before implementation begins.
- Q: How does this relate to Pluggable Core? → A: Follow-on. Pluggable Core owns the registry and
  the per-source construction; this feature adds kinds, the protocol, the marketplace and the
  agent tools on top and does not re-implement the registry.
- Q: Pluggable Core's registry is not implemented yet; what does this feature build on? → A:
  `origin/dev`, now, with additive changes only: the construction switch stays Pluggable Core's,
  the remote source is added by the existing per-source pattern, and the branch is rebased when
  Pluggable Core merges. Implementation is not blocked on their pace.
- Q: How does a developer-hosted remote source open an incident? → A: The protocol defines its
  own trigger payload (remote connection id, title, severity, entity hints, dedup key), posted to
  the organization's existing token ingest door, so each remote connection has its own trigger
  identity and the same dedup and recovery as other sources. The Alertmanager webhook format is
  not accepted as an alias.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every agent in the room sees and queries the same catalog (Priority: P1)

An engineer joins a live war room from their own terminal, from a hosted tool gateway, or from an
Edge session, and their coding agent can ask "what telemetry is connected to this incident" and
then read from it, exactly as the platform's own investigator does. The catalog it sees is the
organization's connected sources scoped to the incident, and every read is audited under the
joining agent's grant.

**Why this priority**: The product promise is one shared incident context for every responder and
their harness. Today only the built-in investigator can see telemetry; a joining agent can read
the timeline and share findings but cannot look at a metric. This closes the largest gap between
the pitch and the room with the smallest change, because the gated read routes already exist.

**Independent Test**: Connect a telemetry source to an organization, open an incident, join it as
an external agent through the hosted gateway, ask for the signal catalog, run one read, and
confirm the catalog matches what the investigator lists, the read returns the provider's raw
response, and an audit record names the joining agent as the actor.

**Acceptance Scenarios**:

1. **Given** an organization with two connected sources and an open incident, **When** a joining
   agent asks for the signal catalog, **Then** it receives both sources with their operations,
   kinds and connection labels, identical to the investigator's own capability list.
2. **Given** a joining agent with a valid grant, **When** it queries an advertised operation on an
   advertised source, **Then** it receives the raw provider response in the standard envelope and
   the audit trail records the call with the agent as actor.
3. **Given** a joining agent, **When** it queries a source the organization has not connected or an
   operation the source does not advertise, **Then** the read is refused with a reason, nothing
   reaches the provider, and the refusal is audited.
4. **Given** an incident that has been resolved, **When** a joining agent queries a signal,
   **Then** the read is refused, consistent with the existing grant revocation on resolve.

---

### User Story 2 - Discovery works for every connected source (Priority: P1)

The investigator (and any joining agent) can discover what metrics and what log streams a source
offers, no matter which vendor it is, because every source declares which of its operations read
metrics, which read logs, and how to list and range-query each kind.

**Why this priority**: Discovery is the first step of every investigation. Today the discovery
tools speak one vendor's operation names, so a Datadog, Coralogix, Grafana or Sentry connection is
undiscoverable and two self-hosted sources had to alias another vendor's names to be found. An
organization that connects a source and cannot be investigated from it has not been onboarded.

**Independent Test**: Connect each of the nine current sources in turn, ask the investigator to
discover metrics and log streams, and confirm the request reaches every source that declares the
kind, using that source's own vocabulary, with no alias operations remaining.

**Acceptance Scenarios**:

1. **Given** a connected source that declares it reads metrics, **When** the investigator asks to
   discover metrics on it, **Then** the source's own metric-listing operation runs and the raw
   listing returns.
2. **Given** a connected source that declares it reads logs, **When** the investigator asks to
   discover log streams on it, **Then** the source's own stream-listing operation runs.
3. **Given** a source that declares metrics only, **When** a log discovery is attempted on it,
   **Then** the request is refused before reaching the provider with a message naming the kinds
   the source does declare.
4. **Given** an operation that takes a time window, **When** a viewer-chosen window is applied,
   **Then** the window is encoded the way that source expects, as declared by the source itself,
   with no central table consulted.

---

### User Story 3 - Widgets, watchers and live metrics read any source the same way (Priority: P2)

A canvas widget, the incident watcher and the live-metrics poller work against any connected
metrics or logs source, not only the first vendor integrated, because each source can turn its
own raw response into a common series or log-entry shape, and every consumer falls back to the raw
payload when a source does not.

**Why this priority**: Five places parse one vendor's response format today; a chart built from a
Prometheus or Datadog read works only because a central function knows those formats too, and a
Loki, Coralogix or Grafana log payload falls through as unknown. Moving shaping to the source
removes the per-vendor branches from the platform and makes shaping part of onboarding.

**Independent Test**: Build a chart widget, a watcher threshold and a live-metrics poll against a
Prometheus connection and against a CloudWatch connection, then against a Loki log stream, and
confirm identical behavior; then connect a source with no shape adapter and confirm the widget
planner renders from raw as it does today.

**Acceptance Scenarios**:

1. **Given** a metrics source with a series adapter, **When** a chart widget reads a range from it,
   **Then** the chart renders the series the source produced, and the raw payload is still present
   in the result envelope.
2. **Given** a source without a series adapter, **When** the same widget reads from it, **Then** the
   widget planner falls back to its raw-shape classification and the read is not an error.
3. **Given** the incident watcher configured against a non-CloudWatch metrics source, **When** the
   threshold is crossed, **Then** the watcher detects it using the source's series adapter.
4. **Given** the dashboard engine's capability wall, **When** an organization has a source that did
   not exist when the engine was written, **Then** the wall admits it from the catalog with no
   change to the engine.

---

### User Story 4 - An external developer hosts a source and connects it by URL (Priority: P2)

A developer outside Landfall implements the published source protocol in any language, hosts the
service themselves, and an organization admin connects it from the integrations wizard by entering
the base URL and a credential. From then on it is a source like any other: it appears in the
catalog, the investigator and joining agents can discover and query it, it can open an incident
from its own signal, and it has a setup guide.

**Why this priority**: This is the only way for anyone outside Landfall to add a source today
without Landfall shipping code, and it is the mechanism the operator chose over in-process
plugins. It depends on the kinds from User Story 2 for its contract.

**Independent Test**: Stand up a reference implementation of the protocol against a fake metrics
store, connect it through the wizard, confirm the health check passes, discover and query it from
the investigator and from a joining agent, fire a trigger from it that opens an incident, and read
its docs guide.

**Acceptance Scenarios**:

1. **Given** a service implementing the protocol, **When** an admin enters its base URL and
   credential and runs the health check, **Then** the connection is verified against the service's
   health endpoint and its capabilities are read and stored with the connection.
2. **Given** a connected remote source, **When** the investigator lists the catalog, **Then** the
   remote source's own operations appear with kinds, and a query round-trips through the platform's
   guard and audit exactly as a bundled source does.
3. **Given** a remote service that returns an optional shaped series alongside the raw payload,
   **When** a chart reads from it, **Then** the chart uses the shaped series; when the field is
   absent, the raw fallback applies.
4. **Given** a remote service that is unreachable or returns an error, **When** a read is
   attempted, **Then** the result is a partial envelope with the reason, never a silent empty.
5. **Given** the remote service posts an alert to the organization's ingest door, **When** the
   payload identifies the remote source, **Then** an incident opens attributed to that source.
6. **Given** the protocol is published, **When** the same schema is rendered as both the HTTP and
   the gRPC contract, **Then** the two carry identical operations and fields.

---

### User Story 5 - An organization chooses its sources from a marketplace (Priority: P3)

An organization admin opens a marketplace of available sources, installs the ones the
organization uses, and only those appear as connection cards, trigger doors and catalog entries
for that organization. Uninstalling removes them without a deploy. Every source built by Landfall
is available in the marketplace; the path for screened third-party packages is designed so it can
be added without changing what an admin sees.

**Why this priority**: The marketplace is the operator's chosen shape for packaged sources, but
the enablement layer alone changes no investigation behavior. It ships after the interface work it
depends on.

**Independent Test**: As an admin, uninstall a source that has no connection, confirm its card,
trigger door and catalog entry disappear for that organization and remain for another; reinstall
it and confirm they return; attempt to uninstall a source with a live connection and confirm the
guard.

**Acceptance Scenarios**:

1. **Given** the marketplace, **When** an admin views it, **Then** every source bundled in the
   running platform is listed with its kinds, its transport (hosted by the developer or bundled),
   its docs link and its install state for this organization.
2. **Given** an installed source, **When** an admin uninstalls it, **Then** its wizard card, its
   trigger door and its catalog entry are gone for this organization on the next request, and other
   organizations are unaffected.
3. **Given** a source with an active connection, **When** an admin tries to uninstall it, **Then**
   the action is refused until the connection is removed, so no incident loses a source silently.
4. **Given** an existing organization at upgrade time, **When** the marketplace first appears,
   **Then** every source is installed for it, so nothing that worked before stops working.
5. **Given** a non-admin member, **When** they open the marketplace, **Then** they can view but not
   install or uninstall.

---

### User Story 6 - A source author proves conformance before shipping (Priority: P3)

Anyone writing a source, inside Landfall or outside it, runs one conformance suite against their
implementation and knows it will behave inside the platform: every advertised operation works or
fails with a typed error, windows encode correctly, declared kinds are wired, shape adapters are
sane, and the health check fails closed. The local investigation harness gains a fake source so
the whole path can be exercised without any vendor account.

**Why this priority**: Conformance is what makes the interface a contract rather than a
convention, and the fake source is what lets the harness test User Stories 1 to 4 without cloud
credentials. It is P3 only because the stories above can be verified against real sources first.

**Independent Test**: Run the conformance suite against each bundled source, against the protocol
reference implementation, and against a deliberately broken source, and confirm the broken one
fails with a named violation; run the local harness scenario against the fake source end to end.

**Acceptance Scenarios**:

1. **Given** a source whose listing advertises an operation its invoke does not handle, **When**
   conformance runs, **Then** it fails naming that operation.
2. **Given** a source that declares a windowed operation without a window declaration, **When**
   conformance runs, **Then** it fails naming the operation.
3. **Given** the fake source in the local harness, **When** the harness scenario runs, **Then** the
   investigator discovers, queries, builds a widget from, and a joining agent reads from, the fake
   source with no vendor credentials configured.

---

### Edge Cases

- A source declares a kind but implements only part of its canonical operations (list without
  range): the catalog shows only what is wired, and conformance flags the gap.
- A shape adapter throws on an unexpected payload: the consumer logs and falls back to raw; the
  read is not an error.
- Two connections of the same remote-source definition point at different services with different
  capabilities: capabilities are stored per connection and listed per connection.
- A remote service changes its capabilities after connection: the stored list is refreshed on the
  next health check, and a query against a since-removed operation is refused with that reason.
- A remote service responds slowly: reads are bounded by the same timeout budget as bundled
  sources and time out into a partial envelope.
- A remote credential is rotated: the health check fails, the connection shows failed, reads are
  refused until the credential is updated.
- The joining agent's grant expires mid-session: the next catalog or query call is refused with the
  same reason the existing grant check gives.
- A marketplace uninstall races with a widget that is mid-read: the in-flight read completes; the
  next read is refused as not installed.
- Pluggable Core merges while this branch is open: the rebase moves this feature's per-source
  additions into their definitions; nothing here duplicates their construction registry. If
  Pluggable Core is abandoned, the switch stays as it is today and this feature still ships.
- A remote trigger payload names a connection that exists but is uninstalled or unverified: the
  trigger is rejected and audited, never attributed to another source.

## Requirements *(mandatory)*

### Functional Requirements

**Kinds and canonical operations**

- **FR-001**: Every operation a source advertises MUST declare exactly one kind from a closed set
  (metrics, logs, changes, chat), and the catalog every agent reads MUST carry it.
- **FR-002**: A source that declares the metrics kind MUST provide a canonical way to list what
  metrics exist and to read a metric over a time window; a source that declares the logs kind MUST
  provide a canonical way to list what streams exist and to read log entries over a time window.
  A source MAY declare several kinds.
- **FR-003**: A source that declares any windowed operation MUST declare, on the source itself,
  how it names and encodes its time-range parameters; the platform MUST apply a viewer-chosen
  window from that declaration and MUST NOT consult a central per-vendor table.
- **FR-004**: Every read MUST continue to return the provider's raw response verbatim in the
  standard envelope with provenance and partial/error state; no requirement here reshapes it.
- **FR-005**: A source MAY provide a shape adapter that turns its raw metrics response into a
  common series shape or its raw logs response into a common entry shape. Adapters are optional,
  owned by the source, and MUST be best effort: returning nothing or throwing MUST cause the
  consumer to fall back to the raw payload rather than fail the read.
- **FR-006**: The constitution MUST be amended, before implementation begins, to record that raw
  passthrough on the wire is preserved and that optional source-owned shaping supersedes the
  "raw, never normalized" clarifications of features 002 and 013.

**Consumers**

- **FR-007**: The investigator's metric-discovery and stream-discovery tools MUST call the
  canonical list operations of the named source and MUST NOT carry any vendor's operation or
  parameter names.
- **FR-008**: Sources that today alias another vendor's operation names to be discoverable MUST
  drop the aliases once FR-007 lands, and the catalog MUST show only their own vocabulary.
- **FR-009**: Generated widget code, the widget planner, the data proxy, the incident watcher and
  the live-metrics poller MUST obtain series and entries through the source's shape adapter with
  raw fallback, and MUST NOT contain per-vendor response parsing.
- **FR-010**: The dashboard engine's capability wall MUST admit sources and operations from the
  organization's catalog and MUST NOT carry a fixed list of vendors or operations.

**Remote sources**

- **FR-011**: Landfall MUST publish a source protocol with a capabilities listing, a health check, a
  raw invoke for any advertised operation, and the canonical metrics and logs operations, defined
  once and rendered as both an HTTP contract and a gRPC contract that carry identical operations
  and fields.
- **FR-012**: The protocol MUST authenticate every call with a credential the admin supplies at
  connection time (a bearer token, or mutual TLS with a Landfall-issued client certificate), and
  MUST allow a service to return optional shaped series or entries alongside the raw payload.
- **FR-013**: One generic remote-source definition MUST connect any conforming service from the
  existing integrations wizard using base URL, transport and credential; its advertised operations
  MUST be the service's own capabilities, stored per connection and refreshed on health check.
- **FR-014**: A remote source MUST meet the integration Definition of Done: a docs-site setup guide
  with annotated screenshots, dynamic agent access through the catalog with no agent-side special
  casing, incident opening from its own signal, and an update to the single
  integrations-architecture page. A reference implementation and a developer guide for protocol
  authors MUST be published with it.
- **FR-014a**: The protocol MUST define a trigger payload (remote connection id, title, severity,
  entity hints, dedup key) that a remote service posts to the organization's existing token ingest
  door; an incident opened this way MUST be attributed to that remote connection and MUST receive
  the same dedup and recovery handling as other automated triggers. A payload naming a connection
  the organization does not have MUST be rejected.
- **FR-015**: Reads against a remote source MUST pass the same scope guard, tenant scoping,
  connection resolution, audit and timeout budget as bundled sources; failures MUST surface as
  partial envelopes with a reason.

**Agents that join an investigation**

- **FR-016**: Both surfaces an external agent joins through MUST offer a tool that returns the
  incident-scoped signal catalog and a tool that reads an advertised operation on an advertised
  source: the Edge tool server (under the joining agent's existing signals grant) and the hosted
  manager connector (under its own grant, incident-scoped sessions only). Every such read is
  audited with the agent as actor and the human as metadata.
- **FR-017**: Those tools MUST reuse the existing gated read routes rather than open a new door,
  and MUST refuse with the same reasons the routes give (no grant, resolved incident, not
  connected, not advertised).
- **FR-018**: The installed command-line client MUST gain the same two tools in a separate,
  sequenced change in its own repository after the platform side ships. Tracked as
  `landfalls-ai/landfall-cli#12` (opened 2026-09-07).

**Marketplace**

- **FR-019**: Every source bundled in the running platform MUST be listed in a marketplace with
  its name, kinds, transport, docs link and per-organization install state.
- **FR-020**: An organization admin MUST be able to install and uninstall a source for their
  organization without a deploy; install state MUST gate the source's wizard card, trigger door
  and catalog entry for that organization only.
- **FR-021**: Uninstall MUST be refused while the organization has an active connection of that
  source. Every existing organization MUST have every source installed when the marketplace first
  ships. Install and uninstall MUST be audited and limited to organization admins.
- **FR-022**: The marketplace's data model MUST leave room for a screened third-party package
  path (submission, isolated build, conformance and security screening, signing, a package index
  bundled into a release image) without changing the admin-facing surface, but that path is out of
  scope for this feature.

**SDK and conformance**

- **FR-023**: A conformance suite MUST be provided that any source, bundled or remote, can run,
  covering: every advertised operation invokes or fails with a typed error; unknown operations
  fail; windowed operations declare an applicable window; each declared kind's canonical
  operations are wired; shape adapters return well-ordered results on fixtures; the health check
  fails closed on empty configuration.
- **FR-024**: A fake source that declares metrics and logs MUST ship for the local investigation
  harness so the discovery, query, widget and joining-agent paths can be exercised with no vendor
  account.
- **FR-025**: All existing automated tests MUST continue to pass, no product guardrail (read-only
  sources, credential proxy, tenant isolation, admission gate, comms gate, suggest-only
  remediation) may be weakened, and connection resolution MUST stay fail-closed.

### Key Entities

- **Source definition**: the unit of onboarding a source. Names the source, its kinds, its
  connection schema and health check, how to build a working source from a connection, how it
  opens incidents, and where its guide lives. Owned by Pluggable Core's registry.
- **Operation descriptor**: one advertised read on a source: name, description, parameter hints,
  kind, and window declaration when it takes a range.
- **Kind capability**: the canonical list-and-range operations a source provides for one kind,
  plus its window declaration and optional shape adapter.
- **Catalog entry**: what an agent sees: a source, one connection (and member account where
  relevant), its operations with kinds, a label and an optional trusted hint.
- **Remote connection**: an organization's link to a developer-hosted service: base URL,
  transport, credential reference, last health result, and the service's stored capabilities.
- **Marketplace listing and install**: a bundled source's public card, and an organization's
  installed/uninstalled state for it with who changed it and when.
- **Signal grant**: the existing incident-scoped permission a joining agent reads under.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Metric and log discovery reaches 9 of 9 currently connected sources that declare the
  relevant kind, up from 3 of 9 today, with zero alias operations remaining in the catalog.
- **SC-002**: A joining agent can list the catalog and complete one audited read within 10 seconds
  of joining, from the hosted gateway, with the catalog byte-identical to the investigator's.
- **SC-003**: The platform contains zero per-vendor response parsing outside source packages,
  verified by a guard test that fails on reintroduction.
- **SC-004**: A developer following the protocol guide connects a reference service, passes the
  health check, and sees it in the investigator's catalog in under 30 minutes, with no Landfall
  code change.
- **SC-005**: Adding a bundled source requires editing files in exactly one source package plus its
  docs guide; a review checklist confirms no platform file changed.
- **SC-006**: An admin can uninstall and reinstall a source and see the change reflected in the
  wizard and catalog within one page refresh, with no deploy.
- **SC-007**: The local harness scenario runs end to end against the fake source with no vendor
  credentials configured, and the conformance suite passes on every bundled source and on the
  reference remote service.
- **SC-008**: Every pre-existing automated test passes unchanged.

## Assumptions

- This feature is built on `origin/dev` and never re-implements Pluggable Core's per-source
  factory or trigger provider registration; its additions are shaped to fold into them on rebase. If Pluggable Core keeps a generic
  source that wraps vendor tool servers, that remains a bundled source like any other and does not
  replace the hosted HTTP/gRPC path chosen here for external developers.
- The research inventory this spec rests on (verified 2026-09-06 against `origin/dev` at
  `a67dcc7b`): nine read plugins and sixteen connection adapters; the discovery tools hard-code
  one vendor's operation and parameter names; five per-vendor response parsers (widget planner,
  data proxy, watcher, live metrics, generated widget code ladders); a frozen two-provider
  capability list in the dashboard engine; gated catalog and invoke routes already exist behind
  the signals-proxy grant but no joining-agent tool exposes them; the hosted gateway and the
  command-line client expose room tools only.
- HTTP is the transport a remote service must implement; gRPC is offered from the same schema
  and conformance covers both, but the reference implementation and docs lead with HTTP.
- The credential a remote service accepts is per connection and stored through the existing
  vault path; Landfall never stores it in plain text and never echoes it.
- Timeout and size budgets for remote reads reuse the existing bundled-source budgets.
- Marketplace install state is per organization, defaults to installed for all existing
  organizations and for newly created ones, and is changed only by organization admins.
- The command-line client change is a separate PR in `landfalls-ai/landfall-cli`, sequenced after
  the platform change merges, per the established two-PR rhythm.
- The changes and chat kinds are declared and carried in the catalog but gain no canonical
  operations in this feature; their sources keep native operations only.
- Third-party package submission, screening, signing and a package index are designed for in the
  data model and explicitly out of scope.
