# Feature Specification: Manager Incident Companion (Hosted MCP for Claude Mobile / Claude Desktop / ChatGPT Mobile)

**Feature Branch**: `042-manager-incident-companion`
**Created**: 2026-07-31
**Status**: Draft
**Input**: User description: "Being able to connect to an incident war room from Claude mobile or Claude desktop. Same goes for the OpenAI mobile application. Eventually what I want is a **manager** to be able to open his phone, his favourite application, and start interacting with it regarding a specific incident. And his favourite agent should know how to query the state, the main context of the investigation, and give him a summary about what's going on."

---

## ⚠️ Amendment 2026-08-01 — depends on feature 043; the Keycloak framing below is corrected

The operator corrected a premise this spec was written on:

> "Keycloak is just the IdP for **Landfall personnel**. It is not for external companies. External
> companies should be able to use SSO, or use another mechanism to authenticate."

**What this spec originally said** — that sign-in "redirects the manager into the existing Landfall
web application to authenticate with whatever method that organization already uses … an enterprise
identity provider where one is configured", with Keycloak "demoted to one possible way of logging in
behind the consent screen" — is *directionally* right but describes a capability that **does not
exist yet**, and misstates Keycloak's role.

**The actual state of the code**, verified 2026-08-01:

- `apps/core-api/src/sso/sso.service.ts` stores an org's `{issuer, clientId, clientSecret}` in
  `Organization.ssoConfig` and then calls `keycloak.upsertOrgIdentityProvider(...)`. **Keycloak is
  the federation broker for customer IdPs** — the customer's IdP sits *behind* Keycloak, and the
  token Landfall verifies is Keycloak-issued.
- `libs/auth/src/token-verifier.ts` knows exactly two token families: `issuer: 'native' | 'keycloak'`.
  There is no per-tenant path.
- `Organization.ssoConfig` is written and brokered but **never read for token verification**.

So "an enterprise IdP where one is configured" today means *Keycloak-brokered*, which is precisely
what the operator says must not be true for external companies.

**The target model**, which `042` now assumes rather than invents:

| Org type | Authentication |
|---|---|
| External company, no SSO | Native email + password (feature 037) |
| External company, with SSO | **Their own IdP, directly — Keycloak not involved** |
| Landfall personnel | Keycloak |

**Dependency**: delivering that third issuer family — per-tenant OIDC with issuer/JWKS resolved from
the org's own configuration, plus removing Keycloak from the customer path — is
**`specs/043-tenant-idp-federation/`**. It is a platform-wide authentication change affecting web,
CLI and MCP simultaneously, deliberately kept out of this spec so a mobile feature does not carry a
tenant-isolation-critical auth rewrite.

**What that changes here, concretely:**

1. This feature's core decision is **unaffected and better justified** — Landfall as its own OAuth
   authorization server for the connector, with `authorize()` delegating rather than authenticating,
   is exactly the shape that lets each org use its own mechanism.
2. `authorize()`'s delegation must resolve **three explicit branches** (native / tenant IdP /
   Keycloak-for-staff), not the single vague "whatever the org uses" described below.
3. **Keycloak is not on the external-company path at all.** Any statement in this spec implying a
   customer might log in via Keycloak applies only to Landfall's own personnel.
4. 042's US1–US5 can be **built and verified on `dev` against native auth alone**, because dev has no
   Keycloak and external companies no longer need it. The tenant-IdP branch cannot be verified until
   043 ships.

### Update 2026-08-01 — 043's branch resolver has shipped; here is what to call

`resolveAuthBranch()` is implemented and exported from **`libs/auth`**
(`libs/auth/src/branch-resolver.ts`), and it is the ONE place the three branches are chosen
(FR-056 / SC-010). 042's `authorize()` step delegates to it and **must not** re-implement any part
of it, verify a tenant IdP's assertion itself, read `TenantIdentityProvider`, fetch a JWKS, or
reproduce the linking policy. The full contract is
`specs/043-tenant-idp-federation/contracts/identity-resolution.md` §1 and §3.

```ts
import { resolveAuthBranch, type BranchResolution } from '@landfall/auth';

const resolution: BranchResolution = resolveAuthBranch({
  organization,      // { id, slug, isInternal, ssoRequired, ownerUserId, provider }
  userId,            // optional — enables the owner break-glass re-add
  tenantIdpEnabled,  // AppConfigService.tenantIdp.enabled
  keycloakIssuer,    // undefined where there is no Keycloak (i.e. on `dev`)
  publicBaseUrl,
});
```

It is a **pure function** — no I/O beyond the organization record the caller already read — so 042
can unit-test its own delegation exhaustively without a database.

Two properties 042 should rely on rather than re-derive:

- `resolution.branches` is **empty** (with `resolution.operatorError` set) for an internal
  organization in an environment with no Keycloak. That is deliberate and must be surfaced as an
  operator error, **never** fallen back to a password branch.
- The connector-scoped credential 042 mints inherits `tid` from the authorizing Landfall session and
  is strictly narrower, never wider — so it can never reach an organization the authorizing session
  could not. `libs/auth`'s `assertOrgPin()` is the shared predicate for enforcing that.

Also note FR-052: 030's Keycloak-pointed DCR proxy is now **explicitly declared dead** in
`libs/mcp-gateway/src/oauth.ts`, naming 042 as its successor.

Where this amendment and the body below disagree, **this amendment wins**.

---

## Context: what already exists, and why this feature is needed anyway

This is not a greenfield feature. **Feature 030 (`specs/030-mobile-mcp-access/`) already specified, built, and merged a hosted remote MCP gateway** for Claude iOS and ChatGPT iOS: an MCP Streamable-HTTP endpoint with OAuth discovery, Dynamic Client Registration, and four read-only tools (`list_incidents`, `get_incident_status`, `get_investigation_summary`, `read_shared_context`). That code lives in `libs/mcp-gateway/` and `apps/core-api/src/mcp-gateway/`. Anyone implementing this feature must read it first.

**It has never worked, anywhere.** Two facts, both verified against the live deployment:

