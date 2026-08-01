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
   persist in `integration_configs` and secret values go only to the secrets backend — never a database
   column (041's FR-013).
3. **Given** a saved AWS configuration, **When** its health check runs, **Then** it reports reachability
   without persisting anything new.
4. **Given** a saved configuration missing a secret the record says is set, **When** it is resolved,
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
  [NEEDS CLARIFICATION: what does a read against an unconfigured source return — an explicit "not
  configured" that the UI can render, or the existing `partial` + `error` envelope that
  `PluginRegistry.invoke` already produces for failures? The latter reuses machinery callers already
  handle; the former distinguishes "you have not set this up" from "your provider is down", which is a
  materially different message.]
- **FR-005**: A partial credential set MUST be rejected rather than used, per 041's existing rule.

**AWS as a configurable integration**

- **FR-006**: AWS/CloudWatch MUST be registerable and configurable through the existing integrations
  surface, as the other providers are.
- **FR-007**: Its secret values MUST go only to the `SecretsBackend`; only the *names* of set secrets may
  be recorded alongside the non-secret configuration.
- **FR-008**: It MUST offer a health check consistent with the existing adapters.
- **FR-009**: Datadog is already both an integration adapter and a signals plugin. The two MUST end up
  describing one configuration per organization, not two that can disagree.
  [NEEDS CLARIFICATION: is the existing Datadog *integration* config the same thing the Datadog *signals
  plugin* should consume? If so this feature unifies them and must not break existing Datadog
  configurations; if not, the difference needs stating, because two Datadog configs per org is exactly
  the duplication this feature exists to remove.]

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
  [NEEDS CLARIFICATION: **which one?** This is the question FR-021 reopens. Collapsing demo-vs-real into
  one path removed a *binary* choice; supporting N accounts reintroduces an *N-way* one — now
  user-configured rather than product-invented, which is better, but it still has to be answered.
  Candidates: a per-organization default connection with explicit override; selection carried on the
  incident (which entity/account it concerns); selection carried on the widget or signal descriptor; or
  derived from the resource being read (an ARN names its account). The last is the only one that needs no
  new user-facing concept, but it only works where the resource identifier actually carries the account.]
- **FR-024**: Removing a connection MUST NOT orphan its secrets, and MUST NOT silently repoint reads that
  referenced it at a different account. Failing closed is required; silently reading the wrong AWS
  account is the worst outcome available here.
- **FR-025**: Existing single-connection configurations MUST survive the migration and keep working.

**Cost of moving credentials onto the read path**

- **FR-010**: Credential resolution MUST NOT make telemetry reads unacceptably slow or expensive.
  Feature 041 deliberately shipped **no caching**, reading through to the secret manager at each point of
  use, on the stated rationale that "the read paths are low-frequency (a health check the admin triggers,
  an on-call lookup, a Slack send behind the approval gate)". **This feature invalidates that premise** —
  agent runs, widget refreshes and watcher polls are none of those things.
  [NEEDS CLARIFICATION: what is the acceptable staleness window after a credential rotation, and the
  acceptable duration for plaintext credentials to stay resident in process memory? 041 named both as the
  reasons it declined to cache. Both must be answered together; a cache TTL is the same number as a
  rotation-staleness window.]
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
  [NEEDS CLARIFICATION: which paths are these, and what do they do? `sandbox-worker` builds its own
  registry in a separate process; SLO evaluation runs on a schedule. Candidates: pass tenant explicitly
  through those boundaries, or declare them out of scope and leave them on env config — which would
  preserve exactly the duplication this feature removes, so it needs stating rather than defaulting.]
- **FR-015**: Seeding MUST be best-effort — a failure MUST NOT prevent an organization being created.

**Deleting the parallel mechanism**

- **FR-016**: The second, demo-only registry and its per-incident selection MUST NOT ship. Specifically:
  no `DEMO_PLUGIN_REGISTRY`, no `config.demoAws`, and no `isSynthetic` threaded through the read path.
- **FR-017**: After this feature there MUST be no code path that selects a telemetry backend by anything
  other than the calling organization's configuration.
- **FR-018**: Existing organizations MUST keep working across the change.
  [NEEDS CLARIFICATION: what happens to organizations that exist when this ships and have no AWS
  configuration, given that today they all implicitly use the env-level account? A migration that seeds
  every existing organization with the current global config preserves behaviour but silently copies one
  account's credentials into every tenant's record — which is the opposite of the isolation being built.]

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
  administrator action.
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

- 041's `integration_configs` + `SecretsBackend` is the right home. This feature adds a consumer and a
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
- Purging a deleted organization's secrets — a real 041 follow-up this makes more pressing, but a
  separate concern.
- Feature 036's wizard, seeding mechanics and archive behaviour, except where FR-013 touches them.
- Per-user or per-incident credential scoping. The boundary here is the organization.
- Retro-fitting per-tenant configuration to non-telemetry integrations (Slack, PagerDuty, …) — they
  already read per-tenant config correctly; this feature is about the telemetry path that does not.

---

## Open Questions for `/speckit.clarify`

1. **FR-023 — which connection a read resolves to**, once an organization has several for one provider.
   Newly opened by FR-021 and equal in weight to the caching question: an ambiguous answer means reads
   silently hit the wrong AWS account.
2. **FR-010 — the caching decision.** The load-bearing one. 041 declined to cache and wrote down exactly
   why; this feature breaks that reasoning by moving credential resolution onto a hot path. Acceptable
   rotation staleness and acceptable in-memory residency are the same decision and must be answered
   together.
3. **FR-014 — what happens to callers with no tenant context**, `sandbox-worker` above all. If the answer
   is "leave them on env config", the feature does not fully remove the duplication and should say so
   plainly.
4. **FR-018 — existing organizations at cutover**, and whether seeding them from the current global
   configuration is acceptable.
5. **FR-009 — whether Datadog's integration config and signals-plugin config become one thing.**
   (FR-013 is now RESOLVED — see the requirement.)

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
