# Research: Vendor Status Watch

**Feature**: `specs/20260825-vendor-status-watch/spec.md` | **Date**: 2026-09-10

All decisions below are grounded against `origin/dev` at commit `42404481` (branch point of this
worktree), verified by direct file reads, not by re-stating this repo's own docs. Where CLAUDE.md
or a sibling `plan.md` is cited, the underlying source file was also opened.

## R1. The architecture-map dependency is live, not hypothetical

`spec.md`'s original "hard dependency" language (written 2026-08-25) is now satisfied:

- `ArchitectureElement` (`libs/persistence/prisma/schema.prisma:1779-1837`, mirrored in
  `libs/architecture-map/src/types.ts:94-112`): `elementType: 'service'|'component'|'data_store'
  |'external_dependency'`, `externalKind: 'managed'|'saas'|null` (meaningful only when
  `elementType='external_dependency'`), `elementKey` (normalized matching identity), `title`,
  `summary`, `confidence: 'established'|'unconfirmed'` (`MemoryConfidence`, binary — NOT a
  numeric score), `sourceIds: string[]`, `status: 'active'|'conflicted'|'deleted'`.
- `ArchitectureRelationship` (`schema.prisma:1843-1884`): `fromElementId`, `toElementId`,
  `relationshipType` (canonical value `'depends_on'`, underscored). Confirmed direction: a org's
  own `service`/`component` element is `fromElement`, the thing it depends on is `toElement` — so
  "which of our services are downstream of vendor X" is `toElementId = <vendor element id> AND
  relationshipType = 'depends_on'`, reading `fromElement` off each match (FR-016).
- `ArchitectureMapStore.listActiveElements(tenantId): Promise<ArchitectureElement[]>`
  (`libs/architecture-map/src/ports.ts:50`) is the only read method; it returns everything active
  for the tenant. **No `elementType` filter exists today** — this feature adds one
  (`listActiveElements(tenantId, { elementType: 'external_dependency' })` or a thin wrapper), a
  small additive extension, not new infrastructure.
