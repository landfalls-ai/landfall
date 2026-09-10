# Research: Automatic architecture mapping from connected integrations

Every claim below was checked against the live source in this worktree
(`/Users/pickjonathan/WorkSpace/landfall-worktrees/20260825-architecture-auto-mapping`,
branch `20260825-architecture-auto-mapping`, based on `origin/dev` at `13ea71bf`), not against
the spec's own prose or `CLAUDE.md`. Several findings correct the spec's Assumptions section —
see "Corrections to the spec applied by this plan" in `plan.md` for the consolidated list.

> **Revision 2026-09-10 (post senior design review)**: R5, R6, R9, R10 below were each found to
> rest on a mechanism that either doesn't exist as described or doesn't fit the safety property
> it was cited for. R13–R18 are the corrected findings; the specific errors are called out
> in-place in R5/R6/R9/R10 rather than silently replaced, so a later reader can see what changed
> and why. `plan.md`'s Constitution Check and `contracts/mapping-pass-lifecycle.md` now reflect
> R13–R18, not the superseded parts of R5/R6/R9/R10.

## R1. The AWS read surface is split, and it is narrower than the spec assumed

`libs/integrations/src/aws-adapter.ts` (`AwsIntegrationAdapter`, 337 lines, read in full) is
**verification and credential resolution only** — `verify()` calls STS `GetCallerIdentity`,
`resolveCredentials()` does `AssumeRole` (including a member-account chain, feature 079). The
only AWS SDK client it imports is `@aws-sdk/client-sts`. It has no EC2/ECS/Lambda/ELB call of
any kind.

The actual resource reads live one layer over, in the **CloudWatch signals plugin**
(`libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`), which constructs
`CloudWatchClient`, `CloudWatchLogsClient`, `CloudTrailClient`, `ElasticLoadBalancingV2Client`,
and `ECSClient`, and exposes these operations via the `SourcePlugin`/`OperationDescriptor`
contract (R4): `getMetricStatistics`, `getMetricData`, `listMetrics`, `filterLogEvents`,
`describeLogGroups`, `describeLogStreams`, `lookupEvents` (CloudTrail), `describeTargetHealth`
(ELBv2 — **requires an already-known `TargetGroupArn`**, not a discovery operation), and
`describeServices` (ECS — **requires an already-known `cluster`+`services` list**, not a
discovery operation). There is **no Lambda client anywhere in the codebase** (`grep -i
"ListFunctions\|LambdaClient"` returns zero hits) and **no ELB target-group discovery**
(`ListTargetGroups`/`DescribeTargetGroups` do not exist; only the detail-lookup
`DescribeTargetHealth` does).

**This means the spec's Assumption "This is a mapper over existing read capability, not new
provider integration work" does not hold as written for AWS.** Everything the spec lists —
"enumerate running services," "inspect load-balancer target health" — needs a *list of what
exists* before either existing operation is useful, and no enumeration/discovery operation
exists today for ECS clusters/services, ELB load balancers/target groups, or Lambda functions.
See plan.md's corrections section and `contracts/aws-inventory-read-operations.md` for the
narrow, additive fix: new read-only `OperationDescriptor`s on the *same* `CloudWatchPlugin`
file, not a new adapter, a new credential path, or a new access layer — FR-003's "reuse the
platform's existing provider read mechanism" is preserved (same `SourcePlugin` contract, same
`TenantPluginRegistry`/`SignalsService.invoke()` door, same audit-on-invoke), only the
*operation set* on one already-shipped plugin grows.

## R2. The GitHub read surface today is sufficient for v1 — no new operations needed

`libs/integrations/src/github-adapter.ts` (88 lines, read in full) is verification-only
(mints an installation token, confirms `GET /installation/repositories` succeeds). The real
reads live in `libs/signals/src/plugins/github/github.plugin.ts`: `searchCode`,
`getFileContents`, `listCommits`, `listPullRequests`, `getPullRequest`, `diffCommit`,
`getBlame`, `correlateDeploy`, and `listInstallationRepositories` (added by feature
20260818-202035 T031 "as the starting point the automatic repo→service mapping pass ...
needs" — the same precedent feature this plan reuses, R3). This set is enough for the v1
external-dependency scope this spec's Clarifications now name explicitly: repo enumeration
(`listInstallationRepositories`), dependency-manifest / SDK-import / env-var-reference
inference (`searchCode` + `getFileContents`). No new GitHub operation is needed.

## R3. The one shipped precedent for exactly this kind of inference

`apps/core-api/src/integrations/github-repo-mapping.service.ts` (`GithubRepoMappingService`,
feature 20260818-202035 US5/T032, read in full) is a **fire-and-forget, best-effort pass**
triggered directly from the GitHub connection-completion flow (not a cron, not an event
subscription): it lists the org's known service names (from `entity.id` on each incident's
`incident.triggered` event, `throughSeq:0` only), lists the installation's repos (calling
`GithubAppAuth`/`tracedFetch` **directly**, deliberately bypassing `SignalsService` to avoid a
three-module DI cycle documented in its own header), scores each service↔repo pair
(`confidence: 1` = exact case-insensitive name match = `'confirmed'`; `0.5` = substring match
either direction = `'pending-confirmation'`, **never silently promoted**), and writes only
non-conflicting entries into the same `ConfigStore`-backed `repoMappings` array the manual
mapping UI already writes — `provenance !== 'automatic'` entries (manual, or legacy
provenance-less) are never overwritten.

This plan reuses the *shape* of this precedent directly: a best-effort pass, gated per-org,
scoring matches on a fixed threshold, never silently overwriting a human/manual entry. It does
**not** reuse `GithubRepoMappingService`'s own storage target (`ConfigStore.repoMappings` is a
narrow, single-purpose array for one thing — service↔repo pairs inside the GitHub connection's
own config row). The Architecture Map (sibling feature) is a general per-organization artifact
covering many kinds of elements and relationships across multiple providers — a fundamentally
different, richer write target (R7), not something `ConfigStore` was ever meant to hold.

`CONFIDENT_MATCH_THRESHOLD = 0.9` in that file is the direct precedent behind this spec's own
Clarifications answer setting SC-002's precision bar at ≥90%.

## R4. The plugin catalog mechanism FR-003 must reuse

The contract (`libs/signals/src/plugins/plugin.ts`):

