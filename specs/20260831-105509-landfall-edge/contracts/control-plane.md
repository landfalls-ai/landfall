# Contract: control plane (credential, realtime, REST)

**Feature**: `20260831-105509-landfall-edge` | **Applies to**: FR-001–007, FR-010, FR-015–023,
FR-024–031, FR-037, FR-038 | **Host**: the existing `apps/core-api` NestJS app. **No new service, no
new namespace, no new token family.**

The governing decision (research.md R5): Landfall Edge reuses the shipped edge-session credential and
the shipped `/realtime` gateway **verbatim**. Everything below is split into **REUSED AS-IS**
(no change, listed so nobody rebuilds it), **FIXED** (shipped code this feature must correct), and
**ADDED**.

---

## 1. Credential — REUSED AS-IS

`apps/core-api/src/edge/edge-share.service.ts`, unchanged.

| Step | Shape |
|---|---|
| Mint | single-use ticket, `aud: landfall-edge-ticket`, **15 min**, behind an opaque `/j/<code>` |
| Redeem | 8-hour session, `aud: landfall-edge`, claim `edge:{slug,incidentId}` |
| Single-use enforcement | event-sourced `edge.ticket.redeemed {jti}` appended under optimistic concurrency — two concurrent redeems race on `seq` and the loser sees the winner's event |

One credential authenticates **both** halves of Edge's connection, which is the single most valuable
reuse here: REST via `SessionAuthGuard:170-176`, and the WS handshake via `RealtimeGateway:112-114`
plus `authorize:257-264`, both reading the same shared scope definition. Edge-scoped sockets are
hard-pinned to their one incident.

**Desktop sign-in reuses the shipped browser-handoff + outbound-poll flow, NOT a loopback
redirect.** An earlier draft of this contract cited "the RFC 8252 §7.3 loopback redirect already
recorded in `EDGE_AGENT_INTEGRATION.md` §5.2.1." That citation was wrong twice over, and the
correction matters because it changes which flow the daemon builds:

1. §5.2.1's loopback rule (`EDGE_AGENT_INTEGRATION.md:174-181`) is the **hosted MCP gateway's**
   RFC 7591 dynamic-registration redirect policy — i.e. the `aud: landfall-mcp` family this same
   section rejects eight lines below as the wrong credential class by design. Reusing that family's
   redirect rule while rejecting the family is incoherent.
2. **This organization already tried a loopback listener for desktop sign-in and removed it.** The
   Go CLI's `internal/auth/login.go` header, at pin `6d8c3ba`, records why verbatim: *"This used to
   bind a loopback HTTP server and have the BROWSER push the finished session to it. That mechanism
   needed three separate patches in one day and was still broken: Chrome's Private Network Access
   policy silently failed the push without an extra preflight header; Safari refused it regardless;
   and the actual cause … was that WebKit refuses to even ATTEMPT an https: page's fetch() to any
   http: target, loopback or not. No hostname choice fixes a categorical block."*

| Step | Shape | Shipped in |
|---|---|---|
| Open browser | `/cli-auth?nonce=…` — the user authenticates by whatever branch their org already uses (native, OIDC) | feature 105 |
| Browser posts | `POST /auth/cli-handoff` — mints **and stores** a redeemable grant keyed by the nonce | `apps/core-api/src/tenant-idp/cli-handoff-grant.service.ts` (`store()`), `cli-handoff.controller.ts` |
| Client polls | `POST /auth/cli-handoff/poll { nonce }` → `{ accessToken, … }`, ordinary **outbound HTTPS** | same service (`redeem()`), swept by `cli-handoff-sweep.service.ts` |

There is no cross-origin request left for CORS, mixed content or Private Network Access to govern,
which is exactly why it works from a desktop process. **This is the real "no new auth mechanism"
answer** — Edge reuses a shipped, hardened, already-debugged flow. Edge's own timeouts should follow
the CLI's proven values (5-minute handoff deadline, ~1.5 s poll interval, chosen to stay under the
endpoint's per-IP rate limit when a whole team signs in behind one office NAT). Nothing in the CLI
is modified: Edge is a second client of an existing endpoint pair.

