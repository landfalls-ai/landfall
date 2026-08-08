# Data Model: Telegram Comms Adapter — Promote Verify-Only to a Real Send Path

No new persisted entity, no new table, no new migration, no new timeline event type. This
feature adds one new in-process adapter pair and reuses every existing storage/event shape,
exactly as sibling story #219 (Teams) did.

## Reused entities (unchanged)

- **`OutboundMessage`** (`libs/comms/src/types.ts`) — a Telegram-targeted send is an ordinary
  `OutboundMessage` whose `channel` field is the literal string `'telegram'` (research.md R2).
- **`CommsAdapterResult`** (`libs/comms/src/types.ts`) — `TelegramCommsAdapter.send()` returns
  this same shape; a real Telegram send always reports `simulated: false`.
- **`comms.message.drafted` / `.approved` / `.sent` / `.failed`** — unchanged event family; a
  Telegram send appends the same events Slack/Teams sends already append.
- **`integration_configs`** (feature 041, `telegram` provider row) — the bot token + chat id are
  already stored here via the existing `IntegrationsService.configure('telegram', ...)` path (the
  `telegram` provider is already registered — `integrations.service.ts:118`). `chatId` is a
  non-secret text field (`telegram-adapter.ts:12`); `botToken` is the secret field. No new column.
- **`EGRESS_FLAG_ID` real-egress marker row** (feature 028) — reused unchanged, same as Teams.

## New types (in-process only, not persisted)

### `TelegramSendResult` (`libs/integrations/src/telegram-adapter.ts`)

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | whether the Telegram API accepted the message (`ok: true` in its response body) |
| `error` | string? | present only when `ok` is false — Telegram's `description` field or a transport error, never thrown |

Mirrors `TeamsSendResult` (`specs/063-teams-send-adapter/data-model.md`) — no message identifier
is carried forward, matching Teams (Telegram's `sendMessage` does return a `message_id`, but
nothing in this feature needs it: there is no update-in-place concept here, unlike Slack's
`chat.update`).

## Configuration read shape (existing, unchanged structurally — see research.md R4)

No new type. `IntegrationsService.listProviders()`'s existing generic per-connection
`nonSecrets` map (`ConnectionView.nonSecrets`, `integrations.service.ts:90-101`) already carries
`{ chatId?: string }` for the `telegram` provider once configured — this feature relies on that
existing generic shape to satisfy FR-004/SC-003 rather than introducing a new field.

## State transitions

None new. A Telegram send follows the identical `drafted → approved → sent|failed` state machine
every other channel already uses (`libs/comms/src/messages.ts` `reduceMessage`), unmodified. A
bot-token-only tenant's Telegram-targeted send simply never reaches a registered `TelegramCommsAdapter`
(it isn't registered) and instead is served by the always-present simulation adapter, recorded as
`sent`/`simulated: true` — the same lifecycle as any other simulated send.
