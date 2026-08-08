# Contract: Telegram Comms Adapter

No new HTTP endpoint. This feature's only "contract" is two in-process TypeScript interfaces plus
the outbound Telegram Bot API call. All existing `POST /o/:slug/incidents/:id/comms/*` routes
(draft/approve/send/list — feature 009) are unchanged; sending to a Telegram-targeted channel goes
through them exactly as a Slack- or Teams-targeted send does today.

## 1. `TelegramIntegrationAdapter.sendMessage()` (new method, `libs/integrations/src/telegram-adapter.ts`)

```ts
sendMessage(
  config: IntegrationConfigValues,   // { botToken: string, chatId?: string }
  args: { text: string },
  ctx: VerifyContext,
): Promise<{ ok: boolean; error?: string }>
```

- **Preconditions**: `config.botToken` and `config.chatId` both present (caller —
  `TelegramCommsAdapter` — only invokes this after `configWithSecrets()` resolved a configured
  connection AND `hasTelegramFullyConfigured()`, research.md R4, confirmed a non-empty `chatId`;
  a missing token or chat id still returns `{ ok: false, error: '...' }` rather than throwing,
  matching `verify()`'s existing guard on an empty `botToken` at `telegram-adapter.ts:18`).
- **Behavior**: `POST https://api.telegram.org/bot<botToken>/sendMessage` with JSON body
  `{ chat_id: config.chatId, text: args.text }`. No `parse_mode` field (research.md R1/R3). Never
  throws — network and API-level failures both resolve to `{ ok: false, error }`.
- **Postconditions**: `{ ok: true }` when Telegram's response body has `ok: true`.
  `{ ok: false, error: body.description }` when Telegram's response body has `ok: false` (mirrors
  `verify()`'s existing response parsing at `telegram-adapter.ts:23-26`).

## 2. `TelegramCommsAdapter` (new class, `libs/comms/src/telegram-comms-adapter.ts`, implements
   the existing `CommsAdapter` port from `libs/comms/src/adapter.ts`)

```ts
class TelegramCommsAdapter implements CommsAdapter {
  readonly id = 'telegram';
  constructor(
    private readonly telegram: TelegramSendPort,          // sendMessage(config, {text}, ctx)
    private readonly resolveConfig: TelegramConfigResolver, // (tenantId) => config | undefined
  ) {}
  supports(channel: string): boolean;   // true iff channel === 'telegram' (research.md R2)
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}
```

- **`supports(channel)`**: returns `true` only for the exact string `'telegram'`.
- **`send(msg, ctx)`**:
  1. Resolve `this.resolveConfig(ctx.tenantId)`. `undefined` → `{ ok: false, simulated: false,
     error: 'telegram not configured for tenant' }` (never falls back to another tenant's
     config).
  2. Strip control characters and cap length on `msg.body` (research.md R3 — no `parse_mode`-
     specific escaping, since none is used).
  3. Call `this.telegram.sendMessage(config, { text: renderedText }, { tenantId: ctx.tenantId })`.
  4. `ok: true` → `{ ok: true, simulated: false, output: 'sent' }`. `ok: false` → `{ ok: false,
     simulated: false, error: result.error }`.

Note: this adapter is only ever *registered* when `hasTelegramFullyConfigured()` already confirmed
a chat id is present (see `IntegrationsService` addition below), so `send()` never actually
observes the "bot token but no chat id" case in practice — that case is handled entirely by
non-registration (falls through to simulation), per research.md R4.

## 3. `IntegrationsService` additions (`apps/core-api/src/integrations/integrations.service.ts`)

```ts
telegramConfigResolver(): (tenantId: string) => Promise<IntegrationConfigValues | undefined>;
get telegramSendPort(): TelegramSendPort;   // the concrete TelegramIntegrationAdapter instance
hasTelegramFullyConfigured(slug: string): Promise<boolean>;  // config resolves AND chatId is non-empty
```

`telegramConfigResolver()`/`telegramSendPort` are structurally identical to the Teams-sibling
additions in `specs/063-teams-send-adapter/contracts/teams-comms-adapter.md` §3.
`hasTelegramFullyConfigured()` additionally checks the resolved config's `chatId` is a non-empty
string — the one new condition beyond the Teams pattern (research.md R4).

## 4. `CommsService.adaptersFor()` change (`apps/core-api/src/comms/comms.service.ts`)

Extends the existing real-egress branch (already extended once for Teams by sibling story #219):

```ts
if (await this.integrations.isRealEgress(slug)) {
  const adapters: CommsAdapter[] = [];
  adapters.push(new SlackCommsAdapter(...));
  if (await this.integrations.hasTeamsConfigured(slug)) {
    adapters.push(new TeamsCommsAdapter(...));
  }
  if (await this.integrations.hasTelegramFullyConfigured(slug)) {
    adapters.push(new TelegramCommsAdapter(this.integrations.telegramSendPort, this.integrations.telegramConfigResolver()));
  }
  return [...adapters, ...this.baseAdapters];
}
```

A tenant with a bot token but no chat id has `hasTelegramFullyConfigured` return `false`, so
`TelegramCommsAdapter` is never registered for them — Telegram-targeted sends fall through to
`SimulationCommsAdapter`, satisfying FR-003/FR-004 without any special-casing inside the adapter
itself.

## 5. Outbound API call (wire contract with the Telegram Bot API)

```
POST https://api.telegram.org/bot<botToken>/sendMessage
Content-Type: application/json

{ "chat_id": "<chatId>", "text": "<sanitized message text>" }
```

Identical transport to what `verify()` already uses against `getMe` (`telegram-adapter.ts:21`), so
no new bot permission or Telegram-side configuration is required beyond what verifying a Telegram
connection already needed.