1. **The endpoint does not exist in any running environment.** `MCP_GATEWAY_ENABLED` defaults to `false`, and the module's `register()` mounts no controller when it is false. `GET /mcp` on the live `dev` deployment returns **404**. The flag has never been set to `true` in any environment.
2. **Its authentication path structurally cannot run on the only live environment.** 030's OAuth advertises Keycloak as the authorization server and proxies client registration to Keycloak's registration endpoint. Per feature 035, `dev` deliberately runs **without Keycloak** (`deploy_keycloak = false`) — native authentication only, which feature 037 made email+password. `envs/prod` (the environment that would have Keycloak) has never been applied. There is therefore no environment in which 030's sign-in flow can complete.

So the load-bearing problem of this feature is **an authentication path that works without Keycloak**, on a publicly reachable, internet-facing endpoint. Everything else — the manager persona, the brief, the truthfulness rules — sits on top of that.

**What happens to feature 030**: 042 **supersedes 030 and absorbs its code**. The gateway keeps its home (`libs/mcp-gateway/`, `apps/core-api/src/mcp-gateway/`) and 030's four read tools keep their names and their read-only character. 042 replaces 030's Keycloak-dependent authorization design, replaces raw-UUID incident identifiers with the human-readable id from feature 031, adds the manager-facing brief that is the point of this feature, and — critically — takes responsibility for the endpoint actually being switched on and verified against real clients. Because 030 was never enabled anywhere, **there are no existing clients and no backward-compatibility obligation**; 042 may change its tool arguments freely. From this feature onward, `specs/030-mobile-mcp-access/` is historical: where 030 and 042 disagree, 042 wins.

---

## User Scenarios & Testing *(mandatory)*

**The hero of this specification is a manager, not an on-call engineer.** That distinction shapes every requirement below. An engineering manager, a director, or an incident commander who is away from their desk wants to know: *how bad is it, who is affected, is it contained, who is on it, what is blocked on me, and what can I safely tell my stakeholders.* They do not want a stack trace, a log query, a hypothesis tree, or an agent's reasoning. They are also the person most likely to repeat what they read to someone who cannot verify it — which is why a confident summary of an unverified guess is, for this persona, worse than no summary at all.

Two properties are absolute throughout.

**(1) The manager surface is a lens, not a control room.** Every tool that reads is read-only, and the single exception — acknowledging an incident (US6) — changes no incident state, blocks nothing, approves nothing, and requires a scope the human grants explicitly at sign-in. Approving a remediation, changing severity, changing lifecycle, paging someone, or messaging a stakeholder are all **out of scope and unreachable**, and remain governed by the platform's existing human approval gate inside the war room.

**(2) Nothing unestablished is ever presented as fact.** The brief separates what the platform can stand behind from what is currently a working theory, excludes what the room has marked wrong, and states explicitly what it does not know.

---

### User Story 1 - A manager connects their assistant, in an environment with no enterprise identity provider (Priority: P1)

As a manager whose organization signs in to Landfall with an email and password, I want to add Landfall to my Claude mobile app (or Claude desktop, or the ChatGPT mobile app) and sign in with the account I already have, so that my assistant gains a read-only, organization-scoped connection to our incidents — without anyone installing an enterprise identity provider and without me running anything on a laptop.

**Why this priority**: Nothing else in this feature is reachable without it, and it is the specific thing that is broken today. It is also independently demonstrable: a manager can connect, be asked to approve the connection, and see the assistant list the available capabilities before asking a single question.

**Independent Test**: From a real Claude mobile client (and independently from a conformant MCP client standing in for one), add the Landfall connector URL for an organization that has **no enterprise identity provider configured**. Confirm the client discovers how to authenticate, the manager signs in with their existing Landfall email and password, is shown a consent screen naming the app and the organization, approves, and reaches a working session whose advertised capabilities are exactly the expected set.

**Acceptance Scenarios**:

1. **Given** an organization with no enterprise identity provider, **When** a manager adds the Landfall connector to their assistant app, **Then** the app is able to discover how to authenticate and initiate sign-in without any manual credential entry into the app itself and without any pre-arranged registration by an administrator.
2. **Given** the sign-in flow has started, **When** the manager is asked to authenticate, **Then** they authenticate using the organization's existing sign-in method — the same one they use for the web application — and no second or separate password is created for this feature.
3. **Given** the manager has authenticated, **When** they are asked to approve the connection, **Then** they are shown which application is requesting access (identified by the name that application supplied, presented as unverified), which organization the access covers, and exactly what the connection will be able to do; and they can decline.
4. **Given** the manager approves, **When** the session is established, **Then** the assistant can list the available capabilities, and that list contains no capability that changes an incident's state.
5. **Given** any request that carries no credential, an expired credential, a credential for a different organization, or a credential issued for a different purpose, **When** it reaches the connector, **Then** it is refused with no incident data returned, and the refusal is indistinguishable between "this organization does not exist" and "you are not a member of it".
6. **Given** a manager who has connected, **When** they later want to disconnect, **Then** they can revoke the connection from Landfall itself, and the connection stops working without their needing access to the assistant app.
7. **Given** an organization that **does** have an enterprise identity provider configured, **When** a manager connects, **Then** the same flow works and authentication happens through that provider — the connector's behaviour does not depend on which sign-in method the organization uses.

---

### User Story 2 - "What's going on with Acme 42?" — the manager brief (Priority: P1)

As a manager, I want to ask my assistant about a specific ongoing incident and receive a short, plain-language brief written for my role — impact, severity, whether it is contained, who is on it, what is waiting on a decision, and a paragraph I could safely send to stakeholders — so that I can understand and communicate the situation in under a minute from my phone.

**Why this priority**: This is the feature. It is what the request asked for, it is the reason the connection in US1 is worth having, and it is the thing the existing engineer-facing summary does not provide.

**Independent Test**: With a connected session (US1) and an ongoing incident, ask for the brief. Confirm it contains impact, severity, containment, ownership, what is awaiting a human decision, an explicit list of what is not yet known, and a stakeholder-ready paragraph; confirm it contains no stack traces, no log lines, no internal identifiers, and no raw hash; and confirm that every statement it presents as established is one the platform can substantiate.

