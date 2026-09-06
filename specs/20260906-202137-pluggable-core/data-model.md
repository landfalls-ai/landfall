# Data Model: Pluggable Core

This feature adds no tables and no migrations. Its "data model" is the set of port shapes,
capability descriptors and configuration values. Existing tables (`org_memory_*`,
`audit_log_entries`, `outbox_events`, integration config, trigger events) are unchanged.

## Port descriptor (common to every port)

| Field | Type | Rule |
|---|---|---|
| `name` | string | Unique per port; the implementation id (`'postgres'`, `'zep'`, `'memory'`). Callers never branch on it. |
| `capabilities()` | object | Port-specific; declared once at construction; consumers check before relying on a capability. |

## Selector (configuration)

| Field | Type | Rule |
|---|---|---|
| variable | env name | One per port; zod enum in `libs/config/src/config.schema.ts` |
| values | enum | Default first and equal to pre-feature behaviour |
| companions | env names | Validated by the resolver; missing companion fails startup |
| alias | env name | Only `LANDFALL_AGENT_PROVIDER` → `MODEL_PROVIDER`, one release |

## Phase 0 shapes

**MailTransport**: `send(to: string, email: RenderedEmail): Promise<void>`; `RenderedEmail`
is the existing `{ subject, text, html }`.

**ModelProvider** (ESM types): `createModel(): unknown` (Strands `Model`), `modelLabel(): string`,
`capabilities(): { toolCalling: boolean; streaming: boolean; maxTokens: number }`.

**BillingProvider**: `ensureCustomer(input)`, `syncSubscription(input)`,
`createPortalSession(input)`, `constructWebhookEvent(rawBody, signature)`; inputs are the
existing `StripeCustomerInput`, `StripeSubscriptionInput`, `StripePlanInput` renamed to
provider-neutral names with identical fields.

**SecretsBackend** (existing): `put(ref, secrets)`, `get(ref)`, `delete(ref)`; `vault` arm
stores under `<mount>/data/landfall/<ref>`.

## Phase 1 shapes

