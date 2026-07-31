# Feature Specification: Durable, Secret-Manager-Backed Integration ConfigStore

**Feature Branch**: `impl/041-durable-config-store` (originally authored as `035-durable-config-store` on `autopilot/slot-1`, PR #128; renumbered on the rebase onto `main`)
**Created**: 2026-07-29
**Status**: Implemented (all 35 tasks; US1+US2+US3+Polish)
**Input**: GitHub issue #120 — "Durable Vault-backed ConfigStore (carried from 018 T014)". Replace the dev/test-only `InMemoryConfigStore` with a durable implementation **behind the same port**: non-secret integration config + health history persisted to Postgres (tenant-scoped, RLS), and secret VALUES to the External Secrets / Vault path from feature 010. Blocks `033-buzz-integration`, which needs somewhere safe to hold each agent's secp256k1 keypair.

## Clarifications

### Session 2026-07-29

*(Run unattended by the autopilot; ambiguities resolved as informed decisions per `.specify/autopilot/runbook.md` §Clarify. None of these is a genuine design-level fork with no reasonable default, so none was escalated to `state.json.blockedOn`.)*

- Q: The issue says "the External Secrets / Vault path from feature 010" — but the External Secrets Operator (ESO) is a Kubernetes controller that *syncs* platform secrets **into** the cluster at boot; it has no runtime write API, so a tenant admin typing a Datadog API key into the wizard cannot be served by ESO alone. Which secret store actually holds per-tenant integration credentials? → A: **The upstream secret manager that ESO is already pointed at, written directly through a new `SecretsBackend` port.** `deploy/external-secrets/cluster-secret-store.yaml` configures **AWS Secrets Manager** as the backend today (with Vault documented as a swap of `spec.provider`), so the shipped adapter targets AWS Secrets Manager through the existing `@aws-sdk` + `AWS_ENDPOINT_URL` path — which also means it runs against the **LocalStack** container already in `deploy/docker/docker-compose.yml` and the existing `startLocalStack()` test fixture, so the whole path is verifiable offline with **no real cloud credentials** (an autopilot hard guardrail). A HashiCorp Vault KV v2 adapter is a drop-in second implementation of the same port — specified in the contract, **not built in this slice**. Rationale: this keeps one secret-manager story across platform secrets (ESO) and tenant secrets (this port), and adds no new infra component to operate.
- Q: Is an integration-config change an incident-timeline event (Principle IV, event-sourced truth)? → A: **No — it is org-admin configuration, audited by the existing global `AuditInterceptor`.** This mirrors the precedent already set for `Organization.guestJoinEnabled` (feature 024) and `SloDefinition` (feature 032): admin-managed org settings are current-state rows whose *changes* are captured by the audit log, not bespoke incident events. Integration config is not an incident fact and no incident projection consumes its history.
- Q: What happens to integrations that tenants configured before this ships? → A: **Nothing to migrate.** The `InMemoryConfigStore` never persisted anything, so every process restart already lost all configured integrations; there is no prior durable state to backfill. The one-time operational consequence — admins must re-enter provider credentials once after this deploys — is documented in the quickstart rather than papered over.
- Q: Should secret values be cached in-process after the first read, to avoid a secret-manager round trip per egress call? → A: **No cache in this slice.** Reads happen on low-frequency paths (a health check, a Slack page, an on-call lookup), and a cache introduces a stale-credential window plus a second place where plaintext secrets live in memory over time. A short read-through TTL cache is recorded as a follow-up if measurement shows it is needed.
- Q: `IntegrationsService.tenantId(slug)` currently falls back to returning the **slug** when no organization matches — but RLS requires a real UUID tenant id (`withTenant` rejects non-UUIDs). What should the durable store do? → A: **Resolve strictly.** An unknown slug MUST be rejected (404) rather than silently operating under a fabricated tenant id. The current fallback is only survivable because the in-memory store keys on an arbitrary string; it cannot survive contact with a tenant-isolated table and would be a tenant-boundary hazard.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Integration setup survives a restart (Priority: P1)

An org admin configures their observability and comms providers in the Integrations wizard (endpoints, region, workspace ids, channel names) and runs health checks. Later the platform is redeployed, scaled, or simply restarted. When the admin returns to the Integrations tab, everything they configured is still there — the same providers show as configured, with the same non-secret settings and the same "last checked / connected / stale" health history — instead of a blank slate.

**Why this priority**: This is the visible half of the durability gap and the one that makes the Integrations surface trustworthy at all. It is also the foundation the secret story is attached to: the record of *which* integrations exist for a tenant, and which secret keys they carry, must be durable before it is meaningful to durably store the values.

**Independent Test**: Configure a provider for an org, record a health check, then rebuild the application context against the same database and read the listing back — the configured status, non-secret values, secret **key names**, `configuredAt`, and last health outcome are all still present, and an org with a different tenant id sees none of it.

**Acceptance Scenarios**:

1. **Given** an org admin has configured a provider with non-secret settings, **When** the application process is restarted against the same database, **Then** the Integrations listing still reports that provider as `configured: true` with the same non-secret values and secret key names.
2. **Given** a passing health check was recorded for a configured provider, **When** the application process is restarted, **Then** the listing still reports the recorded `lastHealthCheckAt` / `lastHealthStatus`, and the freshness classification (`never` / `fresh` / `stale`) is computed from that persisted timestamp.
3. **Given** org A has configured a provider, **When** org B lists its integrations, **Then** org A's configuration is never returned — enforced by the database's row-level security policy, not only by application filtering.
4. **Given** a provider is configured twice (the admin edits settings), **When** the listing is read, **Then** exactly one entry exists for that provider with the newest values — no duplicate rows accumulate.
5. **Given** a health-check outcome is recorded for a provider the tenant has **not** configured (a pre-save "Test connection"), **When** the listing is read, **Then** no configuration row is created for it and the provider still reports `configured: false` with freshness `never`.

---

### User Story 2 - Configured credentials keep working after a restart, without ever touching a database column (Priority: P1)

The same admin's provider credentials (API keys, tokens, webhook secrets) must still work after the restart, so a health check re-runs green and an approved Slack page still sends — but those values must live only in the organization's secret manager. They must never be written to a database column, never appear in a log or audit record, and never be returned by any read path, in plaintext or otherwise.

**Why this priority**: Credentials are the half of the store that makes an integration *functional* rather than merely *listed*; without them a restart leaves every integration configured-but-broken. It is also the security-critical half, and it is what unblocks `033-buzz-integration`, which needs a safe home for each agent's signing keypair.

**Independent Test**: Configure a provider carrying a secret field, rebuild the application context, then exercise a server-side path that needs the credential (a health check / an egress lookup) and confirm it receives the original value — while a direct dump of every column of the integration-config table, and every HTTP response body from the integrations surface, contains no occurrence of that value.

**Acceptance Scenarios**:

1. **Given** an admin configures a provider with a secret field, **When** the configuration is saved, **Then** the secret value is written to the external secret manager under a tenant-and-integration-scoped name, and only the secret's **key name** plus a reference to that name is stored in the database.
2. **Given** a configured provider with secrets, **When** the application is restarted and a server-side operation needs the credentials, **Then** the original secret values are retrieved from the secret manager and the operation succeeds as it did before the restart.
3. **Given** a configured provider with secrets, **When** any read endpoint on the integrations surface is called (listing, health check, egress status), **Then** no secret value appears anywhere in the response.
4. **Given** a configured provider with secrets, **When** the integration-config table is read directly (bypassing the application), **Then** no column contains the secret value in any form — only the key names and the secret-manager reference.
5. **Given** a state-changing configure request carrying secrets, **When** the request completes, **Then** the audit record for it contains who/what/when/outcome but no request body and therefore no credential material.
6. **Given** two different orgs configure the same provider, **When** each org's server-side operation reads its credentials, **Then** each receives only its own values — the secret names are tenant-scoped and one tenant's read can never resolve another's.

---

### User Story 3 - Rotation is clean and a secret-store outage fails closed (Priority: P2)

An admin rotates a leaked API key by re-running the wizard, and later a transient secret-manager outage occurs. The rotated value must take effect immediately with no stale copy left behind, and during an outage the platform must refuse to act rather than quietly attempt an external call with missing or partial credentials.

**Why this priority**: Rotation and failure posture are what make the store safe to depend on in production, but they are refinements of a working durable path — US1 and US2 are shippable and valuable without them, so this lands second.

**Independent Test**: Re-configure a provider with a changed secret value and a *removed* secret key, then read the credentials back — the new value is returned, the removed key is gone from both the stored key list and the secret manager. Separately, point the secret backend at an unreachable endpoint and confirm the affected paths report failure and perform no external egress.

**Acceptance Scenarios**:

1. **Given** a configured provider, **When** it is re-configured with a new value for an existing secret key, **Then** subsequent server-side reads return only the new value and the previous value is no longer retrievable.
2. **Given** a configured provider carrying two secret keys, **When** it is re-configured with only one of them, **Then** the removed key is absent from the stored key list and its value is removed from the secret manager.
3. **Given** the secret manager is unreachable, **When** a server-side path tries to resolve a configured provider's credentials, **Then** the operation reports an honest failure and **no** external provider call is attempted with empty or partial credentials.
4. **Given** the secret manager is unreachable, **When** an admin lists integrations, **Then** the listing still renders from the durable non-secret record (the provider's configured status and health history are readable) — a secret-store outage degrades credential *use*, not the whole Integrations surface.
5. **Given** the secret manager rejects the write, **When** an admin configures a provider, **Then** the configure request fails and no half-written record claims the provider is configured.

---

### Edge Cases

- **Unknown org slug**: a request for a slug with no matching organization MUST be rejected rather than resolved to a fabricated tenant id (see Clarifications). Today's `org?.id ?? slug` fallback cannot survive a tenant-isolated table.
- **Provider with no secret fields**: an integration whose schema declares zero secrets stores an empty key list and creates **no** secret-manager entry at all (nothing to hold).
- **The internal real-egress marker** (feature 028's `oncall-egress` pseudo-entry, which records a tenant's explicit real-egress opt-in) is stored through the same port; it MUST persist across restarts and MUST remain invisible in the provider listing (it is not a registered provider). Note the intended consequence: a tenant's real-egress opt-in now survives a restart, where previously a restart silently reverted the tenant to the default-OFF posture.
- **Concurrent configures** of the same provider from two application instances MUST converge to exactly one row for that (tenant, provider), last write winning — not a duplicate or a constraint violation surfaced to the user.
- **Secret value that is empty or whitespace**: treated as an absent secret for that key rather than stored as a credential.
- **Organization deletion**: integration-config rows are tenant-owned and must not be orphaned; deletion follows the same referential posture as every other tenant-owned table. Purging the tenant's secret-manager entries is out of scope for this slice and is recorded as a follow-up (no org-deletion path exists yet).
- **Restart with an unavailable database**: unchanged from today's behavior for every other tenant table — the service fails its readiness probe rather than silently falling back to an in-memory store. There is deliberately **no** automatic fallback to the in-memory store in production (a silent fallback would re-introduce the bug this feature exists to fix).

## Requirements *(mandatory)*

### Functional Requirements

**Durable non-secret config (US1)**

- **FR-001**: The system MUST persist each tenant's integration configuration — provider id, configured status, non-secret values, the names of the secret keys set, and the configuration timestamp — in durable storage that survives a process restart.
- **FR-002**: The system MUST persist health-check history (last check time and outcome) alongside that configuration, and MUST compute health freshness from the persisted timestamp using the existing freshness rules.
- **FR-003**: Every persisted record MUST be tenant-scoped and protected by database-enforced row-level security using the same isolation policy shape as every other tenant-owned table; all reads and writes MUST run inside the platform's existing tenant transaction wrapper.
- **FR-004**: The durable store MUST implement the **existing** `ConfigStore` port unchanged, so no caller (the integrations service, the on-call egress posture, the comms Slack resolver) requires a code change to adopt it.
- **FR-005**: Configuring the same provider twice for the same tenant MUST update the single existing record rather than accumulate records.
- **FR-006**: Recording a health outcome for a provider the tenant has not configured MUST be a no-op (preserving today's behavior), not an implicit configuration.

**Secret values (US2)**

- **FR-007**: Secret values MUST be written to an external secret manager through a dedicated secrets port, and MUST NOT be written to any database column, in plaintext or encrypted form.
- **FR-008**: Each tenant-and-integration pair MUST map to its own secret-manager entry whose name is derived from the tenant id and integration id, so one tenant's credentials are unreachable through another tenant's reference.
- **FR-009**: No read path — HTTP response, log line, audit record, error message, or exception detail — may contain a secret value. The existing redaction of stored entries MUST remain in force as defense in depth.
- **FR-010**: Server-side operations that legitimately need credentials (health checks, on-call reads, Slack lookups and sends) MUST resolve them through the secrets port at the point of use, and MUST continue to receive the same merged non-secret + secret configuration shape they receive today.
- **FR-011**: The secrets port MUST be implementable by more than one backend; the shipped implementation targets the secret manager the platform's External Secrets configuration already points at, and an alternative backend MUST be selectable by configuration without changing any caller.
- **FR-012**: A test/dev-only in-memory secrets backend MAY exist, but MUST NOT be reachable in a production configuration by default.

**Rotation, failure posture, and safety (US3)**

- **FR-013**: Re-configuring a provider MUST replace its stored secret set atomically from the caller's perspective: new values overwrite old, and keys no longer present are removed from both the stored key list and the secret manager.
- **FR-014**: An organization slug that resolves to no organization MUST be rejected with a not-found error; the system MUST NOT operate under a tenant id it did not resolve from a real organization.
- **FR-015**: If the secret manager is unavailable or rejects a read, credential resolution MUST fail closed — the caller receives an explicit failure and MUST NOT proceed to call an external provider with empty or partial credentials.
- **FR-016**: If the secret manager rejects a write, the configure operation MUST fail and MUST NOT leave a durable record claiming the provider is configured.
- **FR-017**: A secret-manager outage MUST NOT prevent reading the non-secret listing (configured status and health history remain visible).
- **FR-018**: The system MUST NOT silently fall back to a non-durable store when durable storage is unavailable.

### Key Entities

- **Integration Config Record** — one per (tenant, provider). Holds: the provider id, whether it is configured, the non-secret configuration values, the list of secret **key names** that are set, a reference to where the values live, when it was configured, and the last health-check time and outcome. Tenant-owned and tenant-isolated. Contains **no** secret values.
- **Secret Set** — the map of secret key → value for one (tenant, provider), held only by the external secret manager under a tenant-scoped name. Written on configure, read only by server-side operations that need to call the provider, replaced wholesale on re-configure.
- **Secrets Backend (port)** — the abstraction over "where secret values live": write a set, read a set, delete a set. One shipped implementation plus a test-only in-memory implementation; a second production implementation is a configuration swap.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a full application restart, 100% of a tenant's previously configured integrations are still reported as configured, with their non-secret values, secret key names, and last health outcome intact.
- **SC-002**: After a full application restart, a server-side operation that requires a configured provider's credentials succeeds without the admin re-entering anything.
- **SC-003**: 0 occurrences of any secret value in: every column of the integration-config table, every HTTP response from the integrations surface, and the audit log — verified by an automated test that configures a known sentinel credential and searches all three.
- **SC-004**: 0 cross-tenant reads: an org can never read another org's integration config (row-level security) or another org's secret set (tenant-scoped secret names) — verified by an automated test using two orgs.
- **SC-005**: 0 caller changes: the integrations service, on-call egress posture, and comms Slack resolver compile and pass their existing tests against the durable store without modification to the port.
- **SC-006**: With the secret manager unreachable, 0 external provider calls are attempted with empty or partial credentials, and the integrations listing still returns successfully.
- **SC-007**: Re-configuring a provider leaves exactly one config record and exactly one secret set for that (tenant, provider), containing only the newest keys and values.
- **SC-008**: The entire path is exercisable with no real cloud credentials — the durable store and the secrets backend are both verifiable against local containers in CI.

## Assumptions

- The `ConfigStore` port as it exists today (`save` / `get` / `list` / `recordHealth`) is sufficient and is **not** being redesigned in this slice; a `delete`/`unconfigure` operation is out of scope because no caller or endpoint exposes one yet.
- No REST contract changes: the integrations endpoints, their guards, and their response shapes stay exactly as they are. This feature is a storage substitution behind an unchanged surface.
- The secret manager is operated by the deploying organization and is the same one the platform's External Secrets configuration targets; the autopilot never provisions or credentials a real cloud account — local emulation covers dev and CI.
- Feature 010's External Secrets manifests continue to handle **platform** secrets (database URL, OIDC client secret, …) unchanged; this feature adds the **per-tenant runtime** secret path alongside them, and the deploy documentation is updated to say which is which.
- Existing configured integrations do not need migrating (the previous store was never durable). Admins re-enter provider credentials once after this deploys.
- `033-buzz-integration` will consume the secrets port for its agent keypair; this slice ships the port and one backend but does **not** implement any 033-specific storage.
- Web/UI work is out of scope — the Integrations tab already renders whatever the listing returns, and the listing shape is unchanged.
