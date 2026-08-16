# Phase 0 Research: War-Room Context Frame

All findings below were verified against the working tree on `116-war-room-context-frame`
(2026-08-15). File:line references are exact at the time of writing.

## D1. Presence store: adopt existing `ioredis`, zero new dependency

**Decision**: Presence moves to Redis via the `ioredis` client already declared in
`apps/core-api/package.json:45` (`ioredis: "^5.4.0"`), following the exact shape of
`apps/core-api/src/slo/slo-burn-rate.cache.ts` (`SloBurnRateCache`).

**Rationale**: Principle I requires recording what was evaluated before adopting infrastructure.
Nothing needs adopting here — Redis is already a hard dependency of `core-api` with three existing
ephemeral-store precedents (`SloBurnRateCache`, `sign-in-state.store.ts`, the Socket.IO Redis
adapter). `AppConfigService.redisUrl` (`libs/config/src/app-config.service.ts:27-29`) is globally
injectable with no module import. `SloBurnRateCache`'s lazy-client pattern
(`private get redis(): Redis { ... new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 }) }`)
exists specifically because eagerly connecting in the constructor breaks every integration spec
that boots the app without Redis running — the same reasoning applies here.

**Alternatives considered**: A new dedicated presence service (rejected — Principle I, no proven
gap Redis doesn't already fill); an in-process Map (rejected — violates Principle III/Constitution
Check row 3, not multi-replica-safe, and Landfall runs multiple core-api replicas); storing
presence in Postgres with a short TTL via a sweep job (rejected — reintroduces exactly the
single-writer contention this feature exists to remove, and there is no existing sweep-job
infrastructure for sub-minute TTLs in this codebase; the closest analog, `provisional-sweep.service.ts`,
runs on a much longer cadence for a different purpose).

## D2. Presence store failure posture: fail-as-miss, never fail-closed

**Decision**: An unreachable presence store is read as "no live participants known," logged, and
never propagated as an error — copying `SloBurnRateCache`'s posture, not `sign-in-state.store.ts`'s.

**Rationale**: `sign-in-state.store.ts` deliberately fails closed because a Redis outage should stop
sign-in. Presence is the opposite case — spec.md's Edge Cases section is explicit: *"the room must
degrade to 'presence unknown' rather than falsely reporting nobody active, and must not block any
existing read or write."* `SloBurnRateCache`'s own comment states the identical reasoning for its
domain: *"A cache that cannot be reached means exactly that... Letting the error propagate turned
an infrastructure blip into a 500 on a read-only endpoint."*

**Alternatives considered**: Fail-closed with a clear error surfaced to the caller (rejected — spec
edge case explicitly forbids this); silently returning stale cached data on failure (rejected — no
existing precedent for a stale-read cache in this codebase, and "presence unknown" is more honest
than a stale answer presented as current).

## D3. Presence key shape and TTL

**Decision**: One Redis hash per incident, keyed `presence:{tenantId}:{incidentId}`, with one field
per participant keyed `{humanActorId}::{agentInstanceId}` (the same compound key
`libs/edge-consolidation`'s `projectPresence` already uses, and the same one spec 115 fixed
`CrewFilter.tsx` to use), storing `{displayName, kind, edgeAgentLabel, doing, lastActiveAt}` as a
JSON value. Staleness is computed on READ by filtering `lastActiveAt` older than
`DEFAULT_STALE_MS` (45,000ms, `libs/edge-consolidation/src/types.ts`) rather than relying on Redis
per-field TTL (which does not exist — `HEXPIRE` per-field TTL is a newer Redis feature not assumed
available here).

**Rationale**: Reusing `DEFAULT_STALE_MS` makes the Redis staleness window and
`projectPresence`'s existing timeline-derived staleness fold agree by construction, not by
coincidence — important because the fallback path (identity from `edge.participant.joined`/`left`,
per FR-002) must not disagree with the live path about "how long until inactive."

