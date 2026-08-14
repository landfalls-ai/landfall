# Data Model: Stop Zombie Investigations & Make Live CloudWatch Scope Real

No new tables, columns, or migrations. Both entities below are **derived/in-memory concepts**,
not new persisted schema — consistent with Constitution Principle IV (the timeline is the source
of truth; everything else is a projection).

## Investigation Run (derived, not a new table)

Represented today, and still after this fix, purely as a run of timeline events on the existing
incident timeline:

| Concept | Representation |
|---|---|
| Run started | `agent.run.started` event (existing type) |
| Run concluded normally | `agent.run.concluded` event (existing type) |
| Run gave up (timed out or errored) | `agent.run.gaveup` event (existing type) — after this fix, also the trigger point for real cancellation (research.md R1), not just a log line |
| Is a run currently active for this incident? | No `agent.run.concluded`/`agent.run.gaveup` (or equivalent terminal marker) exists with a `seq` greater than the most recent `agent.run.started` — a pure fold over the existing timeline, computed on demand (research.md R2), not cached or persisted anywhere new |

**Validation rule (new behavior)**: `startRun()` MUST perform this fold before starting a new run
and refuse (or supersede, per the final call in tasks) rather than allow two runs' worth of
`agent.query`/`agent.finding`/etc. events to interleave for the same incident.

**State transitions** (unchanged set of terminal states; only the pathway to reaching one
promptly is new):

```
(no run) --agent.run.started--> investigating --agent.run.concluded--> concluded
                                       |
                                       +--agent.run.gaveup (timeout/error)--> gave up
                                                 |
                                                 +-- (NEW) cancellation actually stops further
                                                     provider queries/timeline writes within 15s
```

## Organization Telemetry Scope Resource (derived, not a new table)

Already an in-memory, per-request-computed list (`ctx.scope.resources`, built by
`deriveLiveResources`) — not persisted. This fix changes what that list contains for an
organization with CloudWatch connected; it does not change how or where it's computed from
(`SignalsService.listPlugins(tenantId)`, i.e. `IntegrationConfig` rows already in Postgres from
feature 041/046 — unchanged by this feature).

| Source connected | Resources today | Resources after this fix |
|---|---|---|
| CloudWatch only | 6 fixed demo keys (`cloudfront/5xxErrorRate`, `cloudfront/CacheHitRate`, `origin/p99`, `alb/HealthyHostCount`, `cloudfront/errorlogs`, `deploy/changes`) | Same 6 demo keys **+ `cloudwatch/query`** (generic slot, mirrors every other source) |
| Datadog only | `datadog/query` | Unchanged |
| CloudWatch + Coralogix | 6 demo keys + `coralogix/query` | 6 demo keys + `coralogix/query` **+ `cloudwatch/query`** |
| Nothing connected | `[]` | Unchanged (`[]`) |

No new entity, no new relationship — this is purely a widened enumeration of an existing derived
list.
