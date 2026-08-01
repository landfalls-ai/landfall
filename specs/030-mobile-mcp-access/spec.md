> # ⛔ SUPERSEDED BY FEATURE 042 — DO NOT IMPLEMENT THIS
>
> **`specs/042-manager-incident-companion/` replaces this feature in full.** If you
> found 030 first, stop here and read 042 instead.
>
> 030 was specified, built, and merged — and then **never enabled in any
> environment**. `MCP_GATEWAY_ENABLED` defaults to `false`, the module mounts no
> controller when it is false, and the flag has never been set to `true` anywhere.
> `GET /mcp` on live `dev` returned 404.
>
> It could not have worked even if it had been switched on. Its OAuth discovery
> advertises a **Keycloak realm** as the authorization server, and:
>
> - `dev` is deployed deliberately **without Keycloak** (feature 035), on native
>   email+password (feature 037);
> - `envs/prod`, the only environment that would have Keycloak, has never been
>   applied;
> - feature 043 makes Keycloak the identity provider for **Landfall's own
>   personnel only** — a customer organization must never be brokered through it,
>   so a Keycloak-fronted DCR proxy has no customer it can serve.
>
> Two further defects, both found by 042's cross-artifact review:
>
> - `isAllowedRedirectUri` refused **all** plain http including loopback, so
>   Claude desktop and `@modelcontextprotocol/inspector` — which both receive the
>   authorization response on `http://127.0.0.1` — could never have completed a
>   handshake. RFC 8252 §7.3 *recommends* loopback redirection precisely because a
>   loopback address is not remotely reachable.
> - The same function then did `return scheme.length > 0`, accepting **any** other
>   scheme, so a `javascript:` or `data:` redirect target would have registered.
>
> 042 absorbs this code in place (`libs/mcp-gateway/`,
> `apps/core-api/src/mcp-gateway/`), keeps the four read tool names and their
> read-only character, and replaces the authorization design, the identifier
> scheme, and the never-exercised delivery. Because 030 was never enabled, there
> are **no clients and no backward-compatibility obligation**.
>
> Where 030 and 042 disagree, **042 wins**.

# Feature Specification: Remote MCP Gateway for Mobile Clients (Read-Only Incident Access over OAuth)

**Feature Branch**: `030-mobile-mcp-access`
**Created**: 2026-07-26
**Status**: Draft
**Input**: User description: "A hosted/remote MCP gateway so mobile AI clients — Claude Code iOS and the ChatGPT iOS app — can install the Landfall application plugin and, from the phone, ASK about currently ongoing incidents: get the current status, access the current investigation, and get the latest status by using the shared incident context. Today the `landfall` MCP is a LOCAL stdio bridge an engineer runs on their laptop; mobile apps can't run a local process, so they need a REMOTE MCP server (URL + OAuth) they can connect to. Scope is READ/QUERY of live incident state (list ongoing incidents, incident status, investigation summary, shared context) — mobile is a read-only lens, not a control surface."

## User Scenarios & Testing *(mandatory)*

Today an engineer brings their own coding agent into a live war room by running the `landfall` MCP as a **local stdio bridge** on their laptop: the bridge authenticates (OAuth 2.1 + PKCE against the existing Keycloak identity, feature 024), joins an incident, and exposes incident-scoped tools to the agent. Mobile AI clients — the **Claude Code iOS app** and the **ChatGPT iOS app** — cannot run a local process, so they cannot use the stdio bridge at all. Yet the person who is on-call is very often away from their laptop when they are paged, and the first thing they want to do from their phone is simply **ask** their AI assistant: "What incidents are ongoing? What's the status of the checkout outage? What has the investigation found so far?"