**Explicitly rejected**: the hosted MCP gateway's `aud: landfall-mcp` family. Different signing key,
30-minute TTL, pinned to one resource URL, "refused by every other interface in the platform", six
read-only capabilities. It exists for third-party assistant clients that cannot run a local process;
Edge is first-party, local, and needs the full write surface.

**To confirm before build**: whether an 8-hour TTL suits a long incident with a Full-tier handoff —
if not, that is a TTL/refresh decision on an existing service, not a new mechanism.

**Resolved, was listed here as a risk.** A non-browser desktop client's WS handshake **does** pass
the CORS origin check. `apps/core-api/src/cors/cors-allow-list.ts` documents rule 1 as *"No `Origin`
header (`origin === undefined`) — always allowed. Non-browser clients … are outside the credentialed
-browser threat model"*, implemented at `:41` as `if (!origin) { callback(null, true); return; }`. A
Node/Electron `socket.io-client` sends no `Origin`. No change needed, and no allow-list entry to add.

---

## 2. Realtime — REUSED AS-IS

Namespace `/realtime`, `apps/core-api/src/realtime/realtime.gateway.ts`.

| Message | Direction | Contract |
|---|---|---|
| `incident.subscribe` | client → server | joins `tenant:<tid>:incident:<iid>`; replies `incident.snapshot { throughSeq }` |
| `incident.event` | server → client | one committed `TimelineEvent` |
| `resync { incidentId, sinceSeq }` | client → server | **rejoins the room before replaying**, so no live append during replay is lost |
| `incident.unsubscribe` | client → server | leaves the room |
| `presence.updated` | server → client | **invalidate-and-refetch only — NOT authoritative** |

Cross-instance fan-out is `@socket.io/redis-adapter` via `RedisIoAdapter`, proven at **<2 s** by
`test/integration/realtime.integration-spec.ts:110` ("delivers an event appended on A to a subscriber
on B within 2s"). SC-003's 3-second budget is already met by shipped, tested code.

**`presence.updated` must not be cached.** Both `realtime.publisher.ts:91-100` and
`useLiveRoom.ts:102-114` record that a receiver should invalidate and refetch, because only
`EdgeService.getPresence` knows how to fall back to durable join/left identity when the live store is
unreachable. A mirror that trusts the broadcast payload will drift from the server's view of who is
present — which matters directly for FR-030's denominator.

**Client reference implementation**: `apps/web/src/features/warroom/hooks/useLiveRoom.ts` is the
specification for the Edge daemon's mirror loop — track `lastSeq`, `resync` on reconnect (else
`incident.subscribe`), dedupe by `seq`, **treat a gateway `error` as a disconnect** so fallback polling
engages instead of the UI silently freezing (89-93), and refetch projections on every connect to close
the window where a vote landed while the socket was down (66-72).

---

## 3. Local-first read path — REUSED AS-IS (A6, FR-004, FR-007)

```
GET /o/:slug/incidents/:incidentId/edge/context/frame
  → { summary, brief{established, workingTheory, disproved, open}, participants,
      version /* = asOfSeq + 1 */, asOfSeq, freshnessMs }

GET /o/:slug/incidents/:incidentId/edge/context/delta?sinceVersion=<asOfSeq>
  → per-viewer classified items
```

`assembleFrame` already orders established facts ahead of working theories — FR-007 as shipped
behaviour. The cursor chain between the two is regression-tested
(`edge-context-frame-cursor-chaining.integration-spec.ts:36`). Edge hydrates from `frame`, chains
`asOfSeq` into `sinceVersion`, then follows push, and polls `delta` while disconnected. **The mirror
must surface `freshnessMs`** — FR-004 requires local state to be marked with its age.

