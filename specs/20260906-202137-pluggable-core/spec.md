# Feature Specification: Pluggable Core

**Feature Branch**: `20260906-202137-pluggable-core`
**Created**: 2026-09-06
**Status**: Implemented on four stacked draft PRs (#2188 Phase 0, #2189 Phase 1, #2191 Phase 2, Phase 3 stacked on #2191), not yet merged to `dev`; see `verification-deployed.md`. <!-- Draft → Planned → Implemented (PR #N) → Superseded by <spec>. Update this
line when the feature merges; a spec left at Draft after shipping is worse than no status at all,
because it reads as unbuilt work. See specs/README.md. -->
**Input**: User description: "Pluggable core: make Landfall's core components swappable behind
interfaces the way Kubernetes swaps runtimes (CRI), networks (CNI) and storage drivers (CSI).
Source of truth for scope: docs/architecture/pluggability-map.md (all four phases, the full
proposal in its section 8). Every default must be today's behaviour; all existing tests stay
green; no product guardrail may be weakened."

**Source map**: `docs/architecture/pluggability-map.md` (mapped against `origin/dev` `a67dcc7b`
on 2026-09-06) is the inventory this specification implements. Its section 3 grades every
component, its section 8 is the proposal, and its section 7 is the sequence this spec turns into
prioritized user stories.

## Why

Landfall is sold as the answer to incident-context fragmentation, and its customers already run
an incident stack: a message bus, an identity provider, a secrets vault, an on-call tool, a
telemetry vendor, sometimes their own knowledge store. Today the core can only change any of
those with a code change. The organization memory ("second brain") is the motivating case: its
storage and retrieval are welded to one repository class, so a customer or the operator cannot
replace it with a third-party memory layer. The same is true of the model provider beyond two
choices, the authorizer, the event bus, the audit log, on-call, the trigger sources, widget
execution and voice.

The codebase already contains the right pattern in six places (the context driver, the telemetry
source registry, the secrets backend, the embedding provider, the comms adapters and the
readiness checks). This feature makes that pattern the rule and applies it to the rest of the
core, so that swapping a component becomes a configuration decision, and adding a provider
becomes a new file plus one registration line rather than edits across many files.

## Clarifications

### Session 2026-09-06

- Q: How should the four phases reach `dev`? → A: One pull request per phase, stacked, each
  leaving the product working; Phase 0 merges first and is the template the later phases copy.
- Q: Which second implementation proves the organization-memory port in this feature? → A: The
  in-memory implementation plus one real third-party adapter, Zep (Graphiti temporal graph),
  selectable as a memory backend; its integration test runs against a Zep endpoint and its unit
  path against a recorded fixture.
- Q: Does the generic tool-server telemetry source carry the full integration Definition of
  Done? → A: Yes, in this feature: docs-site setup guide with annotated screenshots,
  architecture-page update, a local mock tool server seeded from a real read-only capture of one
  open-source vendor server, and the incident-triggering item recorded as not applicable because
  tool servers are read-only sources. Screenshots are owed by the operator at the end, as with
  prior features.

## User Scenarios & Testing *(mandatory)*

The people this serves are: the **platform operator** who deploys and configures Landfall; a
**design partner's platform team** that wants to bring its own bus, identity, vault, on-call or
memory store; an **integration author** (internal or partner) adding a telemetry source,
trigger source, chat channel or widget type; and the **investigator agent** and **responders**
whose experience must not change while the plumbing underneath does.

### User Story 1 - One plugin contract, proven on the cheapest components (Priority: P1)

As the platform operator, I want every swappable component to follow one documented contract,
proven first on the smallest components (mail delivery, the investigator's model provider, the
billing provider, the secrets backend), so that the pattern is real code before it is applied to
anything customers depend on, and so that a deploy with no configuration change behaves exactly
as it does today.

**Why this priority**: Everything else in this feature copies this contract. Landing it on
components with few call sites proves the shape, the conformance suite and the guard test at
minimal risk, and removes known duplication (the model label table copied between the agent and
the API; the secrets factory copied into two modules; an unused command/query scaffolding
library that ships in every build).

**Independent Test**: Deploy with no configuration changes and confirm mail still sends over
SMTP, the investigator still runs on the default local model, the secrets backend still resolves
the same values, and every existing test passes. Then set one configuration value to select the
in-memory implementation of each port and confirm the conformance suite passes against it.

**Acceptance Scenarios**:

1. **Given** a deployment with no new configuration, **When** the services start, **Then**
   every port resolves to the implementation that was in use before this feature, and no user
   visible behaviour changes.
2. **Given** an unknown or half-configured value for a port's selector (for example a vault
   backend with no address), **When** the service starts, **Then** startup fails with a message
   naming the variable and the accepted values, and never silently falls back.