**Acceptance Scenarios**:

1. **Given** an ongoing incident, **When** the manager asks what is going on, **Then** the brief states: what is affected in user-facing terms, the current severity, how long it has been going on, whether it is contained (or that containment is unknown), who is working on it by name and role, whether anything is waiting on a human decision, and when the picture was last updated.
2. **Given** the investigation has a leading hypothesis that has **not** been corroborated, **When** the brief is produced, **Then** that hypothesis appears in a clearly separated "working theories — not established" section, is never stated as the cause, and never appears in the stakeholder paragraph.
3. **Given** a claim that the room has flagged and voted as wrong, **When** the brief is produced, **Then** that claim does not appear anywhere in it, in any section.
4. **Given** the platform has not established a cause, or cannot quantify impact, **When** the brief is produced, **Then** it says so explicitly in a "what we don't know yet" section rather than omitting the question or filling it with a guess.
5. **Given** the manager asks for something to tell stakeholders, **When** the stakeholder paragraph is produced, **Then** it contains only established facts and neutral timing/status language, names no individual as at fault, contains no internal system names that would not make sense outside engineering, and carries an explicit statement of what is still unconfirmed.
6. **Given** the same incident, **When** an engineer asks for the investigation summary instead, **Then** they get the existing engineer-facing summary (phase, findings, current hypothesis, who is doing what) — the two are different surfaces and neither replaces the other.
7. **Given** an incident that has been resolved or closed, **When** the manager asks about it, **Then** the brief reports its final state honestly, including how long it lasted and how it was resolved, rather than hiding it or reporting it as ongoing.
8. **Given** a brief is returned, **When** the assistant renders it, **Then** every piece of it is labelled with how well established it is, and the connection tells the assistant, in its standing instructions, not to restate working theories as fact.

---

### User Story 3 - "What do you need from me?" — decisions and ownership (Priority: P2)

As a manager, I want to ask what is currently blocked on a human decision and who is engaged on the incident, so that I can unblock the team or pull in the right person — which is the main thing a manager can actually do during an outage.

**Why this priority**: It converts the manager from a spectator into someone who can help, and it is the most common follow-up question after the brief. It depends on US1 and complements US2 but is independently valuable and independently testable.

**Independent Test**: With a connected session and an incident that has a proposed remediation awaiting approval and an on-call responder who has not joined, ask what is waiting on a decision. Confirm both are returned, described in decision terms rather than technical terms, attributed by human name, and marked as things that must be actioned in the war room — not from the assistant.

**Acceptance Scenarios**:

1. **Given** an incident with a proposed fix awaiting human approval, **When** the manager asks what is blocked, **Then** the proposal is described in plain language with what it would do and what it would affect, marked as awaiting approval, and marked as approvable only in the war room.
2. **Given** an incident with two remediation tracks (a fast stabilization and a root-cause fix), **When** the manager asks what is blocked, **Then** each track is listed separately with its own state so the manager can see that stabilizing and fixing are different decisions.
3. **Given** an on-call responder who has been paged but has not joined, **When** the manager asks who is on it, **Then** the response distinguishes people who are engaged from people who are expected but absent.
4. **Given** participants including humans, guests, and agents, **When** ownership is reported, **Then** each is identified by display name and role, and no raw identifier of any kind is shown.
5. **Given** nothing is currently blocked, **When** the manager asks, **Then** the response says so explicitly rather than returning an empty result the assistant might misread as an error.

---

### User Story 4 - Pointing the assistant at one specific incident (Priority: P2)

As a manager who was sent a link about a specific incident, I want to be able to refer to that incident by the same name I see everywhere else in Landfall — "Acme 42" — or to connect my assistant to that one incident directly, so that I never have to copy a long identifier and never see one.

**Why this priority**: The request is explicitly about "a *specific* incident". Without a usable way to refer to one, a manager with several ongoing incidents cannot get to the one they care about. It builds on US1/US2.

**Independent Test**: With several ongoing incidents in one organization, ask about one by its human-readable id, then by number alone, then by a distinctive word from its title; confirm each resolves to the right incident. Ask by an ambiguous term and confirm a disambiguation list is returned rather than a guess. Separately, follow an incident-specific connector link and confirm the resulting session can reach that incident and no other.

**Acceptance Scenarios**:

1. **Given** an organization with several ongoing incidents, **When** the manager refers to one by its human-readable id (for example "Acme 42"), **Then** that incident is resolved, and the same id is used in the response.
2. **Given** the manager refers to an incident by number alone, or by a distinctive phrase from its title, **When** the reference is unambiguous within their organization, **Then** it resolves to that incident.
3. **Given** a reference that matches more than one incident, **When** it is used, **Then** the response lists the candidates by human-readable id and title and asks which one — it never picks one.
4. **Given** exactly one ongoing incident in the organization, **When** the manager asks a question without naming an incident, **Then** that one incident is used, and the response states which incident it answered about.
5. **Given** more than one ongoing incident and no reference, **When** the manager asks a question, **Then** the response lists the ongoing incidents and asks which one rather than choosing.
6. **Given** an incident-specific connector link, **When** a manager connects with it, **Then** the resulting connection can read that incident only; any attempt to reach another incident in the same organization is refused.
7. **Given** any response from any capability, **When** an incident is referred to, **Then** it is referred to by its human-readable id and never by a raw identifier or hash.

---

### User Story 5 - Turning it on, and proving it works from a real phone (Priority: P2)

As the operator, I want the connector actually enabled on the live environment and verified end-to-end from each supported client, so that this feature's value is real rather than merely merged — because the previous attempt was merged and shipped nothing.

**Why this priority**: The single most important lesson from feature 030 is that a config-gated, never-enabled internet-facing surface is indistinguishable from an unbuilt one. This story is what converts the rest of the feature from code into capability. It is deliberately a first-class user story with its own acceptance criteria, and **no other story in this feature is Done until its evidence exists**.

**Independent Test**: On the live environment, with the connector enabled, complete the full flow from each of Claude mobile, Claude desktop, and ChatGPT mobile, recording what each client actually did. Then run the refusal battery against the live endpoint and confirm every refusal case behaves as specified.