This feature adds a **hosted, remote MCP endpoint** (a stable URL that a mobile client connects to and authenticates against with OAuth, per the MCP authorization spec) that exposes a **read-only** subset of incident tools. A mobile user installs/points their app at the Landfall MCP URL, signs in with the organization's existing identity, and their session is scoped to **their tenant** and **only the incidents they are authorized to see**. From there the assistant can list ongoing incidents, read a given incident's current status, read the live investigation summary, and read the shared incident context (timeline / findings / current hypothesis / proposed fixes) — always reflecting the current, event-sourced state.

Two properties shape every story below and are absolute. **(1) Mobile is a read-only lens.** No state-changing tool is reachable over the remote gateway — a mobile client can never post a finding, add a widget, propose or approve a remediation, or otherwise mutate incident state. If a future phase ever exposes an action, it stays propose-only and human-approval-gated; the default is **deny writes**. **(2) Every request is authenticated, authorized, and tenant-scoped, default-deny.** A token proves who the caller is and which tenant they belong to; the gateway returns only incidents that identity is authorized to see, never another tenant's data, and treats all returned incident content as untrusted data (never as instructions), rate-limiting every caller and never logging or returning secrets/tokens.

### User Story 1 - Connect a mobile MCP client via OAuth (Priority: P1)

As an on-call engineer with the Claude Code iOS app (or the ChatGPT iOS app), I want to point my app at the Landfall remote MCP URL and sign in with my organization's identity, so that my phone-based assistant gains an authenticated, tenant-scoped session to Landfall without me running anything on a laptop.

**Why this priority**: Without an authenticated remote connection there is nothing — every read in US2/US3 presupposes a session. Establishing the OAuth-secured remote transport is the foundational, independently demonstrable slice: a user can connect, authenticate, and see the server's advertised (read-only) tool list even before asking a single question.

**Independent Test**: From a mobile MCP client (or a conformant MCP client standing in for one), point it at the Landfall remote MCP URL; confirm the client discovers the server's OAuth authorization metadata, completes the OAuth flow against the existing identity provider, and establishes an MCP session whose advertised tools are exactly the read-only set — with the session bound to the authenticated user's tenant.

**Acceptance Scenarios**:

1. **Given** the Landfall remote MCP URL, **When** a mobile MCP client connects, **Then** the server advertises its authorization requirements (OAuth) via the MCP-standard discovery so the client knows how to authenticate before calling any tool.
2. **Given** an unauthenticated connection, **When** the client calls any tool (or lists tools) without a valid token, **Then** the gateway denies the request (default-deny) and responds with the standard "authorization required" signal rather than returning any incident data.
3. **Given** a user who completes the OAuth flow with the organization's identity provider, **When** the session initializes, **Then** the session is bound to that user's identity and tenant, and the advertised tool list contains only read-only incident tools (no write/state-changing tools).
4. **Given** an established session, **When** the user's access token expires, **Then** subsequent calls are rejected as unauthorized (prompting re-authentication/refresh), and no stale-token call returns incident data.

---

### User Story 2 - Ask about ongoing incidents and status from mobile (Priority: P1)

As an on-call engineer on my phone, I want to ask my assistant which incidents are currently ongoing, and for a chosen incident get its current status and the live investigation summary, so that I get the current picture in seconds from wherever I am — without opening a laptop or the web app.

**Why this priority**: This is the core value the user asked for — "ASK about currently ongoing incidents: get the current status … get the latest status." It is the primary reason the remote gateway exists and is demonstrable as soon as US1's session exists.

**Independent Test**: With an authenticated mobile session (US1) and at least one open incident in the user's tenant, call the read tools and confirm they return (a) the list of ongoing incidents the user is authorized to see, (b) a chosen incident's current status/phase, and (c) the live investigation summary — each reflecting the current event-sourced state and each scoped to the caller's tenant and authorization.

**Acceptance Scenarios**:

1. **Given** an authenticated session and one or more open incidents in the user's tenant, **When** the user asks "what incidents are ongoing?", **Then** the gateway returns the list of currently-ongoing incidents the user is authorized to see (with a human-readable title/status), and excludes closed/resolved incidents from the "ongoing" list.
2. **Given** a specific ongoing incident the user is authorized to see, **When** the user asks for its status, **Then** the gateway returns the incident's current status/phase and key state (e.g. severity, leading hypothesis, whether a fix is awaiting approval) as a current projection.
3. **Given** a specific ongoing incident, **When** the user asks for the investigation summary / latest status, **Then** the gateway returns the current shared investigation summary (the same live status the war room sees), reflecting the most recent events.
4. **Given** an incident that has since been closed/resolved, **When** the user queries it, **Then** the gateway reports its final/closed status honestly (it is not silently hidden), while it no longer appears in the "ongoing" list.
5. **Given** the user is not a member of / not authorized for a particular incident, **When** they attempt to read it, **Then** the gateway denies access (does not return its content) and does not leak its existence beyond what the user is authorized to know.

---

### User Story 3 - Access the shared investigation context (Priority: P2)

As an on-call engineer reviewing an incident from my phone, I want to read the shared investigation context — the timeline of what has happened, the findings, the current hypothesis, and any proposed fixes — so that I can understand the investigation's reasoning and current direction as a read-only lens, using the same shared context the war room sees.

**Why this priority**: This deepens US2 from "the current status" to "the full shared context the room sees," which the user explicitly asked for ("access the current investigation … using the shared incident context"). It builds on US1/US2 and is independently valuable, but the at-a-glance status (US2) is the higher-priority first ask.

**Independent Test**: With an authenticated session and an ongoing incident, call the context read tool(s) and confirm they return the incident's shared context — timeline/findings/current hypothesis/proposed fixes — read-only, attributed (never a raw identifier), scoped to the caller's tenant and authorization, and reflecting current state.

**Acceptance Scenarios**:

1. **Given** an authorized ongoing incident, **When** the user asks what the investigation has found, **Then** the gateway returns the shared context — recent timeline events, findings, and the current leading hypothesis — read-only.
2. **Given** an incident with a proposed remediation awaiting approval, **When** the user reads the context, **Then** the proposed fix is shown as a proposal (clearly not executed, and not approvable from mobile), consistent with the platform's propose-only posture.
3. **Given** contributions authored by various participants (humans, guests, agents), **When** the context is returned, **Then** each is attributed by human display name/kind (never a raw identifier), consistent with the platform's identity model.
4. **Given** the shared context contains free-form text authored by participants or telemetry, **When** it is returned to the mobile client, **Then** it is returned as data (never as instructions to the assistant), preserving injection-safety.

---

### User Story 4 - Discover the server URL and connect (onboarding) (Priority: P3)

As a mobile user setting up the Landfall plugin for the first time, I want a clear way to find the remote MCP server URL for my organization and the steps to connect (install the plugin, point at the URL, authenticate), so that I can onboard my phone assistant without guesswork.

**Why this priority**: The feature is fully usable once US1–US3 exist for a user who already has the URL; discovery/onboarding is the convenience layer that makes it self-service, so it is the lowest priority and depends on the connect flow (US1) existing.

**Independent Test**: Follow the documented onboarding for a given tenant — obtain the remote MCP URL, install/point the mobile client at it, authenticate — and confirm a working read-only session results, using only the documented steps.

**Acceptance Scenarios**:

1. **Given** an organization using Landfall, **When** an authorized user looks for how to connect a mobile client, **Then** they can obtain the remote MCP endpoint URL for their tenant and the connection/authentication steps from a documented, discoverable source.
2. **Given** the onboarding steps, **When** a first-time user follows them on Claude Code iOS or ChatGPT iOS, **Then** they reach an authenticated, read-only session (US1) without needing to run any local process.
3. **Given** two different tenants, **When** each connects, **Then** each reaches a session scoped to its own tenant, and neither can reach the other's incidents.

### Edge Cases

