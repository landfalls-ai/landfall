# Research: Live Streaming Transcription for Voice (feature 048)

Decisions and their rejected alternatives. §1 is the Principle I (buy/adopt over build) evidence the
constitution requires.

---

## 1. Buy-vs-build evidence (Constitution Principle I)

**This feature introduces no new runtime dependency and no new infrastructure component.** Every
infra-shaped capability it needs is already adopted in the repository. The evaluation below records what
was considered for each, and why the already-adopted option won.

### 1.1 Streaming transport for interim results

| Option | Verdict |
|---|---|
| **Existing Socket.IO `/realtime` namespace + Redis adapter** (`apps/core-api/src/realtime/`) | **CHOSEN.** Already multi-replica (Redis pub/sub adapter, feature 001 FR-034), already authenticates the handshake, already asserts the org pin (043 T048), and already keys rooms `tenant:<id>:incident:<id>`. Partial broadcast is one new message name on a channel every war-room client is already connected to. |
| A dedicated SSE endpoint for transcript | Rejected. A second live channel per war room, with its own auth, its own reconnect/resync semantics and its own cross-replica fan-out problem — to deliver messages to clients that already hold an authenticated socket. |
| A WebSocket straight from the browser to an STT provider | Rejected on two counts: it puts provider credentials in the browser (Principle II, and GR-003), and it takes the server out of the path that enforces consent and writes the timeline. |
| NATS / the outbox bus for partials | Rejected. The bus is for durable, at-least-once work; a partial is explicitly ephemeral and at-most-once. Using a durability mechanism to move something that must not be durable is the wrong tool, and it would put transcript PII into the message store. |

### 1.2 Streaming speech-to-text engine

| Option | Verdict |
|---|---|
| **Existing mock adapter pattern behind a port** (`SttAdapter` → new `StreamingSttAdapter`) | **CHOSEN.** GR-003 forbids the autopilot wiring real STT credentials, and 020 already established the port + mock shape for exactly this reason. |
| `whisper.cpp` / `faster-whisper` local streaming | Not adopted **now**, and not rejected forever — it is `specs/NEXT-SPEC.md` follow-up #2. It needs a model download, a native/Python runtime in the container image and an operator decision about CPU cost on the 035 `dev` instance (t4g.small). None of that is a decision an unattended agent should make. |
| Deepgram / AssemblyAI / AWS Transcribe streaming / Google STT | Same: these are the intended *production* answer behind the same port, configured through the feature-018 integrations wizard with per-tenant credentials (feature 046). Adopting one requires real credentials and a commercial decision. |
| Writing our own acoustic model | Never considered seriously; recorded only to state the obvious — speech recognition is emphatically not Landfall's differentiated core. |

The port is designed so that adopting any of the above is an adapter class and a registration, with no
change to the assembler, the session lifecycle, the events or the UI.

### 1.3 Stream-assembly / partial-result reconciliation

| Option | Verdict |
|---|---|
| **Build it** — a ~100-line pure fold in `libs/voice` | **CHOSEN.** This is application domain logic about *Landfall's event-sourced incident record*: which hypotheses are allowed to become immutable timeline events, and how that decision stays correct across replicas. Principle I says build the differentiated core; the rule "a guess never enters the log" is precisely that. |
| An off-the-shelf CRDT / OT library (Yjs, Automerge) | Rejected. These solve *concurrent multi-writer convergence on shared mutable text*. The problem here is single-writer-per-utterance supersession with a durability boundary — a strictly smaller problem, whose hard part (which revision is allowed to become a permanent record) a CRDT does not address at all. Adopting one would add a dependency, a binary encoding and a merge model to obtain a monotonic counter comparison. |
| A stream-processing framework (RxJS operators, Kafka Streams-shaped) | Rejected. The fold must be synchronous, pure, and unit-testable without a scheduler, because determinism under adversarial arrival order *is* the tested property (SC-002). Introducing time-based operators would make the property harder to test, not easier. |