3. **Given** a new implementation of a port, **When** its author runs the port's conformance
   suite, **Then** the suite exercises every method and every documented error, and passes or
   fails without any Landfall-specific setup beyond the implementation itself.
4. **Given** a developer injects a concrete implementation by class where a token exists,
   **When** the test suite runs, **Then** a guard test fails and names the offending consumer.
5. **Given** the operator selects a vault-style secrets backend, **When** an integration
   credential is stored and read back, **Then** it round-trips through that backend and never
   touches the previous one.
6. **Given** the operator selects a different model provider, **When** an investigation runs,
   **Then** the investigator uses that provider and the model label shown to responders comes
   from one place, not a copied table.

---

### User Story 2 - Shared plumbing behind ports (Priority: P2)

As the platform operator, I want the key-value store, distributed locks, publish/subscribe, the
event bus, scheduled jobs, process bootstrap and widget execution to sit behind ports with
in-memory implementations, so that a design partner can bring their own bus or cache, tests do
not need live infrastructure, background-job ownership is enforced by the system rather than by
copied guard code, and widget code runs in the isolated executor that already exists instead of
in-process.

**Why this priority**: These are the seams with the most duplicated code (fifteen hand-built
cache clients, ten copies of the job-ownership guard on scheduled sweeps, five near-identical process
bootstraps) and the biggest correctness risk (two processes can both believe they own a
scheduled sweep). They are also prerequisites: the memory port and the trigger port in later
stories build on the bus and cache ports.

**Independent Test**: Run the full test suite with the in-memory bus and cache selected and
confirm it passes without Postgres-adjacent infrastructure for those concerns; start two
worker processes with the same role configuration and confirm each scheduled job runs in
exactly one of them; select the isolated widget executor and confirm a widget renders with the
same output as in-process.

**Acceptance Scenarios**:

1. **Given** the default configuration, **When** the services start, **Then** the bus, cache,
   locks and scheduler behave exactly as before, on the same backing services.
2. **Given** the in-memory bus and cache are selected, **When** unit and integration tests run,
   **Then** every test that only needs those concerns passes without external services.
3. **Given** two processes configured to own the same background role, **When** a scheduled job
   fires, **Then** exactly one process runs it and the other records that it deferred.
4. **Given** a process starts with a role it does not own, **When** a job for that role is
   defined, **Then** the job is registered but never runs there, and the process reports which
   roles it owns.
5. **Given** the isolated widget executor is selected, **When** the investigator adds a widget,
   **Then** the widget renders with identical output to in-process execution, and the process
   that holds credentials never runs widget code.
6. **Given** the investigator's tool wall is now a typed contract, **When** the agent loop is
   built for a run, **Then** every capability the agent can call is declared in one place and a
   missing or mistyped capability is a compile-time error, not a runtime surprise.

---

### User Story 3 - Replaceable organization memory (Priority: P3)

As a design partner's platform team, I want the organization memory to sit behind a storage
port and a retrieval port with a documented conformance suite, so that we can run Landfall on
our own memory layer or vector engine, while Landfall keeps deciding which claims are admitted
into memory.

**Why this priority**: The second brain is the motivating case for this feature and the only
real storage lock-in in the knowledge family. It comes after the plumbing stories because its
in-memory implementation and its tests depend on the cache and bus ports.

**Independent Test**: Select the in-memory memory backend, close an incident with admitted
claims, and confirm the investigator in a new incident is offered the same prior-incident
memory it would get from the default backend; run the conformance suite against the default,
the in-memory and the Zep backend.

**Acceptance Scenarios**:

1. **Given** the default configuration, **When** incidents close and new incidents open,
   **Then** memory extraction, relevance lookup, summaries and citations behave exactly as
   before.