**Alternatives considered**: A key per participant with a Redis `EXPIRE` (rejected — loses the
ability to `HGETALL` one incident's presence in a single round trip, and per-key TTL races are
harder to reason about than a read-side filter); a Redis Sorted Set scored by `lastActiveAt`
(rejected — no other consumer in this codebase needs range queries over presence; a hash is
simpler and matches `SloBurnRateCache`'s plain key-value shape).

## D4. Live presence delivery: a new ephemeral realtime broadcast

**Decision**: Add `RealtimePublisher.publishPresenceUpdated(tenantId, incidentId, presence)`,
a structural copy of `publishVoicePartial` (`apps/core-api/src/realtime/realtime.publisher.ts:73-88`):
same `incidentRoom()` key, same `if (!this.server) return`, same swallowed-error `logger.warn`,
emitting a new `'presence.updated'` socket.io event. On the web, `useLiveRoom.ts` gains a
`socket.on('presence.updated', ...)` handler that writes directly into the
`['edge-presence', slug, incident]` query cache via `queryClient.setQueryData` — the same pattern
`voice.partial`'s handler already uses at line 97-100 of that file — while the existing 5-second
poll (`usePresence.ts`) stays as the degraded fallback for a dropped realtime connection.

**Rationale**: This is the exact template feature 048 already proved out and the constitution
already blesses (Principle IV: presence is explicitly not durable truth). It directly satisfies
SC-004 (no reload) and closes the root cause of the "0 ACTIVE" bug found live during the
originating evaluation — presence was being read from the durable timeline, which a fresh join had
not yet had a heartbeat committed to.

**Alternatives considered**: Polling-only, shortening the existing 5s interval (rejected — does not
satisfy "without the human needing to reload" as tightly, and a shorter poll is pure waste when a
push channel already exists and is already proven for this exact ephemeral-broadcast shape);
piggybacking presence onto the existing `incident.event` channel (rejected — that channel is
specifically for durable timeline events; conflating it with ephemeral state reintroduces the same
category error this feature is fixing at the storage layer, one level up in the transport layer).

## D5. `EdgeService.append()`/`grant()`: fix the read cost directly, do not add a lock

**Decision**: Replace `append()`'s `getTimeline(...) + Math.max(...)` fold
(`apps/core-api/src/edge/edge.service.ts:169-182`) with the `_max: { seq: true }` Prisma aggregate
idiom already used in `apps/core-api/src/selfmon/selfmon.service.ts:511-520` and
`apps/core-api/src/triggers/pagerduty.service.ts:303-306`. Replace `grant()`'s full-timeline
`.find()` (`edge.service.ts:152-167`) with a targeted `findFirst({ where: { incidentId,
type: 'edge.participant.joined', ... } })`. The existing `UNIQUE(incident_id, seq)` constraint plus
the existing P2002-retry loop is kept unchanged — this is a read-cost fix, not a concurrency-model
change.

**Rationale**: This codebase has no `SELECT ... FOR UPDATE` anywhere; sequence allocation is
universally optimistic-MAX-plus-retry, and it is already correct. The three existing
`pg_advisory_xact_lock` sites (`join-before-create.resolver.ts:293-331`,
`diagnosis.service.ts:684-707`, `selfmon.service.ts:240-252`) all serialize a *decision*
("is a room already declared," "is a run already active," "is this alarm already an episode") —
seq allocation has no such decision to serialize. Adding lock-based serialization to every edge
append would trade a cheap, already-correct retry for a cross-replica round trip on the highest-
frequency write path in the system, which is the opposite of this feature's goal. This alternative
was seriously considered (the source architecture research floated it) and is explicitly rejected
here on the evidence of how this codebase's own precedent actually uses advisory locks.

**Alternatives considered**: A `pg_advisory_xact_lock` around `append()` (rejected, see above); no
change at all, accepting the O(n) read (rejected — with heartbeats removed from the timeline per
D1-D4, the remaining appends are genuine knowledge, but the read-cost fix is free, low-risk, and
directly serves SC-002's "one call" framing for join/brief responsiveness on incidents with a large
durable history).

## D6. `libs/context-frame`: copy `libs/edge-consolidation`'s shape exactly

**Decision**: New Nx library at `libs/context-frame`, structurally identical to
`libs/edge-consolidation` (`project.json`, `package.json` as `@landfall/context-frame`,
`tsconfig.json`/`tsconfig.lib.json`/`tsconfig.spec.json`, `jest.config.ts`, `src/index.ts` barrel
of `export *`, `test/*.spec.ts`). One new line in `tsconfig.base.json`'s path map:
`"@landfall/context-frame": ["libs/context-frame/src/index.ts"]`. Pure functions only — no
NestJS, no Prisma, no `fetch`, no wall-clock reads (every fold takes `nowMs`/`now` as a parameter,
matching `projectPresence`'s and `computeDivergence`'s existing discipline).

**Rationale**: This is the codebase's own established shape for "core semantics as functions over
the event log, exhaustively unit-testable" (`libs/edge-consolidation/src/index.ts`'s own header).
Reusing it exactly is what makes FR-011's "narrow boundary" real: the pure fold lives in the lib,
and the only storage-touching code is one core-api class (D9).

**Alternatives considered**: Adding the frame projection directly to `apps/core-api/src/edge/`
(rejected — every other cross-cutting projection in this codebase, including the one this feature
most resembles, lives in a pure `libs/*` package; putting it in the app would make it untestable
without NestJS bootstrapping and inconsistent with `libs/vetting`, `libs/dual-track`,
`libs/edge-consolidation`).

## D7. Brief assembly: compose existing projections, do not re-derive judgment

**Decision**: `ContextFrame` is assembled by a new pure function in `libs/context-frame` that calls,
in this order: `projectState` (`apps/core-api/src/incidents/incident-events.ts:286`, for
title/severity/status/alertSource — recorded facts, always "established"); `excludeQuarantined`
then `admittedOnly` (`apps/core-api/src/vetting/context-filter.ts`, in that exact order, never
reimplemented); `classifyClaims` (`libs/mcp-gateway/src/confidence.ts:143`, with a real
`ConfidenceInputs` built from the same `gateEnabled`/`admittedSeqs`/`quarantinedSeqs`/`verifiedSeqs`
the existing manager-brief assembly already computes) for established-vs-open; `projectTracks`
(`libs/dual-track/src/tracks.ts:112`) for open remediation. This mirrors the exact recipe
`apps/core-api/src/mcp-gateway/incident-reader.ts:379-441`'s `managerBrief()` already uses.

`ContextFrame` is a **new, separate type** from `ManagerBriefView` (`libs/mcp-gateway/src/brief.ts`),
not a reuse of that exact shape — `ManagerBriefView` is written for an external manager audience
(paragraph-style, no participants list, no per-viewer asks, no ranked deltas, no freshness stamp)
and was never designed to carry what an edge investigator's brief needs. What IS reused verbatim is
the underlying projection composition, not the output shape.

**Rationale**: `classifyClaims`'s own design already handles the exact trap a naive new
implementation would fall into — the admission gate ships default-OFF, and when off,
`projectClaims` marks every claim admitted as a deliberate pass-through; `classifyClaims` corrects
for this explicitly (*"DISABLING A SAFETY MECHANISM MAKES THE BRIEF MORE CAUTIOUS, NEVER LESS"*).
Reading `admittedSeqs` directly, bypassing `classifyClaims`, would make every unverified guess read
as "established" the moment a tenant has the gate off — the shipped default. Calling the same
underlying projections in the same order as `incident-reader.ts` is what prevents "two deterministic
briefs disagreeing about what is established," the exact failure mode `context-filter.ts`'s own
header comment warns against.

**Alternatives considered**: Reusing `ManagerBriefView` as `ContextFrame`'s type directly (rejected
— see above, wrong shape for the audience); writing a new, independent established/open judgment
from raw events (rejected — would be a second, competing trust judgment, the exact anti-pattern
`context-filter.ts` was built to prevent; also directly risks SC-005's regression gate).

## D8. Ranked delivery classification: reuse `projectAttention`, add one small classifier

**Decision**: A new pure function in `libs/context-frame`, `classifyDelta(event, viewer, attention)`,
returns one of `addressed` / `substantive` / `routine`. `addressed` is populated primarily from
`projectAttention` (`libs/vetting/src/attention.ts`, already computing vote-requests-of-this-viewer
and quarantine-of-this-viewer's-own-content for the CLI's existing tier-0/tier-1 piggyback), plus a
direct check for a `chat.message` naming the viewer and an `incident.triggered`/`status.changed`/
`severity.changed`-shaped event. `substantive` covers admitted findings/claims/hypotheses/artifacts
authored by someone other than the viewer. Everything else, including the viewer's own prior
activity (FR-009) and `agent.widget.*`/`agent.query`-shaped plumbing, is `routine`.

**Rationale**: `projectAttention` already IS the "does this event potentially change what's owed to
this participant" judgment — the CLI's own `attention.mjs` `touchesAttention()` reuses the identical
concept client-side today. Re-deriving it server-side from scratch would be the same
competing-judgment anti-pattern D7 avoids. The three-class split maps directly onto spec.md's
FR-006/FR-007/FR-008 and onto `narrated()`'s existing precedence in `tools.mjs` (vote requests
prepended above the result, then a divergence nudge, then the result) — this feature extends that
existing precedence with a formal, server-computed classification rather than inventing a
client-side ranking heuristic.