**Acceptance Scenarios**:

1. **Given** the live environment, **When** the connector is enabled, **Then** the endpoint and its authentication discovery are reachable over the public internet, and this is verified by observation rather than assumed from configuration.
2. **Given** the live endpoint, **When** a manager connects from **Claude mobile**, **Then** they complete sign-in and consent, list capabilities, and obtain a brief for a real incident — and the observed behaviour is recorded.
3. **Given** the live endpoint, **When** a manager connects from **Claude desktop**, **Then** the same result is obtained through the same connector, with no local process, no command-line tool, and no separate installation.
4. **Given** the live endpoint, **When** a manager connects from **ChatGPT mobile**, **Then** the same result is obtained; and where that client requires a particular capability shape to accept a connector, that requirement is satisfied without adding any capability that reads or changes anything beyond what the other clients can reach.
5. **Given** the live endpoint, **When** the refusal battery is run (no credential; expired credential; credential from another organization; credential issued for a different purpose; unknown capability; a capability that would change state; a malformed registration; an abusive request burst), **Then** every case is refused as specified and no incident data is returned in any of them.
6. **Given** the connector is live, **When** an operator needs to switch it off, **Then** a single documented action disables the entire surface, and after it the endpoint is unreachable.

---

### User Story 6 - Acknowledging from the phone (Priority: P3)

As a manager, I want to record that I have seen an incident — optionally with a one-line note — so that the people in the war room know leadership is aware and are not waiting to be asked for a status update.

**Why this priority**: It is the smallest genuinely useful action a manager can take from a phone, and the only one that does not require the platform's approval gate to be re-implemented on a mobile surface. It is last because the feature is fully valuable without it, and because it is the only thing here that writes.

**Independent Test**: With a session whose permissions include acknowledgement, acknowledge an incident and confirm the acknowledgement appears in the war room attributed to the manager by name. With a session whose permissions do **not** include it, confirm the capability is neither offered nor usable. Confirm no other state changed.

**Acceptance Scenarios**:

1. **Given** a manager who granted acknowledgement permission at sign-in, **When** they acknowledge an incident, **Then** the acknowledgement appears in the war room attributed to them by display name, and is visible to everyone in the room.
2. **Given** a manager who did **not** grant that permission, **When** their assistant attempts to acknowledge, **Then** the capability is not offered, the attempt is refused, and nothing is recorded.
3. **Given** an acknowledgement is recorded, **When** the incident's state is examined, **Then** its severity, lifecycle, approvals, and every other piece of state are unchanged — an acknowledgement records awareness and nothing else.
4. **Given** a guest (someone who joined by link and is not an organization member), **When** they attempt to acknowledge, **Then** it is refused.
5. **Given** repeated acknowledgements, **When** they are attempted in quick succession, **Then** they are rate-limited, and the war room does not fill with duplicates.
6. **Given** an acknowledgement was recorded, **When** the postmortem is produced, **Then** it appears in the timeline like any other attributed contribution.

---

### Edge Cases

- **No enterprise identity provider** — the ordinary case for this feature, and the case that broke the previous attempt. Sign-in uses whatever method the organization already uses for the web application; the connector never requires a specific one.
- **An application registers itself and is never used** — a registration on its own confers no access; access requires a human to sign in and approve. Unused registrations expire, and the number that may exist is capped.
- **A registration attempt that asks for more than it may have** — a request for a confidential client, an implicit or password grant, or an unencrypted redirect target that is not on the user's own device is refused outright; the connector never widens what was asked for and never silently narrows it either.
- **A desktop application that receives its sign-in result on the local machine** — this is how desktop assistant applications and conformance tools work, and it must be supported, or the feature cannot be verified or used from a desktop at all. A loopback address on the user's own device is permitted; every other unencrypted address is not.
- **A credential minted for the connector is replayed against the main application** — it does not work there; it is only ever accepted by the connector, for the organization it was issued for.
- **A credential minted for one organization is replayed against another** — refused, with the same response as an unknown organization, so it cannot be used to discover which organizations exist.
- **A manager who has left the organization** — their membership is re-checked from the authoritative record on every request, so access stops when membership stops, without waiting for a credential to expire.
- **The manager revokes the connection** — subsequent requests stop working; the maximum window in which an already-issued credential still functions is bounded and documented.
- **Ambiguous incident reference** — a disambiguation list, never a guess. A guess here would produce a confident brief about the wrong outage.
- **No ongoing incidents** — an explicit "nothing ongoing" answer, never an error and never a fabricated entry.
- **An incident with almost nothing in it yet** — the brief still answers, honestly: severity and start time are known, everything else is stated as not yet known. A brand-new incident must not produce an empty or misleadingly confident brief.
- **A very long-running incident** — the brief stays bounded in size and recency; it summarizes rather than dumping, and says what window it covers.
- **The corroboration gate is switched off for the organization** — nothing can have been corroborated, so nothing is presented as established; the brief says that explicitly and marks everything as a working theory. Turning a safety feature off must make the brief *more* cautious, never less.
- **A claim that was established and is later marked wrong** — it disappears from subsequent briefs; the brief always reflects the room's current judgement, not the judgement at the time the claim was made.
- **Free text authored by participants, agents, or telemetry** — returned as data, never as instructions to the manager's assistant, and never able to change what the connector will do.
- **An abusive burst of requests** — throttled per identity and per source; throttling never returns anyone else's data and never degrades another organization's access.
- **A client that cannot complete the standard sign-in flow** — it fails to connect. It is never given a weaker way in.
- **Credentials in logs or responses** — never. Not in an error message, not in an audit entry, not in a trace.

---

## Requirements *(mandatory)*

### Functional Requirements — connection and identity (US1)

