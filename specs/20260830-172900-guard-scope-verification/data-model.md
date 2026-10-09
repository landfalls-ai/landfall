# Data Model: Claim Verification Enforces Incident Scope

No new persisted entities, columns, migrations, or event types. This feature narrows an existing
read path's *behavior*; the entities it touches are all pre-existing and unchanged in shape.

## Entities touched (unchanged shape)

### `VettingEvent` (`claim.staged` → `claim.verified`, `@landfall/vetting`)

Unchanged. `verify()` still appends exactly one `claim.verified` event per call, via the existing
`appendSystem` retry loop, attributed to `VERIFICATION_ACTOR`. What changes is which `outcome`/
`detail` combination results when the descriptor falls outside the incident's scope:

| Case (pre-feature)                          | `outcome`   | `detail` (existing wording)                              |
|----------------------------------------------|-------------|-----------------------------------------------------------|
| Source not connected                         | `failed`    | `not-configured: this organization has no "<source>" connection` |
| Descriptor resolves, provider returns error   | `failed`    | `descriptor did not resolve: <error>`                     |
| Descriptor resolves successfully              | `succeeded` | `<summary of raw response>`                                |
| Re-resolution throws                          | `failed`    | `re-resolution failed: <message>`                          |

| Case (added by this feature)                        | `outcome` | `detail` (new wording, distinguishable per SC-003)         |
|------------------------------------------------------|-----------|--------------------------------------------------------------|
| Descriptor's resource is not in the incident's scope  | `failed`  | e.g. `out-of-scope: "<resource>" is not in this incident's investigation scope` — MUST NOT reuse the `not-configured`/`descriptor did not resolve` wording, so a reader (and any future automated triage) can tell a scope refusal apart from a provider/connectivity failure. |

Exact wording is an implementation choice for `tasks.md`; the constraint (FR-003/SC-003) is that
it must be textually distinguishable from the two existing `failed` cases above.

### `ScopeCapability[]` / incident scope (`apps/core-api/src/diagnosis/live-data.ts`)

Unchanged shape (`{ source, connectionId?, label?, accountId?, operations: OperationDescriptor[] }`).
This feature adds one more caller of the existing `buildLiveScope(signals, tenant)` +
`deriveLiveResources(capabilitySources(capabilities), <canonical resources>)` pair, computed fresh
inside `verify()` immediately after the existing `tenant = await this.signals.resolveTenant(...)`
line — no new field, no persistence.

### Canonical route lookup (`LIVE_RESOURCES`, `live-data.ts`)

Unchanged map. This feature adds one new small exported accessor (name TBD in tasks.md, e.g.
`resolveCanonicalRoute(resource): { source: string; operation: string } | undefined`) that reads
the existing map — no change to the map's own six entries or their `source`/`operation` values.

## State transitions

No new states. The existing `succeeded | failed` outcome enum is unchanged; only one additional
*path* to `failed` is added (out-of-scope), sitting before the existing `resolveTenant` →
`buildLiveDataPorts(...).query(...)` sequence rather than replacing any step in it.

```text
verify(slug, incidentId, claimSeq)
  → find staged claim, read descriptorRef                [unchanged]
  → resolveTenant                                          [unchanged]
  → compute incident scope (buildLiveScope + deriveLiveResources)   [NEW]
  → resolve (source, operation) for descriptorRef                   [NEW — reuses LIVE_RESOURCES]
  → if not inScope(scope, source, operation, descriptorRef):        [NEW]
        outcome = 'failed', detail = out-of-scope wording
        (provider is NEVER called)
    else:
        → buildLiveDataPorts(...).query(null, { resource: descriptorRef })   [unchanged]
        → outcome/detail exactly as today                                   [unchanged]
  → append claim.verified event                             [unchanged]
```
