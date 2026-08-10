# Implementation Plan: A Global, Org-Agnostic Connector Entry Point

**Branch**: `086-global-connector-entry` | **Date**: 2026-08-10 | **Spec**: [spec.md](spec.md)
**Input**: Feature specification from `/specs/086-global-connector-entry/spec.md`

## Summary

Adds one additional connector address, `{base}/mcp` (no organization in the path), alongside the
existing per-org (`/o/{slug}/mcp`) and incident-scoped (`/o/{slug}/i/{number}/mcp`) ones from
feature 042. The organization is resolved **after sign-in, on the consent screen**, using pieces
that already exist and need no new trust decision: an org-pinned (tenant-OIDC) session's own pin
(`GET /me` → `sessionOrganization`, feature 045) when present, or a picker over the caller's own
memberships (`GET /me/organizations`, feature 037) when not — auto-selecting when there is exactly
one. The server re-verifies active membership before minting a code, exactly as the per-org path
already does. **Zero migrations, zero new tables, zero new npm dependencies, zero new feature
flag** (rides the existing `MCP_GATEWAY_ENABLED`).

## Technical Context

**Language/Version**: TypeScript (Node 20) — `apps/core-api` (NestJS) + `apps/web` (React/Vite)
**Primary Dependencies**: `@modelcontextprotocol/sdk` (already adopted, 042), no additions
**Storage**: existing `McpAuthorizationCode`/`McpGrant` tables — both already store `resource` as
free text and `tenantId`; the global flow populates the same columns, just resolved one step later
**Testing**: Jest unit (pure resource-parsing changes), Testcontainers integration (extend
`mcp-connector.integration-spec.ts` with the global-address battery)
**Target Platform**: existing core-api deployment; gateway already live on dev
**Project Type**: monorepo backend + web increment — `apps/core-api/src/mcp-gateway` (provider,
controller, service) + `apps/web/src/pages/ConnectAssistantPage.tsx` (+ its API client)
**Performance Goals**: no change to per-request cost; the picker is one extra client-visible round
trip only when a real choice exists
**Constraints**: FR-008's non-negotiable — a client-supplied org choice must never override an
envelope that already names one; FR-010's resource-binding must extend cleanly to the new string
**Scale/Scope**: ~4 files touched in `apps/core-api/src/mcp-gateway`, ~2 in `apps/web`, 0 elsewhere

## Constitution Check

| Principle | Verdict | Notes |
|---|---|---|
| I. Buy/Adopt over build | PASS | No new component. The MCP SDK's authorization-server machinery is unchanged; this only changes which resource string reaches `authorize()` and where the org-resolution step happens. |
| II. Security & tenant isolation | PASS | FR-007/FR-008 are the whole security argument: a client-supplied org is a hint, re-verified server-side, and is IGNORED outright when the envelope already binds one (no substitution path). Resource-binding (existing per-request equality check) extends to a third resource string with no new mechanism. The org picker reads only the caller's own memberships — no new enumeration surface (SC-004). |
| III. Stateless & scale-ready | PASS | No session state added; the picker's choice travels in the same POST that already exists, not a server-side pending-selection record. |
| IV. Event-sourced truth | N/A | No incident-domain state touched. |
| V. Human-in-the-loop | PASS | The consent screen — the human approval gate — is unchanged in kind; it gains a resolved organization name to display, never a new implicit approval. |
| VI. Monorepo & framework discipline | PASS | Additive changes inside the existing `McpGatewayModule` (same gate, same controller family) and the existing web app; no new app, no new lib. |
| VII. Spec-driven, test-backed | PASS | This artifact set; SC-002 pins the entire existing 042 suite passing unmodified; SC-003's cross-resource battery is new, explicit test surface. |

**Post-design re-check**: PASS — no violation introduced; Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/086-global-connector-entry/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions D1–D6
├── data-model.md         # Phase 1 — the widened types, no stored entities
├── quickstart.md        # Phase 1 — verification walk incl. the cross-resource battery
├── contracts/
│   └── connector-addresses.md  # The new address + discovery + consent-decision delta
└── tasks.md             # Phase 2 (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/mcp-gateway/
├── oauth-provider.ts     # parseResourceUrl/buildResourceUrl widened for a slug-less global
│                         #   form; ConsentEnvelope.slug becomes optional; authorize() skips
│                         #   the ?slug= redirect param when unset
├── mcp-gateway.controller.ts
│                         # + .well-known/oauth-protected-resource/mcp (global discovery)
│                         # + @All('mcp') transport route (no :slug param)
│                         # consentDecision(): resolves tenantId from (in order) the envelope's
│                         #   own slug (unchanged path) → the session's own pin (sessionOrganization
│                         #   equivalent, read server-side from req.user.tid) → a body-supplied
│                         #   slug, re-verified — never the reverse order
└── mcp-gateway.service.ts
                          # resolveScope() gains a slug-less branch: org resolved from
                          #   grant.tenantId directly (no path cross-check to perform); every
                          #   other check (live grant, resource match, active membership)
                          #   unchanged

