# Feature Specification: Per-Incident Credential Proxy for War-Room Investigators

**Feature Branch**: `20260823-105523-incident-credential-proxy`
**Created**: 2026-08-23
**Status**: Draft
**Input**: User description: "Per-incident credential proxy for war-room investigators. No investigator, human or AI agent, who joins a Landfall war room ever holds a direct credential to a connected integration (AWS, Datadog, Grafana, Loki, k8s, etc). Every read/write during the incident routes through Landfall's own proxy, which issues short-lived tokens scoped to the specific task rather than relaying whatever the underlying JIT/break-glass grant allows, and every call is attributed to both the human investigator and the agent/tool that placed it. The access grant is scoped to the war room's own lifecycle (opens when the incident is declared, revokes when it resolves), not to an on-call shift or org-wide role. This closes the gap where incident-severity access grants get widened for speed and then get inherited unfiltered by whatever AI agent an SRE points at the incident."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Investigate without ever holding the credential (Priority: P1)

An investigator connected to an active war room, human or the AI agent working alongside them, queries a connected integration (pull recent error logs from Loki, list CloudWatch alarms, run a Grafana panel) to investigate the incident. The query is executed by Landfall using Landfall's own connection to that integration. The investigator never sees, requests, stores, or needs a direct credential to reach the underlying system themselves.

**Why this priority**: This is the mechanism the rest of the feature depends on. Without it, attribution and lifecycle-scoping have nothing to attach to.

**Independent Test**: Join a war room whose org has at least one integration connected, issue a query through the war-room chat or an agent's tool call, confirm the response carries real data, and confirm no credential material for that integration was ever transmitted to the investigator's client or session.

**Acceptance Scenarios**:

1. **Given** an org integration (e.g. Grafana) already connected with platform-held credentials, **When** a human investigator asks the war room to pull a metric from it, **Then** Landfall's proxy executes the query using its own connection and returns only the result, never the credential.
2. **Given** an AI agent joined to the same war room, **When** the agent calls its own query tool against the same integration, **Then** the same proxy path is used, an independently issued scoped token is used for that call, and the result reaches the agent the same way it reached the human in Scenario 1.
3. **Given** an investigator with no personal or local credential for the target system, **When** they investigate through Landfall, **Then** they can still successfully query every integration connected to the org.

---

### User Story 2 - Attribute every call to a human and an agent (Priority: P2)

A security or compliance reviewer opens the access log for a closed incident and sees, for every proxied call made during it, which human investigator was in the room, which agent or tool actually placed the call, what resource and action were involved, and when it happened — enough to tell "the SRE asked for this" apart from "the agent decided to look at this on its own."

**Why this priority**: Attribution is what makes this a proxy worth building instead of just a shared credential vault. It only has something to record once Story 1 exists.

**Independent Test**: Run a session with one human and one agent investigator against a connected integration, then pull the incident's access log independently of any other feature and confirm every entry names both identities plus the target and action.

**Acceptance Scenarios**:

1. **Given** a closed incident with a mix of human- and agent-initiated queries, **When** a reviewer opens its access log, **Then** every entry shows the acting human, the acting agent or tool (or "none" for a direct human UI action), the integration, the specific resource/action, and a timestamp.
2. **Given** the same log, **When** the reviewer filters to agent-initiated calls only, **Then** only calls actually placed by an agent appear, not calls a human drove directly through the UI.

---

### User Story 3 - Access lives and dies with the war room (Priority: P3)

An incident commander resolves an incident. Every proxy-issued scope tied to that war room stops working immediately: investigators and their agents can no longer pull fresh data through Landfall for that incident, without anyone manually revoking anything. If the incident later reopens, a fresh access window opens with it rather than reviving anything from before.

**Why this priority**: This is what makes the grant tighter than shift- or role-scoped access already on the market, but it only matters once calls are being proxied and attributed at all.

**Independent Test**: Open an incident, make several proxied calls under it, resolve the incident, then attempt another proxied call under that same incident context and confirm it is rejected.

**Acceptance Scenarios**:

1. **Given** an open incident with active proxied access, **When** the incident is marked resolved, **Then** any further proxied call scoped to that incident is denied.
2. **Given** a resolved incident that is later reopened, **When** an investigator makes a new proxied call, **Then** a fresh access window is issued for the new open period and no token from the earlier period is revived.
3. **Given** an investigator who leaves the war room while the incident is still open, **When** they or their agent attempt another proxied call, **Then** it is denied even though the incident itself is still active.

---

### Edge Cases

