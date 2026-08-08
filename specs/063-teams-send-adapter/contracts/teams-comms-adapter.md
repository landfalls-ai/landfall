# Contract: Teams Comms Adapter

No new HTTP endpoint. This feature's only "contract" is two in-process TypeScript interfaces plus
the outbound webhook body Landfall posts to a tenant's Teams incoming webhook. All existing
`POST /o/:slug/incidents/:id/comms/*` routes (draft/approve/send/list — feature 009,
`apps/core-api/src/comms/comms.controller.ts`) are unchanged; sending to a Teams-targeted channel
goes through them exactly as a Slack-targeted send does today.

## 1. `TeamsIntegrationAdapter.sendMessage()` (new method, `libs/integrations/src/teams-adapter.ts`)

```ts
sendMessage(
  config: IntegrationConfigValues,   // { webhookUrl: string } — same shape verify() already reads
  args: { text: string },
  ctx: VerifyContext,
): Promise<{ ok: boolean; error?: string }>
```

- **Preconditions**: `config.webhookUrl` present (caller — `TeamsCommsAdapter` — only invokes this
  after `configWithSecrets()` resolved a configured Teams connection; a missing/empty webhookUrl
  still returns `{ ok: false, error: '...' }` rather than throwing, matching `verify()`'s existing
  guard at `teams-adapter.ts:19`).
- **Behavior**: POSTs `{ text: args.text }` as JSON to `config.webhookUrl`. Never throws — network
  and non-2xx failures both resolve to `{ ok: false, error }`.
- **Postconditions**: `{ ok: true }` on any 2xx response (webhook delivery is fire-and-forget from
  Teams' side — there is no message id to return, unlike Slack).

## 2. `TeamsCommsAdapter` (new class, `libs/comms/src/teams-comms-adapter.ts`, implements the
   existing `CommsAdapter` port from `libs/comms/src/adapter.ts`)

```ts
class TeamsCommsAdapter implements CommsAdapter {
  readonly id = 'teams';
  constructor(
    private readonly teams: TeamsSendPort,          // sendMessage(config, {text}, ctx)
    private readonly resolveConfig: TeamsConfigResolver, // (tenantId) => config | undefined
  ) {}
  supports(channel: string): boolean;   // true iff channel === 'teams' (research.md R2)
  send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult>;
}
```

- **`supports(channel)`**: returns `true` only for the exact string `'teams'`. Any other channel
  (Slack-shaped, `slack:unmatched:*`, anything else) returns `false` so `selectAdapter()` skips
  this adapter and continues down the chain — spec.md US1 Acceptance Scenario 4 / Edge Case
  "message with no Teams-shaped channel target".
- **`send(msg, ctx)`**:
  1. Resolve `this.resolveConfig(ctx.tenantId)`. `undefined` → `{ ok: false, simulated: false,
     error: 'teams not configured for tenant' }` (never falls back to another tenant's config —
     same invariant as `SlackCommsAdapter`, spec.md FR-009/FR-010).
  2. Sanitize `msg.body` (and, when present, the paging-specific untrusted fields) via
     `teams-render.ts`'s escaper before it is placed in the outbound text (FR-006/FR-007).
  3. Call `this.teams.sendMessage(config, { text: renderedText }, { tenantId: ctx.tenantId })`.
  4. `ok: true` → `{ ok: true, simulated: false, output: 'sent' }`. `ok: false` → `{ ok: false,
     simulated: false, error: result.error }` (FR-008 — recorded, never silently dropped).

## 3. `IntegrationsService` additions (`apps/core-api/src/integrations/integrations.service.ts`)

```ts
teamsConfigResolver(): (tenantId: string) => Promise<IntegrationConfigValues | undefined>;
get teamsSendPort(): TeamsSendPort;   // the concrete TeamsIntegrationAdapter instance
```

Structurally identical to the existing `slackConfigResolver()` / `slackSendPort` getters
(`integrations.service.ts:454-461`) — both route through the same `configWithSecrets()` fail-closed
funnel (FR-006/FR-009 of feature 041, unchanged).

## 4. `CommsService.adaptersFor()` change (`apps/core-api/src/comms/comms.service.ts`)

Extends the existing real-egress branch:

```ts
if (await this.integrations.isRealEgress(slug)) {
  const adapters: CommsAdapter[] = [];
  const slack = new SlackCommsAdapter(this.integrations.slackSendPort, this.integrations.slackConfigResolver());
  adapters.push(slack);
  if (await this.integrations.hasTeamsConfigured(slug)) {   // new — see below
    adapters.push(new TeamsCommsAdapter(this.integrations.teamsSendPort, this.integrations.teamsConfigResolver()));
  }
  return [...adapters, ...this.baseAdapters];
}
```

`hasTeamsConfigured(slug)` (new, small helper on `IntegrationsService`, or inlined via
`configWithSecrets` returning non-`undefined`) is what makes FR-002 concrete: `TeamsCommsAdapter`
is only ever registered when a Teams connection actually resolves for the tenant, on top of the
shared `isRealEgress` flag (research.md R4) — so a tenant with real egress on but no Teams webhook
still only gets `SlackCommsAdapter` (if configured) + simulation, exactly today's behavior for a
tenant that never configured Teams.

## 5. Outbound webhook body (wire contract with Microsoft Teams)

```json
{ "text": "<sanitized message text>" }
```

Identical shape to what `verify()` already posts (`teams-adapter.ts:22`), so no new Teams-side
configuration or connector permission is required beyond what verifying a Teams connection
already needed.