2. **Given** a memory backend is selected whose declared embedding size differs from the
   embedding provider's, **When** the service starts, **Then** startup fails with a message
   naming both sizes.
3. **Given** any memory backend, **When** a claim that was never admitted reaches the memory
   boundary, **Then** it is rejected by the port, not by the backend.
4. **Given** the embedding provider is unavailable, **When** a relevance lookup runs, **Then**
   the result degrades to lexical matching and says so, on every backend.
5. **Given** the diagnosis flow records a citation, **When** the write happens, **Then** it goes
   through the memory port and is visible to the retrieval port, on every backend.
6. **Given** two organizations, **When** one queries memory, **Then** it never sees the other's
   entries, on every backend, and the conformance suite proves it.
7. **Given** the Zep backend is selected and reachable, **When** an incident closes with
   admitted claims, **Then** the entries and their validity windows are stored in Zep and a
   later relevance lookup returns them with the same shape the default backend produces.

---

### User Story 4 - Integrations that land on registries, not switch statements (Priority: P4)

As an integration author, I want telemetry sources, trigger sources, on-call providers and chat
channels to be added by registering one provider object, so that a new source needs one file
and one registration line, a vendor that ships a standard tool server can be connected with no
Landfall code, and channels an admin has already configured (Teams, Telegram) can actually
receive a message.

**Why this priority**: These are the seams customers hit first and the ones with the highest
edit cost today (eight to ten files per new trigger source, a nine-way credential switch for
telemetry, provider names in the on-call domain model). The on-call port has a deadline: a
widely used on-call product shuts down in April 2027 and its customers are migrating now.

**Independent Test**: Add a fake telemetry source, a fake trigger source and a fake on-call
provider through registration only and confirm each appears in the investigator's catalog, can
open an incident, and can resolve who is on call, respectively, with no edits outside the new
files. Connect a vendor's standard tool server and confirm its operations appear in the catalog.

**Acceptance Scenarios**:

1. **Given** the existing nine telemetry providers, **When** a tenant's connection is resolved,
   **Then** each provider is built by its own factory from the tenant's stored credentials, and
   the investigator's catalog is unchanged.
2. **Given** a vendor exposes a standard tool server, **When** an admin connects it, **Then**
   its read operations appear in the investigator's catalog as a telemetry source, and any
   operation that is not read-only is refused.
3. **Given** a new trigger source registered as one provider object, **When** its webhook
   arrives, **Then** the request is authenticated by the provider's declared method, size-limited
   by its declared cap, normalized by the provider, and opens an incident with the right entity
   and severity, with no edits to shared trigger code.
4. **Given** the existing trigger sources, **When** the two source vocabularies are unified,
   **Then** every source that could open an incident before still can, and the API contract
   lists exactly one source list.
5. **Given** an admin has connected Teams or Telegram, **When** a stakeholder update is approved
   through the comms gate, **Then** it is delivered on that channel.
6. **Given** the on-call port with the existing provider, **When** an incident needs the current
   responder, **Then** the answer and its provenance match today's behaviour, and no provider
   name appears in the shared on-call model.

---

### User Story 5 - Long-lived contracts others build on (Priority: P5)

As the platform operator and as an integration author, I want widget types, remediation
suggestions, authorization, the audit trail, feature flags and workflow execution to sit behind
ports, so that partners can ship widget packs, remediation suggestions can be enriched by
external dry-run tooling without ever gaining an execute path, customers can bring their own
authorization engine, the audit chain can be exported to a compliance system, rollouts can be
targeted per organization without a deploy, and a durable workflow engine can be evaluated
against the current runner.

**Why this priority**: These contracts are the ones third parties will build on, so they should
be designed last, after the pattern has been exercised on everything else. None of them is
blocking a customer today.

**Independent Test**: Register a new widget type from one plugin object and confirm the
investigator can request it and responders see it render; confirm the remediation port has no
execute operation by inspection and by a test that fails if one is added; select the in-memory
authorizer and confirm the permission tests pass; select a flag provider and confirm a flagged
capability toggles per organization.

**Acceptance Scenarios**:

1. **Given** a widget type registered as one plugin object, **When** the investigator requests
   it and a responder views the canvas, **Then** the request validates, the query template
   generates, and the widget renders, with no edits to the catalog, the renderer switch or the
   code generator.
