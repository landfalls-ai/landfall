# Data Model: Manager Incident Companion

Two kinds of thing live here.

**§1–§3 are new durable records** — three small tables holding the authorization-server state that Keycloak used to hold. This is the honest cost of removing the Keycloak dependency (research D2); feature 030 needed no tables only because an external identity provider held this state for it.

**§4 onwards are derived view shapes** — projections computed on demand from the existing event-sourced incident timeline. Nothing there is stored, and no incident data is copied anywhere.

No existing table is modified. Migration: `libs/persistence/prisma/migrations/0018_mcp_oauth`.

---

## §1 `McpOAuthClient` — a registered assistant application

A client application that registered itself (RFC 7591) or was pre-provisioned. **A registered client confers no access on its own**: a human must still sign in and consent.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid, pk | internal |
| `clientId` | text, unique | the OAuth `client_id` the SDK generates |
| `clientName` | text | self-declared by the client. **Attacker-controlled text.** Displayed as unverified on the consent screen; sanitized and length-capped on write |
| `redirectUris` | text[] | validated by `enforceSafeRegistration`: `https` any host, `http` **loopback only** (`127.0.0.1` / `[::1]` / `localhost`, any port — required for desktop clients, research D4), or a reverse-DNS custom scheme. Every other `http` host and every dangerous scheme (`javascript:`, `data:`, `file:`, …) refused |
| `grantTypes` | text[] | pinned to `['authorization_code','refresh_token']` |
| `responseTypes` | text[] | pinned to `['code']` |
| `tokenEndpointAuthMethod` | text | pinned to `'none'` (public client) |
| `scopes` | text[] | the scopes the client may ever request; a subset of `{mcp:read, mcp:ack}` |
| `createdAt` | timestamptz | |
| `lastUsedAt` | timestamptz, null | set when a grant is first issued to this client |
| `expiresAt` | timestamptz | registration expiry; a client never used within 30 days is swept |

**Not tenant-scoped**, and deliberately so: a client registers before it knows which organization a user will consent for, and the same application (one Claude installation) may be consented into several organizations. **Tenant scoping lives on the grant (§3), never on the client.** No RLS policy applies; access is by `clientId` only, and the record contains no tenant data.

Constraints: total row count capped by `MCP_DCR_MAX_CLIENTS` (default 500), enforced at registration; at the cap, registration fails closed.

## §2 `McpAuthorizationCode` — a one-time authorization code

Bridges the consent decision to the token exchange. Lives for **60 seconds**.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid, pk | |
| `codeHash` | text, unique | SHA-256 of the opaque code. **The code itself is never stored** |
| `clientId` | text, fk → `McpOAuthClient.clientId` | |
| `tenantId` | uuid | the organization consented for |
| `userId` | text | the human who consented |
| `redirectUri` | text | must match exactly at exchange |
| `codeChallenge` | text | PKCE `S256` challenge; validated by the SDK's token handler |
| `resource` | text | the resource URL the grant is pinned to (org-wide or incident-scoped) |
| `incidentId` | uuid, null | set only for an incident-scoped connection |
| `scopes` | text[] | exactly what the human ticked |
| `expiresAt` | timestamptz | issuedAt + 60 s |
| `consumedAt` | timestamptz, null | single use; a second exchange fails |

Single-use is enforced by a conditional update on `consumedAt IS NULL`, so two concurrent exchanges cannot both succeed. Expired and consumed rows are swept.

## §3 `McpGrant` — one manager's approved connection

The durable object behind "connected assistants" in the UI, and the unit of revocation.

| Field | Type | Notes |
|---|---|---|
| `id` | uuid, pk | the `grantId` stamped into every access token |
| `clientId` | text, fk → `McpOAuthClient.clientId` | |
| `tenantId` | uuid | **the organization this connection may read. Never widened after issue** |
| `userId` | text | the manager |
| `incidentId` | uuid, null | non-null ⇒ this connection may read that one incident only |
| `resource` | text | the resource URL; every request's path must match |
| `scopes` | text[] | `{mcp:read}` or `{mcp:read, mcp:ack}` |
| `refreshTokenHash` | text, null | SHA-256 of the **current** refresh token; rotated on every use |
| `previousRefreshHash` | text, null | the immediately-prior hash, kept for **reuse detection** |
| `createdAt`, `lastUsedAt` | timestamptz | `lastUsedAt` drives the "connected assistants" list |
| `expiresAt` | timestamptz | sliding, 30 days from last use |
| `revokedAt` | timestamptz, null | non-null ⇒ every token descended from this grant is dead |

**Revocation semantics**: setting `revokedAt` kills the grant. Refresh immediately fails. Already-issued access tokens are self-contained, so the bound is one access-token lifetime (30 min) in the worst case; in practice every request re-checks the grant, so revocation is immediate. SC-012 requires 5 minutes; the design gives seconds.

**Reuse detection**: presenting a refresh token matching `previousRefreshHash` means the token was replayed after rotation — the whole grant is revoked and an audit record written. This is the standard defence for public clients that cannot hold a secret.

`tenantId` is present, so RLS applies. But **note the dev caveat**: dev's database connection uses a superuser and RLS is inert there, so every query against these tables carries an explicit `tenantId` filter as the operative isolation, not as a redundancy (research D16.4).