**Alternatives considered**: A purely client-side (CLI) reordering of the raw event list (rejected
— every harness (Claude Code/Codex/Cursor) would need to reimplement the same ranking, which is
precisely the "server-owned so every harness agrees" requirement in spec.md's Design direction);
scoring by event-type allowlist alone with no viewer-relative check (rejected — cannot distinguish
"a finding from someone else" from "a finding I already posted," failing FR-009 directly).

## D9. New read surface: one `RoomStatePort`, two new `EdgeController` routes

**Decision**: A new injectable class, `RoomStatePort`, provided only in `EdgeModule`, is the single
place that touches the Redis presence store AND composes the frame read (timeline read via the
existing `IncidentsService.getTimeline` + the D7/D8 pure functions). `EdgeController` gains
`@Get('context/frame')` and `@Get('context/search')`, each a one-line delegation to a thin service
method, mirroring `apps/core-api/src/vetting/vetting.controller.ts:133-141`'s `divergence` route
and `vetting.service.ts:280-292`'s `getDivergence()` exactly: controller does zero logic, service
reads timeline + gate + (now) presence and delegates to the pure lib. The existing
`agentInstanceId`-verified-against-the-join-grant discipline (`ParticipantActorService.actorFor`,
used by `getDivergence`) is reused for per-viewer classification (D8) rather than trusting a
client-supplied identity.

**Rationale**: This satisfies FR-011 with the narrowest possible mechanism — one class, not a DI
token + interface + multiple providers (spec.md explicitly forbids a runtime-selectable choice or
general plugin mechanism in this feature). A structural test (this codebase's own genre: see
`no-bare-slug-org-reads.spec.ts`, `module-exports.spec.ts`, `app-module-graph.spec.ts`) asserts no
other file constructs a Redis client for presence or independently re-derives the frame
composition, which is what makes the "exactly one implementation" requirement enforced, not just
documented.

**Alternatives considered**: Extending `EdgeService` directly with the new methods (rejected — mixes
the append/grant/contribute write path with a new read-composition concern in one already-large
class; a separate port class also gives feature 117 a single, obvious extraction point later,
without this feature building that abstraction itself); a DI-token-based provider swap from day one
(rejected — spec.md's FR-011 explicitly forbids this in this feature: "MUST NOT introduce ... a
runtime-selectable choice between implementations").

## D10. Search: structured keyword/field search over already-loaded content, not new infrastructure

**Decision**: `GET .../edge/context/search?q=...` filters the same timeline rows the frame read
already loads (plus staged claims the viewer can see), matching on event type, actor display name,
and payload text fields, returning `{seq, type, snippet, occurredAt}` per hit — a structured,
ranked-by-recency result set, not a bare count.

**Rationale**: Directly fixes the verbatim bug D-referenced in research (`tools.mjs`'s
`search_context` computes `hits` and then discards them, returning only `${hits.length}`). No new
database extension or embeddings pipeline — `pgvector` has been enabled since migration 0007 with
zero consumers, and lighting it up is explicitly Phase 2 of the source architecture research, out
of scope here per spec.md's Assumptions.

**Alternatives considered**: pgvector/embedding-based semantic search (rejected — explicitly out of
scope, spec.md Assumptions); a full-text Postgres index (`tsvector`) (rejected as unnecessary for
this feature's scope — incident-scoped event counts are small enough that filtering the
already-loaded timeline in-process is sufficient, and adding a new index is exactly the kind of
infrastructure Principle I asks to justify before adopting; revisit only if a real performance gap
is measured).

## D11. Structural regression gate for FR-012/FR-013

**Decision**: A new structural spec asserts `incidents.controller.ts`'s `visibleTo()` method is
byte-unchanged (or, if refactored, semantically re-verified against its existing test suite) and
that no new code path bypasses `excludeQuarantined`/`admittedOnly`. The existing feature 029/034
integration suites (`admission.integration-spec.ts`, `attention.integration-spec.ts`,
`edge-vetting-quorum.integration-spec.ts`, `edge-context-enforcement.integration-spec.ts`) are the
regression gate for SC-005 and MUST pass unmodified.

**Rationale**: SC-005 is a measurable success criterion, not a hope; the structural test makes "did
this feature touch the vetting chokepoint" a CI-enforced fact rather than a review-time judgment
call, matching the discipline this codebase already applies (`context-filter.ts`'s own header
names this exact chokepoint property).

## D12. Cross-repo sequencing: this feature is the monorepo half only

**Decision**: This feature (116) ships the core-api read surface (`RoomStatePort`, the two new
`EdgeController` routes, the presence store, the realtime broadcast, `libs/context-frame`, the
`apps/web` presence-live-update wiring) and its own test suite proving the NEW ENDPOINT behaves per
spec.md. It does **not** modify `external/landfall-cli` — that submodule tracks a separately
versioned public repository (`landfalls-ai/landfall-cli`), and every prior feature that touched CLI
behavior (092, 103, 104, the `20260812-010632` incident-harness feature) used the same two-PR
rhythm: the monorepo-side capability lands first, then a follow-up PR in the CLI repo consumes it.
`tasks.md` records the CLI-side wiring (rewriting `join_war_room`/`get_brief`/`get_updates`/
`search_context`'s handlers in `tools.mjs` to call the new endpoint instead of returning a bare
event-type histogram, and updating `flushPending`'s newest-5 rule to use the server's
`addressed`/`substantive`/`routine` classification) as an explicit, named follow-up item, not a
silently dropped requirement.

**Rationale**: This is inherited practice, not a new decision — `CLAUDE.md`'s own text is explicit:
*"Any change to the CLI's own behavior... is a separate PR in that other repo, sequenced after the
monorepo-side change it depends on lands in dev."* Spec.md's success criteria (SC-002, SC-003,
SC-006) describe what an investigator's agent experiences, which is genuinely only fully realized
once both PRs land — this is recorded honestly here rather than implied to be complete by 116 alone.
This feature's own integration tests verify the endpoint contract (what the CLI PR will consume)
directly, so 116 is independently correct and testable without depending on the CLI PR having
landed.

**Alternatives considered**: Vendoring a CLI change into this PR by editing files under
`external/landfall-cli` directly (rejected — `CLAUDE.md` states plainly this does not work: "Don't
attempt to edit files under `external/landfall-cli` expecting them to land in this repo's history;
they won't"); deferring ALL new-endpoint work until a combined cross-repo release is coordinated
(rejected — unnecessarily blocks 116's own independently-testable, independently-valuable backend
correctness fixes on an external repo's release cadence).
