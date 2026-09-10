# Data Model: Guided AWS Cross-Account IAM Role Onboarding

No new Prisma model or migration (research.md R1). Every entity below is either (a) an existing
persisted shape reused as-is, or (b) a new, unpersisted response/request contract produced by a
pure function or a short-lived service call. This file documents the latter precisely so
`contracts/` and `tasks.md` have one shared vocabulary.

## 1. Draft Role-Setup Attempt (persisted — reuses an existing table, no new columns)

Represented by the *existing* `StoredIntegrationWithSecrets` shape
(`libs/integrations/src/config-store.ts`), stored in the *existing* `integration_configs` table,
distinguished from a real connection purely by field values:

| Field | Value for a draft | Notes |
|---|---|---|
| `integrationId` | `'aws'` | Same registry id every AWS connection uses. |
| `connectionId` | `'__pending_role_setup__'` | Reserved constant (research.md R1/R2); one per (tenant, `'aws'`) at any time. Valid under `assertConnectionId`. |
| `configured` | `false` | The existing flag that already makes this row invisible to `listProviders()`/`listConnections()`/`resolveConnection()` (all three already filter on `configured`). |
| `nonSecrets` | `{ authMode: 'role' }` | Nothing else is known yet; region/roleArn/log-group choices stay in the wizard's own client-side state until final submit (research.md R8) and are never persisted mid-wizard. |
| `secretKeys` | `['externalId']` | |
| `secrets.externalId` | the generated value | Written via `SecretsBackend.put()` through the existing `ConfigStore.save()` call — never a plaintext column. |
| `configuredAt` | draft-creation time | Repurposed here as "draft created at"; not displayed as a connection's configuration time anywhere, since `configured:false` rows never reach a listing UI. |

**Lifecycle** (state machine, all transitions via the existing `ConfigStore` port — no new
persistence method). **Revised 2026-09-10 (senior design review M1)**: the row backing this state
is **never removed** via `ConfigStore.remove()`/`SecretsBackend.delete()` — see research.md R1's
"Revision: never delete the draft's secret" for why that path is a guaranteed production incident on
first real use (a scheduled-deletion recovery window reserves the secret's name for ~30 days). Every
transition below that the first draft described as "delete the draft" is now "overwrite the draft
with a fresh, unseen external id" (`AwsRoleDraftService.start()`, called again internally):

```
(no row) --start wizard (AwsRoleDraftService.start)--> DRAFT(configured:false, externalId set)
DRAFT --start wizard again (same tenant)--> DRAFT (OVERWRITTEN: new externalId, old one invalidated;
    this is a plain PutSecretValueCommand on the already-existing secret entry, never a delete)
DRAFT --explicit "start over" (DELETE /role-setup)--> DRAFT (OVERWRITTEN, identically to the above —
    never a real removal; see contracts/aws-role-draft.md's revised DELETE semantics)
DRAFT --submit role ARN via POST /role-setup/complete, externalId round-trip matches (research.md
    R6/S6), IntegrationsService's existing configureForTenant() succeeds--> PROMOTED
   (a NEW row is created at the real connectionId with configured:true, via the shared,
    UNCHANGED configureForTenant() path every other provider's configure()/addConnection() also
    calls — see research.md R6. The draft's externalId is copied into the new connection's config
    as its externalId, never re-typed by the administrator. The draft row is then OVERWRITTEN
    (AwsRoleDraftService.start() called again), never removed — R1's M1 fix.)
DRAFT --submit role ARN, externalId round-trip does NOT match (a stale browser tab — research.md
    S6)--> DRAFT (unchanged; the completion route returns 409 without attempting AssumeRole at all)
DRAFT --submit role ARN, verification FAILS--> DRAFT (unchanged; draft is NOT touched, so the
    administrator can retry without losing their already-shown external id/trust policy)
DRAFT --abandoned (administrator never returns)--> DRAFT (inert; bounded, see research.md R2 —
    reused/overwritten on next visit rather than accumulating)
```

There is deliberately no `ABANDONED` terminal state distinct from `DRAFT` — an abandoned draft is
observably identical to one an administrator simply hasn't finished yet; the two are the same row,
and the only thing that matters (per research.md R2) is that there is never more than one. A
consequence of the M1 revision above: once a tenant has ever started this wizard, a Postgres row
(and a secret-manager entry) for the reserved id exists **forever**, just perpetually overwritten in
place — a real 404 from `GET /role-setup` now means "this tenant's AWS provider has never had a
role-setup draft started" rather than "no draft is currently active." This is a strictly simpler,
safer contract than trying to represent "an unseen, freshly-regenerated draft" as distinct from "no
draft" (see contracts/aws-role-draft.md).

## 2. External Id (secret value, inside the Draft's `secrets` map)

| Attribute | Value |
|---|---|
| Generation | `randomBytes(32).toString('base64url')` (research.md R3) |
| Entropy | 256 bits |
| Uniqueness | Per connection — a fresh call to `AwsRoleDraftService.start()` always generates a new value; never derived from tenant id, connection id, or any other identifier (would leak structure). |
| Storage | `SecretsBackend`, at the connection's `secretRef()` path — the exact same storage mechanism (and, once promoted, the exact same secret-manager entry name shape) a customer-supplied `externalId` already uses. |
| Immutability | Fixed for the lifetime of one connection once promoted (FR-005) — only overwritten while still in `DRAFT` state (starting the wizard again). |

## 3. Trust-Policy Document (response contract — not persisted)

Returned by `buildTrustPolicy(principalArn, externalId)` (`libs/integrations/src/
aws-policy-generator.ts`), wrapping `AwsOnboardingInfoService`'s existing `principalArn` (feature
081, unchanged) and the Draft's `externalId`:

```jsonc
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "AWS": "<principalArn — the specific role, not the bare account id>" },
      "Action": "sts:AssumeRole",
      "Condition": {
        "StringEquals": { "sts:ExternalId": "<the draft's externalId>" }
      }
    }
  ]
}
```

Byte-for-byte a standard AWS trust-policy document — this is exactly what an administrator pastes
into "Edit trust relationship" in the IAM console, or into `--assume-role-policy-document` on the
CLI.

## 4. Permission-Policy Document (response contract — not persisted)

**Revised 2026-09-10 (senior design review S1/S3/S4)** — see research.md R5 for the full rationale.
Returned by `buildPermissionPolicy({ logGroupArns?: string[]; addons?: AddonId[] })` — `addons` is
an id-set/array from the start (S3: the plan's first draft had this file and
contracts/aws-permission-policy.md disagreeing with research.md over a boolean vs. an array; the
array form ships now, in all three, since epic #627 will need to add ids to it regardless):

```jsonc
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "LandfallCloudWatchMetrics",
      "Effect": "Allow",
      "Action": ["cloudwatch:ListMetrics", "cloudwatch:GetMetricData", "cloudwatch:GetMetricStatistics"],
      "Resource": "*"
    },
    {
      "Sid": "LandfallCloudWatchLogsDiscovery",
      "Effect": "Allow",
      "Action": ["logs:DescribeLogGroups"],
      "Resource": "*"
    },
    {
      "Sid": "LandfallCloudWatchLogsRead",
      "Effect": "Allow",
      "Action": ["logs:DescribeLogStreams", "logs:FilterLogEvents"],
      "Resource": ["<logGroupArns..., each normalized to end in \":*\">"]   // or "*" when none supplied
    }
    // present when addons includes 'architecture-map' (S1 — pre-checked by default in the wizard,
    // since these five actions are already called UNCONDITIONALLY by the shipped, default-on daily
    // architecture-mapping background pass; declining this silently breaks that feature):
    // {
    //   "Sid": "LandfallArchitectureMap",
    //   "Effect": "Allow",
    //   "Action": [
    //     "elasticloadbalancing:DescribeTargetHealth",
    //     "elasticloadbalancing:DescribeLoadBalancers",
    //     "elasticloadbalancing:DescribeTargetGroups",
    //     "ecs:ListClusters", "ecs:ListServices"
    //   ],
    //   "Resource": "*"
    // }
    // present when addons includes 'optional-capabilities' (genuinely optional — used
    // opportunistically by the investigator agent, not by any unconditional background pass):
    // {
    //   "Sid": "LandfallOptionalCapabilities",
    //   "Effect": "Allow",
    //   "Action": ["ecs:DescribeServices", "cloudtrail:LookupEvents"],
    //   "Resource": "*"
    // }
  ]
}
```

`logs:DescribeLogGroups` is split into its own always-account-wide statement (S4) because it is an
AWS list operation that cannot be scoped to a specific log-group ARN at all, regardless of
`logGroupArns` — folding it into the same statement as `DescribeLogStreams`/`FilterLogEvents` (the
first draft's shape) would produce a policy that fails its own `DescribeLogGroups` call even when
correctly "scoped." Supplied `logGroupArns` are normalized to end in `:*` (appending it when
absent) before being used as the `LandfallCloudWatchLogsRead` statement's `Resource`, since AWS's
resource-level permissions for `DescribeLogStreams`/`FilterLogEvents` require that suffix to
actually match a log group's streams.

Plus a sibling, non-IAM `notes: string[]` field (not part of the policy JSON itself — surfaced by
the wizard as explanatory copy, per FR-012/FR-013): always includes the "CloudWatch metrics actions
are account-wide by AWS's own design" note and a parallel "`DescribeLogGroups` is always
account-wide — AWS does not support scoping a list operation to one log group" note; includes an
additional "the remaining logs actions are account-wide because no log group was named" note only
when `logGroupArns` was omitted.

**Two named add-on tiers, not one (S1)**: the plan's first draft offered a single
`LandfallOptionalCapabilities` statement bundling all seven non-base actions behind one
"additional capabilities" checkbox, derived from a LocalStack-support label
(`"(Pro-gated on LocalStack)"` in each operation's `description`) rather than real product meaning.
Five of those seven actions are already called **unconditionally** by the shipped, default-on daily
architecture-mapping background pass (`apps/core-api/src/architecture/aws-inference.service.ts`) —
so an administrator declining that one checkbox (a reasonable-looking, security-conscious default
for something labeled "additional") would silently get a broken ECS/ELB architecture map with no
warning anywhere. Splitting into `architecture-map` (five actions, pre-checked by default in the
wizard) and `optional-capabilities` (two genuinely-optional actions, unchecked by default) fixes
the mismatch between what the checkbox said and what declining it actually broke.

**Extensibility for future add-ons** (FR-016, research.md R5): `AddonId` is an open string union
(`'architecture-map' | 'optional-capabilities'`, extended in place for epic #627's three future
`AddonId`s/`AddonBlock` constants) rather than a boolean, so a future feature adds one more id and
constant without touching `buildPermissionPolicy`'s core statement-assembly logic.

## 5. Resource-Access Diagnostic Result (response contract — not persisted)

Returned by `AwsResourceAccessService.check(tenantId, connectionId)` (research.md R7):

```jsonc
{
  "checkedAt": "2026-09-10T12:00:00.000Z",
  "metrics": { "reachable": true },
  "logs": { "reachable": false, "error": "<AWS's own denial message, verbatim>" }
}
```

Never persisted (FR-024 requires it be re-runnable live, and FR-025 requires it never influence the
connection's stored authentication status) — computed fresh on every call and returned directly;
not written to `lastHealthStatus` or any other existing health-tracking column, which stay
reserved for `verify()`'s own authenticate-only outcome exactly as today.

**Revised 2026-09-10 (senior design review S7)**: `metrics`/`logs` are each populated from the
**existing** `TenantPluginRegistry.invoke('cloudwatch', <op>, ..., ctx)` entry point's `RawResult`
(`{ reachable: !partial, error: result.error }`), not from a hand-constructed AWS SDK client — see
research.md R7. This is what makes the LocalStack `endpoint` override, member-account credential
chaining, and the 60s credential cache all apply to this diagnostic automatically, exactly as they
already do for every other read through the signals path.

## 6. Role-Setup Completion Request (request contract — not persisted)

**New in this revision (senior design review S5/S6)**: the wizard's final step's request body,
consumed by `POST /o/:slug/integrations/aws/role-setup/complete` (research.md R6):

```jsonc
{
  "roleArn": "arn:aws:iam::111122223333:role/landfall-readonly",
  "externalId": "<the externalId this browser tab actually displayed — round-tripped, never re-typed>",
  "region": "us-east-1",
  "logGroupArns": ["arn:aws:logs:us-east-1:111122223333:log-group:/my-app:*"],
  "addons": ["architecture-map"],
  "label": "production"
}
```

`externalId` exists in this body **only** to be compared against the tenant's current draft's own
externalId — it is never itself trusted as the value to store; the value that ends up in the new
connection's config always comes from re-reading the draft server-side (`draft.externalId`), never
from this field directly, which is what keeps FR-004 ("provably the same value... no path may
regenerate or substitute a different value silently") true even though the client sends the value
back. A mismatch (the two-tab/stale-page race, research.md R6/S6) is a 409, not an attempted
`AssumeRole` call with the wrong value. `logGroupArns`/`addons`/`label` feed `buildPermissionPolicy`
and the eventual connection's label/connectionId exactly as documented in
`contracts/aws-role-draft.md`'s completion route section.
