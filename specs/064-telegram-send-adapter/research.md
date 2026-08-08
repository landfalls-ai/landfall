# Research: Telegram Comms Adapter — Promote Verify-Only to a Real Send Path

## R1: Telegram send transport and payload

**Decision**: `TelegramIntegrationAdapter.sendMessage()` calls the Telegram Bot API's
`sendMessage` operation (`POST https://api.telegram.org/bot<token>/sendMessage`) with a JSON body
`{ chat_id: <chatId>, text: <renderedText> }` — no `parse_mode` field.

**Rationale**: Matches the transport `verify()` already uses (`fetch` against
`api.telegram.org/bot<token>/...`, `telegram-adapter.ts:21`), so the only new behavior is the
endpoint and payload. Telegram's Bot API responds `{ ok: boolean, result?: {...}, description?:
string }` for every call (already parsed this way by `verify()` at `telegram-adapter.ts:23-26`),
so `sendMessage()`'s response handling follows the identical shape.

**Alternatives considered**: A Telegram SDK/client library — rejected per Constitution Principle I
or plain "don't add a dependency for one HTTP call" precedent already set by `verify()` and by
Slack/Teams's own adapters (neither uses an SDK either).

## R2: Channel routing convention

**Decision**: A Telegram-targeted outbound message uses the literal channel value `'telegram'` —
identical pattern to sibling story #219's Teams sentinel (`specs/063-teams-send-adapter/research.md`
R2). `TelegramCommsAdapter.supports(channel)` returns true only for `channel === 'telegram'`.

**Rationale**: Same reasoning as Teams: a tenant has one configured default chat id (R.4 below),
so there is exactly one Telegram destination to route to — no per-channel/per-user addressing is
needed the way Slack's channel-ref scheme requires. Reusing the identical convention across the
two sibling features (bare provider-name sentinel) keeps `CommsService`'s routing logic
predictable and grep-able.

**Alternatives considered**: None beyond what #219's R2 already rejected (a `telegram:<label>`
prefix) — same conclusion applies for the same reason (no multi-destination need today).

## R3: Untrusted-text handling — no dedicated escaper needed

**Decision**: Do **not** introduce a Telegram-specific `escapeUntrustedTelegram()` analogous to
sibling story #219's `escapeUntrustedTeams()`. Instead: (a) never pass a `parse_mode` parameter to
`sendMessage` (R1), which makes Telegram render the entire `text` field as inert plain text by
platform default; (b) still strip control characters and cap length before sending, reusing
`libs/oncall/src/paging.ts#escapeUntrusted`'s control-character-stripping/length-capping behavior
(its entity-escaping half — `&`/`<`/`>` — is harmless-but-unnecessary here since it targets HTML/
Slack-mrkdwn escaping, not Telegram's plain-text field, and applying it does not break anything).

**Rationale**: This is a genuine, load-bearing difference from both Slack (always-on mrkdwn) and
Teams (markdown-by-default connector `text` field): the Telegram Bot API's `sendMessage` treats
`text` as **completely literal** unless the caller explicitly opts into `parse_mode: 'Markdown'`,
`'MarkdownV2'`, or `'HTML'`. Since this feature's send path never sets that parameter, there is no
formatting engine active to inject into — `*`, `_`, `` ` ``, `[...]`, `<...>` all render as the
literal characters they are. Building a bespoke escaper for a formatting mode the code never
activates would be speculative complexity with no requirement driving it (YAGNI), and — worse —
could give a false impression that Telegram delivery is "escaped" in the same sense Teams delivery
is, when the real guarantee here is structural (no parse mode exists to exploit), not textual
(no characters are being neutralized against an active parser).

**Alternatives considered**:
- **Escaping for `MarkdownV2` defensively, in case `parse_mode` is added later** — rejected: this
  would add real complexity (MarkdownV2's escape rules are unusually strict — every one of
  `_*[]()~\`>#+-=|{}.!` must be backslash-escaped) to guard against a change that has not been made
  and is not requested by this spec. FR-007 instead requires that *if* `parse_mode` is ever added,
  it must come with an accompanying escaping strategy — a structural test (T0xx in tasks.md)
  enforces this as a tripwire rather than pre-building unused escaping logic today.
- **HTML-encoding as a defense-in-depth measure anyway** — rejected for the same YAGNI reason, and
  because it would visibly corrupt the displayed message (a literal `&amp;` shown to the user)
  for zero actual safety benefit when no `parse_mode` is set.

