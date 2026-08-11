# Research: Route the Multi-Source Normalizers to the Ingest Door

## Current state, verified against the live code

- `POST /triggers` (`TriggerIngestController.ingest`, `apps/core-api/src/triggers/triggers.controller.ts:34-49`)
  is the only externally-reachable ingest route, guarded by `IngestTokenGuard` (tenant resolved
  from the bearer token). It calls `normalizeAutomated(body)` (`normalize.ts:29-40`), which
  structurally sniffs Datadog vs. CloudWatch and throws `UnprocessableEntityException` naming the
  two expected shapes for anything else.
- `normalizeAutomated` produces a `NormalizedTrigger` (`triggers.types.ts`) — a **hints-based**
  shape (`entityHints: string[]`, `severityHints: {priority?, state?, metric?, threshold?}`) that
  `resolveTrigger()` (`resolve.ts`) deterministically resolves into `{entity, proposedSeverity,
  severityBasis}`.
- `libs/triggers`'s `normalizeTrigger(source, payload, receivedAt)` (feature 011) produces a
  **different**, already-resolved shape, `CanonicalTrigger` (`entity: string`, `severity: 'SEV-1'
  |'SEV-2'|'SEV-3'`, already computed per-provider — see `normalizeCoralogix`/`normalizeGrafana`).
  It is reachable only via the session-authenticated preview endpoint
  (`MultiSourceTriggerController.normalize`, `multi-source.controller.ts:16-20`), which returns
  the shape to an HTTP response and creates nothing (`MultiSourceTriggersService.normalize`,
  `multi-source.service.ts:20-26`).
- `TriggersService` already has **one shared private core**, `ingest()`
  (`triggers.service.ts:288+`), that every existing trigger path funnels through —
  `ingestAutomated`, `ingestEdgeInvestigation`, `ingestPagerDuty`, `ingestManual`, and
  `ingestOpsgenie`. It takes a `NormalizedTrigger`, calls `resolveTrigger()` internally, creates
  the incident, and appends the two seed timeline events with provenance.
- **There is already a precedent for adapting a differently-shaped normalized type into
  `NormalizedTrigger`**: `ingestOpsgenie` (`triggers.service.ts:228-269`) takes a
  `NormalizedOpsgenieAction` (a shape closer to `CanonicalTrigger` — resolved `entity`/`severity`
  fields, not hints) and converts it via a private module function, `toOpsgenieTrigger()`
  (`triggers.service.ts:419-434`), before calling the shared `ingest()` core. `resolveSeverity()`
  (`resolve.ts:125+`) has a **per-source arm** for `'opsgenie'` (`:178-198`) that translates the
  already-bucketed `SEV-1..SEV-3` vocabulary into `sev1..sev3` — explicitly NOT re-deriving the
  severity, "which would be a second copy free to drift from the first."
- Rate limiting has an established pattern: `SessionThrottlerGuard`/`McpThrottlerGuard`
  (`apps/core-api/src/edge/session-throttle.guard.ts`, `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts`)
  each extend `@nestjs/throttler`'s `ThrottlerGuard`, applied via `@UseGuards(...)` +
  `@Throttle({ default: { limit, ttl } })` on the controller method.
- Uniform, non-amplifying rejection auditing across multiple inbound webhook sources already
  exists: `WebhookRejectionAudit` (`apps/core-api/src/triggers/webhook-rejection-audit.ts`,
  feature 054) aggregates cheap rejections `(sourceIp, reason)` per minute and audits signature
  failures individually, built for exactly this class of endpoint (PagerDuty, Opsgenie webhooks).

## Decision 1: The named source rides the URL path, as `POST /triggers/:source`

