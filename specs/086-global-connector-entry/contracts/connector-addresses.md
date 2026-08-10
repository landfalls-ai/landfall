# Contract: Connector Addresses (feature 086)

Extends feature 042's OAuth contract. Everything there stays true for the two existing address
families; this document is the delta for the new one.

## The three address families

| Family | Resource URL | Envelope names an org? | Introduced |
|---|---|---|---|
| Organization-wide | `{base}/o/{slug}/mcp` | yes, at `authorize()` | 042 |
| Incident-scoped | `{base}/o/{slug}/i/{number}/mcp` | yes, at `authorize()` | 042 |
| **Global** | `{base}/mcp` | **no — resolved at consent time** | **086** |

## Discovery

- `GET /.well-known/oauth-authorization-server` — unchanged (already global; names Landfall as
  issuer regardless of which resource a client will eventually request).
- `GET /.well-known/oauth-protected-resource/mcp` — **new**. Same shape as the existing per-org
  metadata document, `resource` set to `{base}/mcp`.

## `authorize()`

Behavior is identical to today except:
- A `resource` parsing to `{ slug: undefined }` (the bare `/mcp` form) is now ACCEPTED rather than
  refused with "a `resource` parameter naming the Landfall organization endpoint is required".
- The redirect to the web app's consent screen omits `&slug=…` when the envelope has no slug.

## `POST /mcp/authorize/decision`

```json
{ "req": "<signed envelope>", "approve": true, "scopes": ["mcp:read"], "slug": "acme" }
```

`slug` is new and optional, per data-model.md's resolution order (envelope → session pin → body).
Every existing refusal shape is unchanged; the new "no organization could be resolved" case reuses
the existing `{ "error": "authentication_failed" }` body — never a distinguishable shape (SC-005).

## The transport route

- `ALL /mcp` — **new**. Same guard (`McpThrottlerGuard`), same rate limit
  (`MCP_RATE_LIMIT`/`MCP_RATE_TTL_MS`), same 401 + `WWW-Authenticate` refusal shape as
  `/o/:slug/mcp`, with the challenge's `resource_metadata` pointing at the new discovery document.
- `resolveScope` for this route resolves the organization from `grant.tenantId` (research D3) —
  every other check (live grant, resource-string equality, active-membership re-read) unchanged.

## Cross-resource refusal matrix (SC-003)

A token's `resource` claim must equal the resource URL of the endpoint the request actually
arrived at — the existing per-request check, now proven across all nine combinations:

| Token minted for ↓ / Presented at → | Global `/mcp` | Org A `/o/a/mcp` | Org B `/o/b/mcp` |
|---|---|---|---|
| Global | **allowed** | refused | refused |
| Org A | refused | **allowed** | refused |
| Org B | refused | refused | **allowed** |

Every refused cell returns the byte-identical uniform 401 the connector already produces for any
other resource mismatch — no new refusal shape.

## "Connected assistants" list (`GET /me/assistants`) — no change needed

`ConnectedAssistantView.connectorUrl` is already `g.resource` — a grant minted through the global
address simply displays `{base}/mcp` there, for free. Revocation (`DELETE /me/assistants/:id`) is
already scoped to `{id, userId}` and does not care which address family minted the grant.
