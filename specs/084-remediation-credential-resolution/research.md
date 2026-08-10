# Research: Per-Organization Remediation Write Credentials

## R1: How does the write path obtain raw AWS credentials while reusing 046's single cached resolver?

**Decision**: Add one small, additive method to `TenantCredentialResolver`,
`resolveAwsCredentials(tenantId, connectionId?, accountId?)`, returning a discriminated union:

```ts
type AwsCredentialResolution =
  | { status: 'ok'; connectionId: string; config: { region: string; endpoint?: string };
      credentials: { accessKeyId: string; secretAccessKey: string; sessionToken?: string } }
  | RefusedSource; // the existing not-configured / ambiguous / unknown-connection / etc. shape
```

It shares the **exact same** connection-selection path `resolve()` already uses internally
(`store.list` → `resolveConnection` → `store.get` → `readAwsConnection` →
`AwsIntegrationAdapter.resolveCredentials`) and is cached under the **same** `cache` map and
`CREDENTIAL_CACHE_TTL_MS`, keyed identically (`tenantId|integrationId|connectionId|accountId`,
with `integrationId` fixed to AWS's). It does not add a second cache, a second connection-lookup,
or a second fail-closed-status enum — it is a thin sibling of the existing private `build()` that
stops at "return the credentials" instead of "wrap them in a `PluginRegistry`".

**Rationale**:
- `resolve()`'s public contract returns a `PluginRegistry` (a read-plugin `invoke()` surface) —
  correct for its actual callers (CloudWatch/Datadog/Coralogix read plugins) but not a way to get
  raw `{accessKeyId, secretAccessKey, sessionToken}` back out for constructing an `ECSClient`/
  `CloudFrontClient` directly, which is what the write adapter needs.
- The alternative — teaching `PluginRegistry` or its `invoke()` to expose "run this AWS SDK
  command" as a generic escape hatch — would blur the read/write separation `libs/remediation/src/
  adapter.ts`'s own header calls "the ONLY boundary that performs a change" (PRODUCT_PLAN §6:
  "read vs. write tools separated for guardrails"). Rejected.
- Duplicating `TenantCredentialResolver`'s connection-selection logic inside the remediation
  module (a second `resolveConnection`/`store.list` call site) was rejected outright — FR-003 is
  explicit that this story exists specifically so there is **not** a second way to obtain tenant
  AWS credentials. A thin additive method on the *existing* class, sharing its *existing* cache
  and *existing* fail-closed enum, is the only reuse that satisfies FR-003 to the letter.
- `sessionToken` is added to the credentials shape returned here (and, downstream, to
  `AwsAdapterConfig`) because `AwsIntegrationAdapter.resolveCredentials`'s `role` auth mode returns
  STS AssumeRole's short-lived triple (`accessKeyId`, `secretAccessKey`, `sessionToken`) — the
  existing `AwsAdapterConfig` interface has no `sessionToken` field today, which would silently
  drop it and break every `role`-mode connection the moment this ships. This is a one-field
  additive change, not a rename — `keys`-mode connections (no `sessionToken`) are unaffected.

**Alternatives considered**:
1. *Call `resolve()` for status only, then call `AwsIntegrationAdapter.resolveCredentials`
   directly for the `ok` case.* Rejected: this reads the connection config from `store` twice per
   call (once inside `resolve()`, once again to re-derive `AwsConnectionConfig` outside it) and
   invites the two reads to disagree if a connection changes between them — a narrow race the
   additive-method approach avoids entirely by doing one lookup.
2. *Expose the whole resolved `PluginRegistry` to the write adapter and add a generic "raw client"
   escape hatch to it.* Rejected — see Rationale above (blurs the read/write boundary the codebase
   deliberately maintains).
3. *A second, remediation-owned credential resolver.* Rejected outright by FR-003 / the source
   issue's explicit constraint ("Do not add a second way to obtain tenant AWS credentials — that
   is the whole reason this story is small").

## R2: How does `AwsRemediationAdapter` stop holding a credentialed client past one `execute()` call?

**Decision**: `AwsRemediationAdapter` keeps its existing constructor-builds-the-SDK-clients shape
(`this.ecs`/`this.cloudfront` built once, in the constructor, from the credentials it's given) —
that part of today's design was never the bug; *what* it was built from, and *when the instance
itself is thrown away*, was. `RemediationService.execute()` constructs a **fresh
`AwsRemediationAdapter` instance per call**, passing that one call's resolved per-tenant
credentials (from R1) into the constructor, uses it for exactly the one `execute()` invocation
that call needs, and then discards the instance — it is never stored on `RemediationService` or
cached anywhere. `execute()`'s own signature is unchanged (see `contracts/internal-interfaces.md`
for why — a third parameter there would break the shared `WriteAdapter` port).

**Rationale**: This is `CommsService.adaptersFor(slug)`'s exact, already-proven shape —
`new SlackCommsAdapter(...)` per call, not a client swapped into a long-lived instance. AWS SDK v3
client classes are cheap to construct (no connection pooling to warm, no handshake), so
per-call instantiation carries no meaningful cost. This satisfies FR-002/SC-002 ("no credential,
SDK client, or endpoint outlives a single execute() call") structurally: the *instance itself* —
credentials, `this.ecs`, `this.cloudfront` and all — has a lifetime bounded to one call, verified
by a structural test (no code path stores an `AwsRemediationAdapter` instance, or its clients,
anywhere with a longer lifetime) rather than only a behavioral one, matching the pattern the
epic's own success criteria ask for ("asserted structurally, not by inspecting behaviour").

**Alternatives considered**:
1. *Per-tenant client cache, keyed like the credential cache.* Rejected: adds a second cache with
   its own TTL/invalidation to reason about for a construction cost that profiling gives no reason
   to believe is significant; the credential cache (R1) already bounds the expensive part (STS
   AssumeRole), and constructing a thin SDK client wrapper around already-resolved credentials is
   not the expensive part.
2. *Keep the adapter constructed once but swap its internal client on each call.* Rejected: a
   mutable instance field is exactly the shape that made the current bug possible (state that
   outlives a call), and reintroducing one — even swapped correctly today — is a footgun for the
   next change. Constructing a fresh, per-call instance instead means there is no long-lived field
   to accidentally leave stale.
3. *Thread credentials through a third `execute()` parameter instead of the constructor.*
   Rejected: `WriteAdapter.execute(action, ctx)` is a two-argument port every adapter (including
   `SimulationWriteAdapter`) implements identically; a third parameter on one implementation breaks
   `WriteAdapter[]`'s shared type. The constructor is the only place per-call data can enter
   without widening the shared port — see `contracts/internal-interfaces.md`.

## R3: What triggers `RemediationService`'s adapter selection now that `AwsRemediationAdapter` needs per-call credentials before `selectAdapter` can even be asked "does this adapter support this action type"?

**Decision**: `supports(actionType)` needs no credential — it is a pure, static check
(`supportsAwsAction`, already credential-free) — so adapter *selection* (which adapter class will
run) stays exactly as it is today: `selectAdapter(this.adapters, state.actionType)` against an
array of `WriteAdapter` instances. What changes is that `this.adapters` is no longer built once at
construction; `RemediationService.execute()` builds it fresh per call, following
`CommsService.adaptersFor(slug)`'s exact shape: resolve `AwsRemediationAdapter`'s per-tenant
credentials for this call (R1), construct the adapter with them only if resolution is `ok`, append
the always-present `SimulationWriteAdapter()` last. If resolution is not `ok` (not-configured /
ambiguous / etc.), the array simply omits a real AWS adapter for this call, and — because
`SimulationWriteAdapter` supports every action type as the dry-run fallback — `selectAdapter`
would currently silently fall through to a simulated "executed" for an org with no AWS connection
at all. **That silent-dry-run-as-success outcome is out of scope for this story** (it is epic
#289's explicitly separate story 3, "an organization with no cloud connection gets an explicit
no-connection outcome, not a dry-run executed") — but this story's own FR-008/SC-003 require a
*distinguishable* failure for the not-configured/ambiguous cases specifically for actions AWS
would otherwise have handled. The resolution: when the action type is one `supportsAwsAction`
would have claimed but AWS credential resolution came back refused (not `ok`), `execute()` treats
that as a failed execution with the refusal's reason (the existing `failedEvent` path already
used for adapter errors) **rather than** silently falling through to `SimulationWriteAdapter` for
an action AWS was supposed to handle. This keeps this story's SC-003 true without reaching into
story 3's broader "no connection at all" UX, which is intentionally deferred.

**Rationale**: `supportsAwsAction` is purely a function of `actionType`, independent of any
tenant's connection state, so there's no reason to make selection itself credential-aware — only
*construction* of the AWS adapter instance needs the resolved credentials, and only when
selection has already decided AWS is the adapter for this action type.

**Alternatives considered**:
1. *Always append a real AWS adapter and let its `execute()` internally fail on unresolved
   credentials.* Considered and effectively equivalent in outcome to the chosen decision, but
   rejected as the literal implementation shape: it would mean `AwsRemediationAdapter.execute()`
   itself calls `TenantCredentialResolver`, coupling a `WriteAdapter` implementation to a
   `signals`-module service. Keeping `RemediationService` (which already resolves `tenantId`) as
   the caller of the resolver and passing resolved credentials *into* the adapter keeps the
   dependency direction the same as it is today (service → adapter, not adapter → signals) and
   keeps `AwsRemediationAdapter` unit-testable exactly as it is now (inject a fake credential set,
   no resolver mock needed).