2. **Given** the remediation port, **When** any implementation is loaded, **Then** it can
   describe and dry-run a suggestion and cannot apply one; a test asserts no execute-shaped
   operation exists.
3. **Given** the authorization port with the in-memory implementation, **When** the existing
   permission tests run, **Then** they pass, and the default implementation still uses the
   current engine with the same model.
4. **Given** the audit port, **When** an entry is recorded, **Then** the hash chain verifies as
   before, and a second sink can receive the same entries for export.
5. **Given** a feature-flag provider is selected, **When** a flag is toggled for one
   organization, **Then** only that organization sees the change, without a deploy; with no
   provider selected, plan entitlements and environment values behave as they do today.
6. **Given** the workflow port, **When** a workflow runs on the default runner, **Then** its
   steps execute as before; a second runner can be selected for evaluation without changing
   workflow definitions.

---

### Edge Cases

- A selector variable is set to a value that will exist in a later phase but is not yet
  implemented: startup fails naming the value as recognized but unavailable in this release.
- A port implementation needs a network handshake at boot and the endpoint is unreachable:
  startup fails rather than starting with a broken dependency.
- Two ports declare conflicting capabilities (embedding size, temporal support): startup fails
  naming both.
- A per-organization override selects a provider the organization has not configured: the
  request fails with a clear error and the process-level default is not silently used.
- The conformance suite is run against an implementation that partially supports the port: the
  suite reports which capabilities were skipped because the implementation declared it does not
  support them, and fails on any method the implementation claims to support but does not.
- A background job's owning process is absent from a deployment: the job is reported as
  unowned at startup of every process, not silently skipped.
- A third-party tool server exposes an operation with side effects: it is excluded from the
  investigator's catalog and the exclusion is logged.
- A widget pack registers a type name that already exists: registration fails at startup.
- A remediation implementation attempts to declare an execute-shaped capability: it cannot,
  because the port has no such member; the guard test covers accidental additions.

## Requirements *(mandatory)*

### Functional Requirements

**The contract (applies to every port in this feature)**

- **FR-001**: Every swappable component MUST expose a port that declares a `name` and a
  `capabilities()` description, and consumers MUST branch on capabilities, never on the name.
- **FR-002**: Every port MUST be selectable by exactly one validated configuration value whose
  default reproduces today's behaviour, so that a deployment with no configuration change is
  unaffected.
- **FR-003**: Selection MUST fail closed: an unknown value, a recognized but unavailable value,
  or a value missing its required companion settings MUST prevent the service from starting,
  with a message naming the variable and the accepted values.
- **FR-004**: An implementation that needs a connection at startup MUST establish it during
  selection, so that an unreachable dependency fails startup rather than the first request.
- **FR-005**: Every port MUST ship a conformance suite that any implementation can run, covering
  every method, every documented error, tenant isolation where the port carries tenant data,
  and capability-declared skips.
- **FR-006**: Every port MUST ship an in-memory implementation that passes its conformance suite
  and is usable by tests without external services, and that refuses to start in production.
- **FR-007**: A guard test MUST fail when any consumer depends on a concrete implementation
  where a port exists.
- **FR-008**: Where a component must vary per organization at request time, the port MUST
  support a per-organization resolver that reads the organization's configured provider, and
  the absence of a per-organization choice MUST fall through to the process-level default only
  where the port documents that as safe.
- **FR-009**: Safety invariants MUST be expressed in the port's shape: telemetry ports expose no
  write operation, the remediation port exposes no apply or execute operation, the memory port
  accepts admitted claims only, and the comms port cannot bypass the approval gate.
- **FR-010**: Where an open protocol exists for a port's concern, the port MUST be defined in
  that protocol's terms so that a compliant third party is an implementation without Landfall
  code.
- **FR-011**: All existing automated tests MUST continue to pass, and no product guardrail
  (suggest-only remediation, the comms approval gate, the credential proxy, tenant isolation,
  the widget sandbox) MAY be weakened by any port or implementation.
- **FR-012**: The architecture map at `docs/architecture/pluggability-map.md` MUST be updated
  as each port lands, so that the map's grades reflect the shipped state.

**Phase 0 (User Story 1)**