---

## 4. FIXED — three corrections to shipped code, required by this feature

### 4.1 Apply the agent-context filter on the push path (**security, Principle II**)

`apps/core-api/src/vetting/context-filter.ts:20` states the rule: any new place that assembles context
for an agent MUST call `admittedOnly(excludeQuarantined(timeline), viewer, opts)`, quarantine first so
admission can never weaken it. Four call sites honour it (`incidents.controller.ts:170`,
`edge/room-state.port.ts:251`, `diagnosis/diagnosis.service.ts:181`,
`diagnosis/chat-reaction.service.ts:250`). **The realtime path honours it nowhere**:
`realtime.gateway.ts:239` replays a bare `getTimeline`, and `realtime.publisher.ts:40-59` broadcasts
the raw `TimelineEvent`.

This is benign **only** because today's sole WS consumer is `apps/web`, which filters client-side
(`ChatStream.tsx:192`). An Edge mirror fed by push is precisely "a new place that assembles context
for an agent," so reusing the gateway unfixed would put quarantined and non-admitted content on
responder laptops and into agent context windows. Required in the same change, not a follow-up.

### 4.2 Thread a CLIENT-supplied idempotency key (FR-003, FR-010)

The storage side is fully built: `ContextAppendIdempotency` (`schema.prisma:971`,
`@@unique([incidentId, idempotencyKey])`) plus advisory-lock + replay-returns-original in
`postgres-context-driver.ts:235-300`. The wiring is not: `EdgeService.append` mints `randomUUID()` per
call (`edge.service.ts:387`) and `EdgeController.contribute` accepts no key, so the mechanism protects
only the driver's own internal retries. **A client retrying after a timeout duplicates the entry
today.**

```
POST /o/:slug/incidents/:incidentId/edge/contribute
  body: { …existing…, idempotencyKey: string }   // NEW, client-supplied, required for Edge
  → replay returns the ORIGINAL seq and does not re-publish
```

`EDGE_AGENT_INTEGRATION.md` §8.3's "every command needs an idempotency key" is documented intent that
never reached the HTTP boundary. This closes it.

### 4.3 Push `sinceSeq` into SQL

`getTimelineByTenant` supports `throughSeq` and `types` but no `sinceSeq`, so `onResync` loads the
whole timeline and filters in JS, one `client.emit` per event (`realtime.gateway.ts:239-244`). One real
incident in this repo produced 2,034 events with 3 agents, and FR-008 capture increases that. Add a
`sinceSeq` predicate to `loadTimeline`'s WHERE clause and batch the emit — `types` was added for
exactly this reason, so the precedent and the shape both exist.

---

## 5. ADDED — per-participant addressed delivery (FR-015, FR-016, FR-018, FR-020)

Today **every** `RealtimePublisher` method targets `incidentRoom(tenantId, incidentId)`; there is no
per-participant addressing at all.

```
room key (existing):  tenant:<tid>:incident:<iid>                      ← unchanged, apps/web unaffected
room key (new):       tenant:<tid>:incident:<iid>:participant:<voterKey>
```

```jsonc
// server → one participant
{ "event": "incident.delivery",
  "payload": {
    "seq": 4821,
    "tier": "interrupt",                     // FR-016
    "trigger": "own-line-ruled-out",         // FR-019, one of exactly four
    "ruleId": "…",                           // FR-020 tuning + SC-005 correlation
    "attribution": { "displayName": "…", "actorKind": "member", … },   // FR-022, mandatory
    "entry": { /* already filtered per §4.1 and classified per-viewer */ } } }
```

**Rules.**

- `<voterKey>` is derived server-side via `voterKey(actor)` (`libs/vetting/src/types.ts:587-592`),
  never from anything client-supplied.