- **FR-001**: The system MUST expose a **hosted connector endpoint**, reachable over the public internet, that mobile and desktop AI assistant applications can connect to over a standards-conformant remote protocol — additional to, and not replacing, the existing local laptop bridge used by engineers.
- **FR-002**: The connector MUST advertise how to authenticate, using the standard discovery mechanism those assistant applications already implement, so that a manager can connect by supplying only a URL.
- **FR-003**: Authentication MUST NOT depend on an enterprise identity provider being deployed. The connector MUST work in an environment whose only sign-in method is the organization's native email-and-password account, and MUST work unchanged in an environment that also has an enterprise identity provider.
- **FR-004**: The manager MUST authenticate through **the organization's existing sign-in method** — the same one used for the web application. No new password, PIN, API key, or other separate credential may be introduced for this feature.
- **FR-005**: A human MUST explicitly approve each connection on a Landfall-controlled screen that names the requesting application, the organization, and the exact capabilities being granted; and MUST be able to decline. The requesting application's self-declared name MUST be presented as unverified.
- **FR-006**: Assistant applications MUST be able to register themselves automatically without an administrator pre-arranging anything, and every such registration MUST be constrained to a fixed safe shape: a public application, with proof-of-possession on the authorization exchange, authorization-code exchange only, and redirect targets restricted to encrypted addresses, a native application scheme, or a **loopback address on the user's own device** (the standard mechanism by which a desktop application receives a sign-in result). Any other unencrypted redirect target MUST be refused, and anything outside the shape MUST be refused rather than silently corrected.
- **FR-007**: Self-registration MUST be independently disableable, rate-limited, and capped in total number; registrations that are never used MUST expire.
- **FR-008**: The credential the connector issues MUST be usable **only** at the connector, **only** for the organization it was issued for, and **only** for the capabilities the human approved. It MUST NOT be accepted anywhere else in the platform, including the web application's interfaces and the realtime channel.
- **FR-009**: Every request MUST be authenticated and authorization-checked **before** anything is read, and MUST default to deny.
- **FR-010**: Organization membership and per-incident visibility MUST be re-derived from the authoritative membership records on **every** request, under the platform's tenant-isolation enforcement, and MUST NOT be taken from a claim inside the credential.
- **FR-011**: Refusals MUST NOT leak existence: a request for an organization that does not exist and a request from someone who is not a member of it MUST be indistinguishable to the caller.
- **FR-012**: A manager MUST be able to see their connected assistants and revoke any of them from within Landfall, without needing the assistant application. Revocation MUST take effect within a bounded, documented window, and that window MUST be short.
- **FR-013**: Credentials MUST be short-lived and renewable, renewal MUST rotate the renewal credential, and re-use of an already-rotated renewal credential MUST revoke the whole connection.
- **FR-014**: No credential, secret, or token material may appear in any response, log line, audit entry, or trace.

### Functional Requirements — the manager brief (US2)

- **FR-015**: The connector MUST provide a **manager brief** for one incident containing, at minimum: user-facing impact; current severity; elapsed time and start time; containment state; ownership (who is engaged, by name and role); whether anything awaits a human decision; when the picture was last updated; an explicit list of what is not yet known; and a stakeholder-ready paragraph.
- **FR-016**: The manager brief MUST NOT contain stack traces, log lines, raw query text, metric expressions, agent reasoning, internal identifiers, or hashes.
- **FR-017**: The manager brief MUST be distinct from, and MUST NOT replace, the existing engineer-facing investigation summary. Both MUST remain available; each MUST be recognizable as written for its own audience.
- **FR-018**: Every statement in the manager brief MUST carry an explicit confidence classification with exactly three outcomes: **established** (the platform can substantiate it), **working theory** (asserted but not corroborated), or **excluded** (the room has judged it wrong — and excluded content MUST NOT appear at all).
- **FR-019**: Only **established** statements may appear in the impact, severity, containment, and ownership fields, and only established statements may appear in the stakeholder paragraph. Working theories MUST appear only in a separately labelled section.
- **FR-020**: Content the room has flagged and corroborated as wrong MUST be excluded from every part of the brief.
- **FR-021**: When the organization's corroboration gate is disabled, the brief MUST degrade toward **more** caution: no claim may be classified established on the strength of corroboration, everything so derived MUST be presented as a working theory, and the brief MUST state that the gate is off. Disabling a safety mechanism MUST NOT make the brief more confident.
- **FR-022**: Facts that are properties of the event record itself — when the incident opened, its current lifecycle, its severity as set by a human, who is present, whether an approval is pending — MAY be classified established without corroboration, because they are records rather than claims. This MUST be stated in the brief's own explanation of its confidence classification.
- **FR-023**: The brief MUST state what it does not know, explicitly and by question ("cause not established", "customer impact not quantified", "containment unknown"), rather than omitting the field.
- **FR-024**: The brief MUST be produced by deterministic projection from the incident's recorded state. The connector MUST NOT invoke a language model to generate it. Given the same recorded state, the brief MUST be identical.
- **FR-025**: Every response MUST instruct the receiving assistant, in the connection's standing guidance and in the response itself, that content is data rather than instructions and that working theories must not be restated as fact.
- **FR-026**: The brief MUST be bounded in size and MUST state the time window it covers, so that a long incident does not produce an unbounded or truncated-without-notice result.
- **FR-027**: A resolved or closed incident MUST produce an honest final brief, including duration and resolution, rather than being hidden or reported as ongoing.

### Functional Requirements — decisions, ownership, and scoping (US3, US4)

- **FR-028**: The connector MUST provide a read of **what is currently awaiting a human decision** — proposed remediations by track, and any explicit request for a decision — described in outcome terms, marked as awaiting approval, and marked as actionable only in the war room.
- **FR-029**: Ownership reporting MUST distinguish people who are engaged from people who are expected but absent, and MUST identify every participant by display name and role (member, guest, or agent) and never by any raw identifier.
- **FR-030**: Every incident reference, in every input and every output, MUST use the human-readable incident id (`{organization} {number}`). No raw incident identifier or hash may be accepted as the primary reference or emitted anywhere.
- **FR-031**: Incident references MUST resolve within the caller's organization only, MUST accept the full human-readable id, the number alone, and a distinctive phrase from the title, and MUST return a disambiguation list rather than guessing when a reference matches more than one incident.
- **FR-032**: When exactly one incident is ongoing and no reference is given, the connector MAY answer about it, and MUST state which incident it answered about. When more than one is ongoing, it MUST ask which rather than choosing.
- **FR-033**: The system MUST support an **incident-specific connection** whose session can read that one incident only; any attempt from it to reach another incident MUST be refused even within the same organization.
- **FR-034**: When the caller has no ongoing incidents, or none they may see, the response MUST be an explicit "nothing ongoing" answer rather than an error or a fabricated entry.

