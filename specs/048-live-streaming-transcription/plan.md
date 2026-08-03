# Implementation Plan: Live Streaming Transcription for Voice (feature 048)

**Branch**: spec authored on `autopilot/slot-1` (implementation branch to be cut from it) | **Date**: 2026-08-03 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/048-live-streaming-transcription/spec.md` (GitHub issue #123)

## Summary

Feature 020c transcribes a voice conversation **after** it ends. This adds the incremental path so the
text appears **during** it, without letting a stream of revisable guesses into an immutable log.

The whole design is one split, applied consistently:

- **Partial results** are broadcast as an ephemeral `voice.partial` message into the tenant-scoped incident
  room the realtime gateway already runs, and are persisted **nowhere**.
- **Final results** become `voice.segment` timeline events — *the same event the batch path already
  appends* — with one additive optional payload field, `utteranceId`.

Because finals land on the existing event, everything downstream is untouched: the summary projection, the
scribe's postmortem voice section (020d), the vetting surface (029) and the MCP brief (042) keep seeing
exactly one segment per utterance, as they do today.

Correctness under disordered delivery — the issue's second acceptance criterion — is a **pure fold**
(`StreamingTranscriptAssembler`) in `libs/voice`, tested with no I/O and no clock. The *durable*
at-most-once guarantee deliberately does **not** live in that fold: it is a check against the incident's
own timeline, so it holds when a chunk lands on a replica that never saw the session opened (Principle
III). The in-process session is demoted to a correlation record that can be lost without losing anything.

**No migration. No new timeline event type. No new runtime dependency. No real STT or media credential.**

Deliberately out of scope (spec §Out of scope): real STT/media adapters, browser audio capture, audio
retention, tightening the batch endpoints' consent gate, late-joiner interim replay, and any agent
consumption of live transcript.

## Technical Context

**Language/Version**: TypeScript 5.x on Node 22 (pnpm + Nx monorepo)
**Primary Dependencies**: **No new package.** Existing `libs/voice` (pure, jest); NestJS 11
(`VoiceModule`, `IncidentsModule`, `SessionAuthGuard`, `PoliciesGuard`); existing
`apps/core-api/src/realtime/` Socket.IO namespace + `RealtimePublisher` + Redis adapter; existing
`@nestjs/throttler` (already globally registered); the existing war-room realtime hook
`apps/web/src/features/warroom/hooks/useLiveRoom.ts` (feature 021 — the hook that actually owns the
war room's `/realtime` socket and feeds pushed events into the TanStack Query caches) plus
`VoicePanel`/`useVoice` from 020d.
**Storage**: **None added.** No Prisma model, no migration, no new table, no Redis key. The only durable
artifact is a `voice.segment` timeline event, which already exists.
**Testing**: Jest unit specs in `libs/voice` for the assembler (adversarial arrival orders, revision
monotonicity, duplicate finals, post-final partials, empty text, flush determinism, verbatim text) and the
mock streaming adapter. A structural spec asserting no real STT adapter is constructed and that transcript
text reaches no interpreter. A Testcontainers integration spec
(`apps/core-api/test/integration/voice-streaming.integration-spec.ts`) covering the live path end to end;
`voice.integration-spec.ts` must pass **unmodified** (SC-005).
**Target Platform**: Linux containers (AWS `dev`/`prod` via 035, Fly.io, K8s), **multi-instance** — the
durable guarantees are asserted with a simulated replica switch (a fresh service instance handling a
replayed final).
**Project Type**: Web application — NestJS backend + React SPA in one monorepo. Web work is bounded to
provisional lines in the existing voice panel.
**Performance Goals**: no wall-clock latency SLA is asserted — a timing assertion on shared CI runners
proves nothing. The gating claims are structural and ordering-based (SC-001: a partial is broadcast before
its segment is appended; segments are readable mid-session).
**Constraints**: 0 migrations; 0 new timeline event types (SC-010); 0 partials persisted (SC-003); 0 real
credentials (SC-006); existing voice unit + integration specs unmodified (SC-005); batch digest
byte-identical (SC-008).
**Scale/Scope**: one session per client per incident; capped at 2,000 finals/session and 600
chunks/60s/caller (research §7). Timeline growth from a live session is bounded by the same caps.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design — still passing.*

- **I. Buy/Adopt Over Build — Core-Only**: **PASS.** research.md §1 records the full evaluation across
  four capability areas. **Nothing infra-shaped is built**: the live transport is the already-adopted
  Socket.IO + Redis realtime namespace, the STT engine is a port with a mock (real engines — Whisper
  local, Deepgram, AssemblyAI, AWS Transcribe, Google — are the documented, human-gated production answer
  behind the same port), rate limiting is `@nestjs/throttler`, and idempotency uses the event store rather
  than a new one. **Rejected with reasons**: a CRDT/OT library (Yjs/Automerge) for stream assembly —
  solves concurrent multi-writer text convergence, which is a different and larger problem, and does not
  address the actual hard part (which revision may become permanent); a second SSE channel; a
  browser→provider WebSocket (puts credentials in the browser and removes the server from the consent
  path); NATS/outbox for partials (a durability mechanism for something that must not be durable);
  Redis/Postgres idempotency stores (a second, weaker source of truth about what is on the log). The only
  thing built is a ~100-line pure fold encoding a Landfall-specific rule — "a guess never enters the
  incident record" — which is exactly the differentiated core Principle I says to build.
- **II. Security & Multi-Tenant Isolation First**: **PASS.** Every new endpoint sits under the existing
  `@Controller('o/:slug/incidents/:incidentId/voice')` with `SessionAuthGuard` + `PoliciesGuard` +
  `@RequirePermission('member', …)` — no new auth path, default-deny inherited. The actor is always the
  verified session subject, never the body (unchanged from 020b). Partials are broadcast **only** into
  `incidentRoom(tenantId, incidentId)`, the room whose membership the gateway already authorizes and whose
  key already carries the org pin (043 T048); no room key is constructed any other way (GR-004). The
  feature is a new **PII surface** (live speech), and is treated as one: partials are never written to
  disk, never logged, never bussed, and never leave the authorized room; the size cap refuses rather than
  truncates; and the consent precondition (FR-012) means no path here captures a conversation 020b would
  not already permit. No secret is introduced, read, or required (GR-003).
- **III. Built for Scale & Statelessness From Day One**: **PASS**, and this is the principle that shaped
  the design. In-process session state is **explicitly not load-bearing** (research §5): consent is
  re-derived from the timeline, exactly-once is checked against the timeline, and segment timing lives in
  the payload — so a chunk landing on any replica is durably correct, and losing a session loses nothing.
  Broadcast fan-out is cross-instance via the existing Redis adapter. The one accepted single-node
  artifact — ephemeral revision ordering — is named, blast-radius-bounded (one provisional line, one
  revision interval) and recorded in spec §Accepted limitations rather than glossed.
- **IV. Event-Sourced Truth & Immutable Auditability**: **PASS**, and this is the principle that produced
  the feature's central decision. Partials are excluded from the log *because* the log is truth
  (research §2). Finals go through `IncidentsService.appendEvent` — the one audited, optimistic-concurrency
  append path — so actor, ordering and audit are unchanged. Provenance is carried on every segment
  (`{ engine, mode: 'live' }`), so no claim is unsourced. The projection change (FR-022) is a **read-model**
  ordering fix and mutates nothing.
- **V. Human-in-the-Loop for State-Changing Actions**: **PASS / not applicable in the approval sense** —
  this feature proposes and executes nothing. It records what humans said. The relevant guardrail is the
  inverse one and it is enforced: transcript text is **untrusted data** (GR-001), reaches no interpreter,
  and is deliberately **not** wired to the chat-reactive agent (026) or the diagnosis agent — spec §Out of
  scope states that connecting live, revisable, untrusted text to an agent's input path needs its own
  spec. GR-001 is asserted **structurally** over the new code paths, not only by unit test, because the
  paths are new.
- **VI. Monorepo & Framework Discipline (NestJS)**: **PASS.** Pure model in `libs/voice`, orchestration in
  the existing `apps/core-api/src/voice/` module, framework building blocks used rather than reinvented
  (Guards for authz, `@nestjs/throttler` for rate limiting, the existing WebSocket gateway for realtime).
  No new app, no new library, no boilerplate copied.
- **VII. Spec-Driven, Test-Backed Delivery**: **PASS.** spec → clarify (7 recorded decisions) → plan →
  tasks, with measurable success criteria (SC-001…SC-010). Contracts are published in
  [contracts/](./contracts/) — the REST surface and the realtime `voice.partial` message — per Principle
  VII's "published contracts are authoritative". The adversarial arrival-order suite is a deterministic
  regression eval: the same scripted stream must always yield the same appended set.

**Complexity Tracking**: *not required — no principle deviation to justify.* The one single-node artifact
(ephemeral revision ordering) is not a Principle III violation because no durable outcome depends on it;
it is recorded in spec §Accepted limitations with its blast radius and the reason the Redis fix was
declined.

## Project Structure

### Documentation (this feature)

```
specs/048-live-streaming-transcription/
├── spec.md              # feature specification (issue #123)
├── plan.md              # this file
├── research.md          # decisions + rejected alternatives + Principle I evidence
├── data-model.md        # stream chunk/event/session shapes; the voice.segment payload delta
├── quickstart.md        # how to drive and verify a live session locally
├── contracts/
│   ├── voice-streaming-api.md   # REST: open / chunk / close
│   └── voice-partial-ws.md      # realtime: the voice.partial message
└── tasks.md             # dependency-ordered tasks
```

### Source Code (repository root)

```
libs/voice/src/
├── types.ts             # MODIFIED: + VoicePartial; VoiceSegment gains optional utteranceId
├── stream.ts            # NEW: StreamingSttAdapter port, SttStreamChunk/SttStreamEvent,
│                        #      MockStreamingSttAdapter, StreamingTranscriptAssembler
├── events.ts            # MODIFIED: segmentPayload carries utteranceId when present
├── correlate.ts         # MODIFIED: orderSegments((startMs, seq)) helper used by the projection
├── stt.ts               # UNCHANGED (batch port + MockSttAdapter + detectLang)
├── media.ts             # UNCHANGED
└── index.ts             # MODIFIED: export ./stream

