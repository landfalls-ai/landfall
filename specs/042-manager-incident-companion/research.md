# Research: Manager Incident Companion

Phase 0 — decisions and rationale. The spec carries no `[NEEDS CLARIFICATION]` markers; every open question was answered by the authoring agent under the autonomy rule and is recorded in `spec.md`'s `## Clarifications` **pending human review**. This file records the engineering reasoning behind those answers, plus the decisions that are purely internal to the plan.

**Decisions flagged for human confirmation before implementation**: **D2** (Landfall becomes its own authorization server), **D3** (a distinct, narrower credential family), **D15** (acknowledgement as the one write), **D14** (ChatGPT compatibility aliases). D2 and D3 together define the trust boundary of a public, internet-facing authentication surface and should be reviewed as one unit.

---

## D0 — What was verified about feature 030 before deciding anything

Both blockers were confirmed against the repository and the live deployment, not inferred:

| Claim | Evidence |
|---|---|
| The endpoint exists in code | `apps/core-api/src/mcp-gateway/` (controller, service, reader, throttle guard) + `libs/mcp-gateway/` (tools, mapping, redact, oauth) — ~1 850 lines including tests, wired at `app.module.ts` via `McpGatewayModule.register()` |
| The endpoint is not mounted anywhere | `McpGatewayModule.register()` returns empty `controllers`/`providers` unless `process.env.MCP_GATEWAY_ENABLED === 'true'`; `config.schema.ts` defaults it to `'false'`; the string `MCP_GATEWAY_ENABLED` appears in **no** Terraform env or SSM parameter. `GET /mcp` on live dev returns 404. |
| Its sign-in path cannot run on dev | `McpGatewayService.keycloakIssuer()` and both metadata builders derive every OAuth endpoint from `KEYCLOAK_URL`/`KEYCLOAK_REALM`; `register()` forwards DCR to `${KEYCLOAK_URL}/realms/${realm}/clients-registrations/openid-connect`. `deploy/aws/envs/dev/main.tf` sets `deploy_keycloak = false`, and `KEYCLOAK_URL` falls back to the schema default `http://localhost:8080`, which does not exist on that instance. |
| `envs/prod` (which would have Keycloak) has never been applied | `specs/OPEN-WORK.md` §5.1 |

One thing 030 got **right** and that survives unchanged: `verifyLandfallToken` in `libs/auth` is genuinely dual-issuer and already accepts the native HS256 session token. The Keycloak dependency was never in token *verification*; it was entirely in **token issuance and discovery** — the authorization-server half. That is exactly the half this feature replaces.

Three further defects were found in 030's shipped code while reading it; each is fixed here rather than carried forward (see D16).

---

## D1 — Disposition of feature 030: supersede in place, absorb the code

**Decision**: 042 takes over `libs/mcp-gateway/` and `apps/core-api/src/mcp-gateway/`. 030's four read tools keep their names (`list_incidents`, `get_incident_status`, `get_investigation_summary`, `read_shared_context`) and their read-only character. Its pure read-only gate (`tools.ts` `isReadOnlyTool`, `mapping.ts` `dispatchTool`), its redaction pass, and its safe-registration policy (`oauth.ts` `enforceSafeRegistration`) are kept and extended. Its Keycloak-derived discovery builders (`buildProtectedResourceMetadata`, `buildAuthorizationServerMetadata`) and its Keycloak DCR proxy are **removed**. `specs/030-mobile-mcp-access/` becomes historical; where the two disagree, 042 wins.

**Rationale**: The operator chose a full fresh spec treating 030 as prior art to supersede or absorb. Forking into a parallel gateway would leave two internet-facing MCP surfaces, of which one would be dead code that still compiles and still has a mount point — precisely the failure mode that produced this feature. Absorbing keeps one surface, one enforcement point, and one thing to switch on.

**What this means for 030's shipped code, concretely**:

