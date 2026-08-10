# Research: A Global, Org-Agnostic Connector Entry Point

**Feature**: 086 | **Date**: 2026-08-10

Every decision below was made by reading the shipped 042/043/045 code, not from their specs'
descriptions of it.

## D1 — Org-resolution trust order: envelope → session pin → client body, never the reverse

**Decision**: `consentDecision` resolves `tenantId` in this order and stops at the first hit:
1. `envelope.slug` — set only when the resource named an organization at `authorize()` time
   (today's per-org/incident flow). When present, any `body.slug` is IGNORED outright.
2. `req.user.tid` — the signed-in session's own organization pin, when the session is
   tenant-OIDC. Read from the verified token, never from anything the client posts.
3. `body.slug` — only reached when neither of the above applies (a native session hitting the
   global address). Always re-verified as an active membership before a code is minted.

**Rationale**: FR-008 is the actual security property this whole feature rests on — a per-org or
incident-scoped resource's binding must be un-overridable by anything in the POST body, or the
entire point of pinning the envelope at `authorize()` time is void (a stolen/replayed consent
envelope for org A could be redirected to org B by supplying a different `body.slug`). Checking
the envelope FIRST and short-circuiting is what makes that impossible by construction rather than
by convention. The session pin ranks above the client body because it was established by an
already-verified sign-in specifically to that organization (043) — trusting it is not a new trust
decision, it is reusing one already made. The client body is the only genuinely new trust input
this feature introduces, and it is the one already re-verified server-side (FR-007), the same
discipline the per-org path has used since 042.

## D2 — The picker is `GET /me/organizations`; no new endpoint, no new query

**Decision**: The org picker on the consent screen calls the existing `GET /me/organizations`
(feature 037) — `{slug, name, role}[]`, scoped server-side to the caller's own active
memberships — auto-selecting when the array has exactly one element, rendering a picker when it
has more, and showing an explicit empty state when it has none.

**Rationale**: Building a connector-specific "which orgs might this session pick from" endpoint
would be a second, competing answer to a question `GET /me/organizations` already answers
correctly and safely. Reusing it means SC-004 (no new enumeration surface) holds by construction:
whatever the picker shows is provably a subset of what the account already has, because it is the
literal response of an endpoint that has been scoped that way since 037. `GET /me` (feature 045)
is queried first specifically because it distinguishes the pinned case (`sessionOrganization`,
non-null) from the unpinned case (`null`) using the same `tid`-derived logic D1 uses server-side —
the web page and the server therefore agree on which case they are in without either guessing.

## D3 — `resolveScope`'s global branch trusts `grant.tenantId` directly

**Decision**: When the request arrived at the global `/mcp` route (no `:slug` path param),
`resolveScope` skips the "organization resolved from the path must equal the grant's tenant"
cross-check (step 4 of the existing per-org `resolveScope`) and instead looks up the organization
directly by `grant.tenantId` to populate `orgName`/`slug` for display purposes. Every other check
is untouched: live grant lookup, revoked/expired check, resource-string equality (the token's
`resource` claim must equal the URL actually hit), and the active-membership re-read under
`withTenant` with an explicit tenant filter.

**Rationale**: The path cross-check exists on the per-org route because the path *carries* an
independently-supplied organization that must be proven to match the grant — a real, useful
defense against a crafted path. The global route carries no such independent claim to cross-check
against: there is no second, path-derived assertion of "which org" to compare the grant against,
because the path says nothing about org at all. Skipping a comparison that has no second value to
compare is not a weakening; the grant's `tenantId` is the single source of truth in both cases,
and for the global route it was already the ONLY thing establishing which organization the token
represents, all the way back at consent-decision time (D1).

## D4 — No global incident-scoped form

**Decision**: The global entry point has no incident-scoped analogue. `/o/{slug}/i/{number}/mcp`
remains the only way to mint a connection pinned to one incident.

**Rationale**: An incident-scoped connection's whole purpose (042 US4) is "here is exactly one
incident, nothing else" — a message a manager who already knows the organization and the incident
number sends to someone else. A directory-installed connector's very premise is that the installer
does *not* start from a known organization; asking them to also somehow name a specific incident
before knowing which org it lives in has no sensible UX and answers no story in this spec. Nothing
about this decision closes the door on it later — it is simply not needed to satisfy any
acceptance scenario here.

## D5 — Resource address shape: `{base}/mcp`, no versioning segment

**Decision**: The global resource is `{base}/mcp` — the connector's base with no `/o/{slug}`
segment, mirroring the per-org shape's own trailing `/mcp` exactly.

**Rationale**: Per the spec's own Assumptions, this string is never hand-typed by an end user (a
directory stores it once); the only real constraint is that it must not collide with the existing
`/o/:slug/mcp` and `/o/:slug/i/:number/mcp` route patterns, and it does not. Keeping the same
`/mcp` suffix keeps `buildResourceUrl`'s existing shape recognizable rather than inventing a
second naming convention for what is, underneath, the same transport.

## D6 — Enablement posture

**Decision**: No new flag. The global route registers inside the same `McpGatewayModule.register()`
gate as everything else, so it exists exactly when `MCP_GATEWAY_ENABLED=true` and 404s exactly
when it is not — the same kill switch, extended to cover one more route table entry.

**Rationale**: A second flag would be a second, redundant enablement decision for a route that
carries no different risk class than the ones already gated: same OAuth machinery, same
resource-binding, same membership re-verification. Per CLAUDE.md's deploy rules, actually pointing
a real connector-directory listing at this address is a separate operator decision (production
hosting, submission, branding) that this feature's code does not and should not gate — the
technical prerequisite being ready is not the same event as a listing going live.
