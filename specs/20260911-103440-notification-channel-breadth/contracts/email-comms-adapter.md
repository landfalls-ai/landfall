# Contract: `EmailCommsAdapter` and `EmailSendPort`

**Revised 2026-09-11 per the real senior design review (research.md's "Design Review — REAL"
section, findings M1/M2)**: the send port now binds to `MailTransport`, not `MailerService`
(M2), and the adapter renders the template from the envelope's plain `body` string as-is — it was
never going to receive separate structured fields in the first place, since `OutboundEnvelope`
never carried them (M1). The `updateRef`-refusal row in the original version of this contract is
removed: unlike Telegram, the `email:<address>` channel grammar never defines an edit-target
suffix at all (see `channel-target-grammar.md`), so there is nothing of that shape to parse out or
refuse.

`libs/comms/src/email-comms-adapter.ts` (new file). Implements the existing `CommsAdapter`
interface (`libs/comms/src/adapter.ts`) — no interface change.

## `EmailSendPort`

```ts
/**
 * The tenant-agnostic send port for outbound mail, as libs/comms sees it. Shaped
 * like MailTransport.send(to, RenderedEmail) — NOT MailerService.send() (Design
 * Review Finding M2: MailerService never throws, which would make delivery
 * failures unreachable as comms.message.failed) — restated here because this lib
 * never imports Nest or apps/core-api internals (dependency inversion, the same
 * posture chat-send-port.ts holds for @landfall/integrations).
 *
 * Unlike ChatSendPortResolver, this is NOT per-tenant and never resolves to
 * `undefined`: MailTransport is one process-wide instance already used for
 * invite/reset mail, so there is no "not configured" outcome for this channel
 * to represent (research.md R4). It DOES reject on a genuine delivery failure
 * (MailTransportRejectedError for a malformed/refused recipient, or any other
 * transport error) — the adapter's send() catches this and maps it to a
 * recorded failure, never letting it escape as an unhandled exception.
 */
export type EmailSendPort = (to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>;
```

## `EmailCommsAdapter`

```ts
export class EmailCommsAdapter implements CommsAdapter {
  readonly id = 'email';

  constructor(private readonly sendMail: EmailSendPort) {}

  channelKinds(): string[] {
    return ['email'];
  }

  supports(channel: string): boolean {
    return channel === 'email' || channel.startsWith('email:');
  }

  async send(msg: OutboundEnvelope, ctx: CommsAdapterContext): Promise<CommsAdapterResult> {
    // 1. Parse + validate the address out of msg.channel. No updateRef handling:
    //    email's channel grammar defines no edit-target suffix at all (unlike
    //    Telegram's `!msg=`), so there is nothing of that shape to encounter.
    // 2. Render the paging/notification template from msg.body (+ msg.actions
    //    via renderActionsAsText, same as Teams/Telegram) into a RenderedEmail.
    // 3. Call this.sendMail(address, renderedEmail); map its result.
  }
}
```

### Behavior contract (mirrors `teams-comms-adapter.ts`'s doc-comment style)

| Input condition | Result |
|---|---|
| `msg.channel` is `email:<valid-address>`, port resolves `{ ok: true }` | `{ ok: true, simulated: false, output: 'sent' }` |
| `msg.channel` is `email:` with no address, or the address fails the same well-formedness shape `assertWellFormedAddress` checks (`apps/core-api/src/mail/mail-transport.port.ts`'s `ADDRESS_SHAPE`, duplicated as a small pure regex inside `libs/comms` per `channel-target-grammar.md` — libs/comms must not import an app) | `{ ok: false, simulated: false, error: 'email address required' }` or `'malformed email address'` — never a thrown exception. |
| `this.sendMail(...)` resolves `{ ok: false, error }` | `{ ok: false, simulated: false, error }` — the port's own error, verbatim, never swallowed. |
| `this.sendMail(...)` rejects — **this now genuinely happens** (revised, M2): bound to `MailTransport`, a malformed/refused recipient throws `MailTransportRejectedError` and any other transport failure propagates too. This is load-bearing, not merely defensive as the pre-M2 draft assumed. | Caught and returned as `{ ok: false, simulated: false, error: 'email: <message>' }`, matching `TeamsCommsAdapter`'s/`TelegramCommsAdapter`'s own `catch` blocks — this is the path that makes `comms.message.failed` reachable for a real delivery failure. |

### Registration (`apps/core-api/src/comms/comms.service.ts`)

```ts
// inside adaptersFor(), within the existing `if (await this.integrations.isRealEgress(slug))` block:
const emailPort: EmailSendPort = async (to, email) => {
  // MailTransport.send() DOES throw on failure (MailTransportRejectedError for a
  // malformed/refused recipient, or any other transport error) — that throw is
  // exactly what makes a real delivery failure recordable as comms.message.failed
  // (Design Review Finding M2). Binding to MailerService instead, as an earlier
  // draft of this contract did, would have swallowed every such failure silently.
  try {
    await this.mailTransport.send(to, email);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
};
const email = new EmailCommsAdapter(emailPort);
return [slack, buzz, teams, telegram, email, ...this.baseAdapters];
```

Same `isRealEgress()` gate as every other real adapter — no separate toggle for email
(spec.md FR-002/FR-009).

`CommsService`'s constructor gains one new dependency, `MailTransport` (imported from
`'../mail/mail-transport.port'`) — **no `CommsModule` change is needed**: `MailTransport` is
already `@Global()`-exported by `MailModule` (research.md R8, revised), so it is already reachable
wherever `CommsService` is instantiated.