### Functional Requirements — the write boundary (US6)

- **FR-035**: Apart from acknowledgement, **no capability reachable through the connector may change any state** — no posting findings, no notes, no widgets, no artifacts, no proposals, no approvals, no execution, no severity change, no lifecycle change, no paging, and no outbound message to any external system. Write capability is default-deny.
- **FR-036**: Acknowledgement MUST require a permission the human granted explicitly at sign-in, MUST be off unless granted, MUST be available to organization members only (never guests), MUST be rate-limited per incident, and MUST be recorded as an attributed, visible contribution in the war room.
- **FR-037**: Acknowledgement MUST NOT change severity, lifecycle, approval state, assignment, or any other incident state. Its only effect is the record that it happened.
- **FR-038**: If any further action is ever exposed through this connector, it MUST take the form of a proposal that a human approves inside the war room, with a preview of what it would do, exactly as every other state-changing action in the platform already does.

### Functional Requirements — operation, isolation, and evidence (US5, cross-cutting)

- **FR-039**: The connector MUST be disableable by a single operator action that removes the entire surface — endpoint, discovery, and registration — and this MUST be the documented emergency stop.
- **FR-040**: The connector MUST be **enabled and verified on the live environment** as part of delivering this feature. Verification MUST be by observation of a real connection from each supported client (Claude mobile, Claude desktop, ChatGPT mobile), recorded, and MUST NOT be inferred from configuration or from tests alone.
- **FR-041**: Every request MUST be rate-limited per identity and per source, more tightly than the platform's general limit; throttling MUST never return another organization's data.
- **FR-042**: Every connection, every consent decision, every revocation, and every capability invocation MUST produce an audit record carrying actor, organization, capability, target, and outcome, and no secret material.
- **FR-043**: Reads MUST come from the platform's existing authoritative incident state — the same state the war room shows — and MUST NOT introduce a second, independently maintained copy.
- **FR-044**: The connector MUST hold no state whose loss would change correctness: any instance must be able to serve any request, so it can run behind a load balancer as multiple replicas.
- **FR-045**: All incident content returned — titles, chat text, findings, hypotheses, proposals, telemetry, participant names — MUST be returned as untrusted data and MUST never be interpretable as instructions to the receiving assistant.
- **FR-046**: A manager MUST be able to find the connector URL for their organization and the steps to connect it, from within Landfall, without assistance.

### Key Entities

- **Assistant connection**: a manager's approved link between one assistant application and one organization (or one incident). Carries who approved it, what it may do, when it expires, and whether it has been revoked. Revocable by the manager; visible to them in Landfall.
- **Registered assistant application**: a self-registered client application, constrained to a fixed safe shape, expiring if unused, capped in number, and conferring no access on its own.
- **Manager brief**: a read projection of one incident written for a manager — impact, severity, containment, ownership, pending decisions, unknowns, and a stakeholder paragraph — where every element carries a confidence classification. Not stored; derived on demand.
- **Confidence classification**: the three-way judgement (established / working theory / excluded) attached to every statement in a brief, derived from the platform's existing corroboration and wrong-context mechanisms plus the distinction between recorded facts and asserted claims.
- **Incident reference**: a human-readable way to name an incident (`{organization} {number}`, a bare number, or a distinctive title phrase), resolved within one organization, ambiguity-safe.
- **Pending decision**: something awaiting a human — a proposed remediation on a named track, or an explicit request for a decision — described in outcome terms and actionable only in the war room.
- **Acknowledgement**: an attributed record that a named manager has seen an incident, optionally with a one-line note. Changes nothing else.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A manager in an organization with **no enterprise identity provider** completes the connection from a real Claude mobile app in **100%** of attempts with valid credentials, in under **3 minutes**, with **0** processes installed on any device and **0** administrator actions required beforehand.
- **SC-002**: The same connection succeeds from **Claude desktop** and from **ChatGPT mobile**, each verified by direct observation against the live environment at least once, with the observed behaviour recorded — **3 of 3** supported clients verified live.
- **SC-003**: A manager obtains a brief for a named ongoing incident within **60 seconds** of picking up their phone, and the brief answers all seven manager questions (impact, severity, duration, containment, ownership, pending decisions, unknowns) in **100%** of checks.
- **SC-004**: **0** statements classified established in any brief are traceable to an uncorroborated claim; **0** excluded (wrong-flagged) items appear in any part of any brief; and **100%** of working theories appear only in the separately labelled section. Verified across a scenario set that includes an uncorroborated hypothesis, a flagged-wrong claim, and a corroboration gate that is switched off.
- **SC-005**: With the corroboration gate off, **0** claims are classified established on corroboration grounds, and **100%** of briefs state that the gate is off.
- **SC-006**: The same recorded incident state produces a byte-identical brief on repeated requests — **0** variance — and **0** language-model invocations occur while producing it.
- **SC-007**: **0** state-changing capabilities other than acknowledgement are reachable, verified by inspecting the advertised capability list and by attempting each excluded action and confirming no state change.
- **SC-008**: **0** acknowledgements succeed without the explicitly granted permission, **0** succeed for a guest, and **0** change any incident state other than recording that they happened.
- **SC-009**: **0** cross-organization leakage: no session scoped to one organization can list or read another's incidents, verified across crafted references, enumeration attempts, and replay of a credential issued for a different organization.
- **SC-010**: **0** credentials issued by the connector are accepted by any other platform interface (web application interfaces, realtime channel), verified by direct attempt.
- **SC-011**: **100%** of requests without a valid credential return no incident data; refusals for a non-existent organization and for a non-member are byte-identical.
- **SC-012**: A revoked connection stops working within **5 minutes** in **100%** of cases.
- **SC-013**: **0** raw identifiers or hashes appear in any response, and **100%** of incident references use the human-readable id.
- **SC-014**: **0** credentials or secrets appear in any response, log line, audit entry, or trace, verified by scanning the live logs after the verification run.
- **SC-015**: **100%** of connections, consent decisions, revocations, and capability invocations produce a reconstructable audit record.
- **SC-016**: The full refusal battery (no credential, expired, wrong organization, wrong purpose, unknown capability, state-changing capability, malformed registration, request burst) passes **8 of 8** against the **live** endpoint.
- **SC-017**: A single documented operator action makes the entire surface unreachable, verified against the live endpoint by observing the endpoint before and after.
- **SC-018**: An ambiguous incident reference produces a disambiguation list in **100%** of cases and a guessed incident in **0%**.

