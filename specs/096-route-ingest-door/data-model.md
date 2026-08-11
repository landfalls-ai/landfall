# Data Model: Route the Multi-Source Normalizers to the Ingest Door

No database schema changes; no migration. This feature adds one new controller route, one new
service method, one new adapter function, two new `resolveSeverity` arms, and one new throttler
guard — described here as "entities" only in the sense the spec's Key Entities section uses the
term.

## Request shapes (existing, unchanged)

| Route | Auth | Body | Change in this feature |
|---|---|---|---|
| `POST /triggers` | `IngestTokenGuard` | Datadog webhook or CloudWatch alarm (sniffed) | None — untouched (US2) |
| `POST /triggers/:source` | `IngestTokenGuard` (same) | Provider-shaped body for the named source | **New route** |
| `POST /o/:slug/triggers/:source/normalize` | `SessionAuthGuard` + `PoliciesGuard` (member) | Provider-shaped body | None — untouched (preview stays; FR-008) |

## `NormalizedTrigger` (existing, unchanged shape)

`apps/core-api/src/triggers/triggers.types.ts`. The hints-based shape every trigger source is
adapted into before reaching the shared `TriggersService.ingest()` core.

| Field | Type | Populated for a named-source trigger by |
|---|---|---|
| `source` | `TriggerSource` | `canonical.source` (already the named source) |
| `title` | `string` | `canonical.title` |
| `occurredAt` | `string` | `canonical.receivedAt` |
| `entityHints` | `string[]` | `[canonical.entity]` (unqualified — mirrors `toOpsgenieTrigger`) |
| `severityHints` | `{priority?, state?, metric?, threshold?}` | `{ priority: canonical.severity }` (already `SEV-1..3`) |
| `rawSummary` | `string` | `` `${source} alert (${signal}): ${title}` `` |
| `rawPayload` | `Record<string, unknown>` | `canonical.raw` |

## `CanonicalTrigger` (existing, unchanged shape)

`libs/triggers/src/types.ts`. Unchanged by this feature — `normalizeTrigger()`'s output is
consumed, not modified.

## New: `toMultiSourceTrigger` adapter

Pure function, `CanonicalTrigger → NormalizedTrigger`, colocated with `TriggersService`
(mirroring `toOpsgenieTrigger`'s placement) or in a small dedicated module if `TriggersService`
grows too large — an implementation-scale decision for tasks.md, not a design one.

## Changed: `resolveSeverity` (`apps/core-api/src/triggers/resolve.ts`)

Two new per-source arms, `'coralogix'` and `'grafana'`, added alongside the existing `'opsgenie'`
arm (research.md Decision 2). Each:

```ts
if (trigger.source === 'coralogix' /* or 'grafana' */) {
  const bucket = /^sev-([1-3])$/i.exec((priority ?? '').trim());
  if (bucket) {
    return { severity: `sev${bucket[1]}`, basis: `${trigger.source} priority=${priority}` };
  }
  return { severity: 'sev3', basis: `${trigger.source} default (unmapped priority)` };
}
```

No change to `resolveEntity` — `entityHints: [canonical.entity]` is a single unqualified hint,
which `resolveEntity`'s existing key:value hint-parsing already degrades gracefully on (no
`distributionid:`/`targetgroup:`/`service:` prefix means no structured match, falling through to
its existing default-entity behavior — verified during planning, exercised by a task in
tasks.md).

**Datadog consistency gap** (research.md Decision 2, flagged explicitly): resolved at task-
authoring time — either route a named `datadog` request through the pre-existing
`normalizeAutomated`/sniffed-path Datadog branch (no new arm needed) or add a `SEV-N`-aware
`'datadog'`-from-`CanonicalTrigger` arm. Either way, the two "datadog" code paths (sniffed vs.
explicitly named) must resolve severity identically — asserted by a task-level test.

## New: rejection response shape (named-source path only)

A single, reason-free body/status pair for every rejection on the NEW `POST /triggers/:source`
route — unknown source, malformed body, shape mismatch. The pre-existing `POST /triggers`
unnamed-path rejection body is untouched (research.md Decision 3).

## New: `TriggerIngestThrottlerGuard`

Extends `@nestjs/throttler`'s `ThrottlerGuard`, keyed by the token-resolved tenant id
(`req.triggerOrg.id`, populated by `IngestTokenGuard`, which runs first) rather than IP —
mirroring the intent, not necessarily the exact key strategy, of `SessionThrottlerGuard`/
`McpThrottlerGuard` (both keyed differently per their own auth context; this guard's key is
whatever `IngestTokenGuard` has already resolved).

## No new persisted entity

Every incident created through the named-source door is an ordinary incident, indistinguishable
in storage from one created through any other trigger path — same `Incident`/`TimelineEvent`
rows, same event types (`incident.triggered`, `severity.proposed`).
