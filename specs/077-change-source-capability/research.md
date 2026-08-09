# Research: A change-source port and a `change` capability

## Decision 1 — Where the `change` capability lives

**Decision**: Add `'change'` as a fifth member of the existing `Capability` union in
`libs/integrations/src/types.ts:8` (`'paging' | 'chat' | 'telemetry' | 'cloud' | 'oncall-read' |
'change'`). Any `IntegrationAdapter` (starting with the existing `aws` adapter, since CloudWatch
Logs is what backs the only change-source implementation this story ships) can declare it.

**Rationale**: This is the exact mechanism the codebase already uses to add a new kind of
"thing an organization can connect" — `oncall-read` was added the same way for feature 028's
on-call adapters. `GET /o/:slug/integrations?capability=change` (the existing
`IntegrationRegistry.describe(capability)` filter) then works with zero new endpoint.

**Alternatives considered**:
- A parallel, change-source-specific adapter registry — rejected. It would duplicate
  `IntegrationRegistry`'s config-schema/verify()/describe() machinery for no reason; the existing
  framework already models "a provider an organization configures, with a capability list."

## Decision 2 — Where the change-source read *port* lives

**Decision**: A new file, `libs/integrations/src/change-source.ts`, defines the port:

```ts
export interface ChangeSourceRead {
  /** Raw changes affecting `entity` within `window`, from whichever provider the
   *  organization's configured change source resolves to. No cross-provider
   *  normalization — same RawResult envelope every other signal read returns. */
  getChanges(
    entity: EntityRef,
    window: { startMs: number; endMs: number },
    ctx: TenantContext,
  ): Promise<RawResult>;
}
```

The existing CloudWatch-log-group scan (today inlined in `watcher.service.ts`'s
`evaluateChange`) is refactored into one implementation of this port — call it
`CloudWatchLogChangeSource` — that still does substring matching over a log group, but the log
group + matches are now read from configuration (Decision 3) instead of the single hardcoded
`cloudfrontChangeSources()` literal.

**Rationale**: The port's contract intentionally says nothing about CloudWatch, log groups, or
substring matching (issue design constraint + spec FR-003/User Story 3) so a future GitHub or
LaunchDarkly change source can implement `getChanges` without any of that vocabulary leaking into
the interface. Placing it in `@landfall/integrations` (not a new lib) follows Principle VI
(no new deployable/package for a handful of types) and keeps it next to the `Capability` it
extends.

**Alternatives considered**:
- Extending `@landfall/signals`'s `SourcePlugin`/`PluginRegistry` interface directly — rejected.
  That registry's contract is "provider operation in, raw payload out" for arbitrary operations
  (`getMetricStatistics`, `filterLogEvents`, …); it has no concept of "capability" or
  "organization-configured provider for X," which is exactly the missing piece. The new port sits
  one layer above it and, for its one CloudWatch-backed implementation, calls
  `SignalsService.invoke('cloudwatch', 'filterLogEvents', …)` internally — reusing the existing
  credential-proxied read path rather than replacing it.
- A brand-new `libs/change-sources` package — rejected as unjustified Principle-VI surface area
  for what is currently one interface and one implementation.

## Decision 3 — Replacing the hardcoded log group + entity-kind gate

**Decision**: `monitoredForEntity()` (`watcher.types.ts:110-121`) stops branching on
`entity.kind === 'cloudfront_distribution'` for its change-source half. Instead, change-source
resolution becomes: "does this organization have a `change`-capable integration configured, and
if so, does that source have a change-query registered for this entity?" The per-entity change
query registration is a small, explicit, data-driven table (initially one entry — the simulator's
`cloudfrontChangeSources()` content, now reachable by configuration rather than a literal
`entity.kind` check) — not a hardcoded second entity kind. This is what lets FR-005/SC-002 be
satisfied by registering a second entry (e.g. for `EntityKind = 'service'`, already a valid kind
in `libs/signals/src/model/entity.ts`) in tests without requiring a real second provider.

**Rationale**: The issue is explicit that entity-kind gating (not just the log-group literal) is
"independently disqualifying." Threshold monitoring (metrics) can stay entity-kind-shaped for now
— that is unchanged scope — but change-source resolution's whole point is to come from what the
*organization configured*, which has nothing to do with which entity kind an incident happens to
be about.