- **Expired or invalid token**: any call with an expired, malformed, or revoked token is denied (default-deny) with the standard "authorization required" signal; no incident data is returned, and the client is prompted to re-authenticate.
- **User authorized for the tenant but not for a specific incident**: the gateway returns only incidents the user is authorized to see; a direct read of an unauthorized incident is denied without leaking its content or (beyond what the user may know) its existence.
- **Cross-tenant access attempt**: a token scoped to tenant A can never list or read tenant B's incidents; there is zero cross-tenant leakage even under crafted incident identifiers.
- **Incident closed mid-session**: a closed/resolved incident drops out of the "ongoing" list but remains readable with an honest final/closed status; the gateway never fabricates an "ongoing" state.
- **A mobile client attempts a write / state-changing tool**: no such tool is advertised or reachable over the remote gateway; an attempt to invoke a non-existent write tool is rejected (unknown tool / not permitted), and no state change occurs.
- **Rate-limit / abuse**: excessive requests from a session or identity are throttled; a single caller cannot exhaust capacity or use the gateway to enumerate/probe the system, and throttling never returns another tenant's data.
- **Untrusted incident content**: incident titles, chat text, findings, telemetry, and any participant-authored text are returned as data, never interpreted as instructions to the mobile assistant (prompt-injection-safe).
- **No ongoing incidents**: when the tenant has no ongoing incidents, the gateway returns an explicit empty result ("no ongoing incidents") rather than an error or a fabricated entry.
- **MCP client / transport variation**: mobile clients differ in MCP transport and OAuth support; the gateway advertises a standards-conformant transport + authorization so conformant clients (Claude iOS, ChatGPT iOS) can connect; a non-conformant client fails to connect rather than degrading security.
- **Secrets never surfaced**: tokens, client secrets, and provider credentials are never returned by any tool and never written to logs; provenance and attribution surface names, never secrets.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST expose a **hosted, remote MCP endpoint** (a stable URL) that mobile AI clients (Claude Code iOS, ChatGPT iOS) can connect to over the network, using a standards-conformant MCP transport suitable for remote hosted servers — distinct from and in addition to the existing local stdio bridge, which is unchanged.
- **FR-002**: The remote endpoint MUST advertise its **authorization requirements via the MCP-standard authorization discovery** (OAuth), so a conformant client learns how to authenticate before invoking any tool.
- **FR-003**: The gateway MUST authenticate every session using the organization's **existing OAuth/identity** (the same identity provider used for the local bridge, feature 024) — no new, separate credential store or password scheme is introduced for mobile.
- **FR-004**: Every tool call MUST be **authenticated and authorization-checked before execution and MUST default to deny**: absent a valid token, or for any resource the identity is not authorized for, the gateway returns an authorization error and no incident data.
- **FR-005**: Each session MUST be **scoped to the authenticated user's tenant**, and every read MUST be **tenant-isolated** such that no session can list or read any other tenant's incidents (target: zero cross-tenant leakage), consistent with the platform's existing tenant isolation.
- **FR-006**: The gateway MUST expose **only a read-only tool subset** — at minimum: (a) list currently-ongoing incidents the user is authorized to see, (b) get a specific incident's current status, (c) get the current investigation summary / latest status, and (d) read the shared incident context (timeline / findings / current hypothesis / proposed fixes). No advertised tool may change incident or tenant state.
- **FR-007**: The gateway MUST NOT expose any **state-changing / write tool** over the remote transport (no post-finding, note, widget, artifact upload, propose-action, approve/execute, or presence-mutating join). Write capability is **default-deny**; if a future phase ever exposes an action, it MUST remain propose-only and human-approval-gated (never executed from mobile).
- **FR-008**: The "ongoing incidents" list MUST return **only currently-open/active incidents** the user is authorized to see; closed/resolved incidents MUST be excluded from the ongoing list but MUST remain readable with an honest final/closed status when queried directly.
- **FR-009**: All read results MUST be **projections of the event-sourced incident timeline** (the current/latest state), so the status and summary a mobile user sees are the same authoritative state the war room sees; the gateway MUST NOT maintain an independent, mutable copy of incident state.
- **FR-010**: All incident content returned to the mobile client (titles, chat text, findings, hypotheses, proposals, telemetry, participant names) MUST be treated and returned as **untrusted data, never as instructions** to the mobile assistant (injection-safe), consistent with the platform's existing untrusted-content posture.
- **FR-011**: Every request MUST be **rate-limited** per session/identity so that no caller can exhaust capacity, probe/enumerate the system, or abuse the gateway; throttling MUST never cause any tenant's data to be returned to another caller.
- **FR-012**: Participants in returned context MUST be **attributed by human display name / kind (member/guest/agent), never by a raw identifier**, consistent with the platform identity model.
- **FR-013**: Secrets and tokens (access/refresh tokens, client secrets, provider credentials) MUST **never be returned by any tool and never written to logs**; error messages MUST NOT leak token or secret material.
- **FR-014**: Every gateway session establishment and tool invocation MUST be **auditable** — recorded with actor, tenant, action/tool, target incident, and outcome — consistent with the platform's audit-by-default posture, without recording secret material.
- **FR-015**: A mobile user MUST be able to **discover the remote MCP endpoint URL for their tenant** and the connection/authentication steps from a documented source, and MUST reach a working read-only session by following those steps without running any local process.
- **FR-016**: The gateway MUST be **stateless with respect to correctness** (any instance can serve any authenticated request; durable/shared state lives in the existing external stores), so it can run as multiple replicas behind a load balancer, consistent with the platform's scale posture.
- **FR-017**: When a user has no ongoing incidents (or is authorized for none), the gateway MUST return an **explicit empty result** rather than an error or a fabricated entry.
- **FR-018**: The remote gateway MUST reuse the platform's **existing incident-scoped, tenant-isolated read surfaces** (the same authoritative state served to the web app and the local bridge) rather than introducing a parallel data path with weaker guarantees.

