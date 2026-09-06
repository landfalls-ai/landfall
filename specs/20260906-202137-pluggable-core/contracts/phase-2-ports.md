# Contract: Phase 2 ports

## MemoryStore and MemoryRetriever (`libs/org-memory`, tokens `MEMORY_STORE`, `MEMORY_RETRIEVER`)

Shapes in `data-model.md`. Selector `ORG_MEMORY_BACKEND`. Boot check: when
`store.capabilities().embeddingDimensions` is a number it must equal
`embeddingProvider.dimensions`, else `MemoryBackendMismatchError` naming both.

Conformance (`libs/org-memory/conformance/memory-conformance.ts`): upsert then getById;
listActive excludes downgraded; recordCitation visible in getCitations; findRelevant returns
the upserted entry for its own subject; findRelevant with a failing embedder returns
`degraded: true` and still returns lexical hits; tenant A never sees tenant B; an entry whose
`sourceClaimSeq` is not admitted is rejected with `MemoryAdmissionError` (enforced in the port's
shared guard, run before any backend).

Zep mapping: graph `landfall-<tenantId>`; `graph.add({ graphId, type: 'json', data:
JSON.stringify(entry), createdAt: entry.validFrom })`; `graph.search({ graphId, query: topic,
scope: 'edges', limit })` → `RankedEntry` with `validFrom = valid_at`, `validTo = invalid_at`.

## SourcePluginFactory (`libs/signals`)

```ts
interface SourcePluginFactory {
  readonly sourceId: string;
  readonly credentialSchema: ZodType;
  buildFrom(config: unknown, secrets: Record<string, string>, deps: FactoryDeps): SourcePlugin;
  contextHint?(config: unknown): string | undefined;
  memberAccounts?(config: unknown): string[] | undefined;
}
```
`TenantCredentialResolver` becomes `registry.get(source).buildFrom(...)`.

## McpSourcePlugin

Config: `{ url, bearerToken (secret), label }`. `operations()`: `tools/list` → one operation
per tool with `annotations.readOnlyHint === true`; others excluded and logged. `invoke()`:
`tools/call`; result passed through as `RawResult`; transport or protocol errors become
`partial: true`. Integration adapter id `mcp-server`, capability `telemetry`, docs path
`integrations/mcp-server`.

## TriggerProvider (`libs/triggers`)

Shape in `data-model.md`. Route `POST /triggers/:provider` guarded by `TriggerWebhookGuard`
(dispatching on `auth.mode`) and `TriggerBodyLimit` (reading `maxBodyBytes`); existing
per-provider routes delegate to the same registry for one release. `TriggerSource` is the
contracts enum; a test asserts it equals the set of registered provider ids.

## OnCallProvider (`libs/oncall`, token `ONCALL_PROVIDER`)

Shape in `data-model.md`. `page()` returns an `OutboundDraftInput` that goes through the comms
gate; the port never sends.

## Capability ports (per tenant, resolved from `IntegrationRegistry` by `Capability`)

`OnCallReadPort`, `ChatPort { sendMessage(envelope), lookupUser(email), ensureChannel(name) }`,
`RelayPort { publish, query, count }`. `TeamsCommsAdapter` and `TelegramCommsAdapter` implement
`CommsAdapter` via `ChatPort`; `selectAdapter` prefers `channelKinds()` match over list order.