**Alternatives considered**:
- Widening the `entity.kind === 'cloudfront_distribution'` check to a second hardcoded literal
  (e.g. `|| entity.kind === 'service'`) — rejected outright; it satisfies the letter of "an entity
  kind other than cloudfront_distribution" while leaving the actual defect (hardcoding) in place.

## Decision 4 — Keeping "the two vocabularies meet in exactly one map" true (FR-013)

**Decision**: Extend the existing `SOURCE_TO_INTEGRATION` map in
`tenant-credential-resolver.ts:46` to also be consulted for change-source resolution (the same
`cloudwatch: 'aws'` entry already correctly describes "the `cloudwatch` source is served by the
organization's `aws` integration," which is equally true whether the read is a metric, a log
line, or a change). The map's doc comment is broadened from "the two vocabularies" (telemetry
sources ↔ integrations) to explicitly include change sources, rather than being left stale.

**Rationale**: The issue flags this exact fork ("pick one deliberately and leave the comment
true either way") and reusing the single existing map is the smaller change — a second map would
duplicate `{cloudwatch: 'aws', datadog: 'datadog', coralogix: 'coralogix'}` for no reason, since a
change source and a telemetry source resolve through literally the same organization credential.

**Alternatives considered**:
- A second, change-source-specific map — rejected per the rationale above; it would immediately
  drift from the first (e.g. a new telemetry-only provider added to one map and not the other).

## Decision 5 — Making "not connected" / "degraded" / "answered" distinguishable everywhere

**Decision**: Introduce a small discriminated result the change-source resolution step returns
before any provider is invoked — `{ status: 'not-connected' } | { status: 'degraded'; error:
string } | { status: 'answered'; result: RawResult }` — reusing the existing
`TenantCredentialResolver`'s `not-configured`/`ambiguous`/`unknown-connection` reasons for
`not-connected`, and the existing `RawResult.partial + error` shape for `degraded`. This result
type is consumed by three call sites: the watcher's `evaluateChange` (appends nothing for either
non-`answered` outcome, exactly as today, per FR-008), the diagnosis agent's discovery port
(reports `change: not-connected` explicitly rather than omitting the capability), and the
integrations configuration surface (already covered by `Capability` listing, Decision 1).

**Rationale**: FR-007/FR-008 and User Story 2's edge cases require the distinction to be
*observable in structured data*, not just a debug log line (today's behavior). Reusing the
resolver's existing fail-closed outcomes (rather than inventing new refusal reasons) keeps this
consistent with feature 046's established pattern.

**Alternatives considered**:
- A boolean `connected: boolean` flag alone — rejected; collapses "not configured" and "configured
  but ambiguous/broken" into one bit, which loses exactly the distinction FR-008's edge cases need.

## Decision 6 — The simulator as an ordinary registered change source

**Decision**: The simulator's `deployLogGroup` (`libs/simulation/src/scenarios/cloudfront-5xx.ts`)
is registered through the same per-entity change-query table from Decision 3, keyed to the
scenario's own `cloudfront_distribution` entity — not through a simulator-only code branch in
production source. Locally/in CI this is reachable because the demo/eval organization's `aws`
integration is already configured to point at LocalStack (feature 046's guided-demo posture); no
new simulator-specific plumbing is added to `watcher.service.ts` or the live-data/dashboard
resolvers.

**Rationale**: This is what SC-004 and the issue's "not a special case" requirement demand — the
eval must exercise the same configuration → resolution → read path a real organization's GitHub
or LaunchDarkly connection would use later.

**Alternatives considered**:
- Leaving a simulator-only fallback branch in `monitoredForEntity()` "just for the eval" —
  rejected; it is exactly the kind of special case the story exists to remove, and it would let
  the eval keep passing without proving anything about the real path.

## Summary of what does NOT change

- `ChangeDetectedPayload` / `TRIGGER_EVENT_TYPES.CHANGE_DETECTED` (`libs/contracts/src/trigger-events.ts`) — byte-identical (FR-009, SC-005).
- No new database table, column, or migration.
- No new npm dependency.
- `scribe`, `vetting`, `mcp-gateway` — zero code change (they consume `change.detected` by shape,
  which is unchanged).
- The canonical CloudFront 5xx demo scenario and its eval file — pass unmodified (SC-004).
