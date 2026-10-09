# Contract: AWS role-setup draft (Story 1 / issue #605)

All routes below sit under the existing `IntegrationsController`
(`@Controller('o/:slug/integrations')`, `SessionAuthGuard` + `PoliciesGuard` +
`RequirePermission('admin', {objectType:'organization', param:'slug'})` — unchanged, no new guard
logic).

## `POST /o/:slug/integrations/aws/role-setup`

Starts (or restarts — research.md R2) a role-mode draft for this organization's AWS provider.

**Request body**: none required (`{}`).

**Response 201**:

```jsonc
{
  "connectionId": "__pending_role_setup__",
  "externalId": "<generated value>"
}
```

**Behavior**:
- Always generates a **fresh** external id (`generateExternalId()`, research.md R3) and overwrites
  any existing draft for this tenant — calling this twice invalidates the first call's value (spec
  Story 1 AC1/AC2; research.md R2).
- Does **not** touch any existing, already-`configured:true` AWS connection.
- `connectionId` in the response is always the reserved constant — callers must not treat it as a
  real, listable connection id (it never appears in `GET .../aws/connections`).

## `GET /o/:slug/integrations/aws/role-setup`

Reads back the current draft (if any) for this organization, so a returning administrator (or a
page refresh mid-wizard) does not need to restart. The wizard client calls this **on every mount**
before ever calling `POST` (senior design review S6) — never `POST` unconditionally on mount, which
would regenerate a fresh external id out from under a tab that already displayed the previous one.

**Response 200** (draft exists):

```jsonc
{ "connectionId": "__pending_role_setup__", "externalId": "<the same value from POST>" }
```

**Response 404**: **revised 2026-09-10 (senior design review M1)** — no longer "no draft is
currently in progress." Because promotion and explicit abandonment are both now an *overwrite*
of the draft row rather than a real removal (see below), a Postgres row for this tenant's reserved
id exists from the moment the wizard is first started onward, forever, just perpetually
overwritten. **404 now means "this tenant's AWS provider has never had a role-setup draft started
at all"** — a rare, effectively one-time condition. The wizard's client behavior is unchanged either
way: 404 means "call `POST` to start fresh."

## `DELETE /o/:slug/integrations/aws/role-setup`

A "start over"/"cancel" affordance in the wizard UI.

**Revised 2026-09-10 (senior design review M1 — CRITICAL)**: this route does **NOT** call
`ConfigStore.remove()` (and never did safely — see research.md R1's "Revision: never delete the
draft's secret"). `ConfigStore.remove()` calls `SecretsBackend.delete()`, and
`AwsSecretsManagerBackend.delete()` issues a real AWS `DeleteSecretCommand` which, on every actual
deployment of this platform (CLAUDE.md: `NODE_ENV=production` is hardcoded on every AWS environment
including "dev"), schedules deletion with a recovery window instead of deleting immediately — which
**reserves the secret's fixed name for ~30 days**. Because the draft lives at one reserved,
per-tenant-fixed name, this would have made the AWS role wizard permanently unusable for any
organization that ever completed or explicitly cancelled it, for the length of that window — a
guaranteed production incident on first real customer use, not a theoretical edge case.

**Fix**: `DELETE` performs the exact same operation `POST` does — generate a fresh external id and
overwrite the existing row in place (`AwsRoleDraftService.start()`, internally) — never a real
removal. It never issues `DeleteSecretCommand` for this reserved name, under any code path in this
feature.

**Response 200**: `{ "removed": true }` — kept for backward-compatible response shape and because,
from the wizard UI's perspective, the effect is indistinguishable from a real removal: the external
id the administrator was looking at is invalidated, exactly as a true "cancel" would guarantee. What
changed is purely internal (overwrite vs. delete), not the client-visible contract of this route.
Idempotent: calling it repeatedly, or with no prior draft, always succeeds (the internal `start()`
call has no failure mode that depends on whether a row already existed).

## `POST /o/:slug/integrations/aws/role-setup/complete`

**New in this revision (senior design review S5)** — the wizard's actual final step. Previously
described (incorrectly, per that review) as reusing the existing `POST .../aws/connections` route
directly; a dedicated route keeps that shared, every-provider path (`configureForTenant()`)
genuinely untouched and makes external-id precedence unambiguous. Full request/response shape:
data-model.md §6; full design rationale (including the S6 two-tab race fix below): research.md R6.

**Request body**:

```jsonc
{
  "roleArn": "arn:aws:iam::111122223333:role/landfall-readonly",
  "externalId": "<the externalId this browser tab actually displayed>",
  "region": "us-east-1",
  "logGroupArns": ["arn:aws:logs:us-east-1:111122223333:log-group:/my-app"],
  "addons": ["architecture-map"],
  "label": "production"
}
```

**Response 201**: the same shape `configure()`/`addConnection()` already return today —
`{ integrationId: 'aws', connectionId, label, configured: true, secretKeys: [...] }`. Nothing about
what "connected" means changes (FR-018).

**Response 404**: no draft exists for this organization — same client handling as `GET` above (call
`POST /role-setup` to start one).

**Response 409** (senior design review S6): `body.externalId` does not match the tenant's *current*
draft's externalId. This happens when a second `POST /role-setup`/`DELETE /role-setup` regenerated
the draft after this browser tab loaded its own copy (two tabs, or a page that re-ran its mount
effect) — the tab's displayed external id is now stale. The response says so in plain language
("this draft was regenerated since you loaded this page — reload and try again") rather than
attempting `AssumeRole` with the wrong value and surfacing AWS's own opaque
"not authorized to perform sts:AssumeRole" denial, which would give the administrator no clue what
actually went wrong.

**Response 400**: the composed config fails `configureForTenant()`'s own validation, or AWS refuses
to authenticate it (verification failure) — the exact same failure shape/messages
`configure()`/`addConnection()` already produce, unchanged (FR-018). The draft is left untouched on
this outcome, so the administrator can correct the role and resubmit without losing their external
id or trust policy.

**Behavior**: on success, calls `AwsRoleDraftService.start(tenantId)` again to overwrite the draft
with a fresh, unseen external id (never `store.remove()` — see the `DELETE` section's M1 fix above,
which applies identically here).

## Notes for implementation (not part of the wire contract)

- Backed by `AwsRoleDraftService`, itself a thin wrapper over the *existing* injected `ConfigStore`
  (`CONFIG_STORE` token, already provided by `IntegrationsModule`) — no new DI token.
- `POST /role-setup`, `GET`, and `DELETE` here do **not** go through
  `IntegrationsService.configure()`/`validateConfig` — a draft is deliberately not required to
  satisfy `AwsIntegrationAdapter.configSchema`'s requirements (it has no `roleArn` yet), so it must
  not be routed through the path that would reject it for that reason. `POST .../complete` is the
  one route in this file that DOES go through the shared `configureForTenant()` path, by calling it
  directly rather than duplicating its validate → verify → store logic.
- `configureForTenant()` independently rejects the reserved draft connection id
  (`__pending_role_setup__`) for every provider, not only `'aws'` (research.md R1b, senior design
  review M3) — so a direct API call attempting to create a REAL connection at this id is refused
  before it ever reaches `ConfigStore.save()`, and `AwsRoleDraftService.start()` additionally
  refuses (defensively) if it ever finds a `configured: true` row already at that id.