---

## §4 Session scope (derived, never stored)

Recomputed from the access token **plus the database** on every request. This is the successor to 030's `MobileSessionScope`, with two changes: it derives from a connector credential rather than any session token, and it no longer materialises every incident id in the tenant (research D16.2).

| Field | Derivation |
|---|---|
| `sub`, `displayName`, `kind` | verified token + the user record; `kind` is `member` or `guest` |
| `tenantId` | the grant's tenant, **cross-checked against the organization resolved from the request path**; a mismatch is refused |
| `slug` | the request path |
| `scopes` | the grant's scopes ∩ the token's scopes |
| `grantId` | for revocation checks and audit |
| `incidentScope` | `'organization'`, or `{ incidentId }` for an incident-scoped connection |
| `membershipOk` | an active membership row, re-read under `withTenant` **on every request** |

Authorization for a specific incident is decided at **reference-resolution time** by a targeted, indexed lookup within the tenant — not by pre-loading a visibility list. Members see their organization's incidents; an incident-scoped connection sees exactly one.

## §5 `IncidentRef` (derived)

The only way an incident is named, in either direction. **Never a raw identifier** (FR-030).

| Field | Notes |
|---|---|
| `displayId` | `{organization} {number}` — e.g. `Acme 42`, from `formatIncidentDisplayId` (031) |
| `number` | the stable per-organization integer |
| `title` | human title |

Resolution input accepts the full display id, a bare number, or a distinctive title substring; resolution is tenant-scoped; more than one match yields a **disambiguation list**, never a guess (research D9).

## §6 `Confidence` (derived)

Attached to every element of a brief.

```
'established' | 'working-theory'          // 'excluded' items are removed, never labelled
```

with a companion `basis`:

| `basis` | Meaning | Classification |
|---|---|---|
| `recorded-fact` | a property of the event log — opened-at, lifecycle, severity as declared, participants present, on-call roster, approval pending | `established` |
| `admitted-claim` | passed 034's `decideAdmission` | `established` |
| `verified-observation` | an `observation` whose descriptor the platform re-resolved | `established` |
| `staged-claim` | asserted, not corroborated; carries 034's `shortfall.text` | `working-theory` |
| `agent-hypothesis` | an agent's hypothesis with no human in the chain | `working-theory` |
| `gate-disabled` | the organization has not enabled corroboration, so nothing claim-shaped can be established | `working-theory` |

Quarantined content (029) never appears with any classification — it is filtered out before classification runs.

## §7 `ManagerBriefView` (derived — the hero shape)

```
incident:            IncidentRef
severity:            { value, confidence }
lifecycle:           { value: 'ongoing'|'resolved'|'closed', confidence }
startedAt, elapsed, lastUpdated
impact:              { statement, confidence } | { unknown: true }
containment:         { state: 'contained'|'mitigating'|'degrading'|'unknown', detail?, confidence }
ownership:           { engaged: [{ name, role, doing }],
                       expectedNotJoined: [{ name, role }],
                       confidence }
pendingDecisions:    PendingDecisionView[]
workingTheories:     [{ statement, basis, whatWouldEstablishIt }]     // never elsewhere
unknowns:            string[]                                        // explicit questions, not omissions
stakeholderUpdate:   string        // established facts only, fixed templates
confidenceNote:      string        // how to read the labels; states whether the gate is on
coverage:            { window, eventsConsidered, truncated }          // FR-026
presentationRules:   string[]      // instructions to the receiving assistant (FR-025)
```

Invariants, each a test:

1. Every `confidence: 'working-theory'` element appears **only** inside `workingTheories`.
2. `stakeholderUpdate` is derivable from `established` elements alone — no string in it originates from a working theory.
3. No quarantined content appears anywhere.
4. When the corroboration gate is off, no element has `basis: 'admitted-claim'`, and `confidenceNote` says the gate is off.
5. Identical recorded state ⇒ byte-identical view (SC-006).
6. No UUID-shaped string appears anywhere in the serialized view (SC-013), asserted by `redact`.

## §8 `PendingDecisionView` (derived)

```
kind:        'remediation-proposal' | 'decision-request'
track:       'fast-stabilization' | 'production-mitigation' | null   // feature 027
whatItWouldDo:      string        // outcome terms, not commands
whatItWouldAffect:  string
state:       'awaiting-approval'                                    // always; never approved/executed here
proposedBy:  string               // display name
actionableIn: 'war-room'                                            // constant — never from the connector
```

## §9 `ManagerAcknowledgement` (derived from one event)

The only write. Event `incident.manager.acknowledged`, payload `{ displayName, kind: 'member', note?: string ≤ 280 }`.

Appended to the existing incident timeline, so it is attributed, ordered, replayable, visible in the room feed, and included in the postmortem for free. **No new table, no state field, no lifecycle or severity change** (FR-037).

---

## What is deliberately *not* modelled

- **No mobile session record.** Sessions are token-derived and ephemeral; the durable object is the grant.
- **No copy of incident data.** Every read is a projection of the existing event store (FR-043).
- **No per-user "has seen" state.** Acknowledgement is an event, not a flag.
- **No error-budget or service-level data** in the brief — deferred (spec Clarifications), and the first candidate extension.