libs/voice/test/
├── stream.spec.ts       # NEW: assembler under adversarial arrival orders + mock adapter
├── stream-guardrails.spec.ts  # NEW: structural — verbatim text, no interpretation, mock-only
├── voice.spec.ts        # UNCHANGED (must pass as-is)
├── stt.spec.ts          # UNCHANGED
└── media.spec.ts        # UNCHANGED

apps/core-api/src/
├── voice/voice.service.ts       # MODIFIED: session lifecycle, partial broadcast, final append,
│                                #           timeline-based consent + dedup, ordered summary
├── voice/voice.controller.ts    # MODIFIED: + stream/open, stream/:sessionId/chunk, .../close
├── voice/voice.module.ts        # MODIFIED: import RealtimeModule for the publisher
└── realtime/realtime.publisher.ts  # MODIFIED: + publishVoicePartial (best-effort, same shape)

apps/core-api/test/integration/
├── voice-streaming.integration-spec.ts  # NEW
└── voice.integration-spec.ts            # UNCHANGED (must pass as-is — SC-005)

apps/web/src/
├── api/voice.ts                              # MODIFIED: open/chunk/close client fns
├── features/warroom/hooks/useLiveRoom.ts     # MODIFIED: + voice.partial listener on the socket it
│                                             #           already owns, writing a provisional-lines cache
├── features/warroom/hooks/useVoice.ts        # MODIFIED: read provisional lines for the panel
└── features/warroom/VoicePanel.tsx           # MODIFIED: render provisional lines (muted)
```

**Structure Decision**: the existing split is preserved exactly — pure, deterministic, I/O-free model in
`libs/voice`; orchestration, authz and persistence in `apps/core-api/src/voice/`. The one new library file
is `stream.ts` because the streaming vocabulary and the assembler are a coherent unit that the batch
`stt.ts` should not grow into. No new Nx project.

## Implementation phases

### Phase 1 — pure streaming core (`libs/voice`) — US2's correctness, testable with zero infrastructure

`StreamingSttAdapter` + `SttStreamChunk`/`SttStreamEvent` + `MockStreamingSttAdapter` +
`StreamingTranscriptAssembler`. The assembler is a fold from a stream event to exactly one of
`broadcast` / `append` / `drop(reason)`, seeded with already-finalized utterance ids, with a deterministic
`flush()`. Unit-tested against adversarial arrival orders. Nothing else can be built correctly until this
is right, and it needs no database, no socket and no clock.

### Phase 2 — realtime partial channel

`RealtimePublisher.publishVoicePartial(tenantId, incidentId, partial)` emitting `voice.partial` into
`incidentRoom(...)`, best-effort with the same swallow-and-log shape as `publishIncidentEvent`. Contract
documented in `contracts/voice-partial-ws.md`.

### Phase 3 — session lifecycle in `VoiceService` / `VoiceController` — US1

Open / chunk / close, member-gated on the existing controller. Consent precondition derived from the
timeline. Finals appended through the existing `append()` helper with the timeline `utteranceId` check
first. Caps and throttling per research §7. The summary projection gains `(startMs, seq)` ordering.

### Phase 4 — integration + guardrail proof

`voice-streaming.integration-spec.ts`: partial-before-segment ordering, mid-session timeline read,
adversarial stream, replica-switch replay, consent refusal, verbatim Hebrew/mixed-script/instruction-shaped
text, and `GET summary` counting only finals. Structural guardrail spec. `voice.integration-spec.ts` must
remain untouched and green.

### Phase 5 — web provisional lines (P3, US3)

`useLiveRoom` — which already owns the war room's `/realtime` socket and already patches pushed
`incident.event`s into the query caches — gains a `voice.partial` listener that maintains a provisional-
lines cache keyed by `utteranceId`, cleared when the matching `voice.segment` arrives. `useVoice` reads
that cache and `VoicePanel` renders the lines muted. No audio capture, no second socket.

## Risks

| Risk | Mitigation |
|---|---|
| A partial leaks into a durable store via logging | Explicit rule + guardrail spec: transcript text is never passed to a logger. Only counts and ids are logged. |
| Live appends amplify feature 047's open O(n)-refold follow-up | Caps (2,000 finals/session, 600 chunks/min) bound it; recorded in spec §Accepted limitations #2 so it informs the 047 follow-up rather than surprising it. |
| The projection sort silently changes batch output | SC-008 asserts the batch digest is **byte-identical**, and the existing `voice.integration-spec.ts` digest assertion must pass unmodified. |
| The consent precondition breaks existing batch callers | It is applied to the **new** endpoints only; FR-023 and SC-005 pin the batch behaviour. |
| Someone later wires live transcript to an agent | Spec §Out of scope states this needs its own spec; GR-001 is asserted structurally so the wiring would fail a test rather than pass review. |