- Auto-mapping (epic #2028, `apps/core-api/src/architecture/*`) always writes derived elements at
  `confidenceState: 'unconfirmed'` — `'established'` is set exclusively by a human correction.
  There is a separate, internal, non-persisted 0.9 match-quality gate
  (`apps/core-api/src/architecture/match-scoring.ts`) used only to decide whether an inference is
  written at all; it never becomes part of the stored confidence. **Consequence for FR-006**: this
  feature surfaces `confidence` verbatim ('established' → "confirmed dependency", 'unconfirmed' →
  "inferred dependency") — there is no finer-grained score to carry even if wanted.
- **No vendor/provider identity field exists** on `ArchitectureElement` — matching an advisory's
  provider name against an element has nothing structured to key on beyond free-text
  `title`/`elementKey`/`summary`, scoped by `elementType='external_dependency'`. This is the root
  of R4 below and the reason the spec's own "genuinely new work" assumption is correct.

**Decision**: read via a new `listExternalDependencies(tenantId)` method added to
`ArchitectureMapStore`'s consuming service layer (not the write port — this feature is read-only
against the map, per spec's own scope boundary). No schema change to architecture-map tables.

## R1a. Matcher candidate scope excludes soft-deleted/conflicted elements (S6, senior design review)

`listActiveElements` returns elements the write port already excludes `'deleted'`/`'conflicted'`
for at write time, but this feature states the filter explicitly rather than relying on that as an
unstated side effect: the new `ArchitectureMapService.listExternalDependencies(tenantId)` filters
to `elementType === 'external_dependency' && status === 'active'`. A conflicted element (content
frozen pending human resolution, per `ArchitectureConflict`'s own model) is excluded for the same
reason a deleted one is — neither is a dependency the org has currently confirmed exists in the
shape stored.

## R2. Trigger pipeline: reuse the open-or-attach core via a new internal ingest method, not a new webhook provider

**CORRECTED 2026-09-10 (senior design review M2/M3/M4)** — see plan.md's resolutions section and
`contracts/signals-and-triggers.md` for the corrected mechanism. Summary of what changed from the
original draft below: `ingestVendorStatus` must call the private `ingestIdentityBearing` (which
runs the real `decideForExternalRef` open/attach/repeat/recovery decision), not `ingest()` directly
(`ingest()` unconditionally opens, with no dedup lookup at all — reachable only through
`ingestIdentityBearing` or a caller, like `ingestPagerDuty`/`ingestGithub`/`ingestOpsgenie`, that
has already made its own dedup decision before calling it, which the poller has not). `IngestPath`
and `IncidentTriggeredPayloadSchema.ingest` gain `'internal'`, not `'vendor-status'` (M4).
`ExternalTriggerRef.deliveryId` (required, previously omitted) is
`<provider>:<providerAdvisoryId>:<providerUpdatedAtIso>` with `deliveryIdSource: 'provider'` (M3).

- The vocabulary (`libs/contracts/src/trigger-sources.ts`) is closed and code-generated-consistent
  by a registry test: `TRIGGER_PROVIDER_IDS = ['cloudwatch','datadog','coralogix','sentry',
  'pagerduty','opsgenie','github','alertmanager','buzz','grafana','remote']` (each backed by an
  inbound-webhook `TriggerProvider`) plus `INTERNAL_TRIGGER_SOURCES = ['manual',
  'edge-investigation']` (a person, not a monitoring system, with no webhook auth mode).
- **This feature's origin is neither.** A background poller inside Landfall detects the
  disruption; there is no external caller to authenticate, so the `TriggerWebhookGuard`
  (`apps/core-api/src/triggers/trigger-webhook.guard.ts`) — which exists specifically to verify an
  *inbound* caller — does not apply, and building a webhook route for it would be inventing an
  inbound door nothing ever calls. The closest precedent is `edge-investigation`
  (`TriggersService.ingestEdgeInvestigation(normalized, slug, actorUserId)` at
  `apps/core-api/src/triggers/triggers.service.ts:658`), an internal source whose caller already
  holds a `NormalizedTrigger` and calls straight into the shared `ingest()` core.
- **Decision (CORRECTED 2026-09-10, M2/M3)**: add `'vendor-status'` as a third member of
  `INTERNAL_TRIGGER_SOURCES`, and a new `TriggersService.ingestVendorStatus(normalized:
  NormalizedTrigger, org: TriggerOrg): Promise<TriggerResult>` — **NOT** modeled on
  `ingestPagerDuty`/`ingestGithub` (those two call `ingest()` directly because their OWN webhook
  service already made the dedup decision before calling in). The poller has made no such decision,
  so `ingestVendorStatus` must instead be a one-line wrapper over the private
  `ingestIdentityBearing(normalized, org, 'internal')` — the SAME method `ingestAutomated`/
  `ingestBuzz`/`ingestGrafana` funnel through, which is what actually RUNS
  `decideForExternalRef`. Calling `ingest()` directly, as the original draft specified, opens a new
  incident on every single poll of a still-open advisory forever — this was a feature-blocking
  defect the senior design review caught (M2), not a documentation gap. The registry test asserting
  `TriggerSourceSchema.options` equals registered providers + internal sources needs its list
  widened by one; nothing else in the closed-vocabulary machinery changes.
- **FR-007 (no double-open, attach updates) is fully covered by the existing mechanism, PROVIDED
  `ingestVendorStatus` routes through `ingestIdentityBearing`** (M2): an `ExternalTriggerRef {
  system: 'vendor-status', id: '<provider>:<providerAdvisoryId>', deliveryId:
  '<provider>:<providerAdvisoryId>:<providerUpdatedAtIso>' }` (M3 — `deliveryId` is REQUIRED by
  `ExternalTriggerRefSchema` and was missing from the original draft entirely) stamped on
  `incident.triggered` and looked up by `decideForExternalRef()` (`triggers.service.ts:500-548`) is
  the *same* open-or-attach lookup PagerDuty/GitHub/Buzz/Grafana already use — no new logic needed,
  just a new `externalRef.system` value and a real path to the method that reads it.
- **FR-015 (vendor resolution recorded, never auto-resolves)**: reuses the `trigger.recovered`
  system event exactly as built for the 2026-09-04 alert-dedup-recovery feature
  (`TRIGGER_EVENT_TYPES.TRIGGER_RECOVERED`, `TriggerRecoveredPayload`,
  `libs/contracts/src/trigger-events.ts:32-36`) — a vendor's own "resolved" update is a recovery
  delivery for the same `externalRef`, appended via the same `recordFollowUp` path
  (`triggers.service.ts:587`), never changing incident status. This is a second precedent in
  addition to PagerDuty's, and closer in shape (the *provider*, not a human, reports resolution).
- **FR-008 (cross-source enrichment) has no existing mechanism** — confirmed by reading
  `libs/triggers/src/similarity.ts`, which backs a manual-trigger *preview* endpoint only, never
  auto-attach. Building full root-cause correlation is out of scope for this feature (the spec's
  own Edge Cases section already frames this as a "should enrich" aspiration, not a solved
  problem elsewhere). **DEFERRED TO V2 (senior design review 2026-09-10, S4)**: the Clarifications
  session's conservative heuristic (a 60-minute entity-overlap lookback, a new
  `vendor_status.enriched` event) turned out to be underspecified in ways that block a v1
  implementation — no `Incident.entity` column (it lives inside `incident.triggered.payload.entity`,
  needing a JSONB timeline query, same shape as `decideForExternalRef`'s own query), no defined
  matching algorithm between an `EventEntityRef.id` and an element's `title`/`elementKey`
  (exact/normalized/token/substring is undecided), no tie-break for multiple qualifying incidents,
  no stated anchor timestamp for the window. Rather than ship an unreviewed heuristic, **v1 always
  opens/attaches by `externalRef` only** (FR-007's mechanism above) — exactly the conservative
  default SC-002 already prefers (two incidents over one wrongly-merged one). FR-008 moves to v2,
  tracked on issue #2029.
- **Severity + entity resolution**: `resolve.ts` special-cases `manual`/`edge-investigation` by
  source name directly (`apps/core-api/src/triggers/resolve.ts:25,39`) rather than through the
  provider registry (that registry is for the *webhook* providers only, since a `TriggerProvider`
  requires an `auth` mode a background poller has none of). **Decision (N1 fix)**: add a third
  `if (trigger.source === 'vendor-status')` branch reading `trigger.severityHints.priority` —
  **never** a nonexistent `trigger.payload.impact` (`NormalizedTrigger` has no `payload` field, only
  `rawPayload`/`severityHints`; the poller sets `severityHints.priority` to the advisory's own
  stated impact) — mapping the vendor's own stated impact
  (`critical`/`major`/`minor`/`none` in the Statuspage.io vocabulary, R4) to `sev1..sev4`, in the
  same file, same shape. The same branch resolves the entity directly as `{ kind:
  'external_dependency', id: trigger.entityHints[0] }` — the matched `architecture_element_id`,
  which the poller already knows from the matcher's own decision — rather than through
  `resolveEntityFromHints` (that helper infers an entity from ARN/distribution-id-shaped hints,
  which does not apply here: the entity is already resolved, not inferred).

## R3. Signal catalog: register as a source plugin (no per-provider agent tooling), not a bespoke MCP tool

- `libs/signals` is the whole SDK (`specs/20260906-204144-data-source-sdk/plan.md`, shipped
  `26f3f609`, rebased onto Pluggable Core's `SourcePluginFactoryRegistry`
  (`761f555e`/`9a0603bb`) — the survey's finding that the 9-branch `tenant-credential-resolver`
  switch is "not yet collapsed" describes the data-source-sdk plan's own state *before* rebase;
  reading `apps/core-api/src/signals/tenant-credential-resolver.ts` directly on this worktree's
  HEAD confirms the switch is gone — it is a lookup over `SourcePluginFactoryRegistry`, populated
  by `createDefaultSourceFactoryRegistry()` (`libs/signals/src/registry/default-factories.ts`),
  one array of twelve factories including `FakeSourceFactory` and `RemoteSourceFactory`.
- `SourceKind` is a closed vocabulary: `'metrics'|'logs'|'changes'|'chat'`
  (`libs/signals/src/model/raw.ts:85`). Only `'metrics'`/`'logs'` have a typed capability
  interface (`MetricsSource`/`LogsSource`, `libs/signals/src/plugins/kinds.ts`); `'changes'` and
  `'chat'` are kind-labeled raw operations with no capability wrapper — a plugin declares the kind
  on its `OperationDescriptor` and is otherwise a plain `SourcePlugin` (`operations()`/`invoke()`).
  A vendor-status read ("what's the current status of a component", "list open advisories") is a
  state-transition read, closest to `'changes'` in spirit and requiring no new capability
  interface — **decision: reuse `kind: 'changes'`**, not a new `SourceKind` member, to avoid
  touching the closed-vocabulary exhaustiveness tests this feature doesn't need to touch.
- `FakeSourceFactory` (`libs/signals/src/plugins/fake/factory.ts`) is the precedent for "a source
  with no real credential": `credentialSchema` accepts an optional, meaningless field; `buildFrom`
  ignores secrets. **This feature's factory needs no credential either** — status feeds are
  public. **Decision**: `VendorStatusSourceFactory` (`sourceId: 'vendor-status'`), registered
  unconditionally in the default factory list (harmless, per the fake source's own comment: "the
  only gate that matters is whether a connection exists"), with an essentially-empty
  `credentialSchema`.
- **S1 (senior design review 2026-09-10)**: unlike every other factory, `buildFrom` here has no
  vendor API to call — it needs to read `vendor_advisories`/`vendor_watch_subscriptions` directly,
  and `FactoryDeps` (`libs/signals/src/plugins/factory.ts`) has no field for that (it deliberately
  carries no Prisma-shaped dependency — the lib never imports core-api). **Decision**: add a narrow
  port, `VendorStatusStorePort` (`libs/signals/src/plugins/vendor-status/store-port.ts` —
  `listWatchedProviders(tenantId)`, `listOpenAdvisories(tenantId, provider?)`), as a new optional
  `FactoryDeps.vendorStatusStore` field, the same shape as `aws`/`githubAppAuth`. Core-api's
  `VendorStatusReadStoreService` (`apps/core-api/src/vendor-status/`, depends only on
  `PrismaService`/`withTenant`, no dependency on the full `VendorStatusModule` or `TriggersModule`
  — avoiding a module cycle) implements it and is wired into `TenantCredentialResolver.deps()`.
- The per-tenant gate that actually matters is whether a **connection row
  (`integration_configs`)** exists for `(tenantId, 'vendor-status')` — `buildFrom`/`resolve()`
  refuses with `not-configured` otherwise, exactly like every other source
  (`tenant-credential-resolver.ts`'s own doc comment: "an unconfigured source ... each produce a
  REFUSAL"). **Decision**: creating an org's first `vendor_watch_subscriptions` row (see
  data-model.md) also provisions a single `integration_configs` row for
  `(tenantId, 'vendor-status')` with `configured: true` and empty `non_secrets: {}`/no secrets —
  this is what makes the source appear in `get_signal_catalog` for that org at all (FR-018's
  "reachable... not only one this feature opened" is satisfied precisely because the plugin, once
  the connection exists, answers `getProviderStatus`/`listOpenAdvisories` for ANY investigation,
  not just a vendor-triggered one). **S2**: this requires a registered `IntegrationAdapter`
  (`VendorStatusIntegrationAdapter`, `apps/core-api/src/integrations/vendor-status-adapter.ts`,
  capability `'telemetry'`) — without one, `SourceInstallService.assertSource('vendor-status')`
  404s and the marketplace catalog has no entry for it at all. Watch preferences (which providers,
  what response level) live in their own dedicated table (`vendor_watch_subscriptions`) rather than
  being packed into `integration_configs.non_secrets`, because they are genuinely user-facing
  settings with their own lifecycle (FR-002/FR-010), not connection credentials — reusing the
  connection-existence gate does not require reusing the connection-config storage shape.
- Marketplace install state (`source_installs`, migration `0057`, "no row = installed") is an
  orthogonal, coarser gate ("is this integration in the catalog at all for this org's plan") —
  **decision: leave it alone** (default-installed) and let the FR-019 entitlement flag (R5) be the
  actual premium gate, since `source_installs` has no entitlement awareness today and widening it
  to have one is a bigger, unrelated change than this feature needs.
- **S3 (senior design review)**: the `vendor-status-watch` entitlement check (R5) is placed inside
  `TenantCredentialResolver.resolve()`, alongside the existing `not-installed` check — NOT in
  `listFor`/`configuredSources` (catalog-listing only; does not gate `invoke()`/tool dispatch, so an
  agent naming `vendor-status` directly would bypass a listing-only gate) and NOT in `buildFrom` (no
  tenant id in its signature — it structurally cannot gate on a per-tenant flag).
- `get_signal_catalog`/`query_signals` dispatch (`libs/mcp-gateway/src/tools.ts`,
  `apps/core-api/src/mcp-gateway/incident-reader.ts`) require zero changes — a registered plugin
  is automatically enumerable and callable, which is exactly FR-018's "no provider-specific agent
  tooling" requirement.

## R4. Provider format and v1 vendor scope (Clarifications 2026-09-10)

Atlassian's Statuspage.io-hosted JSON schema (`https://<page>.statuspage.io/api/v2/{summary,
status,incidents}.json`) is the de facto standard: `page{id,name,url}`,
`status.indicator/description`, `components[]{id,name,status,group_id}`,
`incidents[]{id,name,status,impact,shortlink,created_at,updated_at,resolved_at,
incident_updates[]{body,status,created_at}}`. Cloudflare, Datadog, GitHub, Stripe, PagerDuty
itself, and Slack all publish on this schema (well-known public status page URLs, unauthenticated,
no API key). **AWS's own status page (`health.aws.amazon.com`) is not on this schema** — it is a
bespoke, differently-shaped feed — so it is excluded from v1 for the reason recorded in
Clarifications: one adapter should cover several vendors, and AWS would need its own regardless of
which vendor "goes first," which forfeits the leverage of starting with the shared format.

**Decision**: v1 ships one `StatuspageIoAdapter` and a fixed code-level registry
(`VENDOR_STATUS_PROVIDERS`, mirroring `TRIGGER_PROVIDER_IDS`'s closed-vocabulary shape) of four
provider entries (`cloudflare`, `datadog`, `github`, `stripe`), each just a base URL + display
name — adding a fifth Statuspage.io-hosted vendor later is a one-entry change, not new code. Final
vendor list and any AWS fast-follow are flagged needs-human (issue #2029 comment,
2026-09-10) — this registry is deliberately the single place that decision lands.

## R5. Entitlement gating: `FlagsService`, not `EntitlementsGuard`

- The only existing entitlement gate, `EntitlementsGuard`/`EntitlementKey`
  (`apps/core-api/src/billing/entitlements.guard.ts`), is a **closed union `'sso'|'scim'`**
  mounted only on `:slug`-based admin config routes via `@RequiresEntitlement(...)`. It has no
  reach into the MCP/agent signal-catalog path (no `:slug` there) and widening its union is
  possible but doesn't help the catalog/poller surfaces.
- `FlagsService.isEnabled(key, scope, defaultValue)` (`apps/core-api/src/flags/flags.service.ts`)
  already reads `plan.featureFlags` first (OpenFeature-based) and takes an arbitrary string key —
  no enum to widen. **Decision (Clarifications 2026-09-10)**: gate with
  `flags.isEnabled('vendor-status-watch', { tenantId, plan }, false)` at all three surfaces this
  feature touches:
  1. The Watch Subscription config API (create/update a subscription) — 402-equivalent refusal
     when disabled, mirroring `EntitlementsGuard`'s `plan_upgrade_required` shape without reusing
     its route-`:slug` mechanics.
  2. **CORRECTED (S3, senior design review 2026-09-10)**: `TenantCredentialResolver.resolve()`,
     not `TenantPluginRegistry.listFor`/`buildFrom` — `listFor` only controls catalog
     ENUMERATION, not whether `invoke()`/tool dispatch itself succeeds, so an agent calling
     `vendor-status` by name would bypass a listing-only gate; `buildFrom` has no tenant id in its
     signature at all and structurally cannot check a per-tenant flag. `resolve()` is where every
     other per-tenant refusal (`not-installed`, `not-configured`) already lives, so this is
     consistent placement, not a new pattern.
  3. The poller's per-org processing loop — checked immediately before dispatching a match's
     response, so a lapsed entitlement (US5 scenario 3) stops new alerts within one poll cycle
     without touching incidents already open. **N3 (nit fix)**: the poller has no per-request
     context, so `plan.featureFlags` is not free — each cycle's per-tenant loop reads the org
     (`prisma.organization.findUnique` for `{ plan: { select: { featureFlags: true } } }` or
     equivalent) it already needs for the tenant's slug/name for the incident title, and reuses
     that same read for the flag check; no separate per-tenant plan fetch is added solely for this
     check.
- **Needs-human** (issue #2029): which commercial plan tier(s) actually carry this flag by default
  is a pricing decision outside this session's authority.

## R6. Scheduled polling: `ScheduledJob`, not `@Cron`

- Raw `@Cron`/`@Interval` outside the job registry fails CI
  (`apps/core-api/src/jobs/no-cron-outside-registry.spec.ts`). The real mechanism:
  `ScheduledJob { name, cron, ownedBy: BackgroundRole, run() }`
  (`libs/observability/src/schedule/scheduled-job.ts`), discovered by `ScheduledJobRegistry`
  (`apps/core-api/src/jobs/scheduled-jobs.module.ts`), gated by
  `AppConfigService.runsBackgroundRole(ownedBy)` (so only the `background-worker` container with
  `BACKGROUND_ROLES` including the role actually executes it), and wrapped in a `DistributedLock`
  so N-up replicas never double-poll. Two concrete precedents read directly:
  `ArchitectureIngestRecoverySweep` (`apps/core-api/src/architecture-map/
  architecture-ingest-recovery-sweep.ts`, `ownedBy: 'sweeps'`, `cron: '0 */6 * * *'`) and
  `SelfMonReconcileService` (`apps/core-api/src/selfmon/selfmon-reconcile.service.ts`, polls AWS
  CloudWatch every 10 minutes).
- **Decision**: `VendorStatusPollJob`, `ownedBy: 'sweeps'` (the same role architecture-map's own
  sweep uses — this feature's poll is the same shape of work: fetch external state, reconcile a
  cache), `cron: '*/5 * * * *'` per the 2026-09-10 clarification (5-minute cadence). No generic
  outbound HTTP wrapper exists elsewhere in the codebase (other integrations call `fetch()`
  directly) — this feature does the same, with a **20-second** per-provider `fetch()` timeout (N5
  nit fix — well under the 5-minute cadence, so a slow/hanging provider cannot make cycles pile up
  behind the job's `DistributedLock`) and per-provider isolation (each provider's fetch wrapped in
  its own try/catch) so one vendor's malformed/slow feed cannot delay another's poll (FR-021).
- **M1 (senior design review 2026-09-10, feature-blocking)**: `background-worker` connects as
  `landfall_app` with RLS FORCED and no `app.tenant_id` set for the poller's own connection — a
  bare `SELECT DISTINCT tenant_id FROM vendor_watch_subscriptions` returns **zero rows for every
  tenant, always**, the exact failure mode `ArchitectureIngestRecoverySweep` already solved
  (`landfall_list_stalled_architecture_source_tenant_ids`,
  `0059_architecture_map/migration.sql:237-251`, consumed at
  `architecture-ingest-recovery-sweep.ts:44-48`). **Fix**: migration `0060` adds the identical
  shape, `landfall_list_vendor_status_watch_tenant_ids()` (SECURITY DEFINER, `GRANT EXECUTE` to
  `landfall_app`, returns only `tenant_id`, never row data — data-model.md §1a), the job calls it
  via `$queryRaw` then re-enters RLS via `withTenant` per tenant, and mirrors the same sweep's own
  tolerance for the function being absent under the integration-test harness's `prisma db push`
  schema application (which never runs migration SQL): the raw query is wrapped in try/catch,
  logged at debug on failure, and the cycle no-ops rather than throwing.
- **FR-003/SC-007 (dead-watch detection)**: the job records `lastSuccessAt`/`consecutiveFailures`
  per provider (on the same global cache row, R7); after 3 consecutive failures (~15 minutes) it
  raises a platform-level operational signal — an audit-log entry plus the existing self-mon
  alerting path (`SelfMonReconcileService`'s own pattern of recording a gap), not a
  customer-facing incident, since a blind watch is Landfall's own operational fact, not the
  customer's.

## R7. Notification ("notify-only" response, FR-010/FR-012): a new pending-item table, not a new comms channel

- Every outbound-message path in the repo is incident-scoped and human-approval-gated
  (`apps/core-api/src/comms/comms.service.ts`, the comms gate `canSend()` from `@landfall/comms`,
  adapters for Slack/Buzz/Teams/Telegram). Confirmed no email/push service exists
  (`sendEmail|SESClient` greps empty outside `node_modules`). Building a new org-level,
  non-incident notification channel (email, push) is real new-build work this feature does not
  need: FR-012 only requires "a single action to declare the incident," which is an in-app
  affordance, not a delivery channel.
- **Precedent for "a pending item a human resolves in the app"**: `ArchitectureConflict`
  (`schema.prisma:1889-1918`) — a dedicated table for "state a human must decide on," with
  `status: 'open'|'resolved'|'dismissed'`, surfaced in the web app as an actionable list, resolved
  by a dedicated action route. **Decision**: model an unactioned `notify`-level match as a
  `VendorStatusMatch` row with `status: 'notified'` (see data-model.md), surfaced as an in-app list
  item (a new, small panel — no new realtime/push mechanism needed since the existing
  incidents/notifications UI already polls/subscribes per-org) with a "Declare incident" button
  that calls `TriggersService.ingestVendorStatus(...)` (R2) at the moment a human clicks it —
  exactly the FR-012 "single action" requirement, and exactly the suggest-then-human-applies shape
  the constitution's Principle V already establishes for remediations, applied here to incident
  declaration instead.

## R8. Matching mechanism: deterministic, not LLM/embedding-based, for v1 (Clarifications 2026-09-10)

`ArchitectureElement.elementKey`/`title`/`summary` are free text with no vendor-identity field
(R1). The matcher needs: (a) a per-provider alias/keyword table (e.g. `cloudflare` →
`['cloudflare', 'cdn', 'cloudflare cdn']`; component names from the advisory's own
`components[].name`, e.g. `'CDN/Cache'` → additional aliases) matched case-insensitively as a
substring/token match against each candidate element's `elementKey`/`title`/`summary`, scoped to
`elementType='external_dependency' AND status='active'` (S6, senior design review — architecture
elements are soft-deleted via `status`; `'conflicted'`/`'deleted'` are excluded, the new
`ArchitectureMapService.listExternalDependencies` states this explicitly rather than relying on it
as an unstated side effect of some other filter); (b) the confidence carried through verbatim from
the element (R1); (c) a recorded `MatchReasoning` string naming exactly which alias matched which
element field, satisfying FR-009. This is deliberately NOT semantic/embedding search — although
`ArchitectureElement.embedding` (pgvector) exists and is used elsewhere (`OrgMemoryReadService`),
using it here would make FR-009's explainability requirement and SC-001/SC-002's deterministic
replay evaluation unachievable (a similarity score is not "which mapped dependency matched which
part of which advisory" in the sense FR-009 requires). Embedding-assisted *candidate surfacing* (a
human-reviewed suggestion, never an auto-match) is plausible future work, out of v1 scope.

## R9. Constitution & Definition-of-Done fit

- Principle I (buy/adopt): no new infra plumbing proposed — HTTP polling of a JSON API needs no
  new library; `fetch()` is already the codebase's convention for this shape of external call
  (R6).
- Principle III (stateless/N-up): the poller is a `ScheduledJob` under `DistributedLock` (R6); the
  global advisory cache and per-tenant match/subscription tables are the only state, all in
  Postgres, so any `background-worker` replica can run the poll and any `core-api` replica can
  serve a read.
- Principle IV (event-sourced truth): `incident.triggered`/`trigger.recovered` are the only
  timeline writes v1 makes (R2; the FR-008 enrichment event is deferred to v2, S4);
  `vendor_advisories` and `vendor_status_matches` are rebuildable caches/decision logs, not the
  incident's own source of truth — the incident's own timeline stays authoritative once opened.
- Principle V (suggest only): the poller never opens anything without either (a) the org's
  pre-configured `auto-incident` response level (an explicit standing instruction the org gave in
  advance, the same shape as any other trigger source's auto-open) or (b) a human clicking
  "Declare incident" on a `notify`-level match (R7). No new approve/execute surface.
- Integration Definition-of-Done items 1-4 (constitution v1.2.0/v2.2.0): tracked as explicit FRs
  already in `spec.md` (Definition of Done additions section) — docs page, dynamic catalog access
  (R3), incident-triggering via the existing pipeline (R2), one shared Integrations Architecture
  page update. Item 5 (local runnability, v1.4.0): the Statuspage.io schema is public and
  well-documented, so a local fixture recorded from a real (unauthenticated, read-only) fetch of
  e.g. Cloudflare's or GitHub's actual `summary.json`/`incidents.json` satisfies "seeded from a
  real capture" without needing any customer credential at all — the easiest case this
  Definition-of-Done item has, since there is no auth wall to begin with.

## R10. Buy vs. build for feed acquisition (S7, senior design review 2026-09-10)

The original research evaluated buy-vs-build for the wrong question ("do we need an HTTP client
library" — no). The real question: should v1 poll each vendor's Statuspage.io feed directly, or go
through a third-party status-aggregator API (e.g. StatusGator, IsDown, or Statuspage's own
cross-vendor listing)? An aggregator's selling point is exactly the case this feature's own plan
concedes exists for a *future* fast-follow — AWS/Azure/GCP each need a bespoke, non-Statuspage
parser, and an aggregator normalizes that fleet for you. **Decision: direct polling stays correct
for v1.** All four v1 vendors (Cloudflare, Datadog, GitHub, Stripe) share the identical, public,
unauthenticated Statuspage.io schema (R4) — one `StatuspageIoAdapter` already covers all four, so
an aggregator would trade a zero-cost shared parser for a new paid dependency, a new credential to
manage, and a third party sitting between Landfall and the vendor's own advisory data (weakening
FR-009's explainability chain, which currently traces to the vendor's own JSON verbatim,
`raw_payload`). This reasoning is recorded so the ALREADY-DEFERRED AWS decision (R4) inherits it
rather than re-opening cold: when AWS (or another non-Statuspage vendor) is taken up, buy-vs-build
should be re-evaluated AT THAT POINT against the aggregator options above, since a bespoke-parser
fleet is precisely what tips the calculus toward buying.
