# Contracts: Dual-Track Remediation

Three contract surfaces: (1) the pure `libs/dual-track` API, (2) event payloads, (3) core-api HTTP. Approval/execute HTTP + events are **inherited unchanged** from feature 007.

## 1. `libs/dual-track` public API (pure, framework-free)

```ts
// tracks.ts
export function projectTracks(events: RemediationEvent[], incidentOpen: boolean): RemediationTracks;
//  - Folds the timeline into { fast, mitigation, history, incidentOpen }.
//  - Latest agent.remediation.proposed per `track` wins; earlier ones move to history (superseded).
//  - Missing lane -> a kind:'none' sentinel proposal (never absent) [FR-014, SC-001].
//  - Pure & total: same events -> same result; never throws on unknown event types.

// proposal-builder.ts
export function buildFastStabilization(input: FastStabilizationInput): TrackProposalInput; // track='fast-stabilization', temporary=true, requires blastRadius+undo+followUp
export function buildProductionMitigation(input: MitigationInput): TrackProposalInput;      // track='production-mitigation', requires rootCause|undetermined + stableFix
//  - Each returns a value that maps 1:1 onto feature-007 ProposalInput (+ track/provenance),
//    so RemediationService.propose() consumes it with no execution-path change.
//  - buildFastStabilization MUST reject (throw) if followUpMitigationId is missing when a
//    mitigation exists, and MUST set temporary=true [FR-003/FR-004].

// widget.ts
export const W_REMEDIATION_ID = 'w-remediation';
export function buildRemediationWidget(tracks: RemediationTracks): { widgetId: string; type: 'logView'; title: string; lines: { message: string }[] };

// events.ts
export const DUAL_TRACK_EVENT_TYPES = { proposed: 'agent.remediation.proposed', superseded: 'agent.remediation.superseded' } as const;
export function trackProposedEvent(remediationId: string, p: TrackProposalInput, at: string): BuiltEvent;
export function isTrackProposal(e: RemediationEvent): boolean; // payload has a valid `track`
```

### Invariants (unit-tested — TDD gate)

1. `projectTracks([])` → both lanes present as `kind:'none'`; `history=[]`.
2. Two fast-lane proposals → `fast` = the later; the earlier appears in `history` marked superseded.
3. A fast proposal without `followUpMitigationId` when a mitigation exists → builder throws (FR-004).
4. Fast proposal always `temporary===true` and includes `blastRadius` + `undo` (FR-003).
5. Mitigation with unknown root cause → `kind:'none'`, `rootCauseUndetermined===true`, no fabricated `stableFix` (FR-005/FR-014).
6. Every built proposal has `provenance.length>=1` OR `insufficientEvidence===true` (SC-006).
7. `incidentOpen===false` → projection returns the last proposals unchanged and callers must not refresh (FR-011).
8. Fast and mitigation get **distinct** `remediationId`s (FR-007).

## 2. Event payloads (appended to the incident timeline)

`agent.remediation.proposed` (extended, backward-compatible):
```jsonc
{
  "remediationId": "rem_fast_<incident>",   // distinct per track
  "track": "fast-stabilization",            // NEW; absent on legacy events
  "kind": "action",                          // or "none"
  "version": "v1a2b3c4",                    // 007 content hash
  "actionType": "rollback",
  "params": { "toVersion": "prev" },
  "description": "Roll origin back to previous release",
  "dryRunPreview": "Would set service X image to <prev> (no real write)",
  "temporary": true,                         // fast lane
  "blastRadius": "All origin traffic; ~30s of 5xx during switch",
  "undo": "Re-deploy current release",
  "followUpMitigationId": "rem_mit_<incident>",
  "provenance": [{ "sourceType": "finding", "sourceSeq": 42, "quote": "5xx spiked after deploy d-991" }],
  "agentInstanceId": "diagnosis-agent",
  "at": "2026-07-25T12:00:00.000Z"
}
```
`agent.remediation.proposed` (mitigation lane) adds `rootCause`, `rootCauseConfidence`, `rootCauseUndetermined`, `stableFix` instead of the fast-lane fields.

`agent.remediation.superseded` (optional audit marker): `{ track, supersededRemediationId, bySeq, at }`.

## 3. core-api HTTP

**New (read):**
```
GET /incidents/:slug/:incidentId/remediation/tracks
  -> 200 { fast: FastStabilizationProposal, mitigation: ProductionMitigationProposal, history: TrackProposal[], incidentOpen: boolean }
  Auth: incident-scoped, tenant-isolated (existing guards). Read-only projection.
```

**Reused unchanged from feature 007** (per track, by `remediationId`):
```
POST /incidents/:slug/:incidentId/remediation/:remediationId/approve   { version }
POST /incidents/:slug/:incidentId/remediation/:remediationId/execute
GET  /incidents/:slug/:incidentId/remediation                          (existing list; now includes `track`)
```
Approval/execute contract, guard, and the dry-run-only adapter are **not modified** by this feature.

## 4. Widget contract

`w-remediation` is realized through the existing agent-widget path (`agent.widget.requested` → `agent.widget.executed` with `data.lines`), upserted under the single fixed id — identical mechanics to `w-status` (026), so live per-viewer refresh + multi-instance fan-out come for free.
