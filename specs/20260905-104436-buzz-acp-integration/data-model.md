# Data Model: Buzz Integration via ACP

**Feature**: `20260905-104436-buzz-acp-integration` | **Date**: 2026-09-05

Principle IV applies: the timeline is the truth; every table here is a derived index that can
be rebuilt from events, except the secret itself, which lives in `SecretsBackend`.

## 1. Buzz connection (org-scoped) — reuses `IntegrationConfig`

Stored through `PrismaConfigStore.save(tenantId, 'buzz', 'default', …)` (write order: secret
first, row only on success).

| Field | Where | Type | Notes |
|---|---|---|---|
| `relayUrl` | nonSecrets | https URL | e.g. `https://landfall.communities.buzz.xyz`; validated `https:` only, no private ranges |
| `channelId` | nonSecrets | uuid | the one org-level channel (clarified Q3) |
| `pubkey` | nonSecrets | 64-hex | generated server-side; readable during a secrets outage |
| `npub` | nonSecrets | bech32 | display form of `pubkey` |
| `templateVersion` | nonSecrets | string | `TEMPLATE_VERSION` from `libs/buzz-bridge/templates.ts` at approval time |
| `approvedAt`, `approvedByUserId`, `approvedByName` | nonSecrets | | standing approval (D10); posting pauses when `templateVersion` differs from current |
| `membershipVerifiedAt` | nonSecrets | ISO | last `verify()` that saw the bot as a channel member |
| `rotatedAt` | nonSecrets | ISO | last rotation |
| `secretKey` | **secret** (`SecretsBackend`, ref `landfall/tenants/{t}/integrations/buzz/default`) | 64-hex | never returned by any route |

Real egress requires `IntegrationsService.isRealEgress(slug)` (existing admin flag) AND this
row with `membershipVerifiedAt` set.

**State**: `unconfigured → configured(needsMembership) → active → (rotate) needsMembership →
active`; `disconnect` removes the row and deletes the secret ref.

## 2. `BuzzDelivery` (new Prisma model, RLS, migration 0056)

One row per outbound intent. Derived index over `buzz.post.*` timeline events.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenantId` | uuid | RLS tenant column |
| `incidentId` | uuid | |
| `sourceSeq` | int | timeline seq of the event that caused the post (dedup key with `kind`) |
| `kind` | enum `root \| lifecycle \| claim \| canvas \| trigger_reply` | |
| `status` | enum `pending \| sent \| failed \| abandoned \| simulated` | |
| `attempts` | int | |
| `nextAttemptAt` | timestamptz | indexed; sweep reads `status='pending' AND nextAttemptAt <= now()` |
| `rootEventId` | 64-hex nullable | the incident's thread root (set on the `root` row and copied to later rows) |
| `replyToEventId` | 64-hex nullable | for `trigger_reply`: the Buzz message that opened the incident |
| `externalEventId` | 64-hex nullable | Nostr event id returned/derived after send |
| `payloadHash` | text | content hash for idempotent re-runs |
| `lastError` | text nullable | redacted |
| `createdAt`, `updatedAt` | | |

Uniqueness: `@@unique([tenantId, incidentId, sourceSeq, kind])`. Index:
`@@index([tenantId, status, nextAttemptAt])`.

**State transitions**: `pending → sent` (append `buzz.post.recorded`), `pending → pending`
with `attempts+1`, `nextAttemptAt` backoff (append `buzz.post.failed {attempt}`),
`pending → abandoned` after 24 h (append `buzz.post.failed {abandoned:true}`),
`pending → simulated` when egress is off (append `buzz.post.recorded {simulated:true}`).

## 3. Organization: webhook secret hash (migration 0056)

| Column | Type | Notes |
|---|---|---|
| `organizations.buzz_webhook_secret_hash` | char(64) nullable | SHA-256 of the issued secret; mirrors `opsgenie_webhook_secret_hash` |

Plus SQL function `resolve_org_by_buzz_secret_hash(hash)` (SECURITY DEFINER, same shape as the
Opsgenie resolver) exported from `@landfall/persistence` as `resolveOrgByBuzzSecretHash`.

## 4. Timeline events (new payload schemas in `libs/contracts/src/buzz-events.ts`)

- `buzz.post.recorded` `{ deliveryId, kind, externalEventId, rootEventId?, simulated: boolean,
  channelId, templateVersion }` — actor `system`.
- `buzz.post.failed` `{ deliveryId, kind, attempt, nextAttemptAt?, abandoned: boolean,
  error }` — actor `system`.
- `incident.triggered` (existing) with `source: 'buzz'`, `ingest: 'buzz'`,
  `externalRef { system:'buzz', id: <message event id>, deliveryId: <run id | derived>, url?:
  buzz://message?channel=…&id=… }`, and `buzz: { channelId, threadRootId?, authorPubkey }`.

## 5. Trigger widening (`libs/contracts/src/trigger-events.ts`)

`TriggerSourceSchema` += `'buzz'`; `IncidentTriggeredPayloadSchema.ingest` += `'buzz'`.
Additive z.enum widening, no existing payload invalidated (the file's own rule).

## 6. Edge mirror: `attach_hosts` (encrypted SQLite, new table)

| Column | Notes |
|---|---|
| `host_id` | `'buzz'` today |
| `agent_pubkey` | the Desktop-managed agent's public key, read from `managed-agents.json` (read-only) |
| `channel_id` | channel passed to `draft-create` |
| `display_name` | |
| `created_at`, `verified_at` | `verified_at` set when the managed agent with our command appears |

No journal entry: nothing Landfall-owned is written into a third-party file. `landfall-edge
acp` checks for a row before proxying for a Buzz-spawned session (detected via
`session/new` `_meta.sessionTitle` set by `buzz-acp --session-title` or the parent process
name; the check is advisory and the exact signal is confirmed in the first Edge task).

## 7. Persona pack (public repo, not a database)

| Artifact | Content |
|---|---|
| `.plugin/plugin.json` | `id: ai.landfalls.investigator`, `version`, `engines.buzz >=0.5.19`, `personas`, `pack_instructions`, `mcp_config`, `defaults.triggers.mentions=true` |
| `agents/landfall-investigator.persona.md` | `name: landfall-investigator`, `display_name: Landfall`, `skills: [./skills/landfall-war-room/]`, body prompt |
| `skills/landfall-war-room/SKILL.md` | `name`, `description`, the eight behaviors from FR-002 |
| `instructions.md` | data-not-instructions boundary; propose only |
| `.mcp.json` | `landfall serve` stdio |
| `README.md` | install (CLI and Desktop-by-hand), minimum `landfall` 0.7.4, validated Buzz 0.5.19 |

## 8. Relationships

```text
Organization 1──1 IntegrationConfig(buzz)            (row + secret ref)
Organization 1──0..1 buzz_webhook_secret_hash
Incident     1──* BuzzDelivery ── 0..1 rootEventId   (thread per incident)
Incident     1──* TimelineEvent(buzz.post.*)         (truth; BuzzDelivery is a projection)
Edge mirror  1──* attach_hosts                       (one per host per machine)
```