```ts
export interface SourcePlugin {
  readonly source: string;
  operations(): OperationDescriptor[];
  invoke(operation: string, params: Record<string, unknown>, ctx: TenantContext): Promise<RawResult>;
}
```

Plugins are built by per-source factories (`SourcePluginFactory<C>`,
`libs/signals/src/plugins/factory.ts`) registered in
`libs/signals/src/registry/default-factories.ts` into a `SourcePluginFactoryRegistry`. Per
tenant, `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `TenantCredentialResolver`
is the **one place** a stored `IntegrationConfig` row becomes a credentialed plugin instance
(`resolveConnection()` → `store.get()` (RLS-scoped) → `factory.buildFrom(nonSecrets, secrets,
deps, {accountId})`, cached 60s). `apps/core-api/src/signals/signals.service.ts`'s
`SignalsService.invoke(source, operation, params, ctx, incidentId?, attribution?)` is the
single door every reader goes through — it calls `TenantPluginRegistry.invoke()` (which
resolves credentials first) and **always** records an audit entry via `recordInvoke()`, never
blocking the read on the audit write. `invoke()` never throws; an unconfigured/dead source
degrades to `{ partial: true, error }` — this is the existing mechanism that already satisfies
FR-007 ("a provider that fails, is unauthorized, or is unmappable MUST reduce coverage, never
fail the pass") for free, at the level of one read.

This is the mechanism a Mapping Pass calls into for every AWS/GitHub read: `SignalsService
.invoke('cloudwatch', '<new-operation>', params, { tenantId, actorId: 'architecture-mapper' })`
and `SignalsService.invoke('github', 'searchCode'|'getFileContents'|'listInstallationRepositories',
...)`. It is a different call path from `GithubRepoMappingService`'s direct `GithubAppAuth`
call (R3) — this plan goes through `SignalsService`, not around it, because the DI cycle that
forced R3's workaround was specific to `IntegrationsModule` importing `SignalsModule`; a new
service in `apps/core-api/src/architecture` (this feature's own module) can depend on
`SignalsModule` without recreating that cycle, since it does not need to sit inside
`IntegrationsModule`.

## R5. The recurring per-organization background job mechanism

The current, idiomatic shape (post `20260906-202137-pluggable-core`) is a `ScheduledJob`
provider:

```ts
export interface ScheduledJob {
  readonly name: string;
  readonly cron: string;
  readonly ownedBy: BackgroundRole;
  run(): Promise<void>;
}
```

(`libs/observability/src/schedule/scheduled-job.ts`), self-registered via
`@ScheduledJobProvider()`, discovered by `ScheduledJobRegistry`
(`libs/observability/src/schedule/registry.ts`), which checks
`AppConfigService.runsBackgroundRole(job.ownedBy)` before running it in *this* process and
wraps every fire in `DistributedLock.tryAcquire('job:<name>', ttlMs)` so two replicas never
overlap. `BackgroundRole` is `'diagnosis' | 'relay' | 'sweeps' | 'reactors'`
(`libs/config/src/app-config.service.ts`); a periodic, time-triggered, org-wide pass is a
`'sweeps'` job by this codebase's own convention (`'reactors'` is reserved for event-subscription
-driven work, e.g. `org-memory-extraction.service.ts` reacting to `incident.*` events) — the
direct analog is `apps/core-api/src/voice/voice-retention.service.ts`
(`VoiceRetentionService`, `ownedBy: 'sweeps'`, `CronExpression.EVERY_HOUR`).

The per-tenant fan-out shape to copy is `apps/core-api/src/oncall/escalation-sweep.service.ts`
(`EscalationSweepService`): enumerate the relevant tenant ids with one query, then iterate with
a per-tenant `try/catch` so one organization's failure never aborts the sweep for the rest —
exactly FR-007's requirement, now at the level of one whole organization's pass rather than one
read. **No existing query enumerates "every org with an `aws` or `github` connection
configured"** (`escalation-sweep` filters to orgs with open incidents; `slo-evaluate` filters to
orgs with SLO definitions) — this plan adds one: a `groupBy`/`distinct` over
`IntegrationConfig.tenantId` where `integrationId IN ('aws','github')`.

> **Correction (2026-09-10, senior design review M2/M3)**: two claims in the paragraph below
> (now struck through in spirit, kept visible for traceability) do not hold on a full read of
> `escalation-sweep.service.ts`:
>
> 1. **`EscalationSweepService` does NOT use `pg_advisory_xact_lock` anywhere.** A full read of
>    the file finds no advisory-lock/raw-SQL lock code at all. Its only overlap protection is
>    `ScheduledJobRegistry`'s own `DistributedLock` (the job-level lock, §R5 above), and its
>    actual per-action correctness comes from **idempotent, at-most-once-effect writes**
>    checked against the timeline itself (an existing-event check before appending an escalation
>    event), not a lock — the file's own comment: *"Under N replicas, N ticks run; that is
>    harmless — every action below is at-most-once via the timeline itself... A tick-level Redis
>    lock is a cost optimization to add later, not a correctness requirement."* `grep -rn
>    "pg_advisory"` across the repo finds it in `triggers.service.ts`, `pagerduty.service.ts`,
>    `join-before-create.resolver.ts`, `selfmon.service.ts`, `buzz-delivery.repository.ts`,
>    `diagnosis.service.ts`, `postgres-context-driver.ts`, `postgres-audit-sink.ts` — never in
>    `escalation-sweep.service.ts`. Citing it as this precedent's per-tenant lock mechanism (as
>    an earlier draft of this plan did) was wrong. See R13 for the corrected per-organization
>    lock design (M2).
> 2. `EscalationSweepService`'s tenant-id enumeration (`landfall_list_open_incident_tenant_ids`)
>    is itself the same SECURITY DEFINER pattern `VoiceRetentionService` uses
>    (`landfall_list_expiring_voice_recording_tenant_ids`) — both shown in full in R14. An
>    earlier draft of this plan asserted the mapping pass could reuse this shape "trivially";
>    R14 records the actual SQL and TypeScript to copy, including the `isUndefinedFunction`
>    fallback for `db push`-only test environments.

## R6. No rate-limit / per-org budget primitive exists for outbound provider calls — build one, narrowly

Grepped `rate.?limit|throttl|circuit` across the repo. Everything found protects Landfall's own
inbound API (`@nestjs/throttler`-based guards: `app-throttler.guard.ts`,
`mcp-throttle.guard.ts`, `session-throttle.guard.ts`) or is an unrelated self-monitoring dedup
guard (`libs/self-monitoring/src/episode.ts`'s `circuit_breaker`). `GithubPlugin
.rateLimitDetail()` only *surfaces* GitHub's rate-limit headers into an error message
after a call already failed — detection, not a proactive budget. **A per-organization budget
for calls Landfall itself makes to a third-party provider does not exist anywhere today.**

FR-017 therefore needs a small, feature-scoped counter — not adopted infrastructure.

> **Correction (2026-09-10, senior design review S1)**: "not adopted infrastructure" does not
> mean "build a bespoke in-process counter" — that conclusion skipped over a component that
> already exists and already does almost exactly this job. `apps/core-api/src/diagnosis/
> shared-rate-window.ts`'s `SharedRateWindow` is a **Redis-backed, cross-replica sliding-window
> admission counter** (`tryAcquire(scope, maxPerMin)`, backed by the same `TRY_ACQUIRE_SCRIPT`
> Lua compare-and-increment `redis-lock.ts` also uses for locks), built for `ChatReactionService`
> but written generically — `scope` is, in its own module comment, "whatever string you give it
> gets its own budget." Building a second, bespoke in-process counter when this exists is
> exactly the kind of small-but-avoidable build Principle I gates, even though a per-org
> `DistributedLock` (R13) already gives this feature single-writer-at-a-time correctness without
> Redis coordination for the counter itself — reusing `SharedRateWindow` is still the right call
> because it is also the only thing in the codebase that already protects against the same org's
> *cumulative* call volume across repeated on-demand triggers in one day, which a per-pass local
> counter structurally cannot do (each pass's own in-memory counter resets to zero, so five
> admin-triggered on-demand passes in a day would still spend 500 calls apiece — 2,500 total —
> even though each pass individually stayed "within budget"). See R15 for the generalization
> this plan actually adopts (a small additive signature change, not a fork).
>
> The one part of this finding that stands uncorrected: no rate-limit/circuit-breaker primitive
> for outbound provider calls existed as a *feature-scoped budget* before this plan — the
> correction is about which existing piece to extend (`SharedRateWindow`), not about whether one
> already existed for this exact purpose.

## R7. The Architecture Map's own persistence does not exist yet — this plan defines the write-side contract it depends on, not its implementation

Confirmed by `grep -n "^model \|^enum "` over `libs/persistence/prisma/schema.prisma` (1585
lines, the only Prisma schema in the repo): none of `ArchitectureElement`, `ArchitectureMap`,
`ArchitectureSource`, `Correction`, or `Conflict` exist. This matches both sibling specs' own
"SPECIFIED ONLY, NEVER PLANNED" banners. Per this plan's Setup instructions, that sibling
feature (`20260825-architecture-map`) is being planned in parallel in a different worktree and
has the acknowledged hard dependency (this feature's spec, "Hard dependency" section).

Consequence for this plan: it defines **only** the two entities this feature itself owns
(`MappingPass`, `Observation` — see `data-model.md`), plus the shape of a write-side port,
`ArchitectureMapWritePort` (`contracts/architecture-map-write-port.md`), that a Mapping Pass
calls to upsert derived content. This plan's own tasks cannot include "implement
`ArchitectureMapWritePort`" — that implementation is `20260825-architecture-map`'s to build,
against the same interface. This is a **merge-order dependency**, not a design gap: this
feature's implementation tasks are blocked on `20260825-architecture-map` shipping the port
(or a stub satisfying the same interface for standalone testing — see `quickstart.md`).

## R8. Institutional-memory retrieval is real and shipped, but carries no architecture content yet

`specs/20260823-grandbo-memory-architecture/tasks.md` shows 25/26 tasks checked (the one open
task is a docs-only CLAUDE.md edit) — unlike the architecture trio, this one actually shipped.
The one read seam every consumer uses is `OrgMemoryReadService.findRelevant(tenantId, topic,
limit=5): Promise<MemoryEntry[]>` (`apps/core-api/src/org-memory/org-memory-read.service.ts`),
called by the diagnosis agent's `query_org_memory` MCP tool
(`apps/core-api/src/diagnosis/diagnosis.service.ts:497`) among others. **This plumbing is real
and reusable, but nothing today passes architecture-shaped content through it** — there is no
`ArchitectureElement` or map source feeding `OrgMemoryReadService` or its backing store/
retriever ports, because that store doesn't exist (R7). The sibling `20260825-architecture-map`
spec itself frames this as an upgrade still to be built ("as upgraded by
`20260823-grandbo-memory-architecture`" — the upgrade, not the base feature, is what's pending).
**This plan does not touch that retrieval path at all** — it is entirely the sibling feature's
responsibility per the scope boundary in spec.md's "Context and scope boundary" section. This
feature's job ends at writing correctly-provenanced, correctly-confidenced content into the map
via the write port (R7); how that content later reaches an investigation is out of scope here.

## R9. Confidence vocabulary — two different numbers, reuse the existing state vocabulary for one of them

`libs/mcp-gateway/src/types.ts` defines `export type Confidence = 'established' |
'working-theory'`; `libs/org-memory/src/types.ts` re-exports it under the human-facing rename
`MemoryConfidence = 'established' | 'unconfirmed'`, stored as `OrgMemoryEntry.confidence:
String` (`schema.prisma:1265`, comment: "same vocabulary as @landfall/mcp-gateway's Confidence
type, reused rather than reinvented"). The sibling architecture-map spec's own Assumptions
section commits to reusing this vocabulary for its FR-009 rather than inventing a third one.

This plan uses **two distinct numbers, not one**, and is careful not to conflate them:

1. A **match/inference quality score** (0–1, e.g. `0.9`/`0.5` as in R3) — internal to this
   feature's matching logic, used only to decide *whether* a candidate relationship clears the
   SC-002 bar (≥0.9) to be written at all, and *how* it's written.
2. The **map's own confidence state** on the element/relationship the write port receives —
   `'unconfirmed'` for everything this feature derives (FR-009: "never as confirmed
   architecture... unless a human confirms it"), `'established'` only once a human confirms it
   (FR-010, an action this feature never performs itself). This is the vocabulary R7/R9 says to
   reuse, not a new scale.

A relationship scoring below 0.9 is not written at a lower confidence *state* — states are
binary (`unconfirmed`/`established`) — it is simply not written at all in v1 (recorded only as
a skipped/low-confidence Observation, per FR-008's coverage reporting), consistent with SC-002's
"precision weighted above recall."

> **Correction (2026-09-10, senior design review S4)**: SC-002's own justification ("mirrors the
> `CONFIDENT_MATCH_THRESHOLD` already shipped...") conflates two different kinds of number.
> `CONFIDENT_MATCH_THRESHOLD = 0.9` in `github-repo-mapping.service.ts` is a **decision
> threshold** on a match-quality score — a cutoff for *whether* to write something, chosen by
> the author of that file, never measured against ground truth. SC-002 states a **precision
> rate** — the fraction of *written* relationships that are actually correct, an empirical
> property of the whole pipeline's output, not a property of the cutoff value itself. A
> threshold of 0.9 does not imply 90% precision; depending on how well-calibrated the underlying
> score is, the same cutoff could produce anywhere from much lower to much higher real-world
> precision. There is no production telemetry for either number (this plan's own Clarifications
> answer already says as much for the budget number; the same gap applies here) and no evidence
> in the codebase that `github-repo-mapping.service.ts`'s 0.9 cutoff has ever been measured
> against a labeled dataset.
>
> This plan does not have a stronger empirical justification available non-interactively, so it
> does the honest thing per the review's instruction: **keep ≥90% as the v1 target, reuse 0.9 as
> the write-gate threshold for the same reason as before (an already-shipped, exact-match-first
> heuristic operating in production without a reported false-positive pattern) — but stop
> presenting the threshold value as evidence of the precision rate.** SC-002's actual validation
> mechanism is, and must be, the hand-verified reference-environment test named in every
> contract's "Independent Test" section and `quickstart.md` — measured precision on that fixture
> is the number that either clears the bar or doesn't; if it doesn't, the fix is to raise the
> 0.9 cutoff (trading recall for precision, consistent with SC-002's own stated priority) rather
> than to treat 90% as settled in advance. See `data-model.md` §4 and `contracts/
> aws-inventory-read-operations.md`/`github-inference-read-operations.md`'s Independent Test
> sections, which now say this explicitly.

## R10. Audit — a background job is not covered by the global interceptor

`libs/observability/src/audit/audit.interceptor.ts`'s `AuditInterceptor` is a **global HTTP
interceptor** gated on `STATE_CHANGING_METHODS = {'POST','PUT','PATCH','DELETE'}` — it audits
mutating HTTP requests automatically. A `ScheduledJob`'s `run()` method is not an HTTP request
and receives **no automatic audit coverage**. FR-018/FR-019 (audited, operator-observable
mapping activity) mean the Mapping Pass service must call `AuditService.record(entry)`
(`libs/observability/src/audit/audit.service.ts`) directly — once for the pass's own
start/finish/outcome (actor `'system:architecture-mapper'`, target the organization, metadata
carrying providers read / calls used / coverage), matching how `IntegrationConfig`'s own doc
comment distinguishes HTTP-interceptor-covered mutations from ones needing an explicit call.

> **Correction (2026-09-10, senior design review S3)**: two fixes to the paragraph above.
>
> 1. **The real enums are narrower than an earlier draft assumed.** `libs/persistence/prisma/
>    schema.prisma`: `enum ActorType { human system agent }`, `enum AuditOutcome { allowed
>    denied }`. `AuditEntryInput` (`libs/observability/src/audit/audit-sink.ts`) is `{tenantId?,
>    actorType: ActorType, actorId: string, action: string, targetType?, targetId?, outcome:
>    AuditOutcome, metadata?, occurredAt?}`. `actorType: 'system'` (real value, not invented) with
>    a colon-namespaced `actorId` like `'system:architecture-mapper'` is exactly the shipped
>    convention (`voice-retention.service.ts`'s `SYSTEM_ACTOR = 'system:voice-retention'`,
>    `triggers.service.ts`'s `actorType: 'system', actorId: normalized.source`). **`outcome`
>    cannot carry a `MappingPass.status` value** (`'running'|'completed'|'partial'|'failed'`) —
>    `AuditOutcome` is a binary authorization-style outcome (`allowed`/`denied`), not a job-status
>    vocabulary. The fix: every audit entry this feature writes uses `outcome: 'allowed'` (the
>    pass was permitted to run and did) — the actual terminal status, provider budgets, and
>    summary go in `metadata`, never coerced into `outcome`. `outcome: 'denied'` is reserved for
>    a case this feature doesn't need to author itself (e.g. a rejected on-demand trigger due to
>    a permission failure, which the existing `PoliciesGuard`/`AuditInterceptor` HTTP-layer audit
>    already covers before this feature's own code runs).
> 2. **Write-amplification**: this feature does **not** need to call `AuditService.record()` per
>    provider call. `SignalsService.invoke()` already calls `recordInvoke()` on every single
>    call (R4) — every one of a pass's up to 500-calls-per-provider is already audited for free
>    at the individual-read level. This feature's own explicit `AuditService.record()` calls are
>    reserved for **exactly two entries per pass** (`action: 'architecture.mapping-pass.started'`
>    / `'architecture.mapping-pass.finished'`), which is what FR-018/FR-019's pass-level
>    observability actually needs — never one entry per `Observation`, which would multiply
>    audit volume by up to 1000x per pass (500 calls × 2 providers) for no additional
>    information `Observation` rows don't already carry.

## R11. Object storage is not needed by this feature

`apps/core-api/src/object-store/object-store.port.ts`'s `ObjectStore` port (S3-backed,
`S3ObjectStore`, LocalStack in dev) is used today only by `ArtifactsModule` (uploaded files) and
`VoiceModule` (audio). This feature produces no file — an `Observation` is structured data (the
provider, the operation, the params, a summary of what was returned), sized and shaped like an
`AuditLogEntry.metadata` value, not a blob. **No object-storage reuse is claimed or needed
here** — that reuse belongs to the sibling `20260825-architecture-map` feature's document
upload path (FR-006 there), not to this one.

## R12. Docs-site pattern (Definition of Done item 1)

`apps/docs/src/pages/integrations/*.tsx` (one `.tsx` page per provider, e.g. `Aws.tsx`,
`Github.tsx`) plus `apps/docs/src/nav.ts` and a `DocsIndex` card is the shipped pattern for a
setup guide. `apps/docs/src/pages/architecture/Integrations.tsx` is the one shared
"Integrations Architecture" page (Definition of Done item 4). This feature is **not itself a
new externally-facing integration** — AWS and GitHub are already connected, documented
providers; this feature only reads more from them and writes somewhere new — so, mirroring the
sibling `20260825-architecture-map` spec's own reasoning, integration Definition-of-Done items
2–4 (dynamic agent access via the signal catalog, incident-triggering, the shared architecture
page) do not apply to *this* feature as a whole. They already apply, independently, to the
`aws`/`github` integrations themselves (which are already Done under those items), and adding a
handful of read-only operations to an already-catalog-registered plugin (R1) extends that
existing coverage automatically — no new agent-side wiring is needed for `query_signals` to see
the new operations. What **does** apply is the spec's own narrower "Definition of Done
additions": a docs-site page explaining what automatic mapping reads, infers, and how to review
it (transparency, not integration setup) — see plan.md's Constitution Check.

## R13. Corrected per-organization lock (senior design review M2/S2)

**Wrong in the original design**: `pg_advisory_xact_lock`, cited to a precedent
(`EscalationSweepService`) that turns out not to use it at all (R5's correction). Postgres
advisory locks are also the wrong tool here regardless of precedent: `pg_advisory_xact_lock`
releases automatically at transaction end, but a Mapping Pass is not one database transaction —
it's a long sequence of external HTTP calls (`SignalsService.invoke()`, up to 500×2 per pass)
interleaved with many small, separately-committed writes (each `Observation` insert, each
`ArchitectureMapWritePort.upsertDerived()` call — `mapping-pass-lifecycle.md`'s Independent Test
explicitly requires writes to commit independently, not gated behind one giant transaction).
Holding one Postgres transaction open for the whole pass to keep an advisory lock alive would be
exactly the design mistake that Independent Test rules out.

**Corrected design**: a `DistributedLock` (`@landfall/kv`, `DISTRIBUTED_LOCK` token,
`libs/kv/src/ports.ts`) — the same primitive `ScheduledJobRegistry` and `SharedRateWindow`
already use, Redis-backed (`RedisDistributedLock`, `SET key token PX ttl NX` + Lua
compare-and-delete release) — acquired explicitly, held for the pass's real wall-clock duration,
released in a `finally`:

```ts
const handle = await this.lock.tryAcquire(`mapping-pass:${tenantId}`, MAPPING_PASS_LOCK_TTL_MS);
if (!handle) {
  // another execution (any trigger) already holds this org's pass — return its id, per
  // on-demand-rescrape-api.md's "202 with the existing running pass's id" semantics.
  return this.currentRunningPassId(tenantId);
}
try {
  /* the whole pass: AWS reads, GitHub reads, writes, audit */
} finally {
  await this.lock.release(handle);
}
```

**`MAPPING_PASS_LOCK_TTL_MS` is its own constant, not `ScheduledJobRegistry`'s
`DEFAULT_JOB_LOCK_TTL_MS` (10 minutes)** — that default protects a different, shorter-lived
critical section (one replica's exclusive right to run the *sweep tick*, i.e. the loop that
dispatches per-org work) and was never sized for "one org's full 500-calls-per-provider pass."
This plan sets `MAPPING_PASS_LOCK_TTL_MS = 30 minutes`: generous headroom over the budget
(1,000 total provider calls, each bounded by the SDK's own per-call timeout, realistically
low-single-digit seconds worst case even with retries) while still being far shorter than the
24-hour scheduled cadence, so a crashed pass's lock self-heals well before the next scheduled
run without any process needing to explicitly clear it (S2 resolved: the TTL is sized for *this
job's* duration, not inherited from an unrelated default).

**Interaction with the registry's own job-level lock**: the daily `scheduled` trigger is still
registered as a single `ScheduledJob` (`ownedBy: 'sweeps'`) whose `run()` loops over every
mappable org (R14) and, for each, acquires that org's own `mapping-pass:<tenantId>` lock before
running its pass. The registry's own `DistributedLock('job:architecture-mapping-sweep', 10min)`
still wraps the whole `run()` call as a cheap "one replica runs the sweep tick" convenience, but
— exactly like `EscalationSweepService`'s own documented posture (R5's correction) — it is not
load-bearing for correctness: if it expired mid-loop and a second replica also started the
sweep, every org the first replica is still working would simply fail to acquire that org's own
lock and the second replica would skip ahead to whichever orgs aren't currently locked. The
per-org lock is the actual mutual-exclusion boundary FR-014/User Story 3 AS4 depend on; the
job-level lock is optimization, not the safety property.

## R14. Corrected RLS-safe tenant enumeration for the scheduled sweep (senior design review M3)

**Wrong in the original design**: nothing in the original plan named how the scheduled sweep
would get the list of orgs to iterate without either (a) a bare cross-tenant Prisma query, which
under `FORCE ROW LEVEL SECURITY` as `landfall_app` (the app's real runtime role — RLS is
enforced, not bypassed, per this repo's own corrected operating assumption) returns **zero
rows**, not all rows, or (b) `withTenant`, which requires already knowing the tenant id — a
chicken-and-egg problem the design never resolved.

**Corrected design**: the exact two-phase pattern `EscalationSweepService` and
`VoiceRetentionService` both already use (R5's correction, confirmed by a full read of both
files):

1. A migration-defined `SECURITY DEFINER` SQL function, owned by the migration (not the app
   role), that returns only `tenant_id` — never row data — bypassing `FORCE ROW LEVEL SECURITY`
   because it runs as the function owner:

   ```sql
   CREATE OR REPLACE FUNCTION "landfall_list_mappable_tenant_ids"()
     RETURNS TABLE(tenant_id uuid)
     LANGUAGE sql
     STABLE
     SECURITY DEFINER
     SET search_path = public
   AS $$
     SELECT DISTINCT tenant_id FROM integration_configs
      WHERE integration_id IN ('aws', 'github') AND configured = true;
   $$;

   COMMENT ON FUNCTION "landfall_list_mappable_tenant_ids"() IS
     'SECURITY DEFINER tenant-id discovery for the architecture-mapping scheduled sweep
      (feature 20260825-architecture-auto-mapping). Runs as owner (bypasses FORCE RLS) so the
      app role can enumerate which tenants have a connected aws/github integration before
      re-entering RLS via withTenant for the real per-tenant read/write pass. Exposes only
      tenant_id, never row data.';

   GRANT EXECUTE ON FUNCTION "landfall_list_mappable_tenant_ids"() TO "landfall_app";
   ```

   (Table/column names above are illustrative pending confirmation of `IntegrationConfig`'s
   actual Prisma-mapped table/column names at migration-writing time — `libs/integrations/src/
   config-store.ts`'s `StoredIntegration` shape, R-M5 below, is the source of truth for the
   real names; the SQL must match whatever the real `@@map`/`@map` directives produce.)

2. `MappingPassSweepJob.run()` calls this function via `$queryRaw`, then re-enters RLS **per
   tenant** via `withTenant` for every subsequent read or write — never a bare `prisma.mappingPass
   .create(...)` outside `withTenant`. This applies to *every* Prisma access this feature makes
   to `MappingPass`/`Observation`, not only the sweep's own enumeration — the `connection-changed`
   reactor and the `on-demand` controller already know their one tenant id directly (no
   enumeration risk there), but their reads/writes must equally go through `withTenant`, matching
   `VoiceRetentionService`'s convention exactly:

   ```ts
   async runSweep(): Promise<void> {
     const tenantIds = await this.listMappableTenantIds(); // $queryRaw + isUndefinedFunction fallback
     for (const tenantId of tenantIds) {
       try {
         await this.runOne(tenantId, 'scheduled');
       } catch (e) {
         this.logger.error(`mapping sweep failed for tenant ${tenantId}: ${(e as Error).message}`);
       }
     }
   }
   ```

   The `isUndefinedFunction` fallback (Postgres error `42883`) that `VoiceRetentionService`
   implements for `db push`-only test/dev environments (where the raw-SQL migration defining the
   function was never applied) is copied verbatim — a bare cross-tenant `distinct` query only as
   a fallback, documented as safe *only* because RLS enforcement differs in that specific test
   path, never assumed safe in a real deployment.

`data-model.md` §1 now documents this migration function as part of `MappingPass`'s own
migration, and every read/write path in the service layer is specified as going through
`withTenant`.

## R15. Corrected per-connection budget via `SharedRateWindow` (senior design review S1, M5)

R6's correction above already explains *why* `SharedRateWindow` (`apps/core-api/src/diagnosis/
shared-rate-window.ts`) is the right primitive to extend rather than build a new counter. The
concrete generalization this plan adopts is additive and small:

- `SharedRateWindow.tryAcquire(scope: string, max: number, windowMs: number = 60_000):
  Promise<boolean>` — add `windowMs` as an optional third parameter (default preserves
  `ChatReactionService`'s existing 60-second behavior byte-for-byte; `TRY_ACQUIRE_SCRIPT`'s Lua
  script already takes the window as an argument, R6, so this is a signature change, not a
  rewrite).
- This feature calls it once **before** each planned `SignalsService.invoke()`, per
  `mapping-pass-lifecycle.md`'s existing requirement, with:
  - `scope = `architecture-mapping:${tenantId}:${provider}:${connectionId}`` — **per connection**,
    not per organization-per-provider (M5: an org with two AWS connections must not share one
    500-call pot between them, since they are different accounts with independent rate limits).
  - `max = 500` (the Clarifications default), `windowMs = MAPPING_PASS_LOCK_TTL_MS` (R13's 30
    minutes) — sized to roughly bound one pass's own lifetime, so the admission window
    approximates "this pass" without inventing a third timing constant.
- Because the per-org `DistributedLock` (R13) already guarantees only one pass runs for a given
  `(tenantId, provider, connectionId)` at a time, `SharedRateWindow` here is not load-bearing for
  *within-a-pass* correctness — its real value (R6) is bounding **cumulative** volume across
  repeated on-demand triggers for the same connection within the window, which a fresh per-pass
  in-memory counter cannot do.
- `MappingPass.providerBudgets` (the persisted, human-readable record — data-model.md §1) is
  keyed per connection too: `{"aws:conn-a": {"callsUsed": 214, "budget": 500}, "aws:conn-b":
  {"callsUsed": 40, "budget": 500}, "github:default": {"callsUsed": 88, "budget": 500}}` — one
  entry per `(provider, connectionId)` pair this pass actually touched, not one per provider.

## R16. Corrected trigger mechanism — event-based `connection-changed`, queued `on-demand` (senior design review M4, M6)

**Wrong in the original design**: a direct method call from `IntegrationsService
.configureForTenant` into `MappingPassService`, which (a) would force `IntegrationsModule` to
depend on `ArchitectureModule` — a dependency direction this monorepo's module graph doesn't
otherwise need and the reviewer flagged as a DI-cycle risk — and (b) modeled itself on
`GithubRepoMappingService`'s own direct call, which has **no AWS equivalent to call into**: that
precedent lives *inside* `IntegrationsModule` specifically to dodge a three-module DI cycle
documented in its own header (R3/R4), a workaround that doesn't transfer to a *different* module
calling *into* `IntegrationsModule`'s territory from outside. Separately, the original design
had both `connection-changed` and `on-demand` invoke `MappingPassService.run()` **inline**,
which (per this feature's own Target Platform declaration) is core-api's or, worse, an HTTP
request handler's process — never guaranteed to be the `'sweeps'`/`'reactors'`-role
background-worker process the heavy provider-scraping work is supposed to run in (M6).

**Corrected design, in two parts:**

### `connection-changed` — a real domain event, consumed only where it's safe to run

1. `IntegrationsService.configureForTenant` (`apps/core-api/src/integrations/
   integrations.service.ts`) gains one new side effect after `this.store.save(...)` succeeds,
   for `id in ('aws', 'github')`: publish a domain event via the existing `EventBus` port
   (`EVENT_BUS`, `libs/events/src/event-bus.ts`) — `bus.publish(subjectForEvent(event), event)`
   directly, **not** wrapped in the transactional outbox. This is a deliberate, documented
   trade-off, not an oversight: `configureForTenant` has no open Prisma transaction to hook the
   outbox write into (`ConfigStore.save` isn't itself transactional today), and — critically —
   FR-013's already-required 24-hour scheduled pass is an unconditional backstop, so a dropped
   `integration.connected` event only costs the org the "same-day" freshness SC-006 asks for,
   never correctness. This is the same "fire-and-forget, best-effort" posture research R3
   already documents for the one shipped precedent in this exact space
   (`GithubRepoMappingService`) — moved onto the event bus for module-boundary reasons (this
   correction), not made stronger or weaker as a guarantee.

   ```ts
   type: 'integration.connected',
   streamKey: `integration:${tenantId}:${id}:${connectionId}`,
   payload: { tenantId, integrationId: id, connectionId },
   ```

2. `ArchitectureModule` owns a new `IntegrationConnectedListener`, shaped exactly like
   `IncidentResolveRevocationListener`/`OrgMemoryExtractionService` (R-events below): an
   `onModuleInit` gated on `this.config.runsBackgroundRole('reactors')` (so the listener's code
   — and therefore the actual mapping pass it triggers — **only ever executes inside the
   background-worker process**, never inside core-api, satisfying M6's substance for this
   trigger without a second queue hop on top of the event bus this correction already
   introduces), an ephemeral `bus.subscribe('landfall.events.*.integration.*', handler)`, a
   filter on `event.type === 'integration.connected' && payload.integrationId in
   ('aws','github')`, then a direct, in-process call to `MappingPassService.runOne(tenantId,
   'connection-changed')` — safe specifically *because* the calling code is already known, by
   construction, to be running in the correct process.
   `IntegrationsModule` does not import `ArchitectureModule`, and `ArchitectureModule`'s only new
   dependency is on the already-shared `EventsModule` (for `EVENT_BUS`) — no cycle either way.

### `on-demand` — the one trigger that genuinely starts in core-api, so it queues for real

The `POST /o/:slug/architecture/mapping-passes` controller (`on-demand-rescrape-api.md`) runs
inside core-api's own HTTP-serving process, which is not guaranteed to run the `'sweeps'`/
`'reactors'` roles (`BACKGROUND_ROLES=none` on that container per CLAUDE.md's "one image, four
processes"). This is the one trigger M6 flags that has no natural backstop the way
`connection-changed` does (R-events above) — it must actually hand off, modeled directly on the
one existing precedent for "core-api HTTP request enqueues real work for a background-role
process," `DiagnosisLauncher` → `DiagnosisConsumerService`:

1. The controller, inside one `withTenant` transaction, (a) creates the `MappingPass` row itself
   (`status: 'running'`, `trigger: 'on-demand'`) so the caller gets a real, immediately-pollable
   id, and (b) calls `this.outbox.enqueue(tx, event)` for a new `architecture.mapping-pass
   .requested` event carrying `{tenantId, mappingPassId}` on `streamKey:
   mapping-pass:${mappingPassId}` — atomic with the row's creation, at-least-once delivery
   (`OutboxService`'s own guarantee, R-events below).
2. A new `MappingPassConsumerService` (background-worker only) subscribes **durably**
   (`bus.subscribeDurable`, not the ephemeral `subscribe` the reactor listener above uses — this
   path needs acked, at-least-once, redelivery-on-crash semantics because there's no daily
   backstop for a specific admin-requested pass the way there is for `connection-changed`),
   `durableName: 'background-worker-architecture-mapping'`, `ownedBy: 'reactors'` (R5's own
   stated convention: `'reactors'` is for event-subscription-driven work; this is not a second
   `'diagnosis'`-style dedicated role, it's the general bucket for exactly this shape of work).
   Its handler checks the referenced `MappingPass` row's status first (mirroring
   `DiagnosisConsumerService`'s `jobSatisfied` idempotency check) — a no-op if already terminal
   (protects against JetStream redelivery double-running a pass) — otherwise calls
   `MappingPassService.runOne(tenantId, 'on-demand', mappingPassId)`.
3. `MappingPassService.runOne(...)`'s heavy body (AWS/GitHub reads, the per-org lock, the write
   port calls) never runs inside core-api's module graph at all under this design — only the
   lightweight, read-only `getView()`/`listRecent()` methods and the row-creation half of
   `trigger()` are wired into the core-api controller. This is reflected in `plan.md`'s Project
   Structure as a split: an core-api-safe surface (`MappingPassReadService`/the trigger-enqueue
   half) versus the background-worker-only executor (`MappingPassService.runOne`).

The `scheduled` trigger needs none of this — a `ScheduledJob` only ever runs in a process that
`AppConfigService.runsBackgroundRole('sweeps')` is true for (R5), so `MappingPassSweepJob.run()`
calling `MappingPassService.runOne()` in-process, per org, is already correct by construction.

## R17. Multi-connection / multi-account fan-out and `subjectKey` composition (senior design review M5)

**Wrong in the original design**: it silently assumed one AWS connection and one GitHub
connection per organization. `libs/integrations/src/config-store.ts`'s `StoredIntegration` is
explicitly multi-connection (`connectionId`, comment: *"Multi-connection exists because AWS
needs it (several accounts)."*) for every provider except the `SINGLE_CONNECTION_PROVIDERS` set
(today just `datadog` — AWS and GitHub are NOT in it), and a single AWS connection can itself
declare up to `MAX_MEMBER_ACCOUNTS` (24) member accounts via `AwsConnectionConfig
.memberAccounts` (feature 079). `TenantContext` (the type every `SignalsService.invoke()` call
takes) already has both `connectionId?: string` and `accountId?: string` fields for exactly this
reason — the original design never populated either.

**Corrected design**:

1. Before reading, the Mapping Pass enumerates what actually exists for the org via
   `TenantPluginRegistry.listFor(tenantId)` (`apps/core-api/src/signals/
   tenant-plugin-registry.ts`) — the same call the agent-facing capability catalog uses — which
   already returns one `ConnectedPlugin` entry per `(connectionId)` and, for AWS, one additional
   entry per declared member `accountId` under that connection. The pass filters this list to
   `source in ('cloudwatch', 'github')` and iterates every resulting `(connectionId, accountId?)`
   pair as an independent unit of work — its own budget (R15), its own `Observation` rows, its
   own contribution to `providerBudgets`.
2. Every `SignalsService.invoke()` call this feature makes passes the specific `connectionId`
   (and `accountId` when iterating an AWS member account) on `TenantContext` — never omitted,
   since an omitted `connectionId` with more than one candidate connection fails closed
   (`resolveConnection`'s `ambiguous` status, R-events below) rather than guessing, and omitting
   it entirely for a single-connection org would silently stop working the moment a second
   connection is added.
3. **`subjectKey` (the write port's stable identity, `contracts/architecture-map-write-port.md`)
   MUST carry the connection/account dimension**, or two AWS accounts' identically-named ECS
   service `checkout` collide into one `upsertDerived` call and one is silently lost. Corrected
   shape: `` `service:aws:${connectionId}:${accountId ?? connectionId}:ecs:${cluster}/
   ${serviceName}` `` for an AWS-derived element, `` `service:github:${connectionId}:repo:
   ${repoFullName}` `` for a GitHub-derived one, `` `ext:aws:${connectionId}:${accountId ??
   connectionId}:rds:${instanceId}` `` for an external managed dependency — every example in
   `contracts/architecture-map-write-port.md` and `data-model.md` is updated to this shape.
4. `MappingPass.providerBudgets` (R15) and any per-connection failure recorded in `skipped`
   (FR-008) are keyed the same way, so a permission gap on one of an org's two AWS accounts is
   reported against *that* account, not conflated with the other.

## R18. `markNotObserved`'s prior-subject-set, `Observation` retention, and a nullable `mapSubjectRef` (senior design review S5, S6)

**S5 — where does "previously observed" come from?** The original design specified *that*
`markNotObserved` must be called when a subject disappears (FR-016) but never specified how the
pass would know what to compare against. Corrected: this feature answers it from **its own**
`Observation` table, without adding a read method to `ArchitectureMapWritePort` (keeping that
port write-only, per R7's minimal-coupling design). At the start of a run, before any provider
read, the pass queries the most recent **prior** `MappingPass` for this org with status
`completed` or `partial` (`MappingPass` `@@index([tenantId, startedAt])` already supports this),
then the distinct, non-null `mapSubjectRef` values across that prior pass's `Observation` rows —
this is the prior subject set. After this pass's own reads finish, any subject in the prior set
that (a) was not re-observed this pass **and** (b) belongs to a provider/connection that *was*
successfully read this pass (never a provider/connection this pass couldn't reach at all — the
Edge Cases' own distinction between a read failure and a genuine disappearance) gets
`markNotObserved` called on it.

**S6a — retention.** `Observation` rows accumulate roughly `(providers × connections ×
resources)` per pass, daily, indefinitely — unbounded growth with no retention was never
addressed. Corrected: a new `ObservationRetentionService` (`ScheduledJob`, `ownedBy: 'sweeps'`,
daily), modeled directly on `VoiceRetentionService`'s shape (retention column + `@@index`,
SECURITY DEFINER tenant enumeration, `withTenant` re-entry, a single idempotent per-row expiry
function), hard-deletes `Observation` rows older than a **90-day** default retention window
(long enough to cover roughly 90 daily passes' worth of audit trail; short enough to bound table
growth). Documented, accepted trade-off: because `ArchitectureMapWritePort.upsertDerived`'s
`attestations` array only ever **appends** (contract requirement, R7), an element's attestation
list can reference an `Observation` id that has since aged out past 90 days if that specific
subject hasn't been re-derived since — this feature does not own fixing that (the attestations
array itself, and how to render a since-expired reference, is the sibling `architecture-map`
feature's display concern); the 90-day window is chosen so this is a rare, honestly-scoped edge
rather than a routine occurrence, given the same subject is normally re-attested daily by the
scheduled pass.

**S6b — `mapSubjectRef` must be nullable.** A below-threshold (`matchScore < 0.9`) observation is
still recorded, per FR-008's "report what was skipped as a low-confidence coverage gap" — but
nothing was written to the sibling's map for it, so there is no real subject key to reference.
`Observation.mapSubjectRef` is corrected from `String` to `String?` — `data-model.md` §2 and the
`R18`-driven prior-subject-set query above (which now explicitly filters `mapSubjectRef IS NOT
NULL`) both reflect this.

## R19. LocalStack Pro-gating corrects the local-runnability claim (senior design review S7)

**Wrong in the original design**: `aws-inventory-read-operations.md`'s "Local runnability"
section claimed the two existing operations it points to (`describeTargetHealth`,
`describeServices`) are "already exercised against the LocalStack sandbox in dev," and that the
four new operations need only "seeding LocalStack's ECS/ELB emulation with the fixture
inventory." Both existing operations' own `description` strings already say "Pro-gated on
LocalStack" — and this repo has independently confirmed, in three separate places
(`libs/simulation/README.md`, `libs/simulation/src/ctf/flags.ts`'s `isUnsupportedService()`
matcher, `apps/core-api/test/integration/cloudfront-5xx.integration-spec.ts`), that ECS/ELBv2
**data-plane operations are not emulated on LocalStack's free/Community edition** — only Pro.
The Testcontainers LocalStack fixture (`libs/testing/src/localstack.ts`) does list `ecs`/
`elasticloadbalancingv2`/`cloudtrail` in its `SERVICES` env var (the endpoints exist and
respond), but calls against them return "Pro feature"/"not yet implemented" errors, not real
emulated data. Confirmed by grep: **no ECS/ELB data-seeding code exists anywhere in this repo**
(`CreateLoadBalancerCommand`/`RegisterTargetsCommand`/`CreateTargetGroupCommand` — zero hits);
the *only* thing tested against these two existing operations today is a fully **stubbed SDK
client** (`cloudwatch.conformance.spec.ts`'s `stubbedPlugin()` helper, hand-scripted responses,
no network, no LocalStack container involved at all).

**Corrected claim**: the four new operations inherit the exact same test posture the two
existing Pro-gated operations already have — a stubbed-SDK-client conformance test
(`cloudwatch.conformance.spec.ts`'s pattern extended with `ListClustersCommand`/
`ListServicesCommand`/`DescribeLoadBalancersCommand`/`DescribeTargetGroupsCommand` stub
responses), never a real LocalStack container. This is a pre-existing limitation of this
plugin's whole ECS/ELB surface, not a new gap this feature introduces or is responsible for
closing. Constitution Definition-of-Done item 5 ("locally runnable with no real credentials") is
still satisfied — a stubbed client needs no credentials at all — just not via literal LocalStack
emulation for these specific resource types; item 5's actual requirement ("no real credentials")
is met, and `aws-inventory-read-operations.md`, `plan.md`'s Integration DoD table, and
`quickstart.md` are corrected to say so plainly rather than implying a LocalStack-seeded
integration test that cannot actually work against Community LocalStack. SC-002's "hand-verified
reference environment" is therefore itself a hand-authored, deterministic fixture inventory
fed through the stubbed plugin — the same class of deterministic scenario CLAUDE.md documents
for the local-investigation-harness, not a live cloud account and not a literal LocalStack
account either.