**KeyValueStore**: `get(key): Promise<string | null>`, `set(key, value, ttlMs?)`, `del(key)`,
`incr(key, ttlMs?)`, `expire(key, ttlMs)`. Keys are namespaced by the caller (`'shortlink:'`,
`'signin:'`). Fail-open semantics: on backend error, reads return `null` and writes resolve;
the implementation logs once per outage (today's behaviour at every site).

**DistributedLock**: `tryAcquire(key, ttlMs): Promise<LockHandle | null>`,
`release(handle): Promise<void>`; `LockHandle = { key, token, expiresAt }`. Release is
compare-and-delete on `token`.

**PubSub**: `publish(channel, message: string)`, `subscribe(channel, handler): Promise<Unsubscribe>`.

**EventBus**: `publish(subject, event)`, `subscribe(subject, handler)`,
`subscribeDurable(subject, { durableName, ... }, handler)`, `assertReachable()`; event envelope
unchanged (`libs/events/src/envelope.ts`).

**ScheduledJob**: `{ name: string; cron: string; ownedBy: 'diagnosis' | 'relay' | 'sweeps' |
'reactors'; run(): Promise<void> }`. Registry state per process: `{ name, ownedHere: boolean,
lastRunAt?, lastResult?: 'ran' | 'skipped-lock' | 'failed' }`, exposed at `GET /health/jobs`.

**WidgetExecutor**: `publish(module: SignedModule): Promise<{ moduleId }>`,
`render(moduleId, descriptor, window): Promise<RenderResult>`, `health()`, `limits(): { wallMs,
memoryMb }`. `SignedModule` and `RenderResult` are the existing dashboard-engine types.

**AgentPorts** (ESM types): `data.query(op, params)`, `discover?()`, `narrate?(text)`,
`finding(f)`, `hypothesis(h)`, `widget(req)`, `proposal(p)`, `room?.updates()`,
`orgMemory?.query(topic)`; `AgentContext`: `{ tenantId, incidentId, entityHint, scope, ... }`
as constructed in `diagnosis.service.ts` today.

## Phase 2 shapes

**MemoryEntry** (port-level, backend-neutral): `{ id, tenantId, subject, statement, tags[],
confidence, validFrom, validTo?, sourceIncidentId, sourceClaimSeq, state: 'active' |
'downgraded' }`. Postgres maps to `org_memory_entries`; Zep maps to one `graph.add` JSON episode
with `createdAt = validFrom`.

**MemoryCitation**: `{ entryId, incidentId, seq, at }`.

**MemoryStore**: `upsertEntries(tenantId, entries[])`, `getById(tenantId, id)`,
`listActive(tenantId, { limit, cursor })`, `recordCitation(tenantId, citation)`,
`downgrade(tenantId, id, reason)`, `capabilities(): { embeddingDimensions: number | null;
temporal: boolean; extractsItself: boolean }`.

**MemoryRetriever**: `findRelevant(tenantId, topic, { limit }): Promise<RankedEntry[]>`,
`summary(tenantId)`, `indexEntry(tenantId, entry)`; `RankedEntry = { entry, score, lexical:
boolean, vector: boolean }` and a `degraded: boolean` flag on the result when the embedder failed.

**SourcePluginFactory**: `sourceId`, `credentialSchema: ZodType`, `buildFrom(config, secrets,
deps): SourcePlugin`, `contextHint?(config)`, `memberAccounts?(config)`.

**McpSourcePlugin** operations: derived from `tools/list`, one `OperationDescriptor` per tool
with `annotations.readOnlyHint === true`; params from the tool's `inputSchema`.

**TriggerProvider**: `id`, `auth: { mode: 'hmac-sha256' | 'shared-header' | 'ingest-token';
secretRef: string; header?: string }`, `maxBodyBytes`, `detects(body): boolean`,
`normalize(body, receivedAt): TriggerEvent`, `resolveEntity(t): EntityRef`, `severity(t)`.
`TriggerSource` becomes the single contracts enum; `libs/triggers/src/types.ts:5` re-exports it.

**OnCallProvider**: `readOnCall(q)`, `readSchedules(q)`, `readEscalationPolicy(q)`,
`defaultEscalationPolicyIds()`, `page(draft: OutboundDraftInput)`; `EscalationChainSource =
'provider-policy' | 'org-fallback' | 'none'` with `providerId` in provenance.

**Capability ports** (per tenant): `OnCallReadPort`, `ChatPort { sendMessage, lookupUser,
ensureChannel }`, `RelayPort { publish, query, count }`.

## Phase 3 shapes

**WidgetTypePlugin**: `type`, `entry: WidgetCatalogEntry`, `validate(data)`,
`describeForAgent()`, `op: CodegenOp`; UI side `WidgetRenderer { type, Body, flexBasis }`.

**RemediationAdapter**: `name`, `describe(): AdapterDescription`, `dryRun(proposal):
Promise<DryRunResult>`, `capabilities(): { dryRun: boolean }`. No other members, by test.

**Authorizer**: `check(tuple)`, `write(tuples)`, `read(filter)`, `listObjects(query)`; model
unchanged (`libs/auth/src/openfga.service.ts:41`).

**AuditSink**: `record(entry: AuditEntryInput)`, `append(tx, entry)`,
`verifyChain(entries)`; `FanOutAuditSink` forwards to N sinks and returns the primary's result.

**Flags**: OpenFeature `Provider`; evaluation context `{ targetingKey: tenantId, plan }`;
`BuiltinFlagProvider` reads plan `featureFlags` and env booleans.

**WorkflowRunner**: `start(config, trigger)`, `signal(runId, signal)`, `status(runId)`.

## State transitions

- **Selector resolution**: `unset → default`; `known+available → impl`; `known+unavailable →
  startup error`; `unknown → startup error`; `known+missing companion → startup error`.
- **Scheduled job run**: `owned? no → deferred`; `yes → tryAcquire → null → skipped-lock`;
  `handle → run → release → ran | failed`.
- **Memory entry**: `admitted claim → upsert (active) → cited* → downgraded`; never deleted.