- **FR-013**: Mail delivery MUST sit behind a single-operation port with the current SMTP
  delivery as the default and an in-memory implementation for tests.
- **FR-014**: The investigator's model provider MUST sit behind a port selected by one
  configuration value that replaces every direct read of the current provider variable, with
  the current local-model default and the current cloud provider as the two shipped
  implementations, and the model label shown to responders MUST come from the port.
- **FR-015**: The billing provider MUST sit behind a port with the current provider as the only
  implementation; no billing behaviour changes (standing operator directive).
- **FR-016**: The unused command/query scaffolding and its projection base class MUST be removed
  from the build.
- **FR-017**: The secrets backend selector MUST be defined once and reused by every module that
  needs it, and the vault-style backend MUST be implemented against an open, self-hostable
  vault-compatible service and pass the secrets conformance suite.

**Phase 1 (User Story 2)**

- **FR-018**: Key-value storage, distributed locking and publish/subscribe MUST each sit behind a
  port, with the current cache service as the default and in-memory implementations, and every
  hand-built cache client MUST be replaced by the ports.
- **FR-019**: The event bus MUST sit behind a port with the current bus as the default and an
  in-memory implementation, and every direct dependency on the concrete bus MUST move to the
  port.
- **FR-020**: Scheduled jobs MUST be declared to a registry with an owning role, and the system
  MUST guarantee that a job runs only in a process that owns its role, reporting unowned jobs
  at startup.
- **FR-021**: The service entrypoints MUST share one bootstrap that wires telemetry, logging,
  realtime publishing, rate limiting and shutdown from a declaration, so that a new entrypoint
  is a declaration rather than a copy.
- **FR-022**: Widget execution MUST sit behind a port that can select in-process or the isolated
  executor, with in-process as the default and identical rendering output on both.
- **FR-023**: The investigator's capability wall (the set of operations the agent can call) MUST
  be a single typed contract shared by every place that constructs it.

**Phase 2 (User Stories 3 and 4)**

- **FR-024**: Organization memory MUST sit behind a storage port and a retrieval port, each
  declaring capabilities including embedding size and temporal support, with the current
  Postgres-backed behaviour as the default, an in-memory implementation, and a Zep (Graphiti)
  implementation selectable by the memory selector; all three MUST pass the memory conformance
  suite.
- **FR-025**: Startup MUST fail when the memory backend's declared embedding size and the
  embedding provider's size disagree.
- **FR-026**: Every write into memory, including citations recorded by the diagnosis flow, MUST
  pass through the storage port.
- **FR-027**: Telemetry source construction MUST move from a provider switch to per-provider
  factories registered by source id, each declaring its credential schema.
- **FR-028**: A generic telemetry source MUST be able to wrap any vendor tool server that speaks
  the standard tool protocol, exposing only its read-only operations to the investigator.
- **FR-028a**: The generic tool-server source MUST meet the integration Definition of Done in
  this feature: a docs-site setup guide with annotated screenshots of the connection flow, an
  update to the integrations architecture page, a locally runnable mock tool server seeded from
  a real read-only capture of one open-source vendor server, and an explicit note that
  incident-triggering does not apply because tool servers are read-only sources.
- **FR-029**: Trigger sources MUST be registered as provider objects that declare
  authentication method, body-size cap, detection, normalization, entity resolution and
  severity, and the two existing trigger-source vocabularies MUST be unified into one.
- **FR-030**: On-call reads and paging MUST sit behind a port with the current provider as the
  first implementation and no provider name in the shared on-call model.
- **FR-031**: Integration capabilities (on-call read, chat send and lookup, relay) MUST be
  exposed as capability ports rather than provider-named methods, and channels that are
  configured for Teams and Telegram MUST be able to deliver approved messages.

**Phase 3 (User Story 5)**

- **FR-032**: Widget types MUST be registered as plugin objects that carry validation, the
  agent-facing description, the query template mapping and the renderer, replacing the closed
  list and the renderer switch.
- **FR-033**: Remediation suggestions MUST sit behind a port that can describe and dry-run and
  has no apply or execute operation, with a test that fails if one is added.
- **FR-034**: Authorization MUST sit behind a port with the current engine and its current
  model as the default and an in-memory implementation that passes the permission tests.