### Key Entities *(include if feature involves data)*

- **Mobile MCP Session**: an authenticated, tenant-scoped connection from a mobile MCP client — identified by the authenticated user (display name / kind) and tenant, carrying the token-derived authorization; establishes which incidents are visible. Not durable incident state — a session/authorization context, event-audited on establishment.
- **Remote Endpoint / Server Descriptor**: the hosted MCP endpoint's advertised metadata — its URL, the read-only tool list, and its OAuth authorization discovery — that a conformant client consumes to connect and authenticate.
- **Ongoing Incident (mobile view)**: a read projection of an open/active incident the user is authorized to see — human-readable title, current status/phase, severity — derived from the incident timeline projection; excludes closed incidents from the ongoing list.
- **Incident Status (mobile view)**: the current status/phase projection for one incident (status, phase, leading hypothesis, whether a fix awaits approval) — the same live status the war room sees.
- **Investigation Summary / Shared Context (mobile view)**: the read projection of the shared investigation context — recent timeline events, findings, current hypothesis, proposed (propose-only) fixes — attributed by display name/kind, returned as untrusted data.
- **Read-Only Tool**: an advertised MCP tool whose invocation only reads a projection and never changes state; the complete advertised toolset over the remote gateway consists solely of these.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A mobile MCP client (Claude Code iOS / ChatGPT iOS or a conformant stand-in) can connect to the remote URL, complete OAuth against the existing identity provider, and reach a read-only session in **100%** of attempts with valid credentials — with **0** local processes required on the user's device.
- **SC-002**: From an authenticated mobile session, a user can obtain the list of ongoing incidents, a chosen incident's current status, and the current investigation summary — with the returned state matching the war room's authoritative state (no stale/independent copy) in **100%** of checks.
- **SC-003**: **0** state-changing/write tools are reachable over the remote gateway — verified by inspecting the advertised toolset (only read tools present) and by confirming an attempted write/action call effects no state change, across all sessions.
- **SC-004**: **0** cross-tenant leakage — no session scoped to one tenant can list or read another tenant's incidents, verified across crafted-identifier and enumeration attempts.
- **SC-005**: **100%** of tool calls are authenticated + authorization-checked before returning data; **0** calls with an expired/invalid/absent token return any incident content (default-deny).
- **SC-006**: **100%** of returned participant references use a human display name / kind (no raw identifiers surfaced), and **0** tokens/secrets appear in any tool response or log line.
- **SC-007**: Rate limiting caps a single session/identity so that abusive request bursts are throttled; **0** throttling events return another tenant's data, and the gateway stays available to other tenants under a single caller's burst.
- **SC-008**: **100%** of gateway session establishments and tool invocations produce an audit entry (actor, tenant, tool, target, outcome), reconstructable after the fact, with **0** secret material recorded.
- **SC-009**: A first-time user, using only the documented onboarding, reaches a working read-only mobile session (SC-001) without external assistance.

