# Data Model: Dual-Track Remediation

All entities are **projections of the incident event timeline** — no new tables. New event *types* extend the existing `agent.remediation.*` family. Types live in `libs/dual-track/src/types.ts`.

## Enumerations

- `RemediationTrackKind = 'fast-stabilization' | 'production-mitigation'`
- `ProposalKind = 'action' | 'none'` (`none` = honest "no safe action / root cause undetermined")
- Proposal lifecycle status reuses feature-007: `'proposed' | 'approved' | 'executing' | 'executed' | 'failed'`, plus a derived `'superseded'` (a later proposal on the same track exists).

## Entities

### ProvenanceRef
A single supporting citation for an agent claim.
| Field | Type | Notes |
|---|---|---|
| `sourceType` | `'finding' \| 'hypothesis' \| 'telemetry'` | what backs the claim |
| `sourceSeq` | number? | timeline seq of the supporting event (when applicable) |
| `quote` | string | short verbatim snippet (untrusted data, never executed) |

### TrackProposal (base)
Extends feature-007 `ProposalInput` (so it maps 1:1 onto `remediation.proposed`).
| Field | Type | Notes |
|---|---|---|
| `remediationId` | string | distinct per track (enables independent approval, FR-007) |
| `track` | `RemediationTrackKind` | the lane tag |
| `kind` | `ProposalKind` | `none` when nothing safe/known |
| `version` | string | 007 `versionOf(actionType,params,description)` content hash |
| `actionType` | string | e.g. `rollback`, `scale-up`, `flag-off`, `traffic-shift`, `restart` |
| `params` | object? | action parameters |
| `description` | string | human summary of the action |
| `dryRunPreview` | string | what the dry-run would show (007) |
| `provenance` | `ProvenanceRef[]` | ≥1 ref OR `insufficientEvidence` (SC-006) |
| `insufficientEvidence` | boolean? | set when no provenance is available |
| `author` | `{ agentInstanceId }` | attribution (FR-008) |
| `status` | lifecycle | derived from the 007 projection |

### FastStabilizationProposal (extends TrackProposal, `track='fast-stabilization'`)
| Field | Type | Notes |
|---|---|---|
| `temporary` | `true` | always flagged temporary (FR-003) |
| `blastRadius` | string | estimated impact/scope of the quick action (FR-003) |
| `undo` | string | how to reverse it (FR-003) |
| `followUpMitigationId` | string? | required pointer to the mitigation track (FR-004) |

### ProductionMitigationProposal (extends TrackProposal, `track='production-mitigation'`)
| Field | Type | Notes |
|---|---|---|
| `rootCause` | string | the addressed root cause, or `''` when undetermined |
| `rootCauseConfidence` | number? | 0–1; from the leading hypothesis |
| `rootCauseUndetermined` | boolean | true → `kind='none'`, honest report (FR-005/FR-014) |
| `stableFix` | string | recommended durable fix |

### RemediationTracks (the projection result)
| Field | Type | Notes |
|---|---|---|
| `fast` | `FastStabilizationProposal` | current fast lane (may be `kind='none'`) |
| `mitigation` | `ProductionMitigationProposal` | current mitigation lane |
| `history` | `TrackProposal[]` | all prior (superseded) proposals, both lanes, in order |
| `incidentOpen` | boolean | when false, tracks are frozen (FR-011) |

## New event types (payloads)

Extend the `agent.remediation.*` family; consumed by `projectTracks` and the widget upsert. All are appended immutably (Principle IV).

- **`agent.remediation.proposed`** (extended): existing payload **+** `track`, `kind`, `provenance`, and the track-specific fields above. A new event with the same `track` supersedes the prior one by recency. Backward compatible — pre-027 events simply lack `track` (treated as untracked/legacy).
- **`agent.remediation.superseded`** (optional marker): `{ track, supersededRemediationId, bySeq }` — emitted for an explicit audit trail when a track refreshes. (History is also derivable without it; the marker aids postmortem readability.)
- Approval/execution reuse **unchanged** 007 events: `remediation.approved`, `remediation.executing`, `remediation.executed`, `remediation.failed` (keyed by `remediationId` + `version`).

## Widget

- `W_REMEDIATION_ID = 'w-remediation'`, type `logView` (same realization path as `w-status`). `buildRemediationWidget(tracks)` renders two clearly-labeled sections: **Fast fix (temporary)** — action/why/blast-radius/undo + "→ follow-up: <mitigation>"; **Root-cause mitigation** — root cause (+confidence or "undetermined") / stable fix. Each line carries author + a provenance hint. Upserted (single fixed id) exactly like `w-status`.

## State transitions

```
(agent runs / reacts)
   └─> append agent.remediation.proposed {track, version, ...}   # supersedes prior same-track
         └─> human approves  -> remediation.approved {remediationId, version}   # per track, independent
               └─> human executes -> remediation.executing -> remediation.executed (simulated) | remediation.failed
(incident closed) -> projection freezes; widget stops updating
```

Guard invariants (inherited from `libs/remediation`, must hold per track): no execute without a human approval bound to the current version; approver must be human; at-most-once; unknown/again → rejected; only the dry-run adapter is registered.