### 1.4 De-duplication / idempotency store

| Option | Verdict |
|---|---|
| **The incident timeline itself**, checked for an existing `voice.segment` with the same `utteranceId` | **CHOSEN.** Already loaded by the append path, already tenant-isolated by RLS, already the source of truth. Costs zero extra reads. |
| Redis SETNX on `(incident, utteranceId)` | Rejected. Introduces a second, weaker source of truth about what is on the log, which can disagree with the log after an eviction or a flush — the failure mode being a *silently missing* line, which nobody would notice. |
| A Postgres idempotency table | Rejected for the same reason plus a migration, to record a fact the event store already records. |

### 1.5 Rate limiting the chunk endpoint

`@nestjs/throttler` is already installed and globally registered (`apps/core-api/src/app.module.ts`,
`ThrottlerModule.forRoot([{ ttl: 60000, limit: 300 }])` with `APP_GUARD`). A per-route `@Throttle`
override is used. Nothing new adopted; Principle VI ("use the framework's building blocks") satisfied.

---

## 2. Why partials must not be persisted

The alternative — append every interim result as a timeline event and mark superseded ones — was
considered properly, because it has one genuine advantage: a late joiner could replay the live transcript
exactly, and there would be no ephemeral channel to get wrong.

It was rejected on four grounds, in descending order of weight:

1. **Principle IV.** The timeline is appended immutably and is the source of truth. A partial is a value
   its own producer expects to be wrong. Putting ~20 known-wrong strings on the permanent record for every
   sentence spoken makes "the log is what happened" false.
2. **Blast radius through every downstream projection.** `buildVoiceSummary`, the scribe's postmortem
   voice section (020d), the vetting quarantine surface (029) and the MCP connector's brief (042) all
   consume `voice.segment`. Every one of them would need a supersession filter, and each is a place the
   filter could be forgotten — producing a postmortem that quotes a sentence nobody said.
3. **Volume.** One 30-minute war room at conversational pace is on the order of 300 utterances; at ~20
   revisions each that is ~6,000 timeline events, on a per-incident append path that feature 047 has
   already documented as O(n) per append. The event store would be dominated by discarded guesses.
4. **PII surface.** A partial is a *worse* transcript of the same private conversation. Retaining the
   inaccurate versions forever, in addition to the accurate one, is strictly more privacy exposure for
   strictly less value.

The chosen split has one honest cost — interim text is not replayable, so a late joiner sees nothing until
the next revision. That is stated as an edge case in the spec rather than engineered around.

---

## 3. Why `voice.segment` gains a field instead of the feature gaining an event type

Considered: `voice.segment.partial` (rejected immediately — §2), and `voice.stream.opened`/`closed` as a
session lifecycle record.

The lifecycle pair was rejected because the question it would answer — "was this conversation being
captured, and did someone consent?" — is **already** answered by 020b's `voice.recording_started` /
`voice.recording_stopped`. Two independent markers for one fact can disagree (a session open with no
recording, a recording with no session), and when they do, an auditor has no principled way to decide
which one is true. Reusing the recording markers also gave the feature its consent rule for free
(FR-012).

What remains is one **additive optional** field, `utteranceId`, in the `voice.segment` payload. It is
optional because every segment appended before this feature exists — and every segment the batch path
appends after it — has no utterance identity. Consumers that do not know about it are unaffected: the
payload is already `Record<string, unknown>` and the scribe/summary projections read named fields.

---

## 4. Ordering: arrival order on the log, chronological order in the projection

Three options for out-of-order finals (which happen whenever two people talk over each other, because the
engine commits each utterance when *its* speaker pauses):

