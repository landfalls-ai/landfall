# Research: Generic Inbound Change Webhook (CloudEvents)

## R1 — CloudEvents envelope parsing: adopt the official SDK, don't hand-roll

**Decision**: Use the official `cloudevents` npm package (`cloudevents/sdk-javascript`, the reference SDK listed by the CNCF CloudEvents project) for envelope parsing/validation in both binary and structured content modes, via its `HTTP.toEvent()` receiver helper. Landfall code only handles the mapping *from* a validated `CloudEvent` object *into* `ChangeDetectedPayload` — it never hand-parses `ce-*` headers or the structured JSON envelope itself.

**Rationale**: Principle I (Buy/Adopt Over Build) requires adopting a proven component for anything infra-shaped rather than reinventing it, and CloudEvents envelope validation (required-attribute checking, content-mode detection, extension-attribute handling, base64 `data_base64` support) is exactly that kind of plumbing — getting the edge cases here wrong (e.g., a malformed `datacontenttype`) is a security-relevant parsing surface on a public endpoint. The SDK is CNCF-adjacent (CloudEvents is a CNCF Incubating spec) and is the same SDK class of tool the epic's own design constraints cite as the reason this story doesn't need N bespoke adapters (Argo Events, Flux, Keptn, Tekton all speak this format).

**Alternatives considered**:
- **Hand-write a minimal parser for just the fields we need** (`id`, `source`, `type`, `data`). Rejected: this is precisely the "build infra plumbing" Principle I asks plans to justify against, for essentially zero savings (the SDK is small, MIT-licensed, has no transitive dependency red flags) and non-zero security risk (a hand-rolled parser is exactly where "accepts a slightly-malformed envelope as valid" bugs live).
- **Require structured-mode only, skip binary-mode support.** Rejected: the source story's acceptance criteria explicitly require both modes, and several of the epic's cited native emitters (Argo Events, Tekton) default to binary mode.

## R2 — Per-tenant credential: reuse feature 002's ingest token SHAPE, a second column + a second guard

**Decision**: Feature 002's mechanism turns out to be simpler than "a token table with purposes" — it is one nullable hash column directly on `Organization` (`triggerIngestTokenHash`, `libs/persistence/prisma/schema.prisma:82`, populated by migration `0008_trigger_ingest_token`) plus one guard (`IngestTokenGuard`, `apps/core-api/src/triggers/ingest-token.guard.ts`) that resolves the **tenant from the token itself** (`Organization.findFirst({ where: { triggerIngestTokenHash: hash(presented) } })`) — there is no org slug anywhere in the ingest URL (`POST /triggers`, `apps/core-api/src/triggers/triggers.controller.ts:34`). This feature adds a second, independent nullable column, `changeWebhookIngestTokenHash`, and a new guard, `ChangeWebhookIngestTokenGuard`, that is a near-verbatim structural copy of `IngestTokenGuard` (same SHA-256-hash-and-compare, same "tenant resolved from the token, not the URL" shape) pointed at the new column. The admin mint/rotate/revoke surface mirrors `POST /o/:slug/triggers/ingest-token` (`triggers.controller.ts:78`) as `POST /o/:slug/changes/webhook-config/rotate` (FR-015).

**Rationale**: FR-006 and Assumption 4 in spec.md call for reusing this pattern; having read the actual code (not just the migration name), the right unit of reuse is the *shape* (hash column + resolve-tenant-from-token guard), not a shared table, because feature 002 itself doesn't have a shared table either — a change-webhook token is a distinct secret with its own revocation lifecycle (an operator may want to rotate the change-webhook credential without touching their trigger-ingest credential, e.g. after handing it to a departing contractor who only had CI access), and a second column is the same amount of code as a "purpose" column would have been, with no risk of accidentally coupling two credentials' revocation together. This also means the endpoint's URL carries **no org slug** (`POST /triggers/changes/ingest`, not `POST /o/:slug/changes/ingest`) — matching `POST /triggers` exactly and, as a side benefit, removing slug-based tenant enumeration as a concern for this endpoint entirely (the plan's original `/o/:orgSlug/...` sketch in the early contract draft is superseded by this finding; see contracts/change-webhook-ingest.md).

