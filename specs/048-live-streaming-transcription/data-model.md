# Data Model: Live Streaming Transcription (feature 048)

**There is no database change.** No Prisma model, no migration, no new table, no column, no Redis key.
The only durable artifact this feature produces is a `voice.segment` timeline event, which already exists
(feature 020). Everything below is either an in-memory/transport type or an additive optional field
inside an existing JSON payload.

---

## 1. Durable: the `voice.segment` payload delta

Built by `segmentPayload(segment, provenance)` in `libs/voice/src/events.ts`. Unchanged except for one
**additive optional** field.

```jsonc
{
  "speaker":   "alice",
  "startMs":   0,
  "endMs":     4200,
  "text":      "The 5xx started right after the origin rollback.",  // verbatim, UNTRUSTED DATA
  "lang":      "en",
  "confidence": 0.94,                       // optional, unchanged
  "utteranceId": "u-7f3a91c2",              // NEW, optional — present only for streamed segments
  "provenance": { "engine": "mock-stream", "mode": "live" }
}
```

| Field | Change | Notes |
|---|---|---|
| `utteranceId` | **NEW, optional** | The stream's per-utterance identity. Absent on every segment appended before this feature and on every batch-appended segment thereafter. It is the key for the durable at-most-once check (FR-015). |
| `provenance.mode` | no schema change | Already `'live' \| 'batch'`. Streamed segments set `'live'`; this is the first path that actually uses it. |

**Why optional, not required**: existing rows have no utterance identity and are not rewritten (the log is
immutable). Consumers read named fields off a `Record<string, unknown>`, so an unknown-to-them field is
inert — the scribe (020d), summary projection, vetting (029) and MCP brief (042) need no change.

**Uniqueness**: `utteranceId` must be unique per incident. It is **client-minted** and not enforced by a
constraint (there is no table). A collision causes the second final to be dropped by the timeline check —
a lost line, never a merged or cross-attributed one (spec §Accepted limitations #3).

---

## 2. Transport: `SttStreamChunk` (client → API)

What a caller pushes. Never stored in this shape.

| Field | Type | Required | Rules |
|---|---|---|---|
| `utteranceId` | `string` | yes | Non-empty, ≤ 128 chars. Client-minted with sufficient entropy. |
| `revision` | `number` | yes | Integer ≥ 0, monotonically increasing per `utteranceId` for partials. |
| `speaker` | `string` | yes | Diarization label, carried through verbatim (as 020c does). |
| `startMs` | `number` | yes | Finite, ≥ 0. Offset from the utterance's session-relative start. |
| `endMs` | `number` | yes | Finite, ≥ `startMs`. |
| `text` | `string` | yes | ≤ 4,000 chars (research §7). Over the cap → **refused, never truncated** (FR-019). |
| `isFinal` | `boolean` | yes | `true` commits the utterance. |
| `lang` | `VoiceLang` | no | Carried through; absent → `detectLang(text)`, unchanged from 020c. |
| `confidence` | `number` | no | 0..1, carried through. |

---

## 3. Adapter output: `SttStreamEvent`

The `StreamingSttAdapter`'s normalized output and the assembler's input alphabet. A discriminated union:

```ts
type SttStreamEvent =
  | ({ kind: 'partial' } & SttStreamEventBase)
  | ({ kind: 'final'   } & SttStreamEventBase);

interface SttStreamEventBase {
  utteranceId: string;
  revision: number;
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;      // verbatim
  lang: VoiceLang;   // resolved (carried through or detected) — never inferred by the assembler
  confidence?: number;
}
```

A real streaming engine's adapter maps its own interim/final callbacks onto this union. The mock produces
it from text chunks, exactly as `MockSttAdapter` produces a batch transcript from text utterances
(`SttRequest.utterances` is already documented as "the mock's stand-in for audio").

---

## 4. Ephemeral: `VoicePartial` (the `voice.partial` realtime message)

Broadcast into `tenant:<tenantId>:incident:<incidentId>`. **Persisted nowhere** — not in Postgres, not in
Redis, not on the bus, not in a log line.

```jsonc
{
  "incidentId":  "…",
  "utteranceId": "u-7f3a91c2",
  "revision":    3,
  "speaker":     "alice",
  "startMs":     0,
  "endMs":       2100,
  "text":        "The 5xx started right",   // verbatim, provisional
  "lang":        "en",
  "engine":      "mock-stream"
}
```

The client keys provisional lines by `utteranceId`, replaces on a higher `revision`, and removes the line
when a `voice.segment` with the same `utteranceId` arrives on `incident.event`.

---

## 5. In-memory: `StreamSession`

Correlation only. **Nothing here is load-bearing for any durable outcome** (plan §Constitution Check III,
research §5) — it may be lost, evicted, or absent on the replica handling a chunk.

| Field | Purpose |
|---|---|
| `sessionId` | Opaque correlation id returned by open; identifies the session in chunk/close URLs. |
| `slug` / `incidentId` | The incident the session belongs to. |
| `actor` | The verified session subject that opened it (never taken from a body). |
| `assembler` | The `StreamingTranscriptAssembler` instance (revision-ordering state). |
| `finalsAppended` | Counter, checked against the 2,000/session cap. |
| `lastActivityAt` | Idle-TTL sweep (15 min). |
| `closed` | Terminal flag; a chunk after close is refused. |

**On a replica with no session**: the assembler is reconstituted empty and seeded with the utterance ids
already present as `voice.segment` events on the incident's timeline, so its de-duplication agrees with
the durable record (FR-008). Consent is re-derived from the timeline. The only lost state is ephemeral
revision ordering.

---

## 6. Assembler outcome

The fold's total output alphabet — every event produces exactly one of these:

```ts
type AssemblerOutcome =
  | { action: 'broadcast'; partial: VoicePartial }
  | { action: 'append';    segment: VoiceSegment; utteranceId: string }
  | { action: 'drop';      reason: 'stale-revision' | 'already-finalized'
                                 | 'duplicate-final' | 'empty-text' };
```

Drop reasons are enumerated rather than boolean so the integration test can assert *why* an event was
discarded, and so an operator counter can distinguish normal supersession from a misbehaving client.

---

## 7. Derived read model: the voice summary

`buildVoiceSummary` is **unchanged**. What changes is the segment list handed to it: `VoiceService.summary`
now orders projected segments by `(startMs, seq)` before building the digest (FR-022).

- **Batch transcripts**: no-op — segments already arrive in `startMs` order, so the digest is
  byte-identical (SC-008).
- **Streamed transcripts**: overlapping speakers whose finals commit out of order still read
  chronologically.
- `seq` is the tiebreaker because the event store already guarantees it as a total order, making the
  projection deterministic for two utterances starting in the same millisecond.

---

## 8. State transitions

**Utterance** (inside one assembler):

```
   (new)
     │  partial, revision r
     ▼
   OPEN ──── partial, revision ≤ last ────► dropped(stale-revision), stays OPEN
     │
     │  partial, revision > last  ──► broadcast, stays OPEN
     │
     │  final  ──► append  ─────────────► FINALIZED
     │
     │  flush() ─► append from last partial ─► FINALIZED
     ▼
FINALIZED ── partial ──► dropped(already-finalized)
          └─ final   ──► dropped(duplicate-final)
```

Any event with empty/whitespace text is `dropped(empty-text)` from either state and changes nothing.

**Session**: `OPEN → CLOSED` (via close, which flushes) or `OPEN → SWEPT` (idle TTL, which does **not**
flush — an abandoned guess is not a record; spec §Edge Cases).
