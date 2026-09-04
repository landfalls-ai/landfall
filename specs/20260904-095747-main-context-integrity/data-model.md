# Data Model: Main-Context Integrity

All changes are additive. Existing events are never rewritten; new fields are optional and
older readers ignore them.

## 1. Events (timeline)

| Event | Change | Notes |
| --- | --- | --- |
| `claim.staged` | none in shape; NEW producer | Appended by `EdgeService.contribute` for kinds `finding` (not `note`) and `hypothesis`. `claimClass` `observation` / `causal`; `provenance: [{ sourceType: 'finding' \| 'hypothesis', sourceSeq: <edge event seq>, quote }]`; `confidence` = the agent's stated confidence; `actor` = the agent acting for its human (from the grant). |
| `claim.admitted` | + `reason?: string` (≤ 500 chars, sanitized) | Set when `trigger === 'human-override'` via the admit route. |
| `incident.opened` | NEW producer | Appended by `IncidentsService.create` for `source: 'manual'` in the creating transaction; payload `{ title?, number }` (number stamped as today). |
| `governance.pulled` | `channel` gains `'connector'`; `route` gains `'connector'` | Recorded by the hosted connector's brief and shared-context reads; `agentInstanceId` = `connector:<grantId>`. |
| `governance.settings.changed` (audit row) | `metadata.setting` gains `'adminAdmit'` | Same action as the gate-mode change. |

## 2. Organization

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `admin_admit_enabled` | `BOOLEAN NULL` | `NULL` (read as `true`) | Migration `0054_admin_admit_setting`. Exposed as `adminAdmitEnabled` on `GET/PATCH /o/:slug/governance-settings`. |

## 3. Governance projection (libs/vetting/src/governance.ts)

| Entity | Change |
| --- | --- |
| `EntryTrail` | + `overrideReason?: string` when `reason === 'human-override'`. |
| `ContextItem.proposer` | unchanged; an agent-staged item's `proposer.kind === 'agent'` with `viaAgent` = the human, `agentLabel` = the edge agent label from the join. |
| `PullSummary.channel` / `RosterAgent.channel` | + `'connector'`. |
| Roster | a member whose only agent activity is a connector pull is listed with that agent as `current` when `lastPullThroughSeq >= lastChangeSeq`. |

## 4. Attention projection (libs/vetting/src/attention.ts)

| Field | Change |
| --- | --- |
| `expiringClaims[]` | contains only claims where `expiringRelation ∈ { 'authored', 'corroborated' }`; `'contested'` is no longer a relation that lists a claim. |
| `counts.total` | unchanged in form; now equals what needs the viewer's action. |

## 5. Postmortem record (libs/scribe/src/postmortem.ts)

| Field | Change |
| --- | --- |
| `rootCause` | present only when the winning hypothesis maps (via provenance) to an admitted, non-quarantined claim. |
| `rootCauseEstablished: boolean` | NEW. `false` ⇒ `summary` opens with "No root cause was established." |
| `consideredHypotheses[].reason` | NEW. The claim's shortfall text while staged, "never proposed to the main context" when no claim exists, the rejection/quarantine reason otherwise. |
| `mainContext` | built with the organization's real gate mode and the room's real roster (`buildPostmortem(..., { governance, admission })`). |

## 6. Org memory (libs/org-memory)

| Entity | Change |
| --- | --- |
| `CandidateMemoryFact.subjectType` | derived: `'service'` (resource of the source finding), `'alert_pattern'` (alert entity/name), `'vendor'` (query source), else `'other'`. |
| `CandidateMemoryFact.subjectKey` | the derived identifier (service name, alert name, vendor name) or `incident-<id>`; statement-tag keys retired. |
| Extraction input | admitted (in-context at close), non-quarantined claims only. |
| Downgrade reason | + `'never entered the main context'` (backfill). |
| Backfill marker | audit action `org-memory.backfill.completed`, target the organization; one per tenant. |

## 7. Validation rules

- Admit: `reason` required, 1–500 chars after sanitization; caller must be an org admin (guard);
  setting must be on (service, 409 with the setting's name); the claim must exist and be staged.
- Agent staging: `statement` required after sanitization (existing), class fixed by kind, an
  identical statement from the same author while a prior claim is still staged reuses it.
- Setting patch: `adminAdmitEnabled` boolean; admin only; audited when the value changes.

## 8. State transitions touched

- Agent share: `edge.finding|edge.hypothesis` appended → `claim.staged` appended → (bar met |
  verified | admin admit | gate off/shadow) → `claim.admitted` → visible to other agents.
- Admin admit: `staged` → `admitted` (trigger `human-override`, with reason) → entry trail.
- Memory backfill: entry `active` → `downgraded` (reason "never entered the main context").