**Alternatives considered**:
- **A signature-based scheme like feature 040's SNS guard.** Rejected: that pattern exists because SNS can prove *its own* identity via a certificate chain Landfall can independently verify; a generic CI tool has no equivalent PKI to lean on, so a shared-secret token (what feature 002 already has) is the correct primitive here, not a downgrade.
- **OAuth client-credentials per tenant.** Rejected as over-engineering for a webhook receiver — none of Landfall's other inbound webhooks (PagerDuty, Opsgenie, SNS) use OAuth for this direction, and introducing it here would be an inconsistent, one-off pattern.

## R3 — Idempotency: check the durable store, not in-process/session state

**Decision**: Idempotency (FR-007) is enforced by a **unique constraint** on `(tenant_id, source_event_id)` in the new `stored_changes` table (see data-model.md), where `source_event_id` is the CloudEvent's `id` attribute. A duplicate delivery hits a unique-constraint violation, which the service catches and treats as a successful no-op (not an error returned to the sender).

**Rationale**: Feature 048 established the precedent this spec cites directly: check the **durable, already-written state**, not per-process memory, because Landfall runs multiple stateless replicas (Principle III) and a retry can land on any of them. A DB-level unique constraint is strictly stronger than an application-level "check then insert," which has a race window between two concurrent replicas; the constraint makes the race itself impossible rather than merely unlikely.

**Alternatives considered**:
- **Application-level check-then-insert** (`SELECT ... WHERE source_event_id = ...` then `INSERT` if absent). Rejected: race-prone across replicas exactly in the scenario Story 3 tests (two replicas, same delivery, "in quick succession") — a unique constraint removes the TOCTOU window entirely.
- **Redis-based dedup cache.** Rejected: adds a new failure mode (cache eviction before a very-late retry arrives) for no benefit over a permanent, already-tenant-isolated Postgres constraint; also inconsistent with feature 046's explicit decision to keep tenant-sensitive data out of the shared Redis store where a Postgres option exists.

## R4 — Pre-incident-arrival changes: store-and-correlate-later, with a bounded window

**Decision**: A validated change is **always** written to `stored_changes` first (keyed by tenant + entity), independent of whether an incident is currently open against that entity. A new `retroactiveCorrelate()` step, invoked when an incident opens against an entity (hooking the existing incident-open path the same way `cloudfrontMonitoredThresholds`-style entity registration already exists), scans `stored_changes` for that tenant+entity within a **24-hour** lookback window and emits `change.detected` for anything found that hasn't already been correlated. Rows older than the retention window (also 24 hours, chosen to match the lookback so nothing is retained uselessly past the point it could ever correlate) are eligible for cleanup by a scheduled sweep, mirroring feature 051's `landfall_list_expiring_*`-style tenant-scoped sweep pattern.

**Rationale**: The source story explicitly flags this as a decision that must be made deliberately and recorded (spec.md FR-013). 24 hours is chosen because it comfortably covers the epic's own example ("a deploy at 14:32 that causes an alert at 14:41") with wide margin for slower-to-manifest failures, while staying short enough that "storing changes indefinitely, just in case" doesn't become an unbounded-retention liability. This can be tuned later without a schema change (it's a service-level constant, not a stored value).

**Alternatives considered**:
- **Drop changes with no open incident (correlate-on-arrival only).** Rejected: the spec's Edge Cases section explicitly calls this "the simpler [option that] loses the most useful case" — the whole value of change correlation during an incident is often "wait, was there a deploy *before* this started," which requires exactly the pre-incident-arrival case to work.
- **Unbounded retention.** Rejected: turns a low-volume webhook table into an ever-growing, effectively-unused-after-a-day table with no operational upside, and creates an unnecessary tenant-data-retention question with no corresponding user value.

## R5 — Module placement

**Decision**: New module `apps/core-api/src/changes/`, not folded into `triggers/` (incident-*opening* ingestion) or `incidents/watcher/` (change-source *reading*, owned by #285).

**Rationale**: See plan.md's Project Structure → Structure Decision. This mirrors the existing precedent that `selfmon/` is its own module despite being conceptually adjacent to `triggers/` (both are public, credential-gated, incident-relevant inbound endpoints) — separation by *responsibility* (this module only ever writes `stored_changes` rows; it never opens an incident and never itself decides correlation) keeps each module's blast radius small and its tests focused.

**Alternatives considered**: Extending `TriggersModule` directly. Rejected: `TriggersModule` opens/attaches *incidents*; this endpoint explicitly does not (FR-013's whole point is that a change can and often does arrive with no incident in sight), so folding it in would blur a distinction the spec is careful to draw.
