# Data Model: Routing Rules and Automatic Paging (migration 0082)

All tables use the RLS block copied from 0081: ENABLE and FORCE, a `tenant_isolation` policy USING/WITH CHECK, and GRANT to `landfall_app`.

## oncall_routing_rules
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| position | int | order; reordering is one transactional rewrite; unique `(tenant_id, position)` deferrable |
| name | text | 1 to 100 characters |
| enabled | boolean | |
| is_catch_all | boolean | partial unique index `(tenant_id) WHERE is_catch_all`; the catch-all is always last |
| conditions | jsonb | `{sources?: string[], severities?: ('sev1'..'sev4')[], categories?: string[], entityIds?: string[], states?: string[], tags?: {key, value}[]}`, validated by zod in contracts; empty only for the catch-all |
| action | jsonb | `{policy: {provider: 'native' \| 'pagerduty', id}, urgency: 'high' \| 'low' \| 'dynamic'}` |
| support_hours | jsonb null | `{zone, windows: [{days: ('mon'..'sun')[], from: 'HH:mm', to: 'HH:mm'}], outside: 'hold' \| 'skip'}` |
| created_by, updated_by, created_at, updated_at | | |

## oncall_autopage_approvals (append-only)
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| status | text | `granted` or `revoked` |
| rules_version | text | sha256 of the ordered enabled rules (conditions, action, hours, catch-all) plus, for each routed native policy, its fingerprint; a routed PagerDuty policy contributes its id |
| decided_by | uuid | |
| decided_at | timestamptz | |

Valid when the latest row is `granted` and `rules_version` equals the current computed version.

## oncall_routing_decisions
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| incident_id | uuid | unique `(tenant_id, incident_id)`, which gives one decision per incident |
| outcome | text | `paged`, `held`, `low-urgency`, `not-approved`, `rate-limited`, `no-match`, `excluded`, `failed`, `disabled` |
| rule_id | uuid null | |
| rules_version | text null | |
| policy_ref | text null | |
| provider_id | text null | |
| urgency | text null | |
| release_at | timestamptz null | for `held` |
| paged_at | timestamptz null | set when the page is decided (at release time for held decisions) |
| reason | text null | |
| created_at, updated_at | | |

Indexes: `(tenant_id, paged_at)` for the cap window, and `(tenant_id, release_at) WHERE outcome = 'held'`.

## incidents
- A new index on `(tenant_id, created_at)` for the backstop scan.

## Timeline events
- `oncall.routing.decided` (server-only): `{outcome, ruleId?, ruleName?, rulesVersion?, policyRef?, providerId?, urgency?, releaseAt?, reason?}`. It carries no contact values.
- The existing `oncall.resolved`, `oncall.escalation.skipped` and `oncall.escalation.paged` are reused. The `comms.drafted` payload of an auto page carries `rulesVersion`, `approvedByUserId` and `contactChoice`.
