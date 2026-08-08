# Data Model: Teams Comms Adapter — Promote Verify-Only to a Real Send Path

No new persisted entity, no new table, no new migration, no new timeline event type. This
feature adds one new in-process adapter pair and reuses every existing storage/event shape.
Types live in `libs/comms/src/adapter.ts` (existing port) and the new `libs/comms/src/teams-render.ts`.

## Reused entities (unchanged)

- **`OutboundMessage`** (`libs/comms/src/types.ts`) — a Teams-targeted send is an ordinary
  `OutboundMessage` whose `channel` field is the literal string `'teams'` (see research.md R2).
  No field added.
- **`CommsAdapterResult`** (`libs/comms/src/types.ts`) — `TeamsCommsAdapter.send()` returns this
  same shape (`{ ok, simulated, output?, error? }`); a real Teams send always reports
  `simulated: false`, matching `SlackCommsAdapter`'s convention.
- **`comms.message.drafted` / `.approved` / `.sent` / `.failed`** (existing feature-009 event
  family) — a Teams send appends the same events Slack sends already append; no new event type
  (spec.md carries no requirement for one, matching the "zero schema change" precedent of
  feature 041/046 for provider additions).
- **`integration_configs`** (feature 041, `teams` provider row) — the Teams webhook credential is
  already stored here via the existing `IntegrationsService.configure('teams', ...)` path (the
  `teams` provider is already registered in `IntegrationRegistry` — `integrations.service.ts:119`).
  No new column, no new secret key beyond the existing `webhookUrl`.
- **`EGRESS_FLAG_ID` real-egress marker row** (feature 028) — reused unchanged as the shared
  real-egress toggle this feature also gates on (research.md R4); no new flag row.

## New types (in-process only, not persisted)

### `TeamsSendResult` (`libs/integrations/src/teams-adapter.ts`)

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | whether the webhook accepted the post (2xx) |
| `error` | string? | present only when `ok` is false — HTTP status or transport error, never thrown |

Mirrors `SlackSendResult` (`libs/comms/src/slack-comms-adapter.ts:21-27`'s companion type in
`slack-adapter.ts`) minus `messageRef` — Teams incoming webhooks return no message identifier to
reference for a later update (research.md R5), so there is nothing to carry forward.

### `TeamsCardInput` (`libs/comms/src/teams-render.ts`)

The pre-render shape `buildTeamsText()` (`libs/comms/src/teams-render.ts`, tasks.md T003) consumes to produce the final webhook
body. Not stored — constructed fresh per send from the already-composed `OutboundMessage.body`
plus, where the caller is on the paging path, the same three logical fields
`buildPagingNotification()` already assembles for Slack (`libs/oncall/src/paging.ts:52-80`):

| Field | Type | Notes | Untrusted? |
|---|---|---|---|
| `notice` | string | severity/impact/entity summary | yes → sanitized (FR-006) |
| `dashboardUrl` | string | incident dashboard link | no — system-generated URL, passed through |
| `onboardingSnippet` | string? | fixed edge-agent onboarding block (paging only) | no — fixed template text (FR-007) |

For a plain status-update (non-paging) send, only `notice`-equivalent text (the drafted message
body) is present; the shape degenerates to a single sanitized string, matching how
`SlackCommsAdapter.send()` already treats `msg.body` as one opaque string regardless of message
kind.

## State transitions

None new. A Teams send follows the identical `drafted → approved → sent|failed` state machine
every other channel already uses (`libs/comms/src/messages.ts` `reduceMessage`), unmodified.