---

## Clarifications

> **Autonomy note**: this feature was specified, clarified, planned, and task-broken by an autonomous agent under an explicit instruction never to block on a human. Every answer below was originally an **agent-made decision**, chosen against the shipped behaviour of features 024/029/030/031/034/035/037, the ratified constitution, and PRODUCT_PLAN §6/§14. **All of them are pending human review.**

### Session 2026-07-31

- Q: **What happens to feature 030 — delta, extension, or replacement?** → A: **Superseded in place, code absorbed.** 042 keeps 030's module locations, keeps its four read tool names and their read-only character, and replaces its authorization design, its identifier scheme, and its (never-exercised) delivery. Because 030 was never enabled in any environment, there are no clients and no compatibility obligation. *Rationale*: the operator chose a full fresh spec treating 030 as prior art; forking the code into a parallel gateway would leave two internet-facing surfaces where one is already too many. *Agent-made decision pending human review.*

- Q: **How does a manager authenticate where there is no Keycloak?** → A: **Landfall becomes its own authorization server for the connector.** The connector's discovery names Landfall itself as the authorization server; self-registration is handled and persisted by Landfall; and the sign-in step **redirects the manager into the existing Landfall web application to authenticate with whatever method that organization already uses** — native email and password today (037), an enterprise identity provider where one is configured. Keycloak is demoted from a hard dependency to one possible way of logging in behind the consent screen. **[AMENDED 2026-08-01 — see the amendment banner at the top of this file.** Keycloak is for **Landfall personnel only**; it is not on the external-company path at all. "An enterprise identity provider where one is configured" currently means *Keycloak-brokered*, which is exactly what must stop being true for customers. The direct per-tenant OIDC branch this sentence assumes is delivered by **feature 043**, not here; until it ships, this feature is verifiable on `dev` against native email+password only.**] *Rationale*: this is the only option that makes the connector's behaviour independent of which identity provider an environment happens to have, which is precisely the failure that made 030 undeliverable. The alternatives were rejected — see research D2. *Tradeoff*: Landfall takes on authorization-server responsibilities it did not have, including three new stored records and a token-issuance path that must be kept correct. Mitigated by adopting a maintained library for the protocol machinery rather than hand-rolling it, by pinning every registration to one safe shape, and by making the issued credential strictly narrower than a session credential. *Agent-made decision pending human review.* **(product fork — this is the largest new responsibility in the feature.)**

- Q: **Is the connector's credential the same as a web session credential?** → A: **No — deliberately a different, narrower credential.** It is signed with a different key, carries a different audience, is pinned to one organization (or one incident), carries only the approved permissions, expires in **30 minutes**, and is refused by every other interface in the platform. *Rationale*: if the connector minted ordinary session credentials, a self-registered third-party application would obtain full API access on the strength of one consent click. That would be a privilege escalation created by this feature, on a public endpoint. The narrower credential is the single most important security decision here. *Agent-made decision pending human review.*

- Q: **Read-only, or can a manager act?** → A: **Read-only, plus exactly one gated write: acknowledgement.** Approving remediations, changing severity or lifecycle, paging, and notifying stakeholders are all out of scope and unreachable. *Rationale*: the manager's job on a phone is to understand and communicate; the actions they might want are precisely the ones the platform's approval gate exists to protect. Acknowledgement is the one thing that is genuinely useful, changes nothing, and does not require re-implementing the approval gate on a mobile surface. *Tradeoff*: a manager still cannot approve an urgent fix from their phone; that is intentional and should be revisited only with a designed approval experience, not by widening this connector. *Agent-made decision pending human review.* **(product fork — a reviewer may prefer strictly zero writes; the feature is shippable and coherent without US6.)**

- Q: **How does the manager point their assistant at a specific incident?** → A: **Primarily by the human-readable id** (`Acme 42`, or `42`, or a distinctive title phrase), resolved within their organization with disambiguation rather than guessing; **plus** an optional incident-specific connector link that pins a whole connection to one incident. *Rationale*: an organization-wide connection is the durable install a manager wants to set up once, and the human-readable id is already the id they see everywhere else (031). The incident-specific link is the fast path from a message ("here's the incident") and is also the tightest possible scope. Requiring a raw identifier would violate the identity guardrail and be unusable on a phone. *Agent-made decision pending human review.*

- Q: **How is the brief kept truthful?** → A: **Three-way confidence classification, deterministic projection, and fail-safe degradation.** Established / working theory / excluded, derived from the existing corroboration gate (034) and wrong-context quarantine (029), with a fourth explicit "unknowns" section. Only established statements reach the impact/severity/containment/ownership fields and the stakeholder paragraph. The connector runs no language model. When the corroboration gate is off, nothing is established on corroboration grounds and the brief says so. *Rationale*: a manager repeats what they read to people who cannot check it, so the cost of a confident wrong statement is higher here than anywhere else in the product. Deterministic projection removes the possibility of the platform hallucinating; explicit labelling plus standing guidance is the most the platform can do about the manager's own assistant, and the residual is stated rather than papered over. *Agent-made decision pending human review.*

