# Contract: Phase 0 ports

## MailTransport (abstract class, token = class)

```ts
abstract class MailTransport {
  abstract readonly name: string;
  abstract capabilities(): { html: boolean };
  abstract send(to: string, email: RenderedEmail): Promise<void>;
}
```
Implementations: `SmtpMailTransport` (default), `InMemoryMailTransport` (`sent: Array<{to, email}>`).
Conformance: sends resolve; a malformed address rejects with `MailTransportRejectedError`;
in-memory records exactly one entry per send.

## ModelProvider (ESM interface, token `MODEL_PROVIDER`)

```ts
interface ModelProvider {
  readonly name: 'ollama' | 'bedrock' | 'anthropic' | 'openai-compatible' | 'memory';
  capabilities(): { toolCalling: boolean; streaming: boolean; maxTokens: number };
  createModel(): unknown; // Strands Model
  modelLabel(): string;   // shown to responders; replaces diagnosis.service.ts:44-68
}
```
Conformance: `modelLabel()` non-empty; `createModel()` returns an object with `converse` or
`stream` (Strands Model shape); `memory` provider replays a scripted tool-call sequence.

## BillingProvider (abstract class)

```ts
abstract class BillingProvider {
  abstract readonly name: string;
  abstract capabilities(): { portal: boolean; webhooks: boolean };
  abstract ensureCustomer(input: CustomerInput): Promise<{ customerId: string }>;
  abstract syncSubscription(input: SubscriptionInput): Promise<void>;
  abstract createPortalSession(input: PortalInput): Promise<{ url: string } | null>;
  abstract constructWebhookEvent(rawBody: Buffer, signature: string): unknown;
}
```
Behaviour unchanged from `StripeService` (best-effort, never throws to callers).

## SecretsBackend (existing abstract class) — `vault` arm

`VaultSecretsBackend(addr, token, mount)`: `put` → `POST /v1/<mount>/data/landfall/<ref>`
`{ data: secrets }`; `get` → `GET .../data/landfall/<ref>` returning `data.data`; `delete` →
`DELETE .../metadata/landfall/<ref>`. 404 on `get` returns `null` (matches AWS backend).
Conformance (existing suite extended): round-trip, delete-then-get null, tenant-prefixed refs
never collide.

## Removal

`@nestjs/cqrs`, `libs/events/src/projection-base.ts`, the `CqrsModule` import and re-exports.