apps/web/src/
├── pages/ConnectAssistantPage.tsx
│                         # when the envelope carries no slug: read GET /me first — a pinned
│                         #   session's sessionOrganization is used directly, no picker; else
│                         #   GET /me/organizations, auto-select if exactly one, else render
│                         #   a picker; the resolved slug rides the existing POST body
└── api/assistants.ts     # postConsentDecision(...): body gains an optional slug

apps/core-api/test/integration/mcp-connector.integration-spec.ts
                          # new describe block: the global address, 0/1/many-org accounts,
                          #   pinned-session auto-resolution, the FR-008 substitution-attempt
                          #   test, and the full cross-resource refusal battery (SC-003)
```

**Structure Decision**: identical shape to how 042 itself is organized — pure resource
parsing/building stays in `oauth-provider.ts`, the one Landfall-owned route (`consentDecision`)
carries the org-resolution trust logic, and `resolveScope` is the single per-request enforcement
point extended, not duplicated.

## Design at a glance

### The new address and how it flows

| Step | Per-org (existing) | Global (new) |
|---|---|---|
| Resource URL | `{base}/o/{slug}/mcp` | `{base}/mcp` |
| `authorize()` | envelope carries `slug` | envelope carries no `slug` |
| Redirect to web | `?connectAssistant=1&slug={slug}&req=…` | `?connectAssistant=1&req=…` (no `slug`) |
| Web app sign-in | unchanged (043/045) | unchanged (043/045) |
| Consent screen org | shown from `slug` immediately | resolved AFTER sign-in (see below) |
| POST decision body | `{req, approve, scopes}` | `{req, approve, scopes, slug}` — `slug` required only here |
| Server tenantId source | `envelope.slug` (authoritative, body ignored) | `req.user.tid` if pinned, else `body.slug`, always re-verified |

### The four load-bearing decisions

1. **Org resolution order at consent time is envelope → session pin → body, never body alone**
   (research D1). The envelope is authoritative when it names an org (FR-008) — this is what
   makes the existing per-org/incident flows byte-identical (SC-002/User Story 2). A pinned
   session's own `tid` is the next-most-trusted source, because it was already established by a
   verified sign-in against that specific organization (043) — no picker needed, and no client
   input trusted at all in that case (FR-006). Only when neither applies is the client's picked
   `slug` consulted, and it is *always* re-verified as an active membership before a code is
   minted (FR-007) — identical in kind to the check the per-org path already performs.
2. **The picker is `GET /me/organizations`, not a new endpoint or a new query** (research D2) —
   it already returns exactly `{slug, name, role}[]` scoped to the caller's own active
   memberships, so SC-004 (no new enumeration surface) holds by construction: the picker cannot
   show anything the account doesn't already have.
3. **`resolveScope` for the global route trusts `grant.tenantId` directly, with no path
   cross-check** (research D3) — there is no path segment to cross-check against for `/mcp`. This
   is not a weaker check: every other step (live grant lookup, resource-string equality, active
   membership re-read under `withTenant`) is unchanged, and the path cross-check on the per-org
   route was itself redundant defense-in-depth against a *path* mismatch that structurally cannot
   occur when there is no path to mismatch.
4. **`incidentNumber` has no global form** (research D4) — an incident-scoped connection is
   inherently about one already-known incident inside one already-known organization; a global,
   pick-your-org entry point for "connect me to exactly one incident, but I haven't said which
   organization" has no coherent UX and is out of scope. The existing `/o/{slug}/i/{number}/mcp`
   address is untouched and remains the only way to mint an incident-scoped connection.

### What deliberately does not change

- `resolveAuthBranch`, tenant-OIDC, Keycloak, or any sign-in mechanism (043/045) — the global
  entry point changes *when* the org is chosen relative to sign-in for this one flow, never *how*
  anyone authenticates.
- `McpTokenService`, `McpOAuthClientsStore`, PKCE, DCR, revocation, the sweep service — none of
  this reads or cares which resource family minted a grant.
- The existing per-org/incident consent envelope, redirect, and decision path — SC-002 pins this
  as a hard regression gate.
- `MCP_GATEWAY_ENABLED` remains the only flag; no new one.

## Complexity Tracking

*Empty — no constitution violations to justify.*
