# Contracts: Internal Interfaces

This feature exposes no new HTTP route, event type, or externally-consumed contract — no
`GET`/`POST` endpoint, no realtime message, no CLI/MCP surface changes. The existing remediation
`propose`/`approve`/`execute`/`list` REST endpoints and their request/response shapes are
byte-identical before and after this feature (verified by the existing integration spec
continuing to pass — SC-004/FR-010). The contract that changes is **internal**, between two
in-process classes.

## `TenantCredentialResolver.resolveAwsCredentials()` (new method)

```ts
resolveAwsCredentials(
  tenantId: string,
  connectionId?: string,
): Promise<AwsCredentialResolution>
```

- **Callers**: `RemediationService` only, at the top of `execute()`, after `tenantId` is already
  resolved (unchanged existing call at `remediation.service.ts:125`).
- **Preconditions**: `tenantId` is a real, already-resolved organization id (as today).
- **Postconditions**:
  - Returns `{status: 'ok', connectionId, config, credentials}` when exactly one usable AWS
    connection exists for the tenant (or the caller named one that exists and is configured).
  - Returns `{status: <refusal>, reason}` for every other case (no connection, 2+ unnamed
    connections, a named connection that doesn't exist, invalid stored config, or a credential
    resolution error) — **never throws** for these expected refusal cases, mirroring `resolve()`'s
    existing contract.
  - Never returns partial credentials (all of `accessKeyId`/`secretAccessKey` present, or `status`
    is not `'ok'`).
  - Cached for `CREDENTIAL_CACHE_TTL_MS` under the same cache the sibling `resolve()` method uses,
    keyed identically by `(tenantId, 'cloudwatch', connectionId ?? '', '')` (accountId dimension
    fixed empty — this method has no member-account addressing; that is a 079 concept scoped to
    the read side only).
- **Backward compatibility**: purely additive — `resolve()` and every existing caller of
  `TenantCredentialResolver` is unchanged.

## `AwsRemediationAdapter` construction (existing constructor, changed inputs) — `execute()` itself is UNCHANGED

`execute(action: RemediationAction, ctx: AdapterContext): Promise<AdapterResult>` keeps its
existing two-argument signature exactly as `WriteAdapter` (the port every adapter — including
`SimulationWriteAdapter` — implements) requires. Threading resolved credentials through a third
`execute()` parameter was considered and **rejected**: it would make `AwsRemediationAdapter` no
longer satisfy `WriteAdapter`, breaking the `WriteAdapter[]` array type `selectAdapter` operates
over. Instead, per research.md R2, the constructor is what changes:

```ts
// Before
new AwsRemediationAdapter(cfg: AwsAdapterConfig, injected?: {...})
// cfg carried region/endpoint/accessKeyId/secretAccessKey/allowProd, resolved ONCE at process start

// After
new AwsRemediationAdapter(
  credentials: { region: string; endpoint?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string; allowProd: boolean },
  injected?: {...}, // unchanged test-injection hook
)
```

- **Callers**: `RemediationService.execute()` only — constructs a **fresh instance, per call**,
  immediately before invoking it, using that one call's resolved credentials (research.md R1/R2).
  This mirrors `CommsService.adaptersFor(slug)`'s exact precedent: `new SlackCommsAdapter(...)`
  per call, credentials into the constructor, not into `send()`.
- **Preconditions**: the constructor is only ever invoked with a resolved, `status: 'ok'`
  credential set — the caller (`RemediationService`) never constructs this adapter when
  resolution refused; a refusal is handled before adapter construction (research.md R3), and the
  `AwsRemediationAdapter()` instance for that call simply does not exist.
- **Postconditions** (unchanged from today): `endpointGuard`/`allowProd` still checked first
  inside `execute()`, before any SDK call; `execute()`'s parameters and `AdapterResult` return
  shape are byte-identical to today. No field on any `AwsRemediationAdapter` instance is reused
  across organizations — each instance is scoped to exactly one `execute()` call's credentials and
  is discarded after, structurally verifiable (the instance is never stored on `RemediationService`
  or anywhere else with a lifetime longer than the call).
- **Backward compatibility**: `AwsRemediationAdapter` has exactly one production construction site
  (`RemediationService`); its existing unit tests are updated to construct it with the new
  credential shape (adding `sessionToken`), not left to break silently. `WriteAdapter`/
  `selectAdapter`/`SimulationWriteAdapter` are all untouched.

## `WriteAdapter` port (`libs/remediation/src/adapter.ts`) — unchanged

`RemediationAction`, `AdapterContext`, `WriteAdapter`, `selectAdapter` are all unchanged by this
feature. `SimulationWriteAdapter` (the always-present dry-run fallback) is unaffected — it takes
no credentials today and continues to take none.
