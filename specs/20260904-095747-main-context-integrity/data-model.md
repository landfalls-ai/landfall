# Data Model: Main-Context Integrity

All changes are additive. Existing events are never rewritten; new fields are optional and
older readers ignore them.

## 1. Events (timeline)

| Event | Change | Notes |
| --- | --- | --- |
| `edge.finding` / `edge.hypothesis` | + `gated: true` | Stamped by `EdgeService.contribute` for kinds `finding` (not `note`) and `hypothesis`; a gated row is delivered to an agent only when an admitted claim's provenance points at it, or to the author's own agent. |
| `claim.staged` | none in shape; NEW producer | Appended by `EdgeStagingService` after the edge event. `claimClass` `observation` / `causal`; `provenance: [{ sourceType: 'finding' \| 'hypothesis', sourceSeq: <edge event seq>, quote }]`; `confidence` = the agent's stated confidence; `actor` = the agent acting for its human (from the grant). Skipped on a closed incident. |
| `claim.admitted` | + `reason?: string` (≤ 500 chars, sanitized) | Set when `trigger === 'human-override'` via the admit route; folded into `AdmissionDecision.reason` (`libs/vetting/src/claims.ts`). |
| `memory.entry.downgraded` | + `reason`, `actor` in payload | Backfill writes `reason: 'never entered the main context'`, `actor: 'system:backfill'`. |
| `memory.extraction.completed` | + `closeSeq` | The closing `status.changed` seq; a later close with a higher seq re-runs extraction. |
| `incident.opened` | NEW producer | Appended by `IncidentsService.create` for `source: 'manual'` in the creating transaction; payload `{ title?, number }` (number stamped as today). |
| `governance.pulled` | `channel` gains `'connector'`; `route` gains `'connector'` | Recorded by the hosted connector's brief and shared-context reads; `agentInstanceId` = `connector:<grantId>`. |
| `governance.settings.changed` (audit row) | `metadata.setting` gains `'adminAdmit'` | Same action as the gate-mode change. |

## 2. Organization

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `admin_admit_enabled` | `BOOLEAN NULL` | `NULL` (read as `true`) | Migration `0055_admin_admit_setting`. Exposed as `adminAdmitEnabled` on `GET/PATCH /o/:slug/governance-settings`. |

## 3. Governance projection (libs/vetting/src/governance.ts)

| Entity | Change |
| --- | --- |
| `EntryTrail` | + `overrideReason?: string` when `reason === 'human-override'` (from `AdmissionDecision.reason`). |
| `ContextItem.proposer` | unchanged shape (`ActorDisplay`: `displayName`, `kind`, `agentLabel?`, `humanActorId`); an agent-staged item has `kind: 'agent'`, `displayName` = the human's name stamped at join, `agentLabel` = the edge agent label. The UI renders "raised by <agentLabel> via <displayName>". |
| Admission fold | for an agent-authored claim, positions by the author's owning human (`author.humanActorId`) are excluded like the author's own. |
| `PullSummary.channel` / `RosterAgent.channel` | + `'connector'`. |
| Roster | `members` input = joined humans ∪ humans with a `governance.pulled` row; a member whose only activity is a connector pull is listed (`leaseLive: false`) with that agent `current` when `lastPullThroughSeq >= lastChangeSeq`. |

## 4. Attention projection (libs/vetting/src/attention.ts)

| Field | Change |
| --- | --- |
| `expiringClaims[]` | contains only claims where `expiringRelation ∈ { 'authored', 'corroborated' }`; `'contested'` is no longer a relation that lists a claim. |
| `counts.total` | unchanged in form; now equals what needs the viewer's action. |

## 5. Postmortem record (libs/scribe/src/postmortem.ts)

| Field | Change |
| --- | --- |
| `Hypothesis.seq` | NEW (the hypothesis event seq) so a hypothesis can be mapped to its claim through provenance. |
| `rootCause` | present only when the winning hypothesis maps (via provenance) to an admitted, non-quarantined claim. |
| `rootCauseEstablished: boolean` | NEW. `false` ⇒ `summary` opens with "No root cause was established." |
| `consideredHypotheses[].reason` | NEW. The claim's shortfall text while staged, "never proposed to the main context" when no claim exists, the rejection/quarantine reason otherwise. |
| `mainContext` and the "considered, not admitted" appendix | both built from one `projectClaims` run with the organization's real gate (`BuildPostmortemOptions.admission`, new) and the room's real roster (`governance`). |

## 6. Org memory (libs/org-memory)

| Entity | Change |
| --- | --- |
| `CandidateMemoryFact.subjectType` | derived by `deriveSubject(claim: Claim, events, incidentId)`: `'service'` (`resource` of the source finding), `'alert_pattern'` (the trigger's `entity` or alert name), `'vendor'` (an `agent.query` source), else `'other'`. |
| `CandidateMemoryFact.subjectKey` | the derived identifier (service name, alert name, vendor name) or `incident-<id>`; statement-tag keys retired. |
| Extraction input | admitted (in-context at close), non-quarantined claims only. |
| Downgrade reason | + `'never entered the main context'` (backfill; `OrgMemoryRepository.downgrade` gains `{ reason, actor }`). |
| Backfill idempotency | by state: entries already `downgraded` are skipped; no separate marker. |
| `buildMemoryWrites` matching | by `sourceClaimRef` first, then `subjectType::subjectKey`, so a re-extraction under a new subject revises rather than duplicates. |

## 7. Validation rules

- Admit: `reason` required, 1–500 chars after sanitization; caller must be an org admin (guard);
  setting must be on (service, 409 with the setting's name); the claim must exist and be staged.
- Agent staging: `statement` required after sanitization (existing), class fixed by kind, an
  identical statement from the same author while a prior claim is still staged reuses it; no
  claim is staged on a closed incident (the contribution is still recorded).
- Setting patch: `adminAdmitEnabled` boolean; admin only; audited when the value changes.

## 8. State transitions touched

- Agent share: `edge.finding|edge.hypothesis` appended → `claim.staged` appended → (bar met |
  verified | admin admit | gate off/shadow) → `claim.admitted` → visible to other agents.
- Admin admit: `staged` → `admitted` (trigger `human-override`, with reason) → entry trail.
- Memory backfill: entry `active` → `downgraded` (reason "never entered the main context").
