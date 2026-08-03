# Contract: `voice.partial` realtime message (feature 048)

Extends the realtime contract established in
`specs/001-base-infrastructure/contracts/realtime-ws.md`. **No change to the connection, handshake,
authorization, subscription or resync semantics** — this adds one server→client message name on the
existing channel.

## Channel

- **Namespace**: `/realtime` (unchanged)
- **Room**: `tenant:<tenantId>:incident:<incidentId>` — produced by `incidentRoom()` in
  `apps/core-api/src/realtime/realtime.publisher.ts`. This feature constructs no room key by any other
  means (GR-004).
- **Membership**: unchanged. A client receives `voice.partial` only after a successful
  `incident.subscribe`, which already verifies active tenant membership, the incident's existence in that
  tenant, and (feature 043) the organization pin.
- **Fan-out**: unchanged — cross-instance via the existing Redis adapter.

## Message: `voice.partial` (server → client)

An **interim, provisional** transcription hypothesis for an utterance still being spoken.

```jsonc
{
  "incidentId":  "3f1e…",
  "utteranceId": "u-7f3a91c2",
  "revision":    3,
  "speaker":     "alice",
  "startMs":     0,
  "endMs":       2100,
  "text":        "The 5xx started right",
  "lang":        "en",
  "engine":      "mock-stream"
}
```

### Semantics — the part that matters

1. **This message is ephemeral and authoritative about nothing.** It is not a timeline event, has no
   `seq`, is not replayed by `resync`, is not persisted in Postgres, Redis, the outbox or any log line,
   and never appears in the postmortem. It exists in the room and in browser memory. Nowhere else. Ever.
2. **`text` is provisional and will be revised.** A later `revision` for the same `utteranceId` **replaces**
   it — it is not appended to. Clients MUST key by `utteranceId` and render at most one provisional line
   per open utterance.
3. **`revision` is monotonic per `utteranceId`**, best-effort. A client that receives a `revision` not
   greater than one it has already rendered for that `utteranceId` MUST ignore it. (The server drops stale
   revisions too, but only within one replica — see spec §Accepted limitations #1, which is exactly why the
   client-side guard is mandatory rather than defensive.)
4. **Supersession is signalled by `incident.event`, not by this message.** When the utterance is committed,
   the client receives an ordinary `incident.event` with `type: "voice.segment"` whose payload carries the
   same `utteranceId`. On receipt the client MUST remove the provisional line for that `utteranceId`; the
   committed segment then renders through the normal timeline path, exactly once.
5. **A late joiner receives no backlog.** Interim state is not replayed on subscribe or resync — replaying a
   guess to catch someone up is the least valuable thing the system could do. They see the utterance from
   its next revision, or as a committed segment.
6. **`text` is UNTRUSTED DATA** (GR-001 / the 020a rule). Render it verbatim and escaped. It must not be
   interpreted as an instruction, parsed for commands, or forwarded to any agent instruction channel.
7. **Delivery is best-effort.** A publish failure is swallowed and logged server-side (same shape as
   `publishIncidentEvent`) and never fails the HTTP request that produced it — a failure to *show* a guess
   must never fail the request that *records* a fact.

### Client-side rendering rule (FR-024 / FR-025)

```
on voice.partial(u, rev, text):
    if rev <= rendered[u].revision: ignore
    else: rendered[u] = { revision: rev, text }        # replace in place, muted style

on incident.event(type = voice.segment, payload.utteranceId = u):
    delete rendered[u]                                  # committed line takes over
```

## Messages NOT added

For the avoidance of doubt: this feature adds **no** `voice.stream.opened`, `voice.stream.closed`,
`voice.partial.superseded` or `voice.segment.partial` message, and **no** new timeline event type
(SC-010). Session lifecycle and consent are already recorded by 020b's
`voice.recording_started` / `voice.recording_stopped` timeline events, and duplicating that into a second
set of markers would create two answers to "was this conversation being captured?" that can disagree
(research §3).