- What happens when a proxied request asks for more than the underlying connected integration's own credential or grant actually allows? The proxy denies it and surfaces a real reason — it never silently succeeds with partial data or silently retries under different scope, because the proxy can only narrow the underlying grant, never exceed it.
- What happens when two investigators in the same war room request the same resource at the same time? Each gets independently issued, independently attributed access; nobody's call is authorized on another's behalf.
- What happens when a call arrives from an agent that isn't currently tied to any active human war-room membership (e.g. a stray background process)? It is denied — every proxied call must resolve to exactly one active human investigator's membership in that war room.
- What happens when the underlying integration only supports a single static credential, with no native short-lived or scoped tokens? Landfall still mediates every call itself and the investigator still never receives that static credential directly, even though the token handed to the caller is Landfall's own short-lived wrapper rather than a natively-scoped upstream one.
- What happens to a call already in flight at the exact moment an incident resolves or an investigator leaves? It is allowed to complete; only calls started after that moment are denied.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST NOT expose any connected integration's underlying credential (API key, cloud role, database password, or equivalent) to any investigator, human or agent, joined to a war room.
- **FR-002**: System MUST route every read call an investigator or their agent makes against a connected integration, during an incident, through Landfall's own proxy. (Write/remediation-execution credentials are a separate, pre-existing gap — see Assumptions — and are not delivered by this feature.)
- **FR-003**: Proxy MUST enforce access that is scoped to the specific task and short-lived relative to the underlying JIT, break-glass, or static grant behind the integration — never simply forwarding that grant's full scope or duration unchanged. (This does not mandate minting a distinct token per call: a per-request re-check against a shorter-lived grant satisfies the same property, and is the mechanism `plan.md` actually uses.)
- **FR-004**: System MUST record, for every proxied call, the acting human investigator, the acting agent or tool (if any), the target resource, the action taken, the incident it was made under, and whether it was allowed or denied.
- **FR-005**: Proxy-issued access MUST be scoped to the war room's own lifecycle: available once an investigator joins the war room, and automatically revoked when the incident resolves.
- **FR-006**: System MUST revoke an individual investigator's (and their agent's) proxied access when that investigator leaves the war room, independent of whether the incident itself is still open.
- **FR-007**: System MUST deny, rather than silently narrow or approximate, a proxied call that requests more access than the underlying connected integration's own grant allows.
- **FR-008**: System MUST surface a denied or out-of-scope proxied call as a visible event in the war room's own timeline, not only as an entry in a separate audit log.
- **FR-009**: Audit records produced by the proxy MUST be appended to the platform's existing tamper-evident, hash-chained audit trail rather than a separate, parallel log.
- **FR-010**: System MUST support proxying access for every category of already-connected integration through one common mechanism, without per-provider special-casing of the proxy itself.
- **FR-011**: When a resolved incident reopens, System MUST treat it as a new access window: no token or grant from the earlier open period is reactivated.
- **FR-012**: When multiple investigators are active in the same war room, System MUST issue each of them independently scoped, independently revocable access rather than a single access grant shared across the room.
- **FR-013**: The docs site's single "Integrations Architecture" page MUST be updated to describe the incident-scoped, per-investigator access model this feature adds, rather than a parallel or forked description of it (Constitution v1.2.0 item 4).

### Key Entities *(include if feature involves data)*

- **Proxy Grant**: The record binding one war room's open period to the set of connected integrations it may reach through the proxy; created when the war room opens and revoked when the incident resolves (or reopened fresh if the incident reopens).
- **Proxied Access Token**: The short-lived, single-purpose credential the proxy issues for one call or a short call window. Scoped below the underlying connected integration's own grant; never leaves Landfall's boundary to reach the investigator's client directly.
- **Access Event**: The audit entry created for each proxied call — acting human, acting agent/tool, integration, resource/action, incident, timestamp, and allow/deny outcome.
- **Connected Integration** *(existing entity)*: The org-level, credential-holding connection to an external system that the proxy mediates access to.
- **War Room Participation** *(existing entity, join/leave presence — distinct from organization membership)*: Governs who currently counts as "in" the war room; this feature keys per-investigator grant/revocation off join/leave, not off organization-membership status (which is a separate, already-enforced check this feature does not alter).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of proxied integration calls made during an incident complete without the underlying integration credential ever reaching an investigator's client or session.
- **SC-002**: For any closed incident, a reviewer can identify the acting human and acting agent for every proxied access event, with no gaps, in under one minute of review.
- **SC-003**: Proxied access tied to a resolved incident stops succeeding within 60 seconds of resolution.
- **SC-004**: Investigators complete at least 95% of incidents without requesting any separate, out-of-band infrastructure credential to do so.
- **SC-005**: Zero recorded incidents where an agent's proxied access remains usable after the human membership that authorized it has ended (investigator left, or incident resolved).

## Assumptions

- This feature governs access mediated through Landfall's own platform (agent tool calls and UI-triggered integration queries). It does not, and cannot, control an investigator's personal or local infrastructure credentials held outside the product.
- "Agent" means any AI agent or automated tool acting inside a war room on behalf of, or alongside, a specific human investigator. Every proxied call resolves to exactly one authorizing human membership; there is no agent access independent of a human's presence in the room.
- Remediation and write actions continue to go through the existing propose-then-human-approve pipeline; this feature does not change the approval gate itself. **Correction (senior design review, 2026-08-23)**: the credential used to *execute* an approved remediation is a pre-existing, separately-tracked gap (it is currently a single process-wide credential, not resolved per tenant) — this feature does not scope or otherwise touch it, and does not claim to. This feature covers proxied *reads* end to end; the write-execution credential is out of scope for this pass.
- The underlying connected integration's own credential, however it was obtained (static key, JIT grant, break-glass role), remains the outer bound of what the proxy can ever grant. The proxy can only narrow that access further, never exceed it.
- Revocation on incident-resolve or investigator-leave targets near-real-time (within about a minute), consistent with how the platform's other realtime state already propagates, not literal same-millisecond cutover.
