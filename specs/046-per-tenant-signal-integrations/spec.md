# Feature Specification: Per-Tenant Signal Integrations

**Feature Branch**: `046-per-tenant-signal-integrations`
**Created**: 2026-08-01
**Status**: Draft
**Input**: User description: "why didn't we just configure a new org on bootup with an integration to AWS, but just by using the AWS integration and let the user change it later — then we will be able to use the same routes and exactly the same logic that fetches CloudWatch raw logs. I don't want to manage duplicates."

---

## Why this exists

Every telemetry read in the product resolves its credentials from **one global, environment-level AWS
configuration**. `createPluginRegistry({ aws: config.aws, datadog: config.datadog })` is invoked from
three production sites, each building a module-scope singleton off `AppConfigService`:

| Site | |
|---|---|
| `apps/core-api/src/signals/signals.module.ts:41` | the main read path |
| `apps/core-api/src/dashboards/dashboards.module.ts:24` | widget data |
| `apps/sandbox-worker/src/sandbox/sandbox.module.ts:17` | widget codegen/execution, in a separate process |

(The superseded work described below adds a fourth at `signals.module.ts:50`. The factory itself lives at
`libs/signals/src/proxy/proxy.ts:35`, and its own comment says it "is the only place the raw credentials
are read" — a property this feature must preserve.)

**There is no per-tenant AWS configuration anywhere in the signals path.** Organization A and
organization B read the same AWS account, because there is only one.

Feature 041 already shipped the durable, tenant-scoped, RLS-protected home for exactly this
(`integration_configs`, migration `0017`, with secret *values* behind a `SecretsBackend` port and
`configWithSecrets(tenantId, id)` as the resolution primitive). Nothing in the signals path reads it.
It is consumed only by `IntegrationsService` for listing providers and running health checks.

There is also an asymmetry worth naming: **Datadog exists in both worlds** — it is a registered
integration adapter *and* a signals plugin — while **AWS exists only as env config**. The ten registered
providers are `mock`, `slack`, `pagerduty`, `opsgenie`, `telegram`, `teams`, `datadog`, `coralogix`,
`azure`, `gcp`. AWS is not among them, so today an organization *cannot* configure its own AWS even in
principle.

### The alternative this supersedes

An in-progress change (uncommitted at the time of writing: `signals.module.ts`, `signals.service.ts`,
`signals.controller.ts`, `live-data.ts`, `diagnosis.service.ts`, `incident-events.ts`, plus a new
`signals.service.spec.ts`) took the other route for feature 036's guided demo: add a **second global
registry** built from a new `config.demoAws`, and thread an `isSynthetic` flag — derived per incident
from its event-sourced `demo.marked{synthetic:true}` tag — through `invoke`, `resolveContext`,
`buildLiveDataPorts`, and the controller, so one incident can reach the demo sandbox while others reach
the real account.

It is careful work (five passing unit tests, an audit field recording which registry was reached), and
it is the wrong shape. It adds a **fifth** global registry to compensate for the absence of a per-org
one, and it must be threaded through every read path — of which **five were missed**:
`vetting/verification.service.ts:60`, `diagnosis/chat-reaction.service.ts:175`,
`live-metrics/live-metrics.service.ts:88`, `incidents/watcher/watcher.service.ts:169` and `:235`, plus
`libs/dashboard-engine/src/proxy/signals-data-proxy.ts` which holds the real registry directly. On those
paths the demo incident reads the organization's real AWS. `signals.module.ts`'s new comment already
asserts the guarantee ("each must always reach only its own AWS endpoint") that the code does not yet
provide.

**This feature deletes that whole mechanism.** If the registry is per-organization, the guided demo is
just an organization whose AWS integration happens to point at the sandbox — same routes, same
CloudWatch reads, same code, no branch anywhere. The operator's framing was exact: *"I don't want to
manage duplicates."*

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An organization reads its own AWS, and only its own (Priority: P1)

Telemetry reads for an organization resolve credentials from that organization's stored integration
configuration. Two organizations with different AWS accounts read different accounts, through the same
endpoints and the same code.

**Why this priority**: This is the multi-tenancy correctness the whole feature exists for, and it is a
real gap today rather than a hypothetical one. Nothing else can be built on a registry that is still
global.

**Independent Test**: Configure two organizations with two different AWS endpoints, issue the same read
against each, and confirm each reached its own — asserted at the boundary the call actually left
through, not by inspecting configuration.

**Acceptance Scenarios**:

1. **Given** two organizations with different AWS configurations, **When** the same read is issued for
   each, **Then** each call reaches only its own configured endpoint.
2. **Given** an organization with no AWS integration configured, **When** a read is issued, **Then** it
   fails in a defined, non-fabricating way — never silently falling back to another organization's
   credentials or to a global default (see FR-004).
3. **Given** an organization whose credentials are rotated, **When** the next read is issued, **Then** it
   uses the new credentials within the bound stated in FR-010.
4. **Given** a read for organization A, **When** it is resolved, **Then** organization B's credentials
   are never loaded into the resolving process for that call.

---

### User Story 2 - AWS becomes something an organization can configure (Priority: P1)

An administrator configures their own AWS/CloudWatch connection through the same integrations surface
that already exists for Slack, PagerDuty, Datadog and the rest — wizard, health check, stored config,
secrets in the secrets backend.

**Why this priority**: Also P1, because Story 1 is unreachable without it. AWS is absent from the
provider registry, so there is currently no way for an organization to express its own AWS at all. The
two ship together or neither is testable.

**Independent Test**: Configure AWS for one organization through the integrations surface, run its health
check, and confirm the stored configuration is what subsequent reads use.

**Acceptance Scenarios**:

1. **Given** an administrator on the integrations surface, **When** they list providers, **Then** AWS
   appears alongside the existing ten.
2. **Given** AWS configuration entered in the wizard, **When** it is saved, **Then** non-secret values
   persist in `integration_configs` and credential material goes **only to the `SecretsBackend`, never to
   a database column** (FR-032, upholding 041's rule).
3. **Given** credentials entered in the wizard, **When** they are saved, **Then** they are **verified
   against AWS first** and refused with an actionable message if they cannot authenticate (FR-027).
4. **Given** an administrator who prefers not to hand over long-lived keys, **When** they configure a
   connection, **Then** an assumed-IAM-role option is available (FR-026b).
5. **Given** a saved AWS configuration, **When** its health check runs, **Then** it reports reachability
   without persisting anything new.
6. **Given** a saved configuration missing a secret the record says is set, **When** it is resolved,
   **Then** it is rejected rather than used as a partial credential set (041's fail-closed rule).

---

### User Story 3 - The guided demo stops being a special case (Priority: P2)

A newly created organization is seeded with an AWS integration pointing at the hosted demo sandbox, so
feature 036's synthetic incident reads real-looking telemetry through the ordinary path. The
administrator can replace it with their own AWS whenever they like.

**Why this priority**: This is the operator's motivating case and what lets the parallel mechanism be
deleted — but it is only expressible once Stories 1 and 2 exist, and the product is correct without it.

**Independent Test**: Create an organization, confirm its demo incident's reads reach the sandbox
endpoint through the same code path as any other read, then replace the configuration with a different
one and confirm subsequent reads follow it.

**Acceptance Scenarios**:

1. **Given** a newly created organization, **When** the guided demo incident issues a read, **Then** it
   reaches the sandbox — with no incident-level branching anywhere in the path.
2. **Given** a seeded demo configuration, **When** the administrator views their integrations, **Then**
   its provenance is evident and it is not mistaken for something they configured (see FR-013).
3. **Given** an administrator who replaces the seeded configuration, **When** the next read is issued,
   **Then** it uses theirs.
4. **Given** the demo seeding fails, **When** an organization is created, **Then** creation still
   succeeds — best-effort exactly as 036's `DemoSeedService` already is.

---

### Edge Cases

- **The secrets backend is unavailable** mid-read. 041 propagates rather than degrading; this feature
  puts that failure on a far more frequent path.
- **A read arrives with no tenant in context** — a background job, a scheduled evaluation. Every current
  construction site is a singleton precisely because it never had to answer this. See FR-014.
- **`sandbox-worker` executes widget code** in a separate process from the request that authorized it,
  and builds its own registry today. Which tenant is it acting for, and how does it learn?
- **An organization is deleted** with secrets still in the backend — 041 lists purging as an open
  follow-up, and per-tenant AWS credentials make it materially worse.
- **The same organization is read concurrently** by an agent run, a widget refresh and a watcher poll.
- **A misconfigured organization** — plausible-looking credentials that authenticate but point at the
  wrong account. Nothing can detect this; the health check is the only signal and it is advisory.
- **`plantCtfFlags()` seeds against `AppConfigService.aws`** (036's T009). It writes into whatever
  account that resolves to, which after this change is the wrong question to be asking.
- **An organization configures Datadog but not AWS**, or the reverse — a partially configured registry
  must not fail reads for the source that *is* configured.

---

## Requirements *(mandatory)*

### Functional Requirements

**Resolution**

- **FR-001**: Telemetry reads MUST resolve their credentials from the calling organization's own stored
  integration configuration.
- **FR-002**: Resolution MUST be scoped by the tenant already present in the call's context, and MUST
  read through the tenant-scoped path so RLS applies. (RLS is genuinely enforced as of 2026-08-01 — the
  application now connects as the non-superuser `landfall_app` role.)
- **FR-003**: There MUST be exactly one place credentials are turned into a usable registry, preserving
  the property `createPluginRegistry`'s own comment claims today.
- **FR-004**: An organization with no configuration for a source MUST NOT fall back to another
  organization's credentials, nor to a global default.
  **RESOLVED (operator, 2026-08-02): "the agent shouldn't be querying AWS or any other integration if
  they don't exist and [aren't] configured in the system."**

  The answer is upstream of the one the question asked. An unconfigured source is not a read that fails
  — it is **a read that is never attempted**, because the source is not offered as a capability in the
  first place. See FR-033.

  A read that reaches an unconfigured source anyway MUST still fail closed with an explicit
  `not-configured` (distinguishable from "the provider is down"), but that path is **defence in depth**,
  not the normal way an organization without AWS behaves.
- **FR-005**: A partial credential set MUST be rejected rather than used, per 041's existing rule.

**AWS as a configurable integration**

- **FR-006**: AWS/CloudWatch MUST be registerable and configurable through the existing integrations
  surface, as the other providers are.
- **FR-007**: Its secret values MUST go only to the `SecretsBackend`; only the *names* of set secrets may
  be recorded alongside the non-secret configuration.
- **FR-008**: It MUST offer a health check consistent with the existing adapters.
- **FR-009**: Datadog's integration config and its signals-plugin config MUST become **one configuration
  per organization**. The signals plugin reads the same stored connection the integrations wizard writes;
  the global env-level Datadog config stops being a credential source (FR-028).
  **RESOLVED (operator, 2026-08-02): "for now let's start with one integration of Datadog per org."**

  So Datadog is deliberately capped at **one connection per organization** for this feature, even though
  the storage introduced by FR-021 can hold several. That is a scoping choice, not a structural limit:
  multi-connection exists because AWS needs it (several accounts), and Datadog can be lifted to it later
  by relaxing the cap alone.

  Existing Datadog configurations MUST survive — no re-entry of API keys, no migration of the values
  themselves.

**Multiple connections per provider**

- **FR-021**: An organization MUST be able to configure **more than one connection for the same
  provider** — several AWS accounts, and by the same rule several Datadog or Slack connections.
  **ADDED (operator, 2026-08-01)**: *"integrations can actually have multiple integration. For example,
  I want to connect a multiple AWS accounts."*

  This **contradicts the "no new schema" assumption below, and that assumption is now withdrawn.** Two
  places enforce one-connection-per-provider today and both must change:

  | | |
  |---|---|
  | `integration_configs` | `@@unique([tenantId, integrationId])` — one row per provider per tenant |
  | `secretRef()` | `landfall/tenants/{tenantId}/integrations/{integrationId}` — one secret path per provider per tenant, so two accounts would overwrite each other |

  A migration is therefore in scope, as is a discriminator in the secret namespace. Every consumer of
  `configWithSecrets(tenantId, id)` must additionally say *which* connection it means.

- **FR-022**: Each connection MUST carry a human-meaningful label, since an administrator will otherwise
  be unable to tell two AWS accounts apart. Labels are for humans and MUST NOT be used as identifiers in
  the resolution path.
- **FR-023**: A telemetry read MUST resolve to exactly one connection, deterministically.
  **RESOLVED (operator, 2026-08-01): fail closed on ambiguity.**
  - 0 connections → `not-configured`
  - 1 connection → use it
  - 2+ with none named → **refuse as `ambiguous`. Never guess.**
  - An explicit connection id always wins; a *missing* requested id is an error, **not** a fallback.

  Rejected: a per-organization default (a stale default silently reads the wrong account — the exact
  outcome FR-024 calls the worst available), incident-carried selection, and derivation from the resource
  identifier (only works where the identifier actually carries the account, which is not every read).

  **No default-connection column is to be added** — storing one would presume the answer this decision
  rejects.

  **Interaction with FR-035:** a *widget's* connection is fixed in its durable descriptor, so widget
  reads always name one explicitly and never reach the ambiguous case. This rule therefore governs the
  paths that do NOT go through a widget descriptor — the diagnosis agent's own reads, the watcher's
  polls, SLO evaluation. The two mechanisms complement each other; neither replaces the other.
- **FR-024**: Removing a connection MUST NOT orphan its secrets, and MUST NOT silently repoint reads that
  referenced it at a different account. Failing closed is required; silently reading the wrong AWS
  account is the worst outcome available here.
- **FR-025**: Existing single-connection configurations MUST survive the migration and keep working.

**How credentials are supplied, stored and reach the code that uses them**

Added by the operator 2026-08-01/02: *"an org should be able to connect to a couple of AWS accounts via
creds (AWS keys or AWS IAM access), the keys should be checked, and widgets should work with injected
creds or the service account, not env vars. The integrations shouldn't work with creds from env vars —
creds should be saved to the DB and be loaded or injected to widgets. Don't work with env vars from SSM
in any integration."* And: *"every org will have its own integrations, the application is SaaS."*

- **FR-026**: An AWS connection MUST support **both** credential styles:
  (a) **static keys** — access key id + secret access key, optionally a session token; and
  (b) **IAM role access** — an assumed role (role ARN + external id), so a customer can grant access
  without ever handing over long-lived keys.
  (b) is the form most enterprise customers will insist on, and it is also the only one that yields
  short-lived credentials by construction.
- **FR-027**: Credentials MUST be **verified against the provider at the moment they are saved**, and the
  result surfaced to the administrator. A connection that cannot authenticate MUST NOT be silently
  accepted and left to fail later inside an incident.
- **FR-028**: **No integration may read credentials from process environment variables.** This is
  absolute and applies to every provider, not only AWS. `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` and
  their per-provider equivalents MUST NOT be a credential source for tenant-facing work. Landfall is
  multi-tenant SaaS: a process-wide credential cannot be correct for more than one organization, so an
  env-sourced credential is not a fallback but a bug.
- **FR-029**: The SSM-populated `.env` MUST NOT carry tenant integration credentials. SSM keeps its role
  for **platform** configuration (database URL, session secret, the platform's own AWS identity); it
  stops being a place customer cloud credentials live.
- **FR-030**: Widget code MUST receive a **capability token**, never a credential.

  ⚠️ **Corrected 2026-08-02.** This requirement previously read *"widget code MUST receive credentials by
  injection at execution time."* That was wrong, and the operator's design replaces it: **no cloud
  credential is injected into the sandbox at all.** The widget is issued a token that authenticates it to
  *Landfall*, names an organization + integration + connection, and buys it nothing anywhere else. The
  backend performs the provider call. See FR-035–FR-040.
- **FR-031**: Credentials MUST be encrypted at rest and MUST NOT be readable from a plain database dump.

  ⚠️ **Correction to the instruction as given.** The operator asked for credentials "saved hashed to the
  DB". **Hashing cannot be used here.** A hash is one-way by definition; these credentials must be
  presented back to AWS in their original form, so they must be **encrypted** (reversible with a key held
  elsewhere), not hashed. Hashing is right for passwords, which are only ever *compared*. This is a
  correction of mechanism, not of intent — the intent (never plaintext at rest) is carried through.

- **FR-032**: Credential material MUST live in the `SecretsBackend`, **never in Postgres**.
  **RESOLVED (operator, 2026-08-02): "use the secrets backend, don't put creds in Postgres."**

  This upholds feature 041's existing rule rather than reversing it —
  `secrets-backend.port.ts`: *"Where per-tenant integration secret VALUES live. **Never Postgres.**"*
  `integration_configs` therefore continues to hold **only** non-secret configuration plus the *names* of
  the secret fields that are set, exactly as 041 designed it. **No encrypted credential column is added
  to any table.**

  Consequences, accepted:
  - A database dump, backup or read replica contains **no credential material at all** — SC-016 holds by
    construction rather than by encryption being correct.
  - Encryption at rest, key management and key rotation are the secret manager's responsibility, not
    Landfall's. There is no envelope-encryption scheme to design, and no key for Landfall to lose.
  - Each distinct credential costs one secret-store read, bounded by FR-010's 60-second cache.
  - The backend is a **port**, so this decision is not a bet on AWS Secrets Manager specifically. The
    shipped adapter is `AwsSecretsManagerBackend`, reachable via `AWS_ENDPOINT_URL` so it runs against
    LocalStack in dev and CI; `InMemorySecretsBackend` refuses to construct when `NODE_ENV=production`;
    a Vault adapter remains an open 041 follow-up (`INTEGRATION_SECRETS_BACKEND=vault` currently throws).

  Note the distinction this preserves: **FR-028/FR-029 forbid credentials arriving from the process
  environment.** They say nothing about the secret store, which is a per-tenant, access-controlled,
  audited service reached at runtime — the opposite of a process-wide env var. Using it is what makes
  per-organization credentials possible in the first place.

**What the agent is allowed to know exists**

- **FR-033**: The set of telemetry sources offered to the diagnosis agent, to widget code, and to the UI
  MUST be **derived from the organization's own configured connections**. A source the organization has
  not configured MUST NOT appear as an available capability, and MUST NOT be reachable by the agent's
  discovery port.

  Today `listPlugins()` takes **no tenant argument at all** (`signals.service.ts:41`) — it enumerates
  whatever the process-wide registry happens to have connected. Every organization is therefore told
  about every plugin, configured or not, and the agent's `discover` port
  (`diagnosis/live-data.ts`) will let it invoke any source/operation pair it likes.

  This matters beyond tidiness. An agent told that CloudWatch exists **will** try to use it, spend a turn
  on a failing call, and then reason about the failure — producing a finding shaped by an error that is
  really just "this customer never connected AWS". Withholding the capability is both cheaper and more
  truthful than letting the call fail well.

- **FR-034**: Adding or removing a connection MUST change the offered capability set without a restart —
  the agent's view of what exists follows the organization's configuration, bounded by FR-010's cache.

**How widgets get data — the capability token (operator design, 2026-08-02)**

*"When a widget gets created he should get injected with a token. When the widget calls the backend he
should use the token which resolves to org and integration — integration in the case of AWS should be AWS
and the account the widget wants to query. Then the backend gets the raw logs/metrics the widget needs and
returns [them to] the widget. Widget shouldn't call the actual integration."*

This makes the credential wall a **network boundary** instead of a function call. `SignalsDataProxy`
already says it *"holds NO credentials itself"* — true, but it holds a `PluginRegistry` that does, in the
same process. Under this design, untrusted code is on the far side of a hop it cannot reach across.

- **FR-035**: Two artifacts with two lifetimes, and they MUST NOT be conflated:
  - the **widget descriptor** — organization, integration, connection, declared resource scope — is
    **durable**, stored with the dashboard as part of event-sourced state, and MUST outlive the incident;
  - the **token** is **ephemeral**, minted when a viewer actually opens the widget, and MUST NOT be
    embedded in the stored widget module.

  This is what lets a war room from months ago render its widgets and history (the operator's
  requirement) **without** a standing credential existing anywhere. A render is a mint. A non-expiring
  token baked into a module would be a bearer credential that works forever if it leaks — precisely what
  this feature removes.

- **FR-036**: The token MUST be a **capability, not a parameter set**. Organization, integration,
  connection and permitted resources are **claims**, verified server-side. Widget code MUST NOT be able
  to influence any of them — it cannot name another organization, another account, or a resource outside
  its declared scope.
- **FR-037**: The token MUST be audience-bound to the widget-data endpoint and refused by every other
  interface — it is a different credential family from a session, exactly as feature 042 requires of the
  connector's token.
- **FR-038**: The token MUST be minted from **the viewer's own session** plus the stored descriptor, so a
  viewer never obtains more data reach than they already have. This satisfies `PRODUCT_PLAN` §6's
  *"enforced per-viewer"* **by construction** rather than by remembering to check — and it means a guest
  in a war room does not inherit the widget creator's reach.
- **FR-039**: Removing a connection MUST cause subsequent mints naming it to fail closed (FR-024). A
  widget whose connection no longer exists MUST report that plainly and MUST NOT be repointed at a
  different account.
- **FR-040**: The sandbox MUST have **no provider credentials, no secret-store access, no database
  access, and no network path to any cloud provider**. Its only egress is to Landfall.
- **FR-041**: Every widget data fetch MUST be rate-limited and audited server-side, identifying the
  organization, connection, viewer and resource — the same guarantees the direct read path has.
- **FR-042**: A widget descriptor MUST name exactly one connection (FR-035). When the **agent** builds a
  widget autonomously, it MUST **infer that connection from incident context** — the alarm, entity or
  resource identifier the incident concerns.
  **RESOLVED (operator, 2026-08-02): agent infers per widget from context.**

  Chosen for flexibility: an incident can genuinely span two accounts, and per-widget inference handles
  that where a single per-incident pin would not.

  The accepted risk is that **inference can be wrong**, and a wrong inference means a chart quietly
  showing another account's data mid-incident. FR-024 calls that the worst outcome available, so the
  choice is admitted only with these three constraints, which convert a silent error into a visible one:

  - **FR-042a**: The inferred connection MUST be written into the durable descriptor. Inference happens
    **once, at build time** — never re-evaluated per render, so a widget cannot change which account it
    reads after a human has looked at it.
  - **FR-042b**: The resolved connection MUST be **visible on the widget itself**. A responder must be
    able to see that a chart is showing `staging` without opening a descriptor. This is what makes a bad
    inference correctable rather than misleading.
  - **FR-042c**: Inference MUST **fail closed**. If context yields no connection, or more than one
    equally, the agent MUST NOT pick arbitrarily — the widget is built unresolved and renders as needing
    a choice, exactly as FR-023 refuses an ambiguous read. Guessing is never permitted; the fallback is
    to ask.

  What the agent inferred *from* SHOULD be recorded with the descriptor, so a wrong inference can be
  diagnosed rather than merely observed.

  Only arises when an organization has more than one connection for a provider — with exactly one,
  FR-023's single-connection rule already answers it.

**Cost of moving credentials onto the read path**

- **FR-010**: Credential resolution MUST NOT make telemetry reads unacceptably slow or expensive.
  Feature 041 deliberately shipped **no caching**, reading through to the secret manager at each point of
  use, on the stated rationale that "the read paths are low-frequency (a health check the admin triggers,
  an on-call lookup, a Slack send behind the approval gate)". **This feature invalidates that premise** —
  agent runs, widget refreshes and watcher polls are none of those things.
  **RESOLVED (operator, 2026-08-01): 60 seconds.** One number, three meanings, all accepted:
  a resolved credential may be reused for up to 60s; a rotated credential stays live for up to 60s; and
  plaintext may sit in process memory for up to 60s. Rotations are rare and a restart flushes the cache,
  so both costs are operationally trivial — while removing a secret-store round trip from every read,
  which matters most during an incident, when the agent, widgets and watcher all poll.

  The cache MUST be **in-process**, not Redis: the shared store holds no plaintext tenant cloud
  credentials today and this must not be the change that puts them there. It MUST be keyed by
  `(tenantId, integrationId, connectionId)` so no cache hit can cross an organization.
- **FR-011**: A rotated credential MUST take effect within the FR-010 bound, and that bound MUST be
  stated where an operator will see it.
- **FR-012**: Resolution MUST NOT hold plaintext credentials beyond what FR-010 permits.

**Seeding the demo**

- **FR-013**: A newly created organization MUST be seeded with an ordinary AWS integration whose endpoint
  is the LocalStack sandbox, and the guided demo MUST run through it.
  **RESOLVED (operator, 2026-08-01)**: *"we should keep the flow not having one path for them or another
  path to work with the real AWS integration, but just use AWS integration with a configured LocalStack
  out of the box when an organization starts and then walk through the demo."*
  There is therefore **no demo-specific provider, no demo marker in the read path, and no separate code
  path** — it is the AWS integration, configured to point somewhere else. The administrator edits or
  replaces it exactly as they would any integration. Any "this is the starter sandbox" affordance is
  presentational only and MUST NOT be consulted when resolving credentials.
- **FR-014**: Reads that legitimately have no organization context MUST have a defined behaviour.
  **RESOLVED (operator, 2026-08-02): the sandbox never holds credentials and never calls a provider.**

  `sandbox-worker` does not need an organization context because it does not resolve credentials at all.
  It receives a capability token with the widget, calls **Landfall** for data, and Landfall — which does
  have the organization context — performs the provider call. The worker requires no `PersistenceModule`,
  no secret-store access, and **no network reachability to any cloud provider**; outbound HTTPS to
  Landfall is sufficient.

  This removes the last global-credential construction site on a tenant-facing path, so the duplication
  is genuinely gone rather than documented as a residual. `remediation.service.ts` (writes) remains out
  of scope — a different trust decision, worth its own spec.
- **FR-015**: Seeding MUST be best-effort — a failure MUST NOT prevent an organization being created.

**Deleting the parallel mechanism**

- **FR-016**: The second, demo-only registry and its per-incident selection MUST NOT ship. Specifically:
  no `DEMO_PLUGIN_REGISTRY`, no `config.demoAws`, and no `isSynthetic` threaded through the read path.
- **FR-017**: After this feature there MUST be no code path that selects a telemetry backend by anything
  other than the calling organization's configuration.
- **FR-018**: Existing organizations MUST keep working across the change.
  **RESOLVED (operator, 2026-08-02): "don't worry about that, we are only in demo."**

  **No backfill.** No migration copies the env-level AWS account into any organization's record — which
  would have been the opposite of the isolation this feature builds. An organization that exists at
  cutover and has configured nothing simply has no AWS connection, and behaves per FR-004/FR-033: AWS is
  not offered as a capability and nothing attempts to read it.

  This is safe *because* the product is pre-customer: at time of writing exactly one organization
  (`landfall`) exists, and the demo seeding (FR-013) gives every newly created organization a working
  connection anyway. **If that stops being true before this ships — if real customer organizations exist
  and depend on the env-level account — this decision must be revisited**, because "no backfill" would
  then mean "every existing customer silently loses telemetry".

**Not regressing**

- **FR-019**: The existing read endpoints, request shapes and response envelopes MUST be unchanged.
- **FR-020**: Audit records for telemetry reads MUST continue to identify what was read, on whose
  behalf, and now against which organization's configuration.

### Key Entities

- **Organization telemetry configuration**: one organization's connection details for a telemetry source.
  Already modelled by 041's `integration_configs` + `SecretsBackend`; this feature adds AWS as a source
  and puts it on the read path.
- **Resolved registry**: the credentialed reader for one organization at one moment. Derived, never
  stored; lifetime governed by FR-010/FR-012.
- **Seeded demo configuration**: an organization telemetry configuration created at organization-creation
  time pointing at the shared sandbox. Ordinary configuration, distinguished only by provenance.

- **Connection**: one configured instance of a provider for one organization — e.g. "AWS – production",
  "AWS – staging". New concept, introduced by FR-021.

**A schema change IS required** — this reverses the original draft. `integration_configs` is unique on
`(tenantId, integrationId)` and `secretRef()` namespaces one secret path per provider per tenant, so
neither can hold two AWS accounts. A migration adding a connection identity, and a discriminator in the
secret namespace, are both in scope (FR-021).

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Two organizations configured with different AWS endpoints read only their own, asserted at
  the outbound boundary.
- **SC-002**: No telemetry read resolves credentials from process-level environment configuration —
  `createPluginRegistry` has no caller that passes environment-derived AWS credentials on a request path.
- **SC-003**: AWS appears in the provider listing and can be configured, health-checked and used
  end-to-end by an organization administrator.
- **SC-004**: A credential rotation takes effect within the FR-010 bound, demonstrated rather than
  asserted.
- **SC-005**: Telemetry read latency stays within the FR-010 bound at the read frequency an active
  incident produces — measured, with the measurement recorded.
- **SC-006**: The guided demo reads the sandbox with **zero** incident-level branching: no `isSynthetic`
  parameter, no second registry, and no reference to `config.demoAws` anywhere in the tree. The demo is
  served by the ordinary AWS integration, and removing every demo-specific line from the read path
  changes nothing about whether it works.
- **SC-011**: One organization can hold two AWS connections to different accounts simultaneously, and a
  read against each reaches the right account — asserted at the outbound boundary, not by configuration
  inspection.
- **SC-012**: An organization configured before this feature keeps working across the migration with no
  administrator action — for Datadog, whose existing configurations are preserved. AWS has no
  pre-existing per-org configuration to preserve (FR-018: no backfill).
- **SC-013**: No tenant integration credential is readable from process environment variables. Asserted
  statically: no integration or signals code path reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` or a
  per-provider equivalent from the environment.
- **SC-014**: A credential saved through the integrations surface is verified against the provider before
  it is accepted, and an unusable one is refused with a message the administrator can act on.
- **SC-015**: An organization can connect two AWS accounts by two different methods — one static key pair,
  one assumed IAM role — and reads against each reach the right account.
- **SC-016**: A database dump contains no credential material at all — holds by construction under
  FR-032, since nothing writes credentials to Postgres in the first place.
- **SC-017**: Widget execution receives credentials by injection and cannot obtain a credential for any
  organization other than the one it is executing for.
- **SC-018**: An organization with no AWS connection is never offered AWS as a capability — the agent
  does not attempt a CloudWatch call, and no failing read appears in that incident's timeline.
- **SC-019**: The capability list returned for two organizations with different configured providers
  differs accordingly, and neither includes a provider it has not configured.
- **SC-020**: A war room closed months earlier renders its widgets with live data, using a token minted
  at view time — with no token, credential or secret persisted in the stored widget module.
- **SC-021**: The sandbox has no provider credential, no secret-store access, no database access and no
  cloud egress. Asserted structurally, not by inspection of behaviour.
- **SC-022**: A widget presenting a token for organization A cannot obtain data for organization B, nor
  for a connection or resource outside its claims — attempted at the endpoint, refused there.
- **SC-023**: A viewer with narrower access than the widget's creator gets their own reach, not the
  creator's (FR-038).
- **SC-024**: A widget whose connection has been removed reports that plainly and reads nothing.
- **SC-025**: Every rendered widget shows which connection it is reading from, so a mis-inferred account
  is visible without inspecting anything (FR-042b).
- **SC-026**: When incident context does not determine a single connection, the agent builds the widget
  unresolved rather than picking one — asserted with a context that names two accounts and one that names
  none (FR-042c).
- **SC-007**: An organization with no configuration for a source gets FR-004's defined behaviour, and
  never another organization's data.
- **SC-008**: Every pre-existing signals, dashboards and diagnosis test still passes, and the read
  endpoints' contracts are unchanged.
- **SC-009**: A partial credential set is refused, extending 041's existing guarantee to this path.
- **SC-010**: The five read paths the superseded approach missed —
  `vetting/verification.service.ts`, `diagnosis/chat-reaction.service.ts`,
  `live-metrics/live-metrics.service.ts`, `incidents/watcher/watcher.service.ts`, and
  `libs/dashboard-engine`'s data proxy — all resolve per-organization, **without** any of them having
  been individually threaded. If any needs bespoke wiring, the design has not actually removed the
  duplication.

---

## Assumptions

- **Landfall is multi-tenant SaaS and every organization brings its own integrations** (operator,
  2026-08-02). There is therefore no such thing as a correct process-wide credential, and no global
  fallback should exist to inherit — which is why FR-028 forbids env-sourced credentials outright rather
  than merely deprecating them.
- 041's `integration_configs` remains the home for non-secret configuration, and its `SecretsBackend`
  remains the home for secret material (FR-032, decided 2026-08-02). This feature adds a consumer and a
  provider, not a second store.
- RLS genuinely enforces tenant scoping now. Verified live on `dev` 2026-08-01: the application connects
  as `landfall_app` (NOSUPERUSER, NOBYPASSRLS), and a query under a foreign tenant context returns zero
  rows where it previously returned data. Before that fix, per-tenant credential reads would have been
  enforced by application code alone.
- `PluginRegistry`'s own interface does not need to change — only who constructs it, with what, and how
  often.
- The demo sandbox stays a shared, unauthenticated LocalStack instance with dummy credentials (036).
- The `partial` + `error` envelope is already the established way telemetry reads degrade, so a
  configuration failure has somewhere sensible to land — subject to FR-004.
- No new external dependency is expected. A cache, if FR-010 requires one, should use something already
  adopted (Redis/Valkey is deployed) rather than introducing a new component.

---

## Out of Scope

- Reworking `PluginRegistry` or the plugin interface itself.
- Adding telemetry sources beyond AWS and the existing Datadog.
- The Vault `SecretsBackend` adapter — 041 left the port with `vault` throwing, and that is unchanged.
  FR-032 makes the port load-bearing for every tenant credential, which raises the value of a second
  adapter, but building one is still a separate piece of work.
- Purging a deleted organization's secrets — a real 041 follow-up this makes more pressing, but a
  separate concern.
- Feature 036's wizard, seeding mechanics and archive behaviour, except where FR-013 touches them.
- Per-user or per-incident credential scoping. The boundary here is the organization.
- Retro-fitting per-tenant configuration to non-telemetry integrations (Slack, PagerDuty, …) — they
  already read per-tenant config correctly; this feature is about the telemetry path that does not.

---

## Open Questions for `/speckit.clarify`

**None — every question is resolved.** The spec is ready for `/speckit.plan`.
   **RESOLVED:** FR-042 (agent infers per widget, fail-closed and visible),
   FR-014 (sandbox holds no credentials — capability-token design),
   FR-013 (single path, LocalStack out of the box),
   FR-023 (fail closed on ambiguity), FR-010 (60-second cache), FR-032 (SecretsBackend, never Postgres),
   FR-004/FR-033 (an unconfigured source is not offered, so never queried), FR-009 (one Datadog
   connection per organization for now), FR-018 (no backfill — pre-customer).

---

## Notes carried from the session that produced this spec (2026-08-01)

Verified by reading the tree, so the next session need not re-derive it:

- `createPluginRegistry` has exactly **three** production invocation sites, all module-scope singletons
  from `AppConfigService`: `signals.module.ts:41`, `dashboards.module.ts:24`,
  `apps/sandbox-worker/src/sandbox/sandbox.module.ts:17`. The superseded WIP adds a fourth at
  `signals.module.ts:50`. The factory is defined at `libs/signals/src/proxy/proxy.ts:35` and
  `SignalsProxyConfig` is `{ aws, datadog }`.
- The four read paths the superseded approach missed contain **zero** references to `isSynthetic` —
  confirmed by grep, which is what makes them silently fall through to the real registry.
- The integrations registry holds **ten** adapters — `mock`, `slack`, `pagerduty`, `opsgenie`,
  `telegram`, `teams`, `datadog`, `coralogix`, `azure`, `gcp` — assembled in
  `integrations.service.ts:50`. **AWS is not one of them.**
- `IntegrationsService.configWithSecrets(tenantId, id)` already exists (private,
  `integrations.service.ts:153`) and is the natural resolution primitive.
- `SecretsBackend` is an abstract class with `put` / `get` / `delete`, and `secretRef(tenantId,
  integrationId)` namespaces entries under `landfall/tenants`.
- 041's caching rationale is at `specs/041-durable-config-store/research.md` §6 and is quoted in FR-010
  because this feature invalidates its premise.
- The superseded WIP is uncommitted on `main` (7 modified files + `signals.service.spec.ts`, 108 lines,
  5 passing tests). It typechecks and its tests pass — it is not broken, it is the wrong shape. Discard
  rather than finish; nothing depends on it.
- 036's `tasks.md` has zero open and zero checked boxes, and never mentions registry routing — the
  superseded work was untracked.
