# Data Model: Business-process impact mapping

## Existing tables reused (no change except the TypeScript vocabulary)

- `architecture_elements`: a process is a row with `element_type = 'business_process'`, `external_kind = NULL`, `element_key` = normalized name, `confidence` established|unconfirmed, `status` active|conflicted|deleted.
- `architecture_relationships`: a process link is `from_element_id = process`, `to_element_id = resource or process`, `relationship_type = 'depends_on'`.
- `architecture_events`, `architecture_sources` (+ new domain `business`), `architecture_evidence`, `architecture_conflicts`: unchanged tables; one new event type value `element.profile_updated`.

## New table: `business_process_profiles` (migration `0077`)

| Column | Type | Notes |
|---|---|---|
| `element_id` | uuid PK, FK to `architecture_elements(id)` ON DELETE CASCADE | one profile per process |
| `tenant_id` | uuid NOT NULL, FK to `organizations(id)` ON DELETE CASCADE | RLS key |
| `owner` | text NULL | a person or team name, redacted on write |
| `criticality_tier` | smallint NULL, 1..4 | 1 most critical |
| `rto_minutes` | integer NULL, > 0 | stored, not acted on in this spec |
| `workaround` | text NULL | redacted on write, length capped |
| `affected_who` | text NULL | redacted on write, length capped |
| `updated_at` | timestamptz NOT NULL | |

Indexes: `(tenant_id)`. Row level security: `ENABLE` + `FORCE`, policy `tenant_isolation USING/WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid)`, `GRANT SELECT, INSERT, UPDATE, DELETE TO landfall_app`. Rebuildable from `element.profile_updated` events.

Validation: tier 1..4; rto positive integer; each text field at most 1000 characters; a profile may exist only for an element of type `business_process`.

## Incident timeline: `process.impact_reported`

```
{ type: 'process.impact_reported', processId: uuid, reportedBy: humanActorId, withdrawn?: true }
```
Latest event per `(processId, reportedBy)` wins; `withdrawn: true` removes that member's report. Evidence for `observed` exists while at least one non-withdrawn report stands.

## Computed (not stored): `BusinessImpact`

```
BusinessImpact {
  entries: AffectedProcess[]        // sorted: observed first, then established first, then title, then id
  truncated: boolean
  omittedCount: number
  affectedResourceCount: number     // technical elements resolved from the incident
  state: 'impacted' | 'none-mapped' | 'not-known'
}
AffectedProcess {
  processId, title, tier?, rtoMinutes?, owner?
  label: 'observed' | 'at-risk'
  established: boolean              // observed AND process + every path edge + evidence established; at-risk is never established
  path: string[]                    // process title, ..., resource title (shortest)
  evidence: { kind: 'member-report' | 'claim'; by?: string; seq?: number }[]   // observed only
}
```
`state` rules: `not-known` when the organization has no processes (or the flag is off); `none-mapped` when processes exist but none reaches the incident's resources; `impacted` otherwise.

## State transitions (a process link or process element)

`unconfirmed` (inferred) → `established` by administrator confirmation or by an explicit document statement → `unconfirmed` is never reached again automatically. Human-corrected items are not changed by later automatic passes (existing `humanCorrected` rule).