| Option | Verdict |
|---|---|
| **Append on arrival; sort in the projection by `(startMs, seq)`** | **CHOSEN.** Preserves incrementality (the point of the feature), keeps the log honest about when Landfall learned each fact, and puts the chronological question where it belongs — in the read model. Verified as a **no-op for batch**, whose segments already arrive in `startMs` order, which is what keeps SC-008's byte-identical claim true. |
| Buffer finals and append in `startMs` order | Rejected. To emit `u1` before `u2` you must hold `u2` until you are sure no earlier utterance is still open — i.e. until the session ends. That is the batch behaviour this feature exists to replace. |
| Leave the projection unsorted | Rejected. The digest would read out of order in exactly the overlapping-speaker case where a transcript is most needed. This also removes a latent assumption: today's digest is chronological only because the batch path happens to append in order. |

`seq` is the tiebreaker rather than `endMs` or speaker because it is a total order the event store already
guarantees, so the projection is deterministic even for two utterances that start in the same millisecond.

---

## 5. Session state: in-process, and deliberately not load-bearing

Principle III forbids single-node assumptions. Rather than replicate session state, the design removes
its ability to affect anything durable:

- **Consent** — re-derived from the timeline per chunk (FR-012).
- **Exactly-once for finals** — checked against the timeline per final (FR-015).
- **Base wall-clock** — not needed: segment timing lives in the payload as `startMs`/`endMs` offsets and
  `occurredAt` is ingest time, exactly as 020b's `ingestSegments` already does.
- **Revision monotonicity** — the only thing left in memory, and it governs an ephemeral broadcast only.

So a chunk arriving at a replica with no session is processed correctly; the assembler is reconstituted
empty, seeded from the timeline's already-finalized utterance ids. Redis-backed sessions were rejected
because the cost is placing live transcript text — PII from a private conversation — in the shared store.
Feature 046 declined to put tenant credentials in Redis for the same class of reason.

**Correction (post-review):** this section originally undersold that rejection's cost as "the only defect
[Redis] removes is a sub-second display flicker." That was wrong — it missed that `close` (FR-017) also
needs an OPEN utterance's content to flush it, and that content has the identical shared-in-process-only
problem the ordering guard has. A close landing on a replica that never saw the session's chunks silently
dropped the last open utterance — a genuine durable-content-loss bug, not a display nicety, caught in
review (PR #183). The fix taken is a THIRD option this section didn't consider: rather than a
server-side shared store, `close` accepts an optional `pendingChunks` body — the CALLER's own last-known
chunk(s), folded through the identical push path. This satisfies FR-017 without persisting transcript PII
anywhere shared, and without depending on load-balancer affinity (still forbidden by Principle III): the
content was already going to travel from the client to the server over HTTP; it just now also travels on
`close`, when the server needs it and no longer has it. See `contracts/voice-streaming-api.md` for the
resulting `close` behaviour.

---

## 6. Mock design: what a fake streaming engine has to get right

The mock's job is not to be a plausible speech recognizer. It is to make the *stream's* pathologies
reproducible in a unit test. It therefore generates, deterministically and with no timers:

- a cumulative word-by-word reveal (revision 1..n) followed by one final for each utterance;
- helpers to script the adversarial cases the assembler must survive — reorder, duplicate, post-final
  partial, empty text.

No timers, because a test that depends on wall-clock timing is a flaky test, and the property under test
(behaviour as a function of arrival *order*) has nothing to do with elapsed time. `detectLang` is reused
unchanged so Hebrew/English behaviour is identical to the batch path.

---

## 7. Caps and their numbers

Concrete rather than left to taste; all are cheap to raise and expensive to have omitted.

| Cap | Value | Reason |
|---|---|---|
| Max chunk text length | **4,000 characters** | Comfortably beyond any single spoken utterance; refuses rather than truncates (FR-019), because a truncated transcript line is a falsified record. |
| Max finals appended per session | **2,000** | ~2–3 hours of conversational speech. Bounds the timeline growth one session can cause. |
| Chunk endpoint rate limit | **600 requests / 60s** per caller | ~10/s — above a real engine's revision rate for one speaker with headroom, below a write-amplification attack. Overrides the global 300/60s for this route only. |
| Session idle TTL | **15 minutes** | Bounds memory for abandoned sessions. Expiring a session loses nothing durable (§5). |