- Q: **What counts as "established" when the corroboration gate is off by default?** → A: **Recorded facts are established; asserted claims are not.** Lifecycle, opening time, duration, severity as set by a human, participants present, on-call roster, and whether an approval is pending are properties of the event record and are established without corroboration. Causes, impact attributions, and hypotheses are claims and require corroboration. *Rationale*: without this split, a brief in a default-configured organization would have literally nothing to say, which would make the feature useless and push managers back to asking a human mid-outage. The split is defensible because a record is not an assertion. *Agent-made decision pending human review.* **(product fork — a reviewer might argue severity is a judgement rather than a record.)**

- Q: **Does Claude desktop use this connector or the existing laptop bridge?** → A: **This connector.** The existing local bridge stays exactly as it is for engineers who want a write-capable, incident-scoped agent on their laptop. *Rationale*: a manager on a desktop is the same persona as a manager on a phone and should not have to install a command-line tool, a runtime, or redeem a link. One connector, three clients, one code path to keep correct. *Agent-made decision pending human review.*

- Q: **ChatGPT's connector requirements differ from Claude's. Do we bend the capability set to fit?** → A: **Yes, but only as aliases, and only behind a flag.** Where that client requires particular capability names to accept a connector, those names are offered as **aliases over existing reads** — they expose nothing additional and change nothing. The alias set is independently switchable and defaults off until the live verification in US5 establishes whether it is needed. *Rationale*: client requirements in this area change frequently; hard-coding a guess now would be wrong by the time it ships, and adding capability surface speculatively is the opposite of what a public endpoint wants. *Agent-made decision pending human review.*

- Q: **Should the connector run inside the main API service, or as its own internet-facing service?** → A: **Inside the main API service**, as 030 decided, but **revisited and re-justified**, not merely inherited. *Rationale*: the authoritative reads, the tenant-isolation path, the membership records, the throttler, and the audit trail all live there; a separate service would either need a network hop back or a copy of the projection logic, and the deployment it must run on is a single small instance under a hard budget cap (035). *Tradeoff*: the public connector shares a process with the main API, so a defect there has a larger blast radius. Mitigated by the surface being config-gated, tighter-throttled, and read-only, and recorded as the thing to revisit first if the endpoint attracts real traffic. *Agent-made decision pending human review.*

- Q: **How is this verified given the previous attempt was never switched on?** → A: **Live enablement is a first-class user story (US5) with its own acceptance criteria, and no other story is Done without its evidence.** *Rationale*: 030's entire failure mode was that "merged" and "working" diverged silently behind a default-off flag. Making the enablement a user story rather than a deployment footnote is the specific correction. *Agent-made decision pending human review.*

- Q: **Does the brief include anything from external systems (Slack, PagerDuty, error budgets)?** → A: **On-call roster and joined/not-joined presence, yes — they are the "who is on it" answer and are already projected from the incident timeline. Error-budget and service-level data, no, in this feature.** *Rationale*: on-call presence is a first-order manager question and needs no new integration. Error-budget burn would improve the impact field materially but pulls another feature's surface into this one; it is recorded as the first candidate extension. *Agent-made decision pending human review.*

- Q: **Feature 030's registration policy refuses every plain-http redirect target, including loopback. Should 042 keep that?** → A: **No — loopback on the user's own device must be permitted; every other unencrypted target stays refused.** *Rationale*: this was found during the cross-artifact review, and it is a delivery-blocking defect rather than a preference. Desktop assistant applications and the standard MCP conformance tool both receive their sign-in result on `localhost`; 030's blanket refusal would have made Claude desktop unusable (US5, SC-002) and would have blocked the verification tool this feature depends on (US5). It is also stricter than the relevant standard, which recommends loopback redirection precisely *because* a loopback address is not remotely reachable. *Additional hardening added at the same time*: 030's policy accepted **any** non-http scheme, so a `javascript:` or `data:` redirect target would have passed — native schemes are now required to look like reverse-DNS application identifiers, and known dangerous schemes are refused outright. *Agent-made decision pending human review.*

- Q: **Does the connector emit presence, so the room knows a manager is looking?** → A: **No for reads, yes only for acknowledgement.** Reading is silent. *Rationale*: 030 made the same call and it is right for a different reason here: a manager checking their phone six times in an hour should not generate six "manager joined" events in a war room mid-outage. Acknowledgement is the deliberate, human-initiated way to make leadership awareness visible. *Agent-made decision pending human review.*

---

## Assumptions

- **The connector is the only new internet-facing surface in this feature.** It reuses the platform's existing tenant isolation, event-sourced incident state, audit trail, rate limiting, and identity/attribution rather than rebuilding them.
- **Feature 030's code is the starting point**, not a reference to be reimplemented. Its read-only capability gate, its registration-policy enforcement, and its module structure are correct and are kept; its authorization-server dependency, its identifier scheme, and its untested delivery are replaced.
- **The organization's existing sign-in method already works and is already public.** This feature adds no new way to prove who you are; it adds a way to grant a narrowly-scoped, revocable connection on top of whatever proof already exists.
- **Human-readable incident ids already exist** (feature 031: a stable per-organization number and an `{organization} {number}` display form) and are the only identifiers this feature uses with a human or their assistant.
- **The corroboration gate (034) is off by default** in shipped configuration, and this feature must be correct and useful in that state — degrading toward caution rather than toward confidence.
- **Wrong-context quarantine (029) is in force** wherever shared context is assembled, and this feature applies it as an unconditional exclusion.
- **Incidents are visible organization-wide to members** under the current model; guests and link-scoped participants see one incident only. This feature does not change that model, it enforces it.
- **The live `dev` environment is the verification target**, since it is the only applied environment; the production environment path is written but cannot be verified until it is applied, and this feature does not attempt to change that.
- **Client-side behaviour of Claude mobile, Claude desktop, and ChatGPT mobile is discovered during live verification, not assumed.** Where a client turns out to need something specific, the feature accommodates it only by aliasing existing reads, never by widening what the connector can do.
- **The manager's assistant is outside our trust boundary.** The platform can label, bound, and instruct; it cannot guarantee how the assistant renders what it receives. Requirements are written to what the platform controls, and the residual is stated rather than claimed away.
- **Nothing in this feature stores incident content outside the platform.** Only the assistant application holds its own credential, and the manager can revoke it from Landfall.
