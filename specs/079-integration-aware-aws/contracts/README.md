# Contracts: 079-integration-aware-aws

All deltas are **additive** to existing surfaces. No new endpoint families, no removed fields,
no new timeline event types.

## 1. `GET /o/:slug/plugins` (existing, member-gated) — per-connection entries

Response entries gain optional fields; an org with N connections for a source returns N entries.

```jsonc
{
  "plugins": [
    {
      "source": "cloudwatch",
      "connectionId": "landfall-aws",          // NEW (optional)
      "label": "Landfall AWS (dev)",           // NEW (optional)
      "operations": [
        {
          "operation": "getMetricStatistics",
          "description": "…",                   // already in OperationDescriptor
          "params": { "Namespace": "…" }        // already in OperationDescriptor
        }
      ]
    },
    {
      "source": "cloudwatch",
      "connectionId": "mgmt",
      "accountId": "111122223333",              // NEW — member target of a management conn
      "label": "prod-workloads",
      "operations": [ /* … */ ]
    },
    { "source": "coralogix", "connectionId": "default", "operations": [ /* discover, query */ ] }
  ]
}
```

Compatibility: clients that read only `source`/`operations` (SLO create, `offers()`) are
unaffected. **Also fixed on this route**: org-slug resolution now uses the SECURITY DEFINER
resolver — the route stops 404ing under the `landfall_app` RLS role (research R9).

## 2. `POST /o/:slug/incidents/:id/plugins/:source/invoke` (existing) — account addressing

Body gains optional `accountId` beside the existing optional `connectionId`; both ride
`TenantContext`, never `params`.

```jsonc
{ "operation": "filterLogEvents", "connectionId": "mgmt", "accountId": "111122223333", "params": { /* … */ } }
```

Refusals (unchanged semantics, one addition): `not-configured` | `ambiguous` |
`unknown-connection` | **`unknown-account`** (NEW — an `accountId` not in the connection's
declared member list; same envelope, `partial: true` + `error`).

## 3. AWS connection config (integrations configure/connections endpoints, existing)

New optional non-secret fields accepted and returned (never any secret value):

```jsonc
{
  "authMode": "role",
  "region": "us-east-1",
  "roleArn": "arn:aws:iam::999988887777:role/landfall-readonly",
  "externalId": "…",                                  // required for cross-account customer roles
  "memberRoleName": "landfall-readonly",              // NEW, optional
  "memberAccounts": [                                  // NEW, optional, capped
    { "accountId": "111122223333", "label": "prod-workloads" }
  ]
}
```

Validation contract: `memberAccounts` ⇒ `authMode === 'role'` ∧ `memberRoleName` present;
each `accountId` is 12 digits; list length ≤ cap. Violations are configure-time errors, not
read-time surprises.

## 4. Diagnosis agent tool schema (`query_metric`, `discover_*`) — connection/account params

```jsonc
// query_metric input (additive)
{
  "source": "cloudwatch",
  "operation": "filterLogEvents",
  "resource": "cloudwatch/query",
  "connection": "mgmt",            // NEW, optional
  "account": "111122223333",       // NEW, optional
  "params": { /* provider-shaped */ }
}
```

Guard contract: `inScope` requires the (source, operation) pairing to exist in
`ctx.scope.capabilities` (strictly tighter than today) and `resource ∈ scope.resources`
(unchanged). Tool descriptions carry no provider-specific example text (FR-004).

## 5. `agent.query` denied payload (timeline event, additive)

```jsonc
{ "denied": true, "source": "coralogix", "operation": "search", "resource": "coralogix/query" }
```

## 6. Opening prompt scope rendering (agent-facing, not wire — normative shape)

Grouped per capability, descriptors verbatim; no flat cross-source operation list anywhere:

```
Connected telemetry you may read:
- cloudwatch (connection "landfall-aws" — Landfall AWS dev):
    getMetricStatistics — Read a metric statistic series. params: Namespace, MetricName, …
    filterLogEvents — Read log events from a group. params: logGroupName, …
- coralogix (connection "default"):
    discover — DataPrime query surfacing recent application/subsystem activity…
    query — Coralogix DataPrime/Lucene query… params: query, syntax, startDate, endDate, tier
Scope resources for provenance: cloudfront/5xxErrorRate, …, coralogix/query
```

## 7. Public onboarding module (external artifact contract)

Repo `landfalls-ai/landfall-aws-onboarding`, tagged releases. Terraform module inputs / CFN
parameters (identical semantics): `landfall_principal_arn` (required), `external_id` (required),
`role_name` (default `landfall-readonly`). Output: `role_arn`. Produced role: managed
`ReadOnlyAccess` + trust pinned to the principal + `sts:ExternalId` condition. The docs guide
links the tagged release and states the role is read-only and revocable by deleting it.

## 8. Terraform (deploy/aws, per environment)

- `aws_iam_role.telemetry_readonly` — `landfall-<env>-telemetry-readonly`, managed
  `ReadOnlyAccess`, trust = that env's `app_instance` role only.
- `app_instance` instance-role policy delta: allow `sts:AssumeRole` on that role's ARN only.
- Outputs: the role ARN (consumed by the runbook, pasted into the integrations wizard).