| 030 artifact | Disposition in 042 |
|---|---|
| `libs/mcp-gateway/src/tools.ts` | **Extended** — the four tools stay; `get_manager_brief`, `list_open_decisions`, and (gated) `acknowledge_incident` are added; `isReadOnlyTool` is split into `isTool` + `isReadOnlyTool` so the write gate stays a single, testable predicate |
| `libs/mcp-gateway/src/mapping.ts` | **Extended** — same dispatch shape; the incident-id gate becomes a reference-resolution + authorization gate |
| `libs/mcp-gateway/src/redact.ts` | **Kept and strengthened** — must now also assert no raw UUID appears anywhere in a serialized result (SC-013) |
| `libs/mcp-gateway/src/oauth.ts` | **Split** — `enforceSafeRegistration` (the policy) is kept and becomes the pre-filter in front of the SDK's registration handler; both metadata builders are deleted (the SDK generates metadata) |
| `libs/mcp-gateway/src/types.ts` | **Rewritten** — `incidentId: string` (raw UUID) is replaced by `incidentRef` / `displayId` throughout; manager-brief and pending-decision view types are added |
| `apps/core-api/src/mcp-gateway/mcp-gateway.controller.ts` | **Rewritten** — hand-rolled discovery routes and the DCR proxy route are replaced by the SDK's auth router; the transport route keeps its shape |
| `apps/core-api/src/mcp-gateway/mcp-gateway.service.ts` | **Rewritten in its auth half, kept in its dispatch half** — `resolveScope` keeps the "tenant from slug under RLS, never from a claim" property (which is correct and important) but stops accepting general session tokens |
| `apps/core-api/src/mcp-gateway/incident-reader.ts` | **Extended** — same read-facade role; adds the manager projections; fixes the unbounded reads (D16) |
| `apps/core-api/src/mcp-gateway/mcp-throttle.guard.ts` | **Kept** |
| `libs/mcp-gateway/test/*` | **Kept and extended**; the four existing gate tests remain valid |

**Alternatives rejected**: A delta spec on top of 030 — rejected by the operator, and it would have inherited an authorization design that cannot run. A second `libs/manager-companion` beside the gateway — rejected: two catalogs, two dispatchers, two places to get the write gate wrong.

---

## D2 — Authentication without Keycloak: Landfall is its own authorization server  ⚑ FLAGGED

**Decision**: Landfall's core API becomes the **OAuth 2.1 authorization server for its own MCP resource**, using the authorization-server implementation that ships inside the MCP TypeScript SDK Landfall already depends on. `KEYCLOAK_URL` leaves the connector's code path entirely.

The SDK at the pinned version (`@modelcontextprotocol/sdk@1.29.0`, already a core-api dependency) ships `server/auth/` containing:

- `mcpAuthRouter({ provider, issuerUrl, baseUrl, scopesSupported, resourceName, resourceServerUrl })` — an Express handler that installs `/authorize`, `/token`, `/register` (RFC 7591), `/revoke` (RFC 7009), and **both** metadata documents (RFC 8414 authorization-server, RFC 9728 protected-resource), with `express-rate-limit` applied by default;
- `requireBearerAuth({ verifier, requiredScopes, resourceMetadataUrl })` — the bearer middleware that produces the `401 WWW-Authenticate: Bearer resource_metadata="…"` challenge clients discover from;
- the `OAuthServerProvider` and `OAuthRegisteredClientsStore` interfaces — the two seams an application implements.

So the protocol machinery — metadata documents, PKCE `S256` validation, code and token endpoint semantics, registration request validation, revocation — is **adopted**, not written. Landfall implements exactly two adapters and one screen:

1. **`LandfallClientsStore` implements `OAuthRegisteredClientsStore`** — `getClient` / `registerClient` over a new Prisma table, with `enforceSafeRegistration` (kept from 030) applied first (D4).
2. **`LandfallOAuthProvider` implements `OAuthServerProvider`**:
   - `authorize(client, params, res)` → **302 to the existing web SPA's consent route**, carrying the request parameters in a signed, short-lived state envelope. It does **not** authenticate anyone itself.
   - `challengeForAuthorizationCode`, `exchangeAuthorizationCode`, `exchangeRefreshToken`, `verifyAccessToken`, `revokeToken` → the token lifecycle described in D3.
3. **A consent screen in the existing SPA** (D5). It requires an ordinary Landfall login. **That is the whole Keycloak-independence trick**: user authentication is delegated to the application's own session, so the connector inherits whichever sign-in method the environment has — native email+password (037) on dev, an enterprise IdP where one is configured, and anything added later — without a line of connector code changing.

**Rationale**: This is the only option whose behaviour is independent of which identity provider an environment happens to deploy, which is the exact failure that made 030 undeliverable. It also satisfies Principle I honestly: the infra-shaped capability (an OAuth 2.1 AS with DCR and PKCE) is **adopted from a maintained library**, and the only Landfall-specific code is the two adapters that must be Landfall-specific by definition — who the user is, and what the credential means.

**Alternatives rejected**:

| Alternative | Why rejected |
|---|---|
| **Deploy Keycloak on dev** (make 030 work as written) | 035 excluded Keycloak from dev deliberately: a t4g.small under a hard $200 cap. It also inverts the dependency — every future environment would need an IdP to have a phone connector. And prod, the environment that would have it, has never been applied. |
| **`ProxyOAuthServerProvider` to an external AS** (the SDK also ships this) | Still requires an AS to exist. Identical dependency, one indirection further away. Worth revisiting only if Landfall later adopts a hosted IdP for all environments. |
| **An incident-scoped bearer token in the spirit of 037's share links, pasted into the client** | Tempting — 037's mint/redeem/single-use pattern is proven, and it is genuinely incident-scoped. Rejected on three grounds: (1) Claude and ChatGPT connectors expect OAuth discovery, and a pasted secret is a degraded path that some clients will not offer at all; (2) MCP's authorization guidance is explicit that access tokens must not travel in URI query strings, which is where a pasted link would put it; (3) a manager copying a long-lived bearer token between apps on a phone is a credential-handling pattern we should not teach. **Its good idea is kept**: 037's incident-scoping is preserved as the *resource binding* in D10, and its share-link ergonomics become the "connect your assistant to this incident" link. |
| **No authentication, rely on an unguessable URL** | Non-starter for tenant data. |
| **Hand-roll the AS endpoints** | Principle I violation with no upside, given the SDK ships them. Also the single most likely place to introduce a subtle authorization bug on a public endpoint. |

**Residual risk, stated**: Landfall now owns an authorization server's correctness. The mitigations are that the protocol layer is library code, the credential it mints is deliberately narrow (D3), the registration shape is pinned (D4), and the whole surface has a one-action kill switch (D13).

---

## D3 — The connector credential is a distinct, narrower family than a session  ⚑ FLAGGED

**Decision**: The access token minted by the connector is **not** a Landfall session token and must never be interchangeable with one.

| Property | Session token (existing) | **Connector access token (new)** |
|---|---|---|
| Issuer | `landfall-core` | `landfall-core` |
| Audience | absent, or `landfall-edge` | **`landfall-mcp`** |
| Signing key | `AUTH_SESSION_SECRET` | **`MCP_TOKEN_SECRET`** (a distinct secret, required in any environment where the connector is enabled) |
| Lifetime | 8 h | **30 min** |
| Scope | full user session | `mcp:read` (+ `mcp:ack` only if the human ticked it) |
| Bound to | a user | a user **and** one organization **and** one grant **and** one resource URL |
| Accepted by | REST guard, realtime gateway, edge join | **the connector only** |
| Revocable | on expiry | **immediately, by grant** |

Verification lives in a new `verifyMcpAccessToken` in `libs/auth`, beside `verifyLandfallToken` and sharing its per-issuer algorithm pinning discipline. `verifyLandfallToken` is **not** taught about the new audience — the existing `edgeScopeFromClaims` already fails closed on an unrecognized audience, so a connector token presented to the REST guard is rejected today, and the distinct signing key means it would be rejected even if that logic changed. Two independent mechanisms, deliberately.

Refresh tokens are **opaque** 32-byte random values, stored only as a SHA-256 hash, rotated on every use, with **reuse detection**: presenting an already-rotated refresh token revokes the entire grant. Access tokens are self-contained JWTs (no database read to verify the signature) but every request additionally checks the grant is not revoked and the membership still holds (D11), so revocation is effective within one token lifetime at worst and immediately in practice.

**Rationale**: This is the single most important security decision in the feature. Without it, a self-registered third-party application would obtain a full Landfall API session on the strength of one consent tap — a privilege escalation created by this feature, on a public endpoint. With it, the worst case of a fully compromised connector credential is a 30-minute, revocable, read-only view of one organization's incidents.

**Alternatives rejected**: Reuse `AUTH_SESSION_SECRET` with only an audience distinction — rejected: one code change away from alg/audience confusion, and it makes the two families a review-time property rather than a cryptographic one. Opaque access tokens checked against the database on every call — viable and marginally stronger on revocation, rejected because it adds a database round trip to a projection-heavy path for a 30-minute improvement in revocation latency that SC-012 does not need.

---

## D4 — Client registration: persisted, pinned, capped, expiring, disableable

**Decision**: Keep 030's pure `enforceSafeRegistration` as the policy gate and run it **before** the SDK's registration handler, then persist the result in a new `McpOAuthClient` table via `LandfallClientsStore`. The policy keeps its shape — public client only (`token_endpoint_auth_method=none`), PKCE `S256` required, `authorization_code`(+`refresh_token`) and `code` only — and it continues to **pin** rather than pass through, so a request can never widen a client's capability.

**Two corrections to 030's redirect-URI rule**, both found during the cross-artifact review and both material:

1. **Loopback must be allowed.** 030 refused every plain-`http` target *including loopback*. That is stricter than RFC 8252, which **recommends** loopback redirection for native applications precisely because a loopback address is not remotely reachable — and it is delivery-blocking here: desktop assistant applications and `@modelcontextprotocol/inspector` (the conformance tool US5's verification depends on) both receive their result on `http://127.0.0.1:{port}`. Keeping 030's rule would have made Claude desktop unusable (SC-002) and left the feature unverifiable. **New rule**: `https` any host; `http` **only** for `127.0.0.1`, `[::1]`, and `localhost`, with any port; a native custom scheme; nothing else.
2. **Non-http schemes must be constrained.** 030's `isAllowedRedirectUri` returned `true` for *any* scheme that was not `http`, so `javascript:`, `data:`, and `file:` targets would all have passed. **New rule**: a custom scheme must look like a reverse-DNS application identifier (contains a dot, no spaces, reasonable length), and `javascript`, `data`, `file`, `blob`, and `vbscript` are refused explicitly.

Four hardenings 030 did not have, all of which exist because there is no longer a Keycloak realm policy behind us as a second layer:

1. `MCP_DCR_ENABLED` — registration can be switched off independently, leaving a pre-registered client id for clients that do not need DCR.
2. A per-deployment cap on total registered clients (`MCP_DCR_MAX_CLIENTS`, default 500); at the cap, registration fails closed.
3. Registrations that are never used to complete an authorization expire after 30 days and are swept.
4. The registration endpoint is rate-limited (the SDK applies `express-rate-limit` here by default; the limit is tightened and made configurable).

**Rationale**: A registered client confers **no** access — a human must still sign in and consent — so the residual risk of open registration is resource exhaustion and log noise, which is what the cap, the expiry, and the rate limit address. Refusing rather than correcting an out-of-shape request keeps the failure loud.

---

## D5 — The consent screen lives in the existing SPA

**Decision**: `LandfallOAuthProvider.authorize()` redirects to the existing web application at a new query route — `?connectAssistant=1&slug=…&req=<signed envelope>` — following the SPA's established query-param routing convention (`apps/web/src/app/routes.ts`, which is query-based specifically so deep links keep working). The screen requires an ordinary logged-in session; if there is none, the app's normal sign-in appears first and returns here.

The screen shows: the requesting application's `client_name` **presented as unverified** ("an app calling itself …"), the organization, the redirect target's host, the capabilities being granted, and a **default-unchecked** checkbox for `mcp:ack`. Approve posts to `POST /mcp/authorize/decision` with the user's session credential; the server mints the authorization code and 302s to the client's redirect URI. Decline 302s with `error=access_denied`.

**Rationale**: The consent decision must be made against a Landfall-authenticated session in a Landfall-controlled surface — that is what makes the third-party client untrusted throughout. Reusing the SPA means reusing its login, its session handling, its throttling, and its look, and it is the seam that makes the connector identity-provider-agnostic. Presenting `client_name` as unverified matters: it is attacker-controlled text on a consent screen, which is the classic consent-phishing surface.

**Alternative rejected**: A server-rendered consent page inside core-api — rejected: core-api renders no HTML today, and it would need its own login form, duplicating the one thing this design is trying not to duplicate.

---

## D6 — The capability catalog

**Decision**: six read capabilities and one gated write. The four from 030 keep their names and semantics.

| Capability | New in 042 | Reads | Audience |
|---|---|---|---|
| `list_incidents` | — (030) | ongoing incidents, by human-readable id | both |
| `get_incident_status` | — (030) | one incident's current status | both |
| `get_investigation_summary` | — (030) | phase, findings count, hypothesis, who's-doing-what | **engineer** |
| `read_shared_context` | — (030) | recent timeline / findings / hypothesis / proposals, admission-labelled, quarantine-filtered | engineer |
| **`get_manager_brief`** | ✅ | impact, severity, containment, ownership, pending decisions, unknowns, stakeholder paragraph | **manager — the hero** |
| **`list_open_decisions`** | ✅ | proposals by remediation track + on-call joined/not-joined | manager |
| **`acknowledge_incident`** | ✅ | *writes* one attributed event | manager, scope-gated |

`get_investigation_summary` is deliberately **not** replaced. It is the engineer-facing surface and stays exactly as it is; `get_manager_brief` is a different projection for a different reader, and the descriptions advertised to the client say so, so the assistant picks the right one.

**Rationale**: `who_is_on_it` was considered as a seventh read and folded into the brief's ownership block plus `list_open_decisions` — a manager asking "who's on it" is nearly always also asking "and what's stuck", and every extra advertised capability is extra public surface and extra tool-selection ambiguity for the client model.

---

## D7 — What the manager brief is made of

Every field maps to a projection that already exists. **No new data source, no new integration.**

| Brief field | Source | Confidence class (D8) |
|---|---|---|
| `incident` (human-readable id), `title` | `Incident.number` + org name via `formatIncidentDisplayId` (031) | recorded fact |
| `severity` | incident state projection | recorded fact |
| `startedAt`, `elapsed`, `lastUpdated` | `incident.opened` + latest timeline event | recorded fact |
| `lifecycle` (ongoing / resolved / closed) | `status.changed` projection | recorded fact |
| `impact` | admitted `observation`/`correlation` claims describing user-facing effect (`libs/vetting` `projectClaims`) | **claim** — established only if admitted |
| `containment` | admitted claims + executed/approved remediation state (`libs/dual-track`) | recorded fact for "a fix was approved"; claim for "the bleeding stopped" |
| `ownership` | `projectActivitySummary` (`libs/edge-consolidation`) + `projectRoster`/`joinStates` (`libs/oncall`) | recorded fact |
| `pendingDecisions` | `libs/dual-track` track projections (propose-only, feature 007/027) | recorded fact |
| `workingTheories` | staged/unadmitted claims + agent hypotheses, each with 034's `shortfall.text` | **never established** |
| `unknowns` | derived: which of {cause, quantified impact, containment} has no established answer | — |
| `stakeholderUpdate` | fixed sentence templates over **established** fields only | established by construction |
| `confidenceNote` | states the classification rules and whether the corroboration gate is on | — |

**Excluded by construction**: stack traces, log lines, query text, metric expressions, agent reasoning, raw identifiers. Enforced by the brief being assembled field-by-field from named projections rather than by filtering a general context blob — a deny-list would eventually miss something; an allow-list cannot.

**Rationale**: The manager questions are answerable from what the platform already projects. The one field that would materially improve — quantified customer impact from error-budget burn (feature 032) — is deliberately deferred (spec Clarifications) because it pulls another feature's surface into this one; it is the first candidate extension.

---

## D8 — Truthfulness: three classes, a recorded-fact carve-out, and fail-safe degradation

**Decision**: every element of a brief carries exactly one of three classifications.

- **`established`** — either (a) a **recorded fact**: a property of the event log itself (lifecycle, opened-at, severity as set by a human, participants present, on-call roster, whether an approval is pending), or (b) an **admitted claim**: one that passed 034's `decideAdmission` gate, or a platform-verified `observation`.
- **`working-theory`** — asserted but not admitted: staged claims, agent hypotheses, anything an agent asserted with no human in the chain above `observation` class. Rendered **only** in the `workingTheories` array, each carrying 034's own human-readable `shortfall.text` ("to establish this: get one more corroboration from a distinct participant…").
- **excluded** — quarantined by 029 (`excludeQuarantined` / `quarantinedSeqSet`). Removed entirely, from every section, unconditionally and regardless of any configuration flag.

Only `established` may populate `impact`, `severity`, `containment`, `ownership`, or `stakeholderUpdate`.

**The recorded-fact carve-out is the decision that makes the feature useful**, and it needs to be defended: 034's admission gate ships **default-off** (`ADMISSION_GATE_ENABLED=false`, `specs/OPEN-WORK.md`). Without the carve-out, a brief in a default-configured organization would contain literally nothing established, which would drive managers straight back to interrupting an engineer mid-outage — the behaviour this feature exists to prevent. The carve-out is defensible because a record is not an assertion: "this incident opened at 14:02 and is severity 1" is a fact about the log, not a claim about the world. The honest edge is severity, which is a human judgement written into the record; it is classified as recorded because *someone declared it*, and the brief says so in `confidenceNote`. **A reviewer could reasonably disagree here** — it is flagged in the spec as a product fork.

**Fail-safe degradation**: when the gate is off, **nothing** may be classified established on corroboration grounds. Everything claim-shaped becomes a working theory and `confidenceNote` states that the organization has not enabled corroboration. Turning a safety mechanism off makes the brief **more** cautious. This inverts the natural implementation (a disabled filter passes everything through, which is what `admittedOnly`'s `gateEnabled === false` pass-through does for agent context) and must therefore be written as an explicit branch with its own test, not inherited.

**Determinism**: the connector invokes **no model**. The brief is a pure projection with fixed sentence templates, so the same recorded state yields a byte-identical brief (SC-006) and the platform cannot hallucinate. The manager's own assistant does the prose. The standing MCP `instructions` and a `presentationRules` block on every result tell it that content is data, that working theories must not be restated as fact, and that the stakeholder paragraph is the only part safe to forward.

**Stated residual**: we cannot force a third-party model to render labels faithfully. Requirements are scoped to the payload the platform emits and the instructions it attaches. Claiming otherwise would make SC-004 untestable.

---

## D9 — Incident references: human-readable, tenant-scoped, ambiguity-safe

**Decision**: every capability takes `incident` as a human-readable reference. Resolution order, within the caller's organization only:

1. exact human-readable id (`Acme 42`, case-insensitive, whitespace-collapsed) — `formatIncidentDisplayId` inverted against `Incident.number`;
2. a bare integer → `Incident.number` (which is `@@unique([tenantId, number])`, so this is exact);
3. a case-insensitive substring of the title, **ongoing incidents preferred**.

Zero matches → an explicit not-found that does not reveal whether the incident exists in another organization. More than one match → a **disambiguation list** of candidates by display id and title. **Never a guess**: a guessed incident produces a confident brief about the wrong outage, which is the worst failure this feature can have.

Omitted reference: allowed when exactly one incident is ongoing, and the response states which incident it answered about; otherwise the ongoing list is returned with a request to choose.

**Rationale**: 031's identity guardrail is not decoration here — a raw UUID is unusable by voice or thumb on a phone, and the human-readable id is what the manager already sees in the war room, in a share link, and in a status page. Resolution happens **after** the tenant scope is established, so it can never cross an organization.

---

## D10 — Two connector shapes: organization-wide and incident-scoped

**Decision**: two resource URLs, both served by the same code.

- `https://{api}/o/{slug}/mcp` — the durable install. A manager adds it once; incidents are named per-question (D9). This is the P1 path.
- `https://{api}/o/{slug}/i/{number}/mcp` — an incident-scoped connector. The OAuth `resource` parameter (RFC 8707) pins the whole grant to that one incident; the session's visibility set is that single incident, and every other reference is refused. This is what a war-room "connect your assistant to this incident" link produces (P3), reusing the ergonomics — not the token — of 037's share links.

Both are validated against the token's `aud`/`resource`: a token minted for one resource URL is refused at another, so a token for organization A cannot be replayed at organization B, and an organization-wide token cannot be used at an incident-scoped path or vice versa.

**Rationale**: The organization-wide connector is what a manager actually wants to set up; the incident-scoped one is both the fastest path from a message and the tightest possible blast radius. Supporting both costs one route and one extra check because the visibility set is already computed per request.

---

## D11 — Placement: inside `apps/core-api`, revisited rather than inherited

**Decision**: keep the connector in `apps/core-api` as the (rewritten) `McpGatewayModule`, with the pure catalog, dispatch, brief projection, and registration policy in `libs/mcp-gateway`.

**Rationale**: 030 recommended this and flagged it for confirmation; it was never confirmed because it was never built for real. Re-deriving it: every authoritative read (`IncidentsService`), the membership records, the `withTenant` RLS path, `@nestjs/throttler`, and the audit interceptor are all in core-api. A separate public-facing service would need either a network hop back with the caller's credential or a copy of the projection logic; and the environment it must run on is one t4g.small under a hard budget cap (035), where a second Node process is a real cost. Keeping it in-process gives one enforcement point.

**Tradeoff, recorded**: the public connector shares a process with the main API, so a defect there has a larger blast radius. Mitigations: the whole surface is config-gated with a one-action kill switch; it is more tightly throttled than the rest of the API; it is read-only apart from one scoped event append; and the tenant/membership check is re-derived per request. **This is the first thing to revisit if the endpoint ever carries real traffic** — recorded here so the revisit is a decision rather than a discovery.

---

## D12 — Rate limiting in three layers

**Decision**:

1. **Caddy, per source IP** — a dedicated rate-limit zone for `/o/*/mcp`, `/mcp/*`, and `/.well-known/oauth*`, tighter than the existing 60 req/10 s API zone, matching the pattern 036 used for the public sandbox host. This is the layer that survives an unauthenticated flood, because it runs before Node.
2. **The SDK's `express-rate-limit`** on the authorization-server endpoints, notably `/mcp/register` — already applied by default, tightened and made configurable.
3. **`@nestjs/throttler`** per authenticated identity on the MCP transport route — 030's `McpThrottlerGuard`, kept, keyed on `sub`.

**Rationale**: The three layers defend different things — source-level flood, registration abuse, and per-identity enumeration — and none substitutes for another. All three are adopted components; nothing is written.

---

## D13 — Live enablement and the verification plan

**Decision**: enabling and verifying on live `dev` is part of the feature (US5), not a follow-up.

What has to change, concretely:

| Change | Where |
|---|---|
| `MCP_GATEWAY_ENABLED=true` | dev SSM parameter set (`deploy/aws/envs/dev/main.tf` env map) |
| `MCP_TOKEN_SECRET` (generated, distinct from `AUTH_SESSION_SECRET`) | dev SSM, `SecureString` |
| `MCP_DCR_ENABLED`, `MCP_DCR_MAX_CLIENTS`, `MCP_GATEWAY_RATE_LIMIT` | dev SSM (defaults are safe; set explicitly so they are visible) |
| A dedicated rate-limit zone + route block for the connector paths | `deploy/aws/modules/app_instance/templates/Caddyfile.tftpl` |
| Migration for the three new tables | `libs/persistence/prisma/migrations/0018_mcp_oauth` |

`PUBLIC_BASE_URL` on dev is already `https://api-dev.landfalls.ai`, which is what the metadata documents and the resource URLs must be built from; no change needed, but it is a precondition to assert rather than assume. Caddy's default `handle` already proxies unmatched paths to core-api, so the connector paths route today — the new block exists for the tighter limit and to make the surface explicit.

**Verification, in order**:

1. **`@modelcontextprotocol/inspector`** as the conformant stand-in client against live — it exercises discovery, the full authorization-code + PKCE flow, `tools/list`, and `tools/call` and shows the raw protocol. This is the fast loop, and it is what proves the flow before a real client is involved.
2. **The refusal battery against live** (SC-016, 8 cases): no credential; expired credential; a credential minted for another organization; a *session* token presented to the connector; an unknown capability; a state-changing capability name; a malformed registration (confidential client / `http` redirect / implicit grant); a request burst.
3. **The real-client matrix** — Claude mobile, Claude desktop, ChatGPT mobile — each connected against live, each recorded in `quickstart.md` with what the client actually did, including anything it needed that we did not anticipate. **What each client requires is discovered here, not assumed.** If ChatGPT requires particular capability names, D14's aliases are enabled at this point and not before.
4. **A log scan after the run** (SC-014) confirming no token material was written.

**Rationale**: 030's entire failure was that "merged" and "working" diverged silently behind a default-off flag. The correction is to make enablement a story with acceptance criteria and to verify by observation rather than by configuration.

---

## D14 — ChatGPT compatibility aliases  ⚑ FLAGGED, default off

**Decision**: if live verification shows the ChatGPT client requires particular capability names to accept a connector, provide them as **aliases over existing reads** — a search over incidents by display id and title, and a fetch returning the manager brief — behind `MCP_CHATGPT_COMPAT` (default **off**). Aliases expose nothing beyond what the named capabilities already expose and change nothing.

**Rationale**: Client requirements in this area move quickly; hard-coding a guess now would likely be wrong by the time it ships, and speculatively widening a public endpoint is the opposite of what it wants. Making it a flag that D13's verification turns on (or does not) puts the decision where the evidence is.

---

## D15 — Acknowledgement: the one write, and how the approval gate applies  ⚑ FLAGGED

**Decision**: `acknowledge_incident` appends one event, `incident.manager.acknowledged`, carrying the acknowledger's display name and an optional note of at most 280 characters. Gates:

1. **Scope** — requires `mcp:ack`, which the human ticks on the consent screen (default unchecked). Without it the capability is not advertised and not dispatchable.
2. **Membership kind** — organization members only; guests and incident-scoped sessions are refused.
3. **Rate** — at most a small number per incident per identity per hour.
4. **Effect** — appends an event and nothing else. Severity, lifecycle, approvals, assignment, and every other piece of state are untouched.
5. **Audit** — recorded like every other capability invocation.

**How Principle V is satisfied**: the principle is that *agents propose and humans approve* before state changes. Here the state change is a record of a human's own awareness, and the human is the approver: they granted the scope explicitly at consent time for this specific application, and the effect is informational and non-reversing. Nothing is executed, nothing is proposed to anyone, and nothing becomes harder to undo. **Anything beyond this** — approving a remediation, changing severity, paging, notifying a stakeholder — must take the form of a proposal a human approves inside the war room with a dry-run preview, exactly as today (FR-038), and is out of scope.

**Honest counter-argument, recorded**: an agent holding an `mcp:ack`-scoped credential can acknowledge without the manager asking it to, which is an unattended write however small. The mitigations are that the scope is opt-in per connection, the effect is a labelled record rather than a state change, it is rate-limited, and it is attributed and visible. **A reviewer may prefer strictly zero writes; the feature is coherent and shippable without US6**, which is why it is P3 and last.

---

## D16 — Defects inherited from 030 that must be fixed, not carried forward

Found while reading 030's shipped code. Each becomes a task.

1. **Raw UUIDs are returned to users.** `incident-reader.ts` `listOngoing` emits `incidentId: r.id`, and every tool takes `incidentId` as a UUID. This violates 031's identity guardrail (never show a raw hash) and is unusable on a phone. → D9 replaces it end to end; `redact.ts` gains an assertion that no UUID-shaped string appears in a serialized result.
2. **Every request loads every incident id in the tenant.** `resolveScope` runs `tx.incident.findMany({ where: { tenantId } })` to build `authorizedIncidentIds`, on every single request including `tools/list`. This is O(all incidents) per call and grows without bound. → Replace with a membership check plus a targeted, indexed existence check at reference-resolution time. The *defense-in-depth explicit tenant filter* in that query is correct and is kept — see item 4.
3. **Unbounded timeline reads.** `status`, `summary`, and `sharedContext` each call `getTimeline` for the *entire* incident, and `summary` calls it separately from `status`. On a long incident this is a large read per tool call. → One bounded read per request, with an explicit window that the brief reports (FR-026).
4. **RLS is inert on dev.** Recorded in the operator's own notes: dev's `DATABASE_URL` uses the Postgres superuser, so row-level security does not apply there. 030's explicit `where: { tenantId }` filter is therefore the *only* isolation on dev, not a redundancy. → Every query in this feature carries an explicit tenant filter **and** runs under `withTenant`, and this is stated as a requirement rather than a habit. The durable fix — a non-superuser application role on dev — is out of scope here but is recorded as a risk in `plan.md`, because SC-009 is materially weaker on dev until it lands.
5. **The redirect-URI policy was wrong in both directions.** It refused loopback, which would have made Claude desktop unusable and left the feature unverifiable, and it accepted *any* non-http scheme, so `javascript:` and `data:` targets would have passed. → Both fixed in D4. This one is worth dwelling on: the rule was **stricter than the standard where that blocked delivery, and laxer than the standard where that mattered for safety** — a good illustration of why a policy that has never been exercised against a real client is not evidence of anything.

---

## Buy-vs-build evidence (Principle I)

| Capability | Decision | Evidence |
|---|---|---|
| OAuth 2.1 authorization server: metadata (RFC 8414 + RFC 9728), authorize/token endpoints, PKCE `S256` validation, DCR (RFC 7591), revocation (RFC 7009) | **Adopt** — `mcpAuthRouter` + `requireBearerAuth` from `@modelcontextprotocol/sdk` (already a dependency at 1.29.0) | D2 — the SDK ships `server/auth/{router,provider,clients,middleware,handlers}`; only the two application seams (`OAuthServerProvider`, `OAuthRegisteredClientsStore`) are implemented |
| Remote MCP transport | **Adopt** — the SDK's Streamable HTTP server transport (already in use by 030) | D1 |
| User authentication | **Reuse** — the platform's existing sign-in, whatever it is (native email+password 037, or an enterprise IdP) | D2/D5 — delegated via the SPA consent screen; the connector never authenticates a human itself |
| Token signing/verification | **Reuse** — `jose`, already used by `libs/auth`, with per-issuer algorithm pinning | D3 |
| Tenant isolation | **Reuse** — `withTenant('app.tenant_id')` RLS + explicit tenant filters + membership check | D16.4 |
| Rate limiting | **Reuse** — Caddy zones, the SDK's `express-rate-limit`, `@nestjs/throttler` | D12 |
| Audit | **Reuse** — the existing audit interceptor / `AuditService` | — |
| Corroboration + quarantine | **Reuse** — `libs/vetting` (`decideAdmission`, `projectClaims`, `excludeQuarantined`) | D8 |
| Ownership + on-call presence | **Reuse** — `libs/edge-consolidation` `projectActivitySummary`, `libs/oncall` `projectRoster`/`joinStates` | D7 |
| Remediation tracks | **Reuse** — `libs/dual-track` | D7 |
| Human-readable incident id | **Reuse** — `formatIncidentDisplayId` (031) | D9 |

The only genuinely new code is Landfall-core: the two OAuth adapters, the consent screen, the manager-brief projection with its confidence classification, incident-reference resolution, and the extended capability catalog. Nothing infra-shaped is built.