- The room is joined at edge join, alongside the incident room.
- `incident.event`'s existing room broadcast stays intact so `apps/web` needs no change.
- **A client-side filter over the broadcast is not acceptable**: the interrupt budget must be spent
  once, server-side, or six laptops become six budgets and a restart silently resets one — the exact
  Edge Case spec.md:219 calls out.
- **Isolation test required.** `realtime.publisher.ts:61-73` records the existing room key as
  "constructed no other way (GR-004)", and `realtime.gateway.ts:116-122` notes the WS handshake is the
  boundary an isolation test is most likely to forget. Widening it needs a test proving a participant
  in tenant A can never be addressed from tenant B, resolving tenancy through `resolveTenantIdBySlug`
  + `withTenant` (dev runs as `landfall_app`, so RLS is enforced and a bare by-slug read matches zero
  rows).
- **Guests cannot receive push today.** `RealtimeGateway.authorize:271-284` requires an active
  `Membership` row for `state.sub`, but a guest's subject is `guest:<uuid>`
  (`edge-share.service.ts:178`) with no `User` or `Membership`. Either widen `authorize` for
  edge-scoped guest sockets, or state explicitly that guests are out of scope for FR-002 push.

**Where the decision is made**: a new `EdgeRoutingService` in `apps/core-api/src/edge/`, sibling to
`RoomStateService` — resolve tenancy once into a `ContextScope`, read through `visible()`
(quarantine → admission, in that order), resolve the tenant's real gate via
`AdmissionGateService.effectiveGate()`, call the pure router, append the budget-spend event, hand the
stamped decision to the publisher. It must **not** live behind the `ContextDriver` port:
`room-state.port.ts:69-70` is binding — *"ranking/policy stays in core-api, a driver supplies
primitives, not meaning."*

**Budget accounting**: `edge.interrupt.delivered { humanActorId, agentInstanceId, trigger, causeSeq }`
appended to the timeline and folded per request — no Redis counter, no session object. Replica-safe by
construction, and it makes SC-004 auditable from the post-incident record for free. **Fail closed**: if
the fold's read fails or is stale, demote to `next-turn` rather than interrupt.

---

## 6. ADDED — decisions (FR-024–031)

All on the existing `EdgeController` guard stack (`SessionAuthGuard` + `PoliciesGuard` +
`@RequirePermission('member', …)`), with `humanActorId` always taken from `req.user.sub`, never the
body.

```
POST   …/edge/proposals                    { statement, subject }            → proposal.opened
POST   …/edge/proposals/:id/signal         { position, confidence,
                                             examinedArtifacts[], reason? }  → proposal.signal   (agents)
POST   …/edge/proposals/:id/vote           { position, reason? }             → proposal.voted    (humans)
DELETE …/edge/proposals/:id                                                  → proposal.withdrawn
GET    …/edge/proposals                                                      → projection
POST   …/edge/lines                        { lineKey, label }                → line.claimed | losing outcome
DELETE …/edge/lines/:id                                                      → line.released
POST   …/edge/lines/:id/transfer           { toHumanActorId }                → line.transferred (explicit confirm)
```

- **FR-026 enforcement**: `ParticipantActorService.assertHumanDecision()` on the vote path, reused
  verbatim — a client-supplied `kind` must never be trusted, and that is the one place it is enforced.
- **FR-025 enforcement is structural**: agent positions are never passed into the tally at all.
- **FR-029 arbitration**: optimistic concurrency on the append — the loser sees the winner's event at
  the expected `seq` and receives a losing outcome, so **both parties are informed**.