## R4: Real-egress gating mechanism, and the missing-chat-id case

**Decision**: Reuse `IntegrationsService.isRealEgress(slug)` unchanged (research.md R4 of sibling
story #219 already made this call for Teams; same reasoning applies here — see that document for
the full rationale). New for this feature: registration additionally requires
`hasTelegramFullyConfigured(slug)`, defined as "a Telegram connection resolves via
`configWithSecrets` AND its resolved config has a non-empty `chatId`." When a bot token is
configured but `chatId` is empty/absent, `hasTelegramFullyConfigured` returns `false` — the tenant
falls through to `SimulationCommsAdapter` exactly as an unconfigured tenant would, BUT
`TelegramCommsAdapter.send()` (never invoked in this state, since the adapter isn't registered)
is not where FR-004's distinguishable outcome lives — instead, `CommsService.draft()`/`send()`'s
existing "no adapter matched this channel" path already produces a `not-configured`-shaped
rejection (`canSend()`'s `no-adapter` reason, `libs/comms/src/messages.ts`) distinct from a
generic simulated success. This satisfies FR-004 by reusing an existing, already-distinguishable
outcome rather than inventing a new one.

**Rationale**: Verified against `libs/comms/src/messages.ts`'s `canSend()` (feature 009): a
message whose channel matches no registered adapter (real or simulation) already returns
`{ ok: false, reason: 'no-adapter' }` rather than a fabricated "simulated success." Since
`SimulationCommsAdapter.supports()` returns `true` for every channel (`simulation-adapter.ts:12`),
a Telegram-targeted message with `chatId` missing does NOT hit `no-adapter` in practice — it falls
through to simulation, same as full-not-configured. Re-verified against spec.md FR-004's actual
requirement ("distinguishable... not silently discarding the message without any recorded
outcome"): a simulated send **is** a recorded outcome (an event with `simulated: true`), so the
"not silently discarding" half of FR-004 already holds structurally. The "distinguishable" half
(SC-003 — a human must be able to tell "bot token only" apart from "nothing configured at all")
is satisfied **without any new code**: `IntegrationsService.listProviders()` (`integrations.
service.ts:158-182`) already returns each configured connection's full `nonSecrets` map generically
for every provider, and `chatId` is stored as a non-secret text field on the Telegram config
schema (`telegram-adapter.ts:12`) — so a bot-token-only connection already shows up there with
`nonSecrets: {}` (no `chatId` key) versus a fully-configured one showing `nonSecrets: {chatId:
'...'}`. Verified directly against the running `configure()`/`listProviders()` code path: no
provider-specific special-casing exists there today, so this distinction is already generically
available and requires zero new surface — only a UI/admin-facing read of an existing field.

**Alternatives considered**:
- **A new `not-configured` `MessageStatus`** — rejected: `MessageStatus` (`'drafted' | 'approved' |
  'sent' | 'failed'`) is a feature-009 primitive shared by every provider; adding a value for one
  provider's one edge case is disproportionate.
- **Extending the hardcoded `getEgressStatus()` response with a new `telegramChatIdConfigured`
  field** — rejected: `getEgressStatus()` (`integrations.service.ts:419-427`) is the exact
  hardcoded-per-provider pattern sibling story #303 ("Report the egress posture of every
  registered provider, not two hardcoded ones") exists to replace; adding a third hardcoded field
  here would be building more of what #303 is about to generalize away, and the generic
  `listProviders()` surface already covers the actual requirement without it.

## R5: `TelegramIntegrationAdapter.sendMessage()` shape

**Decision**: `sendMessage(config: IntegrationConfigValues, args: { text: string }, ctx:
VerifyContext): Promise<{ ok: boolean; error?: string }>` — structurally identical to sibling story
#219's `TeamsIntegrationAdapter.sendMessage()` signature (no `channelRef`/`updateRef`, since the
destination is the tenant's single configured `chatId`, read from `config` inside the method, not
passed as an arg).

**Rationale**: Consistency with the just-established Teams precedent; `chat_id` comes from
`config.chatId` (already a field on the existing config schema — `telegram-adapter.ts:12`), not
from the `args` the caller supplies, since — like Teams's webhook URL — it is a per-tenant
destination fixed at configuration time, not a per-message routing decision.

**Alternatives considered**: None substantive.
