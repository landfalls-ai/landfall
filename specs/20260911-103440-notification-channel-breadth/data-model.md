# Data Model: Notification Channel Breadth — Teams, Telegram, Email Send Paths

No database schema changes. No new tables, no new columns, no migration. This feature is entirely
in-process: a new channel string shape, a new adapter class, and a new template function. The
"entities" below are TypeScript shapes, not persisted rows — persistence continues to happen only
at the level it always has (comms events on the incident timeline, unchanged in shape).

## Email comms channel target (`email:<address>`)

A channel string, parallel to `slack:<handle>`, `teams:<label>`, `telegram:<chatId>`,
`buzz:<channelId>…`. Grammar:

```
email:<address>
```

- `<address>` is the literal recipient address, taken verbatim from `responder.email` (an
  already-known, already-trusted contact field — see spec.md Assumptions) or from whatever other
  caller names an `email:` channel directly (e.g. a future admin-drafted message targeting a named
  address — no new caller does this yet, but the grammar supports it).
- No further sub-structure (no `!msg=` suffix like Telegram's edit encoding): email has no
  in-place-edit primitive analogous to `editMessageText`, so `EmailCommsAdapter` never receives an
  `updateRef` it can act on — see `contracts/email-comms-adapter.md` for the exact refusal
  behavior.
- Parsed by stripping the `email:` prefix (`channelKindOf()` in `libs/comms/src/adapter.ts` already
  extracts the `email` kind generically; `EmailCommsAdapter.supports()` matches the prefix the same
  way every other chat adapter does).

## `EmailSendPort` (new type, `libs/comms/src/email-send-port.ts` or co-located in
`email-comms-adapter.ts` — final file split decided at implementation time, matching whichever of
`chat-send-port.ts`'s or `buzz-comms-adapter.ts`'s co-location style reads better once written)

```ts
export type EmailSendPort = (to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>;
```

- `to`: the parsed address from the channel string.
- `email`: a fully-rendered `RenderedEmail` (subject/text/html), built by `EmailCommsAdapter` from
  the envelope's plain-text `body` (and, when present, `actions`) via the new
  `libs/email-templates` template (see `contracts/email-paging-template.md`).
- Return shape mirrors `ChatSendPort.sendMessage`'s `{ ok, error }` half deliberately (no
  `messageRef` — email delivery has no analogous "message id" the adapter needs to record; the
  `CommsAdapterResult.output` field for a successful email send is a fixed literal like `'sent'`,
  matching how Teams already handles a webhook's return-nothing case).
- No `Promise<Port | undefined>` wrapper: unlike `ChatSendPortResolver`, this port is not
  per-tenant and is never "not configured" (research.md R4). Bound once, process-wide, in
  `comms.service.ts`.
- **Revised 2026-09-11 (Design Review Finding M2)**: bound to `MailTransport.send()`, not
  `MailerService.send()`. `MailerService` never throws (it logs and swallows every delivery error
  internally), which would make `comms.message.failed` unreachable for email — `MailTransport`
  genuinely throws on failure (`MailTransportRejectedError` for a malformed/refused recipient, or
  any other transport error), which the adapter's `send()` catches and maps to a recorded failure.
  This also means `CommsModule` needs no provider/import change at all: `MailTransport` is already
  `@Global()`-exported by `MailModule` (research.md R8, revised).

## `EmailCommsAdapter` (new class, `libs/comms/src/email-comms-adapter.ts`)

Implements the existing `CommsAdapter` interface (`libs/comms/src/adapter.ts`) — no new interface.

| Field/Method | Shape | Notes |
|---|---|---|
| `id` | `'email'` | |
| `channelKinds()` | `['email']` | |
| `supports(channel)` | `channel === 'email' \|\| channel.startsWith('email:')` | Same pattern as `TeamsCommsAdapter`/`TelegramCommsAdapter`. |
| `send(msg, ctx)` | `Promise<CommsAdapterResult>` | Parses the address; refuses (never throws) a missing/malformed address or an `updateRef`; renders the template; calls the injected `EmailSendPort`; maps its result to `CommsAdapterResult`. |

Constructor: `constructor(private readonly sendMail: EmailSendPort) {}` — one argument, no
resolver (research.md R4).

## `OnCallResponder` / `FallbackResponder` (existing types, `libs/oncall/src/types.ts`) — usage
change only, no shape change

Both already carry an optional `email?: string`. This feature changes **how** that field is used
in two places (both already-existing functions, no new fields added to either interface):

1. `libs/oncall/src/paging.ts`'s `buildPagingNotification()` — channel selection now falls back to
   `email:${responder.email}` before the `slack:unmatched:` sentinel (research.md R5).
2. `apps/core-api/src/oncall/escalation-sweep.service.ts`'s `widenFallbackResponder()` — stops
   fabricating `slackReachable: 'reachable'`/`slackHandle: r.email` from an email; reports
   `slackReachable: 'unmatched'`, `slackHandle: undefined` unconditionally, letting (1) route the
   email correctly (research.md Design Review, Finding 1).

## Paging email content (rendered via the new template, not a persisted entity)

**Revised 2026-09-11 (Design Review Finding M1)**: the table below originally described the email
as rendered from separate structured fields (severity/entity/impact/display name each independently
`escapeHtml()`'d). That is not possible: `OutboundEnvelope` (what `EmailCommsAdapter.send()`
actually receives) carries only `channel`/`body`/`actions?`, never those fields separately. The
corrected design takes the SAME `body` string every other channel receives, as-is:

| Field | Content |
|---|---|
| `subject` | A fixed, non-incident-identifying literal (e.g. `"You're on-call — a Landfall incident needs you"`) — there is no separate entity/severity field available to interpolate into it once the design is body-driven; parsing one out of `body` would reintroduce exactly the body-structure coupling this redesign avoids. Still never a UUID, trivially, since nothing incident-specific is named at all. |
| `text` | `input.body` verbatim, framed by the same brand masthead/footer copy `renderText()` gives every other template (its `url`/`urlLabel` parameters are now optional, since there is no single discrete URL to highlight separately from the body text — the dashboard/ack links are already inline in `body`). |
| `html` | The styled equivalent via `layout.ts`/`components.ts`, with the body interpolated through `paragraph()` (documented as accepting "pre-escaped inline HTML," which `body` already is) and **not** re-escaped — `body`'s only untrusted segment (the incident notice) was already escaped once, upstream, by `escapeUntrusted()`, which handles exactly the characters (`&`, `<`, `>`) that matter in an HTML text node (research.md R7, revised). `paragraph()` renders with `white-space: pre-wrap` so the body's own newlines show as line breaks with no further string transformation. |

No new persisted "email content" record: exactly like Slack's page body today, the content is
built at draft time from the incident's live state and stored only inside the existing
`comms.message.drafted`/`sent` event payloads (the `body` field, unchanged shape) — the `email`
channel's `RenderedEmail` is derived from that same stored plain-text `body` at send time inside
`EmailCommsAdapter`, not stored separately, and not from any other field.

## State transitions

None new. The existing comms-message state machine (`drafted → approved → sent | failed`,
`libs/comms/src/messages.ts`) is unchanged; `email:<address>` is simply a new value the existing
`channel` field can hold.