- **`proposal.decided` carries the denominator snapshot** `{ joinedHumanCount, required, humanFor,
  humanAgainst, voterKeys[] }` (feature 034's `outcomeSnapshot` precedent) so the verdict is
  reproducible after the fact — without it `buildPostmortem` stops being a pure fold.
- **FR-009's ruleset runs on the free-text fields before they are appended.** `statement`, `reason`
  and `label` are each up to 400 characters a responder typed under pressure, and an append here is
  broadcast live to the whole room and kept forever — so "redacted later in the post-incident view"
  (FR-051) is not the same guarantee. `apps/core-api/src/edge/capture-redaction.ts`'s
  `redactDecisionText` is `libs/edge-redaction` itself, not an equivalent, and a residual violation
  is a **400 naming the class** — fail closed, never a silent repair. The Edge daemon runs the same
  module before the write touches its spool (`panel-daemon-ipc.md`, rule 4); this pass is the one
  covering the browser, the chat bridge and any caller that is not Landfall Edge, per
  `libs/artifacts/src/policy.ts`'s "client pre-checks with the same policy, server is the source of
  truth". The derived `proposal.decided`/`line.ruled_out` inherit it, because it happened on the way
  in rather than at a route.
- **The ADDRESSING fields are deliberately NOT redacted.** `lineKey` and a proposal's `subject` are
  what FR-029's exclusivity and FR-031's targeting match on by exact equality after normalization; a
  `[redacted]` marker written into one would silently stop a rejected proposal from reaching whoever
  holds the line it contradicts. They are constrained to bare identifiers by their `.strict()`
  schemas instead, which is the control that fits an identifier.

---

## 7. ADDED — guardrail decisions (FR-037, FR-038)

```
POST /o/:slug/incidents/:incidentId/edge/action-decisions
  body (ActionDecisionSchema, .strict()):
    { decisionId, outcome: 'allowed'|'denied', classification, ruleId?, reason?,
      decidedAt, decidedOffline, idempotencyKey }
  → 202; writes ONE audit entry; on 'denied' also appends a best-effort
     SYSTEM-actor edge.action.refused timeline event
```

Modeled on `apps/core-api/src/signals/signals.controller.ts:97-180` — the only place in this codebase
that already does synchronous, per-call, fail-closed allow/deny of an agent-initiated action and
records it properly. Same ordering: resolve context → verify a **live** grant on every request (not an
un-revoked row) → re-check incident status → fail closed → record → append the timeline event → return
a real, visible reason.

- **Grant gate**: `SignalsProxyGrantService.isLive()`'s exact
  `(tenantId, incidentId, humanActorId, agentInstanceId)` tuple. `PoliciesGuard`'s feature-024
  edge-session short-circuit (`libs/auth/src/policies.guard.ts`) is why `SignalsController` needed
  its own explicit grant check; this route needs the same for the same reason.
- **Throttled** with `SessionThrottlerGuard`. Its header names the exact failure: "one laptop's
  misconfigured local matcher — the realistic failure for #233, where a bad allow-list entry fires on
  every command." A per-tool-call decision stream is a higher-volume version of that.
- **Audit shape**: `action: 'edge.action.decided'`, `outcome: 'allowed'|'denied'`, `actorType: 'agent'`,
  `actorId: agentInstanceId`, `targetType: 'agent_action'`, `targetId: '<tool>:<classification>'`,
  metadata `{ humanActorId, agentInstanceId, incidentId, ruleId, reason, decidedOffline }`. **Never the
  raw command.** Appended to the existing hash-chained log, never a parallel one.
- **At-least-once**: the client-supplied `idempotencyKey` makes a flush retry safe. This is the recorded
  Principle IV deviation (plan.md Complexity Tracking). `audit.service.ts:71-79`'s recorded chain-fork
  exposure widens under burst flush — serialize per chain, or re-record the exposure with this traffic
  pattern named.

**Rule distribution** (read side): the guardrail rule set is delivered at join and refreshed over the
existing realtime channel. It is **never fetched per tool call**. A stale set keeps enforcing, may never
relax, and its staleness is surfaced.

```
GET /o/:slug/incidents/:incidentId/edge/guardrails?agentInstanceId=<uuid>
  → 200 GuardrailConfig | 404 when the org has none (a normal answer)
PUT /o/:slug/incidents/:incidentId/edge/guardrails
  body: GuardrailConfig  → 200; replaces the whole set, never merges
```

- **The READ carries the same grant gate as `action-decisions`**, and for the same reason. It is an
  edge-session route, so `PoliciesGuard`'s short-circuit is what let the caller in — an edge caller must
  therefore name its server-issued `agentInstanceId` and hold a live `SignalsProxyGrant` for the exact
  `(tenantId, incidentId, humanActorId, agentInstanceId)` tuple. A guest never has one (`EdgeService.join`
  skips minting for `kind === 'guest'`), so a redeemed share ticket cannot read the organization's policy.
  An ordinary logged-in caller is unaffected: their OpenFGA `member` check really did run.
- **The WRITE refuses every edge session outright**, live grant or not. The set is ORG-WIDE and replaces
  the previous one, so a write reaches every incident and every laptop, while an edge ticket is scoped to
  one incident and lives inside a coding agent's configuration on somebody's machine. Nothing in
  `apps/edge` writes it — the daemon reads and enforces; the admin surface writes over an ordinary session.
- **`PoliciesGuard`'s short-circuit is allow-listed to `member`.** It used to satisfy ANY declared
  relation, including `admin` on the `:incidentId`-scoped admin routes that do exist
  (`ChatBridgeController`, `VoiceRetentionController.expireNow`). A ticket is evidence of participation in
  one incident, never of an organization role.

---

## 8. ADDED — schema

One additive Prisma column: `Organization.guardrailConfig Json?`, following
`workflowConfig`/`ssoConfig`/`edgeAutoAttachEnabled` (`schema.prisma:65-100`). Tenant configuration, not
incident-timeline truth. Default-OFF, admin-gated, **404-not-403 when off** (the `DeclaredIntentService`
posture: a refusal that says "not allowed" also says "this exists and your org could turn it on"). Rule
targets validated against a closed server-side enum at save time.

No other schema change. In particular, **no new event store and no parallel write path** —
`EDGE_AGENT_INTEGRATION.md` §6.2 forbids it, and `PostgresContextDriver.attemptAppend` already appends
through `IncidentsService.appendEventInTx` inside the same transaction (a review note records that
bypassing that wrapper once silently dropped the realtime publish).

---

## 9. Known contract gaps carried into `/speckit.tasks`

1. **FR-006 has no mechanism anywhere.** Searching `apps/core-api/src` and `libs` for validity windows
   and supersession finds only per-family latest-wins (`agent.remediation.superseded`,
   `context.quarantined`/`restored`, `claim.demoted`) — **none records the window in which a fact
   held**. US7 AC3 depends on it. Genuinely new build; size it as such.
2. **`line.ruled_out` does not exist yet**, so two of FR-019's four interrupt triggers and all of
   FR-023's exclusionary ordering are inert until it lands.
3. **`SUBSTANTIVE_TYPES`/`ADDRESSED_INCIDENT_TYPES` are hardcoded allow-lists**
   (`libs/context-frame/src/delta.ts:13-25`) and `classifyEvent` returns `routine` for anything
   unlisted. Every new capture event type defaults to invisible-in-the-delta — a quiet correctness trap
   for SC-002, since events would land on the timeline and still never surface to a teammate.
4. **FR-016's three urgencies and `DeltaClass`'s three classes are different axes.** State the mapping
   explicitly rather than letting the coincidence of "three" stand in for a decision.
5. **The admission gate is default-OFF in production** (`ADMISSION_GATE_ENABLED=false`), so
   `projectClaims` admits everything. Any interrupt rule reading "admitted causal claim" as its
   confirmed-root-cause trigger fires on every unverified guess. `libs/mcp-gateway/src/confidence.ts:14-30`
   documents this exact trap and its fix — an explicit gate-off branch **above** the admission lookup
   that degrades toward caution.
