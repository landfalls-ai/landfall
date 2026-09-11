# Phase 0 Research: Guided AWS Cross-Account IAM Role Onboarding

Every decision below was checked against the live source in this worktree (git worktree
`/Users/pickjonathan/WorkSpace/landfall-worktrees/604-aws-iam-onboarding`, branch
`604-aws-iam-onboarding`, based on `origin/dev`), not assumed from the epic issue text or prior
plans — per this repo's mandatory senior-design-review discipline, applied here up front rather
than only at review time.

## R1: How does a "draft" role-setup attempt persist before a role exists?

**Decision**: A draft is an ordinary `StoredIntegrationWithSecrets` row (`integrationId: 'aws'`)
with `configured: false`, written and read through the *existing* `ConfigStore`/`SecretsBackend`
ports, under a **reserved, well-known connection id** (`__pending_role_setup__`, valid under
`assertConnectionId`'s `^[A-Za-z0-9_-]{1,64}$` pattern) — one such row per (tenant, provider).
Starting the wizard calls `store.save()` with `{configured:false, nonSecrets:{authMode:'role'},
secretKeys:['externalId'], secrets:{externalId}}`; finishing it calls a new, dedicated completion
route (research.md R6) that composes the real config and calls the existing
`IntegrationsService`-internal `configureForTenant()` path with a **caller-chosen final
`connectionId`** (never the reserved draft id — see R6), which independently validates + verifies +
saves. **Abandoning the draft, and successfully promoting it, are BOTH implemented as an overwrite
of the same reserved-id row — never a `store.remove()` of it** (revised 2026-09-10, senior design
review M1 — see "Revision: never delete the draft's secret" below).

**Rationale**:
- `libs/integrations/src/config-store.ts`'s `StoredIntegration.configured: boolean` already exists
  precisely to distinguish "this row exists" from "this row is a usable connection" —
  `IntegrationsService.listProviders()` already filters on `c.configured`
  (`integrations.service.ts:305`), so a `configured:false` row is *already* invisible to that
  listing with zero new filtering logic to write. (`listConnections()` did **not** filter on
  `configured` as of this plan's first draft — see the M2 revision under R1a below; it does now.)
- `apps/core-api/src/integrations/prisma-config-store.ts`'s `save()` (lines 77-141) is a genuine
  Prisma `upsert` keyed on the *existing* unique index on `(tenantId, integrationId, connectionId)`
  in the `IntegrationConfig` model — confirmed directly in
  `libs/persistence/prisma/schema.prisma` (`@@unique([tenantId, integrationId, connectionId])`,
  the model's own line) and in the migration history (`0022_integration_connections`).
  Writing/overwriting the reserved-id row is exactly the upsert path every other `save()` call
  already takes — **no new migration, no new table, no new Prisma model**.
- `assertConnectionId` (`secrets-backend.port.ts:38-42`) already accepts underscores, so
  `__pending_role_setup__` is a valid connection id with no change to that guard.

### Revision (2026-09-10, senior design review M1 — CRITICAL, production-breaking as originally
written): never delete the draft's secret; overwrite it instead

**The bug in the first draft of this plan**: it had `AwsRoleDraftService` call `store.remove()`
(via `ConfigStore.remove()`) on the reserved-id row both when an administrator explicitly abandons
the wizard and, per the original R6, immediately after a successful promotion. `PrismaConfigStore
.remove()` calls `SecretsBackend.delete()` on the underlying secret-manager entry
(`prisma-config-store.ts:202-214`), and `AwsSecretsManagerBackend.delete()`
(`apps/core-api/src/integrations/aws-secrets-manager-backend.ts:34,61-71`) computes
`forceDelete = config.nodeEnv !== 'production'` and, when `forceDelete` is false, issues
`DeleteSecretCommand` **without** `ForceDeleteWithoutRecovery` — AWS Secrets Manager then
*schedules* the deletion and, critically, **reserves the secret's name for the recovery window**
(30 days by AWS's default) rather than freeing it immediately. CLAUDE.md records, as a hard fact
about this platform's own deployment, that `NODE_ENV=production` is hardcoded on **every** AWS
environment including the one this repo calls "dev" — which serves real traffic. So on every real
deployment, `forceDelete` is always `false`, and the fixed-path reserved secret name
(`landfall/tenants/<tenantId>/integrations/aws/__pending_role_setup__`) would be scheduled for
deletion, not actually removed, the first time any organization finished (or explicitly abandoned)
the wizard. A subsequent `start()` for that SAME tenant calling `secrets.put()` →
`CreateSecretCommand` against a name AWS has scheduled for deletion raises `InvalidRequestException`
— not `ResourceExistsException`, the only exception `put()` catches (`aws-secrets-manager-backend.ts
:41-43`) — so it propagates uncaught and the wizard becomes permanently unusable for that org for
the length of the recovery window. (A same-tenant retry is the realistic failure mode here, since
the reserved id is scoped per-tenant, not global — but the failure is still a full, unrecoverable-
without-AWS-console-intervention outage of the wizard for that org, triggered by using the feature
exactly as designed: complete it once, or explicitly cancel it once, and it is unusable for 30 days.)
Blanking the secret set on an ordinary `save()` hits the identical `secrets.delete()` call
(`prisma-config-store.ts:112-114`), so "just save an empty secret set instead of calling `remove()`"
does not avoid the bug either — any code path that reaches `SecretsBackend.delete()` for this
reserved name is unsafe.

**Fix — overwrite, never delete, for this reserved draft row**:
- **Promotion** (a role ARN is submitted and the real connection saves successfully): instead of
  calling `store.remove()` on the draft, the completion route calls
  `AwsRoleDraftService.start(tenantId)` again — the exact same "generate a fresh external id and
  `save()` it" operation a fresh wizard visit performs. This always writes a non-empty secret set
  (`keys.length > 0`), so `PrismaConfigStore.save()` always takes the `secrets.put()` branch, which
  for an existing entry hits `CreateSecretCommand`'s `ResourceExistsException` catch and falls
  through to `PutSecretValueCommand` — a plain overwrite of the secret's value, never a
  `DeleteSecretCommand`. This is also what R2's "exactly one draft row, ever" bound already
  requires, so the fix and the existing design invariant are the same operation.
- **Explicit abandon** (`DELETE /o/:slug/integrations/aws/role-setup`, a "start over"/"cancel"
  affordance in the wizard UI): revised to perform the **identical overwrite**, not a real removal.
  See the updated `contracts/aws-role-draft.md` for the resulting wire contract — the practical
  effect is that once a tenant has ever started this wizard, `GET .../role-setup` will (by design)
  always find *some* row from then on; a real 404 now means "this tenant's AWS provider has never
  had a role-setup draft started," a rarer, effectively one-time condition, rather than "no draft is
  currently in progress." This is a strictly simpler contract than trying to distinguish "an
  unseen, freshly-regenerated draft" from "no draft" — and per R2, a draft an administrator has not
  yet looked at is functionally indistinguishable from "no draft" anyway (nobody has copied its
  external id into anything yet).
- **General latent bug, explicitly NOT fixed by this feature**: the review also notes that the
  identical `InvalidRequestException`-on-recreate hazard already exists, latently, for the ordinary
  remove-then-reconnect path every other integration (and AWS's own non-draft connections) already
  has via `removeConnection()`/`ConfigStore.remove()` — a customer who disconnects and reconnects an
  integration within the recovery window would hit the same uncaught exception. Teaching
  `AwsSecretsManagerBackend.put()` to detect "scheduled for deletion" (catching the specific AWS
  exception shape and calling `RestoreSecretCommand` then `PutSecretValueCommand`) would fix that
  general case too, but is a larger, riskier change to code every other integration depends on and
  is explicitly **out of scope for this feature** per the design review's own guidance ("prefer the
  overwrite-not-delete fix for THIS feature"). Recorded here, not silently dropped, as a known,
  pre-existing gap this feature does not touch.
- **Regression test (required by the operator directive that produced this revision)**: a unit/
  integration test that completes the wizard flow **twice**, for two different tenants sharing the
  same `InMemoryConfigStore`/fake `SecretsBackend` test double, asserting the second tenant's
  `AwsRoleDraftService.start()` and subsequent promotion succeed without error — and, using a fake
  `SecretsBackend` whose `delete()` implementation asserts it is **never called** for the reserved
  draft connection id, that no code path in the draft lifecycle (start → promote, start → abandon)
  ever invokes it. See `tasks.md`'s dedicated regression-test task, which this finding requires
  rather than merely suggests.

## R1a: `listConnections()` must filter on `configured` (senior design review M2)

**Finding**: `contracts/aws-role-draft.md`'s original claim that a draft "never appears in
`GET .../aws/connections`" was **false** against the live source as of this plan's first draft.
`IntegrationsService.listProviders()` (`integrations.service.ts:305`) filters
`stored.filter((c) => c.integrationId === p.id && c.configured)`, but the sibling method
`listConnections()` (`integrations.service.ts:333-337`) did not apply the same filter — it returned
`stored.filter((c) => c.integrationId === id)`, with no `configured` check at all, and
`ConnectionView` (`toConnectionView`) does not even expose a `configured` field a client could
filter on itself.

**Consequences this would have had, left unfixed**: (a) `contracts/aws-role-draft.md`'s "never
appears in `GET .../aws/connections`" guarantee, and this plan's quickstart step 9 assertion of the
same, would both be false; (b) `apps/core-api/src/demo/demo-seed.service.ts:117`'s
`seedSandboxConnection` uses exactly `listConnections(slug, 'aws').connections.length > 0` as its
"has this org already connected AWS" gate — a `configured:false` draft row would suppress the
sandbox demo seed for every organization that ever so much as opened the AWS role wizard, whether or
not they ever finished it.

**Fix**: `listConnections()` gains the identical `&& c.configured` filter `listProviders()` already
has (`integrations.service.ts`). This is a one-line fix to existing, shared code — independent of
the wizard itself — that this feature's own contracts depend on being true, so it ships as this
feature's first task rather than being deferred. No consumer of `listConnections()` was found (by
direct grep across `apps/core-api/src` and `apps/web/src`) that actually wants an unconfigured row
returned, so this is a pure bug fix with no call site to reconcile.

## R1b: reject the reserved draft connection id from real connection writes (senior design review M3)

**Finding**: nothing stopped a direct API call from creating a REAL, `configured: true` connection
at the reserved id. `addConnection` (`integrations.controller.ts:110-122`) takes `body.connectionId`
verbatim when the caller supplies one (only falling back to `slugifyConnectionId(body.label)` when
it is absent), and `assertConnectionId`'s regex (`^[A-Za-z0-9_-]{1,64}$`) accepts underscores, so
`__pending_role_setup__` passes validation. The UI's own `slugifyConnectionId` cannot produce it
(underscores are stripped to hyphens), so this is not reachable from the wizard, but it is reachable
from a direct API call — and if it ever happened, the next `AwsRoleDraftService.start()` for that
tenant would silently overwrite that real connection's secrets and flip `configured` back to
`false`, a data-loss path.

**Fix**: `IntegrationsService.configureForTenant()` rejects the reserved id explicitly, before the
`SINGLE_CONNECTION_PROVIDERS` check, for every provider (not only `'aws'` — no legitimate use of
this literal string exists for any provider, so the guard is unconditional rather than
`id`-scoped):

```ts
if (connectionId === AWS_ROLE_DRAFT_CONNECTION_ID) {
  throw new BadRequestException(
    `connection id "${AWS_ROLE_DRAFT_CONNECTION_ID}" is reserved for in-progress AWS role setup and cannot be used directly`,
  );
}
```

`AWS_ROLE_DRAFT_CONNECTION_ID` is exported as a named constant from `secrets-backend.port.ts`
(alongside the existing `DEFAULT_CONNECTION_ID`), so `integrations.service.ts` and
`AwsRoleDraftService` share the literal rather than each hand-typing
`'__pending_role_setup__'`. `AwsRoleDraftService.start()` additionally refuses (defense in depth,
in case this guard is ever bypassed some other way) if `store.get(tenantId, 'aws',
AWS_ROLE_DRAFT_CONNECTION_ID)` already exists with `configured: true` — that should be structurally
unreachable once the guard above exists, so this is a loud, defensive assertion, not a codepath
expected to ever actually trigger.

**Alternatives considered**:
- *A new `AwsRoleDraft` Prisma table/migration* — rejected: strictly more code and one more
  migration (would be `0060_*`, the next available number per R7) for a shape the existing
  `configured:false` column already expresses. Nothing in the spec's acceptance criteria requires a
  separate table; FR-002/FR-003 only require the value be retrievable and stored via
  `SecretsBackend`, both of which the existing `ConfigStore` contract already delivers.
  Complexity Tracking in plan.md correctly records that avoiding this table is *why* no entry was
  needed there.
- *Store the external id only in browser/session state until the wizard's final submit* —
  rejected: fails FR-002's own scenario ("Given an administrator abandons the flow... When they
  return later... Then the abandoned attempt has a defined fate", spec Story 4 AC3) and the epic's
  explicit design constraint ("generated and **persisted** (in draft form)") — a browser tab closed
  between "go create the role in AWS" and "come back and paste the ARN" would lose the value with
  no server-side recovery, defeating the entire point of showing it once and letting the
  administrator leave the page to go use it.
- *A dedicated secrets-only draft (bypass `ConfigStore` entirely, write straight to
  `SecretsBackend`)* — rejected: would still need *some* durable pointer so a returning
  administrator's request can find "is there already a draft for this org," and re-deriving that
  from `ConfigStore.get()` with the reserved id is strictly simpler than inventing a second
  existence-check mechanism alongside it.

## R2: How is an abandoned draft's fate bounded (spec FR-019 / Story 4 AC3)?

**Decision**: The reserved-connection-id design in R1 *is* the bound: exactly one draft row per
(tenant, `'aws'`) can ever exist, because it lives at one fixed id. Starting the wizard again
(after abandoning an earlier attempt, or from a different browser session) **overwrites** the
existing draft in place via the same `save()` upsert — there is no way for a second, third, or Nth
abandoned attempt to accumulate as separate rows. No periodic sweep/TTL job is introduced.

**Rationale**: The epic's own acceptance criterion offers both options explicitly ("TTL, or
overwritten/regenerated on next visit") as equally acceptable. A background sweep would need a new
role in `BACKGROUND_ROLES` or piggyback on an existing one (`sweeps`), a lock-claimed query, and a
retention-window decision to get wrong — real design surface for a problem the reserved-id
approach already solves for free, in O(1) storage per organization, with no new code path to test
beyond "starting the wizard twice overwrites, not appends." This is testable synchronously (call
the draft-init method twice, assert the second call's external id differs from the first's and
that `store.list()` still shows exactly zero or one `'aws'`+reserved-id row, never two).

**Alternatives considered**: A TTL-based sweep — rejected per Rationale above (real added
complexity for no requirement it uniquely satisfies); tracked here rather than silently dropped in
case a future multi-concurrent-wizard requirement reopens the question (see Edge Cases below).

**Accepted limitation, recorded rather than silently dropped**: because the reserved id is one per
(tenant, provider), two administrators in the same organization cannot run the AWS role wizard
concurrently without one overwriting the other's in-progress external id (spec Edge Cases already
names this scenario and requires only that the second attempt "does not silently corrupt or reuse"
the first — it does not require concurrent-safe multi-drafting). This is judged acceptable: the
wizard is a short, interactive, single-sitting flow, and the *existing* multi-connection AWS
feature (079) is unaffected — several **completed** AWS connections coexist exactly as they do
today; only the transient, not-yet-completed draft state is singular per organization.

## R3: External id generation

**Decision**: `generateExternalId()` in a new `libs/integrations/src/aws-external-id.ts` —
`randomBytes(32).toString('base64url')` (256 bits of entropy, URL/JSON-safe with no escaping
needed inside the generated trust-policy JSON string).

**Rationale**: Matches this codebase's own established pattern for every other server-generated
secret, confirmed by direct grep across `apps/core-api/src` and `apps/edge/src`: CLI refresh tokens
(`cli-refresh-token.ts:20`, `randomBytes(32).toString('hex')`), API keys
(`api-key-crypto.ts:23`), PKCE verifiers (`oidc-client.factory.ts:48`,
`randomBytes(32).toString('base64url')`), sign-in state (`sign-in-state.store.ts:68`), Edge control-
plane device codes (`auth.ts:85`, `randomBytes(32).toString('base64url')`) — all 32 bytes, all
`node:crypto`, no new dependency. `base64url` (not `hex`) is chosen to match the PKCE-verifier /
device-code precedent exactly, since — like those two — this value is meant to be displayed and
copy-pasted by a human into a JSON field, where `base64url`'s shorter representation for the same
entropy is a minor but real usability win over `hex`.

**Alternatives considered**: The CLI's own `randomBytes(24).toString('base64url')` (192 bits,
`specs/081-cli-connect-aws` per issue #605's own text) — rejected as the template to copy exactly,
in favor of this codebase's more common 32-byte convention (used in 10+ other call sites vs. one),
though the difference is not security-material (both comfortably exceed AWS's own 8-character
`ExternalId` minimum and any realistic brute-force concern) — recorded so a reviewer does not read
the size difference as an oversight.

## R4: Trust-policy generation — reusing `AwsOnboardingInfoService`

**Decision**: A new pure function `buildTrustPolicy(principalArn: string, externalId: string):
object` in `libs/integrations/src/aws-policy-generator.ts`. The new controller route
(`GET /o/:slug/integrations/aws/role-setup/:connectionId/trust-policy`) calls the *existing*
`AwsOnboardingInfoService.info()` (`apps/core-api/src/integrations/aws-onboarding-info.service.ts`
— completely unchanged) for `principalArn`, reads the draft's `externalId` via
`AwsRoleDraftService` (R1), and calls `buildTrustPolicy` to assemble the JSON. No new identity
derivation of any kind.

**Rationale**: `AwsOnboardingInfoService` (feature 081) already does everything issue #606 asks
for: it calls `sts:GetCallerIdentity` on the platform's own ambient credentials (the EC2 instance
role in every real deployment — confirmed against `deploy/aws/modules/app_instance/iam.tf:27-35`,
`aws_iam_role.instance`, named `landfall-${var.environment}-app-instance`, a per-environment
Terraform-templated name so `dev` and a hypothetical `prod` genuinely differ with zero code
change), maps the assumed-role ARN to the specific role principal a trust policy must name
(`principalFromIdentityArn`, not the bare account id — satisfying issue #606's explicit "not merely
the account id" requirement), caches on success only, and answers `{available:false, reason}`
honestly off-AWS. Re-deriving any part of this in a new service would duplicate feature 081's
already-tested logic (`aws-onboarding-info.spec.ts`) for no benefit and risk drifting from it.

**Alternatives considered**: A single combined "onboarding bundle" endpoint that returns identity +
trust policy + permission policy together — rejected in favor of small, focused, independently
cacheable endpoints (matching issue #606's own explicit ask: "a small, focused endpoint/service...
rather than baking the JSON into a page template") — the wizard's client composes them, and each
stays independently testable and independently useful to a future non-web consumer (docs, CLI), the
same "one source of truth" reasoning issue #606 states directly.

## R5: Least-privilege permission-policy action list — source of truth

**Decision**: `buildPermissionPolicy({ logGroupArns?: string[]; addons?: AddonId[] }): object` in
`aws-policy-generator.ts`, built from `const` action-list arrays that are exported and covered by a
dedicated drift test (FR-015). `AddonId` is an open string union (`'architecture-map' |
'optional-capabilities'`, extensible — R5's "Add-on extensibility" below), **not** a boolean —
revised 2026-09-10 per senior design review S3, which found this plan's own artifacts disagreed
with each other (this file originally said "an array of named add-on blocks"; data-model.md and
contracts/aws-permission-policy.md both said a single `includeAddon?: boolean`). The array/id-set
form ships now, in all three artifacts, rather than starting boolean and widening later — epic
#627's three stories each need to add one more id, and a boolean would need to become an array at
that point anyway.

- **Base actions** (always granted, unconditionally, matching the epic issue text exactly) — the
  six operations `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`'s `dispatch()` method
  (13 `case` arms total, not 14 — corrected count, senior design review nit) labels **not**
  "Pro-gated" in that same file's `operations()` catalog: `cloudwatch:ListMetrics`,
  `cloudwatch:GetMetricData`, `cloudwatch:GetMetricStatistics`, `logs:DescribeLogGroups`,
  `logs:DescribeLogStreams`, `logs:FilterLogEvents`.
- **`architecture-map` add-on** (revised 2026-09-10, senior design review S1 — see rationale below)
  — `elasticloadbalancing:DescribeTargetHealth`, `elasticloadbalancing:DescribeLoadBalancers`,
  `elasticloadbalancing:DescribeTargetGroups`, `ecs:ListClusters`, `ecs:ListServices` (five
  actions). **Recommended, pre-checked by default in the wizard UI**, not a
  quietly-declined-and-broken default: the now-merged `20260825-architecture-auto-mapping` daily
  background pass (`apps/core-api/src/architecture/aws-inference.service.ts`) calls
  `listEcsClusters`, `listEcsServices`, `listLoadBalancers`, and `listTargetGroups`
  **unconditionally** for every AWS connection (confirmed live at lines 184, 202, 250, 265 — no
  feature flag, no per-connection opt-out check) to build the architecture map's ECS/ELB inventory
  and its one v1 inferred relationship (target group → service, by name match).
  `elasticloadbalancing:DescribeTargetHealth` is grouped into this same tier rather than the
  genuinely-optional one because it is the natural pairing read for a target group this same pass
  already discovers (feeding the same Architecture Element's health) and epic #627/the SLO dto
  scaffold (`libs/contracts/src/dto/slo.ts:30`) already anticipate calling it for that purpose —
  keeping it out of the "declining this silently breaks a shipped feature" tier would be the wrong
  direction to be wrong in.
- **`optional-capabilities` add-on** — `ecs:DescribeServices`, `cloudtrail:LookupEvents` (two
  actions). These are genuinely optional today: neither is called by any unconditional, default-on
  code path (verified: no non-test call site invokes either operation outside the plugin's own
  `dispatch()` switch) — they are reachable only when the investigator agent chooses to call them
  during a live investigation. Labeled in the wizard as "extended detail (service deployment status,
  CloudTrail change correlation) the investigator can use opportunistically."

**Rationale (S1 — real product meaning, not a LocalStack-support label)**: the plan's first draft
derived the base/add-on split from whether an operation's `description` string contained the
substring `"(Pro-gated on LocalStack)"` — a LocalStack Community-tier support label, not a
statement about whether Landfall's own shipped features need the permission. That label happened to
group `describeTargetHealth`/`listLoadBalancers`/`listTargetGroups`/`listEcsClusters`/
`listEcsServices` together with the two genuinely-optional actions into one "additional
capabilities" checkbox — so an administrator who declined that checkbox (a reasonable, security-
conscious default for something labeled "additional") would get a role that authenticates fine but
silently produces a broken/empty architecture map for ECS and ELB, with no warning anywhere that
this was the cause. Splitting the one add-on into two, correctly-labeled blocks — one describing the
actual Landfall capability it powers and pre-checked because that capability already ships and runs
unconditionally, one describing genuinely optional extras and left unchecked — fixes the mismatch
between what the checkbox said and what declining it actually broke.

**Rationale (drift test, FR-015, revised 2026-09-10 per senior design review S2)**: the plan's first
draft partitioned the live catalog by the same `"(Pro-gated on LocalStack)"` substring the S1
rationale above found to be the wrong signal, and named `CloudWatchPlugin` by class in the
test — both are correct only as long as this stays the ONE AWS-`integrationId` plugin, an assumption
epic #627 (GuardDuty/Security Hub/WAF) broke on exactly this schedule: it merged to `dev` (as three
separate plugin files, `guardduty`/`securityhub`/`wafv2`, sharing the `'aws'` `integrationId` rather
than new `CloudWatchPlugin` operations) while this feature's own branch was still open, and the
guard below caught it the moment this branch was rebased onto the new `dev` — see spec.md's
Clarifications correction. Fixed two ways:
1. `OperationDescriptor` (`libs/signals/src/model/raw.ts`) gains two new **optional** fields:
   `iamActions?: string[]` (the exact IAM action string(s) this operation requires — declared by the
   plugin next to the vendor knowledge it already owns, replacing the description-substring proxy)
   and `permissionTier?: 'core' | 'architecture-map' | 'optional'` (defaults to `'core'` when
   absent — meaningless for a non-AWS plugin, which simply never sets it). `CloudWatchPlugin
   .operations()` sets both on each of its 13 entries, matching the three-way split above exactly.
2. The drift test lives in **`apps/core-api`** (a new
   `apps/core-api/src/integrations/aws-permission-policy-drift.spec.ts`), not `libs/integrations` —
   `libs/integrations` cannot depend on `@landfall/signals` to read the live catalog at all: `libs/
   signals` already depends on `@landfall/integrations` (confirmed: `libs/signals/src/proxy/
   proxy.ts` and `libs/signals/src/plugins/github/github.plugin.ts` both import from it), so the
   reverse import would be an Nx dependency cycle. `apps/core-api` already depends on both, so it is
   the correct home. The test (a) asserts `defaultSourceFactories().filter(f => f.integrationId ===
   'aws').map(f => f.sourceId)` equals the current, explicitly-named set — `['cloudwatch',
   'guardduty', 'securityhub', 'wafv2']` as of epic #627 landing (see spec.md's Clarifications
   correction above) — a loud, cheap guard that fails the moment a FIFTH AWS-`integrationId` factory
   is registered without this test being updated, forcing a human to make an explicit decision
   (extend the guard, and decide whether the new plugin's actions belong in this generator) rather
   than silently leaving the test blind to a new plugin's permissions — then (b) reads
   `CloudWatchPlugin.operations()`, groups every entry's `iamActions` by `permissionTier`, and
   asserts the resulting three sets equal `aws-policy-generator.ts`'s exported `BASE_ACTIONS` /
   `ARCHITECTURE_MAP_ACTIONS` / `OPTIONAL_ACTIONS` constants exactly. A new operation added to the
   plugin without a matching `iamActions`/`permissionTier` pair, or a generator constant not updated
   to match, fails this test immediately — FR-015's requirement, now re-derived from data the plugin
   itself declares rather than a description string chosen for an unrelated (LocalStack-support)
   reason.

**Alternatives considered**: Hand-maintaining the action list as a second, independent literal in
the generator with only a code comment linking it to the plugin — rejected: this is exactly the
mechanism that let the epic issue's own list go stale relative to `20260825-architecture-auto-
mapping`'s additions; a comment does not fail a test. Deriving the action list *dynamically at
runtime* by introspecting `cloudwatch.plugin.ts`'s AST or its SDK client calls — rejected as
needless runtime complexity; a compile-time-adjacent unit test that fails CI on drift achieves the
same guarantee with none of the runtime cost or fragility.

**Log-group scoping (FR-011/FR-012, revised 2026-09-10 per senior design review S4)**: the plan's
first draft put all three `logs:*` actions in one statement scoped to `logGroupArns` (or `"*"` when
none supplied). This is wrong on two counts AWS itself enforces: `logs:DescribeLogGroups` is an
account-wide **list** operation that cannot be scoped to a specific log group ARN at all (a
"correctly scoped" role generated the original way would fail a `DescribeLogGroups` call even with
log groups named), and the example ARN shown had no `:*` suffix, but CloudWatch Logs
resource-level permissions for `logs:FilterLogEvents`/`logs:DescribeLogStreams` require that suffix
to actually match a log group's streams. Fixed by splitting into two statements and normalizing
supplied ARNs:
- `LandfallCloudWatchLogsDiscovery` — `logs:DescribeLogGroups` only, `Resource: "*"`
  **unconditionally** (never scoped, regardless of `logGroupArns` — this is the AWS-imposed
  limitation FR-013's sibling explanation covers for the logs side, exactly as it already does for
  the metrics side).
- `LandfallCloudWatchLogsRead` — `logs:DescribeLogStreams` + `logs:FilterLogEvents`, `Resource` set
  to each supplied ARN normalized to end in `:*` (appending it when absent; left alone when already
  present) when `logGroupArns` is supplied, or `"*"` when it is not.

The `cloudwatch:*` actions' `Resource` stays `"*"` unconditionally regardless of either fix (FR-013
— a real AWS constraint on those specific actions, not a scoping choice this generator makes). The
generator returns an accompanying `notes` array of human-readable strings (surfaced by the wizard as
the "why is this account-wide" copy FR-012/FR-013 require), now including one for
`DescribeLogGroups`'s unconditional account-wide scope alongside the existing metrics note and the
"no log group named" fallback note.

**Add-on extensibility (FR-016)**: each add-on is one named, independently toggleable statement
block (`{ sid, actions, resource: '*' }`) appended to the `Statement` array only when its id is
present in the `addons` array, never merged into the base statement. Epic #627's three future
stories each add one more `AddonId` + `AddonBlock` constant without touching `buildPermissionPolicy`
's internals — this is now true by construction, since S3's revision above already made the request
shape a set of ids rather than a single boolean.

## R6: The wizard's final step — a dedicated completion route, never the shared `configure()` body

**Decision (revised 2026-09-10, senior design review S5/S6)**: the wizard's final step calls a new,
dedicated route, **`POST /o/:slug/integrations/aws/role-setup/complete`**, not the existing
`addConnection`/`configure()` routes directly. Its body is `{ roleArn, externalId, region,
logGroupArns?, addons?, label? }`. The route:
1. Loads the tenant's current draft (`AwsRoleDraftService.get(tenantId)`); 404 if none exists.
2. Compares `body.externalId` against the draft's actual `externalId` — **on any mismatch, returns
   409 with a plain "this draft was regenerated since you loaded this page — reload and try again"
   message**, and does not attempt `AssumeRole` at all (senior design review S6, detailed below).
3. On a match, composes the real config (`{ authMode: 'role', roleArn: body.roleArn, region:
   body.region, externalId: draft.externalId, ...(logGroupArns/addons folded into any wizard-side
   non-secret bookkeeping, not into the AWS config itself) }`) and a `connectionId` — the reserved
   `DEFAULT_CONNECTION_ID` for an organization's first AWS connection, or
   `slugifyConnectionId(body.label)` for an additional one (the exact same rule
   `addConnection`/`integrations.controller.ts` already applies, reused here rather than
   reimplemented) — then calls the **existing, untouched** `configureForTenant()` path (the same
   private method both `configure()` and `addConnection()` already call) with that config and
   connection id. `configureForTenant()` independently rejects the reserved draft id per R1b, so
   this route inherits that guard for free rather than needing its own copy of it.
4. On success, calls `AwsRoleDraftService.start(tenantId)` to **overwrite** the draft with a fresh,
   unseen external id (R1's M1 fix) — never `store.remove()`.
5. On a `configureForTenant()` failure (verification against AWS failed), the draft is left
   untouched exactly as data-model.md's `DRAFT --submit ... verification FAILS--> DRAFT` transition
   already specifies, so the administrator can retry without losing their already-shown external id
   or trust policy.

**Rationale (S5 — why a dedicated route instead of injecting into the shared path)**: the plan's
first draft had the external id injected "in front of" `configureForTenant()` — the path every
other provider's `configure()`/`addConnection()` call also goes through — with plan.md's own file
map claiming existing controller routes stay unchanged. Those two statements are in tension: either
the shared path gains AWS-role-draft-specific injection logic (making it no longer genuinely
untouched), or the injection happens somewhere the plan never named. A dedicated completion route
resolves this cleanly: the shared `configureForTenant()` path is untouched in the way plan.md always
claimed, and the wizard-specific composition (which draft, which external id, which connection id)
lives entirely in the wizard's own route, not spread across a query-param/header convention added to
a shared endpoint.

**Rationale (S6 — a two-tab/mid-flow-refresh race, and what would happen without this check)**:
without step 2, two browser tabs (or a page refresh mid-wizard that silently re-triggers a mount-time
`POST /role-setup`) could each hold a *different* external id in local component state — tab A loaded
first and shows external id X; something re-runs `start()` before tab A submits, producing a NEW
draft with external id Y; tab A's user, unaware, pastes X into their AWS trust policy, then submits
tab A's form. Without the check, the completion route would silently use the CURRENT draft's external
id (Y) to build the config, `AssumeRole` would fail with AWS's own opaque "not authorized to perform
sts:AssumeRole" (because the role trusts X, not Y), and nothing about that message would tell the
administrator their browser tab was simply stale. The `externalId` round-trip check catches this
class of mismatch structurally and returns an actionable 409 instead. The companion fix (a task,
not a research decision) is on the client: `AwsRoleWizard` must `GET /role-setup` on mount and only
call `POST /role-setup` when that GET 404s or the administrator explicitly clicks "start over" — never
call `POST` unconditionally on every mount, which is what would otherwise manufacture this race on
an ordinary page refresh.

## R7: Resource-access diagnostic — reuses the existing signals path, never a hand-rolled SDK client

**Decision (revised 2026-09-10, senior design review S7)**: `AwsResourceAccessService
.check(tenantId, connectionId)` does **not** construct its own `CloudWatchClient`/
`CloudWatchLogsClient`. It:
1. Loads the connection (`store.get(tenantId, 'aws', connectionId)`); 404 (via the same
   `resolveConnection` `unknown-connection`/`not-configured` shape other connection-scoped routes
   already return) if it does not exist or is not `configured: true`.
2. Assembles `effective = { ...entry.nonSecrets, ...entry.secrets }` (the same merge
   `IntegrationsService.healthCheck()` already performs for a saved connection with no wizard-
   supplied config) and calls `AwsIntegrationAdapter.verify(effective, { tenantId })` **directly** —
   the same authenticate-only call `verify()`/`healthCheck()` already make, but invoked here WITHOUT
   going through `IntegrationsService.healthCheck()`'s `recordHealth`/`notifyStaleIntegration` side
   effects (FR-025 — an on-demand diagnostic must not write `lastHealthStatus`/`lastHealthCheckAt`
   or email admins on a schedule that only exists for the background health-check cadence). If this
   fails, returns 409 (contracts/aws-resource-access-diagnostic.md's existing shape) — the connection
   does not currently authenticate at all, so the two probes below never run, and the response never
   claims both capabilities are "blocked" (spec Edge Cases' explicit requirement).
3. Only once step 2 succeeds, builds a `TenantContext` (`{ tenantId, actorId:
   'system:aws-resource-access-diagnostic', connectionId }`) and calls the **existing**
   `TenantPluginRegistry.invoke('cloudwatch', 'listMetrics', {}, ctx)` and `TenantPluginRegistry
   .invoke('cloudwatch', 'describeLogGroups', { limit: 1 }, ctx)` — the exact same entry point
   `apps/core-api/src/signals/signals.service.ts` and every other production read path already uses.
   `TenantPluginRegistry.invoke()` resolves credentials through `TenantCredentialResolver` →
   `CloudWatchSourceFactory.buildFrom()`, which already handles the LocalStack `endpoint` override,
   member-account credential chaining, and a 60s credential cache — none of which a hand-rolled
   client in a new service would get without duplicating it. A capability-level failure (an IAM
   `AccessDenied` on `ListMetrics` or `DescribeLogGroups`) surfaces through `PluginRegistry.invoke()`
   's own existing `{ partial: true, error }` envelope (`registry.ts`'s documented graceful-
   degradation contract) — exactly the "report unable to run" shape this story needs, already built
   and already tested. Because step 2 already confirmed authentication succeeds, a `partial: true`
   result at this step is unambiguously a permissions-scoped denial for that one capability, not an
   authentication failure — resolving the auth-vs-permission ambiguity structurally, by ordering,
   rather than by trying to pattern-match the AWS exception type.
4. Maps each `RawResult` to `{ reachable: !partial }` (+ `error: result.error` when blocked).

**Why the first draft was wrong (S7)**: hand-constructing `CloudWatchClient`/`CloudWatchLogsClient`
directly against `@aws-sdk/client-cloudwatch`/`@aws-sdk/client-cloudwatch-logs` — as the plan's first
draft did — drops the LocalStack `endpoint` override entirely (nothing in a bespoke client
construction would know to point at LocalStack in dev/CI), directly contradicting this same plan's
own Constitution Check row 5, which claimed "reuses the exact same LocalStack-backed
`CloudWatchClient`/`CloudWatchLogsClient` construction the existing signals path already exercises
locally." Routing through `TenantPluginRegistry.invoke()` instead makes that claim actually true, and
is less code: no new AWS SDK client construction, no new credential-resolution logic, no new
LocalStack-endpoint plumbing — the diagnostic becomes two `invoke()` calls plus the pre-flight
`verify()` call.

**Alternatives considered**: Extending `HealthResult.data` (the shape `verify()` already can return
non-secret facts through) to carry the per-capability result on every health check — rejected: would
make the diagnostic run on *every* health check (including the frequent background staleness
re-checks `IntegrationsService.healthCheck` already performs, `STALE_NOTIFY_COOLDOWN_MS`), issuing
extra billed/rate-limited AWS calls an administrator never asked for, and would blur
"authenticate-only" and "capability-reachable" into one code path exactly as `verify()`'s own header
comment (`aws-adapter.ts:12-18`) warns against: "probing with, say, cloudwatch:ListMetrics would
have conflated [authentication] with a second question and refused a valid key that merely has a
narrow policy." Implemented as a wholly separate service/route instead, so there is no code path by
which calling it could change `verify()`'s existing pass/fail behavior (FR-025), and the existing
`VERIFY_BEFORE_SAVE` gate in `integrations.service.ts` stays untouched.

## R8: Web UI — where the wizard lives, mode ownership, and what to reuse

**Decision**: A new `AwsRoleWizard.tsx` and a new, small `AwsProviderDetail.tsx` wrapper, reached
from `IntegrationsPanel.tsx` via a new `id === 'aws'` branch (mirroring the *existing*
`id === 'github'`/`id === 'buzz'` branches at that file's provider-detail dispatch, which today
render `GitHubConnection`/`BuzzConnection` respectively). `AwsProviderDetail` is the piece answering
senior design review S11's specific questions, which the plan's first draft left unspecified:

- **Who owns auth-mode selection**: `AwsProviderDetail`, not the generic `ProviderDetail` (which
  stays completely untouched — FR-020). `ProviderDetail.tsx` renders every `configSchema` field
  unconditionally with no `authMode`-aware show/hide (confirmed: no `useEffect`/derived state reads
  `values.authMode` anywhere in that file, and its own adapter-side comment,
  `aws-adapter.ts:93-99`, already states the schema cannot express conditional requirements at all)
  — so a bespoke wrapper is the only way to build a real step sequence, not a stylistic choice.
- **An already-configured connection**: `AwsProviderDetail` reads the selected provider's own
  `nonSecrets.authMode` (already present on the `Provider`/`ConnectionView` shape `listProviders()`
  returns). `authMode !== 'role'` (absent, or `'keys'`) renders the unmodified `<ProviderDetail>`
  exactly as every other provider does today. `authMode === 'role'` renders `<AwsRoleWizard
  mode="connected">`, which shows the connection's status plus the Story 5
  `<AwsResourceAccessStatus>` check — not the wizard's setup steps again.
- **An unconfigured AWS provider** (no connection yet): `AwsProviderDetail` owns a small local
  `useState<'keys' | 'role' | null>` mode choice (two buttons — "Static access keys" / "IAM role
  (recommended)") — never added to `ProviderDetail`'s own props or state, keeping that component
  generic. Selecting "keys" renders `<ProviderDetail>` unchanged; selecting "role" renders
  `<AwsRoleWizard mode="setup">`.
- **The wizard's own mount behavior** (R6/S6): `AwsRoleWizard` calls `GET /role-setup` on mount and
  renders whatever draft comes back; it calls `POST /role-setup` only when that GET 404s, or when the
  administrator explicitly clicks a "start over" control — never unconditionally on mount, which
  would manufacture the two-tab race R6 describes.
- **The first multi-connection creation UI in this app** (S11's other flag): every existing
  multi-connection AWS write goes through `ProviderDetail`'s generic form calling `addConnection()`
  with a label typed into a plain text field — `AwsRoleWizard` is the first UI to create a *labeled,
  non-default* connection through a bespoke, non-schema-driven component. Its final step shows a
  connection-label field, gated on `provider.connectionCount > 0` (already returned by
  `listProviders()`): a first AWS connection needs no label and completes against
  `DEFAULT_CONNECTION_ID` (R6 step 3); an organization adding a second/Nth AWS account is prompted
  for a label the same way `ProviderDetail`'s "Add connection" flow already prompts for one.

`AwsRoleWizard` itself follows `DemoWizard.tsx`'s existing ad hoc pattern (fixed, ordered steps, each
gated by its own completion boolean, no generic stepper abstraction) since research confirmed no
generic multi-step/stepper component exists anywhere in `apps/web/src` or `libs/warroom-ui` to build
on instead. The copy buttons reuse `BuzzConnectionView.tsx`'s existing `CopyField` component,
promoted from a private, unexported local function to an exported one in a new shared file
(`apps/web/src/features/integrations/CopyField.tsx`), imported by both `BuzzConnectionView.tsx`
(updated to import rather than define it) and the new wizard — one implementation, not a third
copy-paste. The region field is pre-filled from `AwsOnboardingInfoService.info().suggestedRegion`
when available (already computed by that service, previously unused by any caller — a small,
free usability win noted by the senior design review).

**Alternatives considered**: Extending `ConfigField`'s type (`libs/integrations/src/types.ts`) with
a generic `visibleWhen` condition so `ProviderDetail.tsx` itself could show/hide fields — rejected
as a larger, cross-cutting change to the shared wizard-schema contract every other provider also
uses, for a UI need (multi-step JSON-heavy guidance, not merely conditional field visibility) that
schema extension would not fully solve anyway — the wizard needs to *display generated JSON with a
copy button and a role-creation instructional step*, none of which `ConfigField` could express even
with conditional visibility added.

## R9: AWS CLI syntax shown in the wizard's command-line step

**Decision** (also recorded in spec.md's Clarifications): `aws iam create-role
--role-name <name> --assume-role-policy-document file://trust-policy.json`, then
`aws iam create-policy --policy-name <name> --policy-document file://permission-policy.json`
followed by `aws iam attach-role-policy --role-name <name> --policy-arn <arn from previous
command's output>` — a customer-managed, reusable policy attached to the role, not an inline
`put-role-policy`.

**Rationale**: Verified against `docs.aws.amazon.com/cli/latest/reference/iam/{create-role,
create-policy,attach-role-policy,put-role-policy}.html` and
`docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_managed-vs-inline.html`, which states
AWS's own recommendation plainly: "In most cases, we recommend that you use managed policies
instead of inline policies... The most secure way to grant least privilege is to write a customer
managed policy." A role a third party (Landfall) assumes is exactly the case that guidance is
written for — a versioned, independently auditable, revisable policy object, not a policy body
welded to the role itself.

**Alternatives considered**: `aws iam put-role-policy` (inline) — rejected per AWS's own
documented preference above. A CloudFormation "quick-create stack" console link — explicitly ruled
out by the epic itself ("a reasonable future enhancement, but out of scope here") and independently
precluded by R5's decision that this feature's policy is generated fresh JSON, not a static
publishable template a quick-create link could point at.

## R10: Migration numbering (reserved, not used)

**Decision**: No new Prisma migration is created by this feature (R1). If a future revision of this
plan discovers a genuine need for one, the next available number is `0060` (highest existing:
`0059_architecture_map`, confirmed via `libs/persistence/prisma/migrations/` listing) —
recorded here so a later author does not have to re-derive it, not because this plan uses it.

## R11: Integration DoD item 4 (architecture-page update) — PLANNED, not N/A (senior design review S9)

**Finding**: plan.md's first draft marked Integration DoD item 4 ("shared Integrations Architecture
page updated") N/A, reasoning that "no new integration or architectural shape is introduced." That
reasoning proves too much: `apps/docs/src/pages/architecture/Integrations.tsx` (confirmed at
lines 406-414 and that file's provider table) is exactly where this platform documents "AWS:
per-tenant IAM role (no keys)" as AWS's credential model today — and this feature materially changes
that model, from "customer chooses between broad `ReadOnlyAccess` or their own hand-written policy"
to "Landfall generates a least-privilege policy scoped to its own real CloudWatch usage, offered
alongside two labeled add-on tiers." That is a real change to what the architecture page currently
asserts about AWS credentials, not a new integration or a new architectural pattern — but the DoD's
own item 4 is about keeping that one page accurate, not about novelty.

**Fix**: plan.md's Integration DoD table changes item 4 from N/A to PLANNED, with a `tasks.md` task
to update that page's AWS row/section to describe the least-privilege policy (base + two labeled
add-on tiers, R5) and the generated-trust-policy flow, rather than leaving the page's current,
now-superseded description standing. Items 2/3 stay N/A exactly as the first draft reasoned (no new
signal/operation, no new `TriggerSource` — verified unchanged).

## R12: Three definitions of "Landfall's AWS role" — a known, recorded limitation (senior design review S10)

**Finding**: after this feature ships, three different things all call themselves "the AWS role
Landfall uses," with nothing keeping them in sync: (1) the published CloudFormation/Terraform module
in `landfalls-ai/landfall-aws-onboarding` (via `specs/079-integration-aware-aws/module-src/`),
which attaches the broad AWS-managed `ReadOnlyAccess` policy; (2) Landfall's own dogfood telemetry
role, used for this platform's own AWS account; (3) this feature's wizard-generated least-privilege
JSON policy. This was previously implicit in spec.md's Clarifications (the CLI-vs-web divergence is
mentioned once, in a footnote-shaped clarification answer) rather than stated as a first-class
Assumption/Out-of-Scope item where a reader scanning those two sections would actually find it.

**Fix**: spec.md's Assumptions section gains an explicit item stating this three-way divergence
plainly, and noting the direction of the risk: drift is one-directional and safe from (1) to (3) —
`ReadOnlyAccess` is a strict superset, so a CLI-created role (1) never breaks when a plugin adds a
new operation — but drift is NOT safe the other direction: this feature's own least-privilege role
(3) COULD start failing when a plugin adds an operation the generated policy does not yet grant,
which is exactly why R5's drift test (FR-015) matters as a hard CI gate rather than a nice-to-have.

## R13: The marketplace-install gate, and the draft (nit, not a MUST/SHOULD — recorded for completeness)

**Finding**: `AwsRoleDraftService.start()` does not check `SourceInstallService.isInstalled()` the
way `configureForTenant()` does (`integrations.service.ts:396-398`) before writing a draft. An
organization that uninstalled AWS from the marketplace could still start (or resume) a role-setup
wizard it would then fail to finish, since the eventual completion route (R6) calls
`configureForTenant()`, which DOES enforce that gate and would refuse the final save with "AWS is
not installed for this organization."

**Fix (low priority, included for completeness rather than deferred silently)**: `AwsRoleDraftService
.start()` gains the same one-line `isInstalled` guard, refusing to start (or resume) a draft for an
uninstalled provider with the same message `configureForTenant()` already uses, so the wizard fails
fast at step 1 rather than after an administrator has already gone and created a role in AWS.
