# Contract — The widget capability token (FR-030, FR-035–FR-041)

## Two artifacts, two lifetimes (FR-035)

| | durable widget descriptor | capability token |
|---|---|---|
| lives | with the dashboard, in event-sourced state | in memory, for one render |
| outlives the incident | **yes** — a war room from months ago still renders | **no** |
| names org / integration / connection | yes | yes, as signed claims |
| ever written into a published module | — | **never** |

A render is a mint. This is what lets an old war room render live data with **no standing credential
existing anywhere** (SC-020).

## Token format

```
v1.<base64url(JSON payload)>.<base64url(HMAC-SHA256(secret, "v1." + payloadB64))>
```

| claim | meaning |
|---|---|
| `aud` | **always** `widget-data`. Refused by every other interface (FR-037). |
| `iss` | `landfall` |
| `exp` | mint + 300s |
| `jti` | random, for audit correlation |
| `tenantId` | the organization. **Claim, not parameter** (FR-036). |
| `integrationId` / `connectionId` | which provider and which connection |
| `moduleId` | the widget module this was minted for |
| `viewerActorId` | the viewer whose session minted it (FR-038) |
| `resources` | the descriptor's declared scope — the allow-list of `source:operation` pairs |

Fixed algorithm. No `alg` header, so there is no algorithm to confuse and no `none` to accept.
Verification is a constant-time compare (`crypto.timingSafeEqual`) over a recomputed MAC.

## `POST /widget-data`

Request: `Authorization: Bearer <token>`, body `{ source, operation, params }`.

**The body cannot influence scope.** `tenantId`, `integrationId` and `connectionId` are read from the
verified token and from nowhere else; a body field of the same name is ignored, not merged. This is
FR-036 as a code property rather than a validation rule: there is no assignment from body to scope
to get wrong.

| condition | status | body |
|---|---|---|
| ok | `200` | the `RawResult` envelope, unchanged (FR-019) |
| malformed / bad MAC / expired / `aud` ≠ `widget-data` | `401` | `{error:'invalid-token'}` — one shape for all four, so nothing is an oracle |
| `source:operation` outside `resources` | `403` | `{error:'out-of-scope'}` |
| connection removed / not-configured / ambiguous | `409` | `{error: <resolution status>}` (FR-024/FR-039) |
| over the rate limit | `429` | `@nestjs/throttler` (FR-041) |

Every accepted fetch writes one audit record: `action: 'widget.data.fetch'`, with `tenantId`,
`viewerActorId`, `integrationId`, `connectionId`, `source`, `operation` and `moduleId` (FR-041). Never
the response body.

## The sandbox side (FR-040 / SC-021)

`apps/sandbox-worker` holds a `CapabilityTokenDataProxy` implementing the existing `DataProxy` port
by `fetch`-ing the endpoint above. After this feature the worker's source contains:

- no `@aws-sdk/*` import
- no `@datadog/*` import
- no `PluginRegistry` / `createPluginRegistry`
- no `PrismaService`, no `SecretsBackend`
- no credential field of any kind

which is asserted **statically** by a test that reads the worker's own sources — the structural
assertion SC-021 asks for. Its only egress is HTTPS to Landfall.

## Per-viewer reach (FR-038 / SC-023)

Minting requires a live session and takes `viewerActorId` from it, so a viewer cannot mint a token
for a widget in an incident they cannot open. A guest in a war room therefore gets their own reach,
never the widget creator's — **because the creator's identity is not an input to the mint.**