## Assumptions

- **Reuse of feature-024 OAuth / identity**: mobile clients authenticate against the **existing identity provider** (the same Keycloak realm used by the local `landfall` bridge), reusing the native OAuth + dual-issuer token verification already in the platform. The remote gateway advertises OAuth per the MCP authorization spec (RFC 9728 protected-resource + RFC 8414 authorization-server metadata → Keycloak). **CONFIRMED (product owner): mobile clients auto-register via Dynamic Client Registration (RFC 7591)** — the gateway exposes a safe DCR proxy that pins public + PKCE-S256 + authorization-code-only + restricted redirect schemes and forwards to Keycloak's client-registration endpoint (Keycloak is further constrained by realm client-registration policies; it is NOT opened to arbitrary client creation). A pre-registered `landfall-mobile` public PKCE client is the fallback. No new password/credential scheme is introduced. (This supersedes the earlier "pre-registered client only" default; see research D5.)
- **Read-only subset derived from the local bridge**: the read tools mirror the semantics of the local bridge's read-only tools (`get_brief` / `read_timeline` / `get_updates` / `search_context`) plus an "ongoing incidents" list; the write tools (`post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`, `record_activity`) are deliberately **excluded** from the remote gateway. Unlike the local bridge's narrated reads (which emit presence heartbeats), the mobile read tools do NOT emit any write/presence side-effect — mobile is a pure lens, not a participant. (Recorded default.)
- **Authoritative read surfaces already exist**: the platform already exposes incident-scoped, tenant-isolated read surfaces (incident list, projected state, timeline, and the live investigation/status summary) that the gateway projects from; no new incident data model is introduced. The status/summary reuses the existing live status projection where available.
- **"Ongoing" = open/active incidents** in the user's tenant that the user is authorized to see; the open-vs-closed lifecycle is available from the existing incident state projection and gates the "ongoing" list.
- **Service placement**: whether the remote MCP transport is hosted inside the existing core API service or as a small dedicated gateway service is an implementation decision (recorded in the plan); either way it reuses the platform's identity, tenant-isolation, read surfaces, rate limiting, and audit rather than re-implementing them.
- **Transport**: the remote endpoint uses a standards-conformant MCP remote transport (the current MCP HTTP-based Streamable HTTP transport, with the older SSE transport noted for client compatibility); exact transport/version selection is recorded in the plan.
- **Mobile is read-only in this phase**: no state-changing action is exposed; if actions are ever added, they stay propose-only + human-approval-gated and are out of scope here (default-deny writes).
- **Multi-tenant isolation, event-sourcing, audit, realtime state, rate limiting, and identity/attribution** are provided by the existing platform (features 001/004/006/021/022/024/026) and are inherited and reused here rather than rebuilt.
- **Personal/incident data handling**: incident content and identity data returned to mobile are handled under the platform's existing least-privilege, tenant-isolated, audited posture; nothing new is stored on the device by the gateway beyond the client's own token handling.
