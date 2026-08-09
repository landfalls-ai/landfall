# Data Model: Integration-Aware Investigation over Real Multi-Account AWS

**Feature**: 079-integration-aware-aws | **Date**: 2026-08-09

**Zero migrations.** Every change below is an additive field on an existing JSON-carried shape
(integration config non-secrets, timeline event payloads, in-memory scope/context types). No new
table, no new column, no new timeline event type.

## 1. Capability (new, in-memory — the catalog entry)

One queryable target: a (source, connection[, account]) triple plus that source's own operation
vocabulary. Produced by the per-tenant registry listing; consumed by the integrations surface,
the run scope, and the opening prompt.

```
Capability {
  source:        string          // 'cloudwatch' | 'coralogix' | 'datadog' | future
  connectionId:  string          // 'default' | 'landfall-aws' | ...
  label?:        string          // human label from the stored connection
  accountId?:    string          // ONLY for a management connection's member target
  operations:    OperationDescriptor[]   // verbatim from the plugin (op, description, params)
}
```

- `ConnectedPlugin` (libs/signals registry listing) gains additive optional `connectionId`,
  `label`, `accountId`; `source` + `operations` keep their exact meaning, so existing
  `.some(p => p.source === s)` consumers compile and behave unchanged.
- Invariant: an entry exists only for a connection that resolved `'ok'` at listing time; a
  failing connection is skipped individually (FR-014), never collapses the source (FR-009/010).

## 2. Run scope (reshaped, in-memory — `ctx.scope`)

```
Scope {
  capabilities: Capability[]     // REPLACES flat sources[] + operations[]
  resources:    string[]         // UNCHANGED shape + derivation (deriveLiveResources)
}
```

- Guard semantics (`guards.mjs`, derived from `capabilities`):
  - `inScope(ctx, source, operation, resource)` ⟺ ∃ capability c: c.source === source ∧
    operation ∈ c.operations[].operation, ∧ resource ∈ scope.resources. **Strictly tighter**
    than today (pairing enforced); resources check unchanged.
  - `canDiscover(ctx, source, operation)` ⟺ the same ∃-capability pairing check.
  - `isScopedResource` unchanged.
- Fixture path: `scenario.mjs` ctx rewritten to this shape, single-source CloudWatch, same
  effective vocabulary → every guard verdict identical (SC-006 proven by the eval run).
- Trust: `capabilities` is server-derived from stored configuration only (FR-007); no text
  input reaches the builder (same posture as #1102's `widenResourcesForConfiguredSources`).

## 3. TenantContext (additive, libs/signals)

```
TenantContext {
  tenantId:      string
  actorId:       string
  connectionId?: string   // exists today (046)
  accountId?:    string   // NEW — member-account addressing under a management connection
}
```

- Absent `accountId` on a management connection read = the management account itself.
- Credential cache key gains the account dimension:
  `(tenantId, integrationId, connectionId, accountId ?? '')`.

## 4. AWS connection config (additive non-secret fields, stored in `integration_configs` JSON)

```
AwsConnectionConfig {
  authMode:        'keys' | 'role'      // existing
  region, endpoint, roleArn, externalId // existing
  accessKeyId / secretAccessKey         // existing (keys mode; secret via SecretsBackend)
  memberRoleName?: string               // NEW — role name assumed in each member account
  memberAccounts?: { accountId: string, label?: string }[]   // NEW — declared, capped
}
```

- Validation (in `readAwsConnection`, the single validation chokepoint both verify() and the
  resolver share): `memberAccounts` requires `authMode: 'role'` AND `memberRoleName`;
  `accountId` must be 12 digits; derived member ARN
  `arn:aws:iam::<accountId>:role/<memberRoleName>` must pass the existing ARN shape check;
  list capped (bound the agent context — cap value decided in tasks, order 16–32).
- Resolution: management path chains STS — instance/base credentials → connection `roleArn` →
  member ARN. Non-management connections: byte-identical behavior to today (FR-015).

## 5. Denial record (additive payload fields on the existing `agent.query` timeline event)

```
agent.query payload (denied case) {
  denied:    true
  resource:  string   // existing
  source:    string   // NEW (was narrated but dropped)
  operation: string   // NEW (was narrated but dropped)
}
```

- Matches the allowed/failed branches' existing payload shape; no consumer breaks (additive).
- `deniedResources` bookkeeping in diagnosis.service is unchanged (still keyed by resource).

## 6. Read-only Cloud Role (infrastructure, not app data)

```
aws_iam_role landfall-<env>-telemetry-readonly
  managed policy:  arn:aws:iam::aws:policy/ReadOnlyAccess
  trust:           sts:AssumeRole from landfall-<env>-app-instance role ONLY
per-env instances: dev (applied), prod (written, unapplied)
instance role delta: + sts:AssumeRole on the new role's ARN
```

## 7. Public onboarding module (external repo, versioned artifact)

```
landfalls-ai/landfall-aws-onboarding
  terraform/   inputs: landfall_principal_arn, external_id, role_name (default landfall-readonly)
  cloudformation/  same parameters; quick-create launchable
  output: role ARN to paste into the Landfall integrations wizard
```

Both variants produce the identical role (ReadOnlyAccess + pinned trust + required ExternalId
condition). Docs link a tagged release.

## Relationships

```
integration_configs (tenant, integration, connection)   [unchanged keying, 0022]
        │  1 connection
        ├── 1 Capability                  (plain connection)
        └── 1 + N Capabilities            (management connection: itself + N declared members)
Capability[] ──► Scope.capabilities ──► guards (enforce) + opening prompt (describe)
TenantContext(connectionId, accountId) ──► resolver cache key ──► per-target PluginRegistry
agent.query(denied) ◄── narration (kind:'denied') — now persisted in full
```

## State transitions

None — no new durable state machine. The only durable-shape changes are additive JSON fields on
config rows and event payloads; both are readable by old code (fields ignored) and new code
(fields optional).
