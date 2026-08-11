# Data Model: One Trigger-Source Vocabulary

No database schema changes; no migration (research.md Decision 3). This feature reshapes a type
declaration and its consumers — described here as "entities" only in the sense the spec's Key
Entities section uses the term.

## TriggerSource (reconciled)

The single, shared enum of every value an incident's originating trigger can be attributed to.

| Field/aspect | Before this feature | After this feature |
|---|---|---|
| Declaration site | Two: `libs/contracts/src/trigger-events.ts` (`TriggerSourceSchema`, zod) **and** `libs/triggers/src/types.ts` (`TriggerSource`, TS union type) | One: `libs/contracts/src/trigger-events.ts` only |
| Members | Contracts: `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`. Triggers: `datadog`, `coralogix`, `grafana`, `pagerduty` | Union of both: `datadog`, `cloudwatch`, `manual`, `edge-investigation`, `pagerduty`, `opsgenie`, `coralogix`, `grafana` |
| Type shape | Contracts: `z.infer<typeof TriggerSourceSchema>` (zod-backed). Triggers: a bare TS string-literal union, plus a parallel `TRIGGER_SOURCES: readonly TriggerSource[]` runtime array | `libs/triggers` imports the zod-inferred type and a shared runtime list (either `TriggerSourceSchema.options` directly, or a `TRIGGER_SOURCES` constant re-exported from `libs/contracts` — implementation detail for tasks.md, not a spec decision) |
| Consumers | `libs/contracts`: `IncidentTriggeredPayloadSchema.source`. `libs/triggers`: `CanonicalTrigger.source`, `normalizeTrigger`'s dispatch guard. `apps/core-api/src/triggers/triggers.types.ts`: already imports `TriggerSource` from `@landfall/contracts` (unaffected — already pointed at the correct side) | Same consumer set; `libs/triggers`'s two internal consumers (`CanonicalTrigger.source`, the dispatch guard) now resolve through the imported shared type instead of a locally declared one |

**Validation rule** (unchanged in spirit, widened in membership): a `source` string is valid if
and only if it is a member of the reconciled enum. Every value that validated before this feature
still validates after it (FR-007); `coralogix` and `grafana` newly validate (FR-006).

## CanonicalTrigger (existing type, unchanged shape)

`libs/triggers/src/types.ts`'s output shape for any normalized provider alert:

```
{ source: TriggerSource; entity: string; severity: string; title: string; signal: string; receivedAt: string; raw: Record<string, unknown> }
```

Shape is unchanged by this feature — only the `source` field's type now resolves through the
shared declaration, so every `CanonicalTrigger` a normalizer can produce is guaranteed
constructible into a valid `incident.triggered` payload's `source`.

## `incident.triggered` timeline payload (existing, additive only)

`IncidentTriggeredPayloadSchema` (`libs/contracts/src/trigger-events.ts:90`), persisted as a
`TimelineEvent.payload` JSON value (no typed column — `libs/persistence/prisma/schema.prisma`,
`TimelineEvent.payload Json`). Its `source` field's accepted values widen from 6 to 8; its
`ingest` field (`'token' | 'session' | 'sns' | 'pagerduty' | 'opsgenie'`) is untouched (research.md
Decision 2 — no split). No other field changes.

## No new entity

This feature introduces no new persisted or in-memory entity — it removes a duplicate
declaration and widens the surviving one.