**Decision**: Add a new path segment to the existing `TriggerIngestController`, e.g.
`POST /triggers/:source`, alongside the untouched `POST /triggers` (unnamed, sniffed). The
`:source` segment mirrors the existing preview endpoint's own `POST
/o/:slug/triggers/:source/normalize` convention.

**Rationale**: A path segment is the simplest thing for an administrator to paste into a
third-party alerting system's webhook-URL field — no custom-header UI required, which not every
provider's webhook configuration screen offers. `IngestTokenGuard` is unchanged: the tenant still
resolves from the bearer token, and `:source` carries only the provider name, never a tenant
identifier (preserving the design constraint against introducing a slug into the ingest path).

**Alternatives considered**:
- *A request header (e.g. `X-Landfall-Source`).* Rejected as the primary mechanism because some
  webhook configuration UIs (notably simpler alerting tools) only expose a URL field, not custom
  headers — a path segment works everywhere a header-based design would exclude. Not ruled out as
  a secondary/override signal in a later story, but out of scope for this one (YAGNI — nothing in
  the spec's acceptance criteria requires it).
- *A query parameter.* Rejected: query strings are more commonly stripped/logged/mangled by
  intermediate proxies and provider webhook clients than path segments, and the preview endpoint's
  existing precedent already uses a path segment — consistency reduces surprise.

## Decision 2: `CanonicalTrigger` → `NormalizedTrigger` adapter, following the `toOpsgenieTrigger` precedent exactly

**Decision**: Add `toMultiSourceTrigger(canonical: CanonicalTrigger): NormalizedTrigger` (naming
tentative), structurally identical in spirit to the existing `toOpsgenieTrigger`:

```ts
function toMultiSourceTrigger(canonical: CanonicalTrigger): NormalizedTrigger {
  return {
    source: canonical.source,
    title: canonical.title,
    occurredAt: canonical.receivedAt,
    entityHints: [canonical.entity],
    severityHints: { priority: canonical.severity }, // 'SEV-1'..'SEV-3', already bucketed
    rawSummary: `${canonical.source} alert (${canonical.signal}): ${canonical.title}`,
    rawPayload: canonical.raw,
  };
}
```

Then add a new `TriggersService` method (e.g. `ingestMultiSource`) that calls `normalizeTrigger`
(from `@landfall/triggers`), adapts via `toMultiSourceTrigger`, and calls the SAME shared private
`ingest()` core every other path already uses — with `ingest: 'token'` (the multi-source door is
reached via the same per-tenant ingest token as the unnamed path) and `actorId` set to the
source name (mirroring `ingestPagerDuty`'s `'pagerduty'` / `ingestOpsgenie`'s `'opsgenie'`
convention for system-attributed triggers).

`resolveSeverity()` (`resolve.ts`) needs two new per-source arms, `'coralogix'` and `'grafana'`,
each translating the already-bucketed `SEV-1..SEV-3` vocabulary the same way the existing
`'opsgenie'` arm does (`sev${bucket[1]}`, `basis: '<source> priority=${priority}'`) — NOT
re-deriving severity from raw fields, which would be the exact "second copy free to drift"
anti-pattern the `opsgenie` arm's own comment warns against. `'datadog'` named explicitly needs no
new arm: `resolveSeverity` already has a `'datadog'` branch, and `normalizeTrigger('datadog', …)`
already produces `CanonicalTrigger.severity` as one of `SEV-1/SEV-2/SEV-3` — the adapter maps
that into `severityHints.priority`, and since the existing `'datadog'` severity arm reads
`severityHints.priority` as a raw priority string (`p1`/`p2`/`warning`/`error`, not `SEV-N`), THIS
IS A REAL GAP: naming `datadog` explicitly through the new door and going through the sniffed path
would NOT currently produce identical severity resolution, because the two Datadog normalizers
(`normalizeDatadog` in `libs/triggers` vs. the sniffing path's own Datadog branch in
`apps/core-api/src/triggers/normalize.ts`) map priority differently. **Resolution for the plan/
tasks phase**: either (a) route a named `datadog` request through the EXISTING sniffed
`normalizeAutomated`/`resolveTrigger` path rather than through `libs/triggers`'s
`normalizeDatadog`, so there is exactly one Datadog normalization result regardless of how it was
requested (preferred — avoids a second, divergent Datadog implementation entirely), or (b) add a
`'datadog'`-from-`CanonicalTrigger` severity arm that re-maps `SEV-N` → `sevN` like the
`coralogix`/`grafana` arms. Recorded here as a concrete open question for `/speckit.tasks` to
resolve with a task, not silently implemented one way — this is exactly the kind of correctness
gap this research phase exists to surface before code is written.

**Rationale**: Reuses an already-proven pattern in the same file rather than inventing a new one;
keeps `resolveTrigger()` as the single source of severity-basis provenance for every trigger
source, satisfying the spec's `severityBasis` requirement (FR-002) without a second, competing
resolution mechanism for multi-source triggers.

**Alternatives considered**:
- *Give `CanonicalTrigger`-sourced triggers their own resolution path, bypassing `resolveTrigger`
  entirely* (since `CanonicalTrigger.entity`/`.severity` are already resolved). Rejected: this
  would mean two independently-maintained entity/severity resolution mechanisms with two
  provenance-string vocabularies, and the CloudFront-5xx canonical entity-resolution logic
  (`resolveEntity`, hint-parsing for `distributionid`/`targetgroup`/`service`) becomes unreachable
  for non-Datadog/CloudWatch sources with no compensating simplicity gain — worse for future
  maintainers than one small adapter function.
- *Widen `CanonicalTrigger` to carry `entityHints`/`severityHints` directly*, removing the need for
  an adapter. Rejected: `libs/triggers` is feature 011's own pure library, consumed by the preview
  endpoint independently of `apps/core-api`'s trigger-gateway internals; coupling its shape to
  `apps/core-api`'s hints convention would leak an internal detail across the library boundary.

## Decision 3: Uniform rejection reuses `WebhookRejectionAudit`; the pre-existing unnamed-path message is left untouched

**Decision**: The new named-source route's rejections (unknown source, malformed body, shape
mismatch) all funnel through one small rejection helper that (a) returns the same HTTP status and
the same reason-free body for every case, and (b) records the rejection via the existing
`WebhookRejectionAudit` service (feature 054), which already implements the aggregated,
non-amplifying audit posture this class of endpoint needs — no new audit mechanism.

The **pre-existing** unnamed-source path's `UnprocessableEntityException('Unrecognized trigger
payload: expected a Datadog webhook or CloudWatch alarm')` (`normalize.ts:38-40`) is **left
exactly as it is**. Resolving FR-011 explicitly: changing that message would violate User Story
2's "byte-identical" requirement for existing callers, and the epic's own text anticipates this
("this differs from today's `normalizeAutomated`, which names the expected shapes"). The uniform
posture is a property of the NEW named-source door, which has no prior callers to preserve
behavior for — it is not retroactively imposed on the door that predates this story.

**Rationale**: Minimizes new surface (reuses `WebhookRejectionAudit` verbatim) and keeps the
"additive only" promise to existing callers exact rather than approximate.

**Alternatives considered**:
- *Uniform-ize the old path's message too, as a improvement.* Rejected: not requested by any
  functional requirement, and changing observable behavior on the pre-existing path for callers
  who never asked for it is an unforced risk with zero acceptance-criteria benefit.

## Decision 4: Rate limiting via a new `TriggerIngestThrottlerGuard`

**Decision**: Add a small guard extending `ThrottlerGuard`, keyed per-tenant (the token-resolved
`org.id`, not the raw IP — mirroring the intent of "one tenant's flood must not affect another's,"
which an IP-keyed limiter would not guarantee for a multi-source or NAT'd sender), applied via
`@UseGuards(...)` + `@Throttle(...)` on both the existing unnamed route and the new named-source
route (so both are protected — the unnamed path currently has NO rate limit at all, a pre-existing
gap this story is well-positioned to close alongside the new door, though FR-007 only strictly
requires it of the endpoint as a whole).

**Rationale**: Follows the `SessionThrottlerGuard`/`McpThrottlerGuard` precedent exactly — no new
dependency, no new pattern.

**Alternatives considered**: None seriously — the pattern is already established twice in this
codebase and the story's own design constraint names `@nestjs/throttler` explicitly.

## Decision 5: The preview endpoint's implementation does not change; sharing is structural

**Decision**: `MultiSourceTriggersService.normalize()` already calls `normalizeTrigger` from
`@landfall/triggers` directly (`multi-source.service.ts:20-26`). The new named-source ingest
service (Decision 2) calls the SAME `normalizeTrigger` function. No duplication is introduced by
this story — FR-008/SC-005 are satisfied by construction, verifiable with a structural test
asserting both call sites import and invoke `normalizeTrigger` from `@landfall/triggers` rather
than a locally re-implemented copy.

## Summary of resolved unknowns

| Question | Resolution |
|---|---|
| Source location | URL path: `POST /triggers/:source` |
| Adapter shape | `toMultiSourceTrigger(CanonicalTrigger): NormalizedTrigger`, mirroring `toOpsgenieTrigger` |
| Severity resolution | New `resolveSeverity` arms for `coralogix`/`grafana` (vocabulary translation only, no re-derivation) |
| Named `datadog` consistency gap | Flagged as a real correctness question for tasks.md: route named-`datadog` through the existing sniffed normalizer OR add a `SEV-N`-aware arm — resolved at task-authoring time, not silently picked here |
| Uniform rejection | New helper + `WebhookRejectionAudit` (existing); pre-existing unnamed-path message is untouched |
| Rate limiting | New `TriggerIngestThrottlerGuard` extending `ThrottlerGuard`, keyed per-tenant, mirroring `SessionThrottlerGuard`/`McpThrottlerGuard` |
| Preview/ingest sharing | Already satisfied structurally — both call `normalizeTrigger` directly; verified, not built |