- **FR-035**: The audit trail MUST sit behind a sink port with the current hash-chained store as
  the default, the naming conflict with the dashboard engine's audit sink resolved, and support
  for a second sink receiving the same entries.
- **FR-036**: Feature flags MUST be evaluated through an open flag-evaluation standard with a
  default provider that reproduces today's plan-entitlement and environment-value behaviour.
- **FR-037**: Workflow execution MUST sit behind a runner port with the current step runner as
  the default, so that a durable engine can be evaluated without changing workflow definitions.

### Key Entities

- **Port**: A named contract for one concern, with a capability description. Owns a
  conformance suite and at least two implementations (the production default and in-memory).
- **Implementation (driver)**: One concrete provider of a port, identified by name, declaring
  which capabilities it supports.
- **Selector**: The single configuration value that chooses an implementation for a port at
  process start, with a fail-closed validation rule and a default equal to today's behaviour.
- **Per-organization override**: An organization's stored choice of implementation for a port
  that varies by tenant, resolved per request.
- **Capability**: A declared feature of an implementation (embedding size, temporal support,
  read-only, dry-run) that consumers check before relying on it.
- **Conformance suite**: The port-owned test set every implementation runs.
- **Registry**: The set of implementations available for a port that supports several at once
  (telemetry sources, trigger sources, widget types, scheduled jobs).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A deployment upgraded with zero configuration changes shows no behaviour
  difference across the full existing automated test suite and the deployed walkthrough.
- **SC-002**: Every port in scope (at least 22) has a conformance suite and at least two passing
  implementations, one of them in-memory; the one exception is the remediation port, whose only
  shipped implementation is in-memory because a production implementation would need an execute
  path the product forbids.
- **SC-003**: Adding a new telemetry source, trigger source, on-call provider or widget type
  touches only new files plus one registration line; a reviewer can verify this from the
  change's file list.
- **SC-004**: A vendor tool server can be connected as a telemetry source by an admin with no
  code change, and its read operations appear in the investigator's catalog within one
  connection flow.
- **SC-005**: The number of hand-built cache clients drops from 15 to 0, copies of the
  job-ownership guard on scheduled sweeps from 10 to 0, and duplicated entrypoint bootstraps from 5 to 0.
- **SC-006**: Misconfiguring any selector fails startup within the health-check window with a
  message naming the variable, in 100% of cases covered by the selector tests.
- **SC-007**: The organization memory conformance suite passes on the default backend, the
  in-memory backend and the Zep backend, including tenant isolation and degraded retrieval.
- **SC-008**: Unit and integration tests that only need cache, bus, memory or authorization run
  without external services when the in-memory implementations are selected.
- **SC-009**: The architecture map's grade table shows no grade-D component that this feature
  claims to have ported.

## Assumptions

- The four-phase sequence in the architecture map is the delivery order; each phase is a
  prioritized user story and ships as its own pull request to `dev`, stacked in order, each
  leaving the product working (clarified 2026-09-06).
- "Today's behaviour" means `origin/dev` at `a67dcc7b`; the map's file and line citations are
  the baseline.
- The vault-style secrets backend targets an open, self-hostable, vault-API-compatible service;
  the operator will not run a commercial vault.
- Per-organization overrides are stored where integrations already store per-organization
  configuration; no new admin UI is required by this feature beyond exposing the choice where a
  provider is configured.
- The standard tool protocol for vendor tool servers is the one the platform already speaks for
  its own gateway and edge daemon; vendor servers that require interactive authentication are
  connected with a stored token.
- The billing port changes no billing behaviour and adds no billing capability, in line with
  the standing directive that billing work is frozen.
- The generic tool-server source is the one new externally facing integration in this feature
  and carries the full integration Definition of Done (clarified 2026-09-06); every other port
  wraps an integration that already exists.
- A Zep endpoint is available for the memory adapter's integration test (self-hosted Zep
  community edition in the local compose stack); the unit path uses a recorded fixture.
- Removing the unused command/query scaffolding does not change the event backbone: the
  timeline remains the source of truth and projections remain hand-written reactors.
- The isolated widget executor exists as a built and deployed process but today exposes only an
  info route and is not called; this feature adds its publish and render routes and a
  service-to-service token, wires it behind a port, and does not change its isolation technology.
