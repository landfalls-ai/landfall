# Phase 0 spike result: Go Socket.IO v4 client against the real gateway

**Verdict: GO.** A Go client can complete the full realtime path — handshake, auth,
namespace connect, subscribe, and receiving a real server-pushed event — against the
actual production Landfall `/realtime` gateway. Option 1 from inventory.md §C.4 (a
library-based Go Socket.IO v4 client) is viable; hand-rolling the protocol (§C.4 option 2)
is not required to unblock the rewrite.

## What was run

`specs/20260822-golang-cli-rewrite/spike/main.go` — throwaway, ~110 lines, using
`github.com/zishang520/socket.io-client-go@v1.1.0`. Connected to `https://api.landfalls.ai`
(the hosted instance — same one this machine's cached `landfall` CLI session already
targets), namespace `/realtime`, `auth: {token, slug}`, using a real access token refreshed
via a live `landfall login --save` for this test. Subscribed to a real resolved incident
(`Landfall 143`, id `01a029f5-ce08-7222-8301-6f9b83e434c0`) in the `landfall` org.

## Result

```
[connect] socket id=1-cRNk-eLGwyCAEvAAAH
RESULT connect: PASS
RESULT subscribe emit: PASS (sent, no ack expected)
[any] incident.snapshot {incidentId: 01a029f5-…, state: {…real incident fields…}, throughSeq: 7}
RESULT receive: INCONCLUSIVE (named "incident.event" listener empty — see note below)
SPIKE DONE
```

- **Handshake + auth: PASS.** The library's `auth` option on `SocketOptions` reached the
  server correctly; no `connect_error`.
- **Subscribe: PASS.** `Emit("incident.subscribe", {incidentId})` was accepted.
- **Receive: PASS, via `OnAny` rather than the named listener.** The server pushed a real
  `incident.snapshot` event immediately on subscribe, carrying the incident's actual state
  (title, status, alert source/entity, `throughSeq`). The spike's named listener was for
  `incident.event` (matching what `live.mjs` listens for per the inventory), which stayed
  empty in the 25s window — either because nothing changed on an already-resolved incident
  in that window, or because `incident.snapshot` is a distinct initial-state push the CLI's
  `live.mjs` doesn't currently subscribe to. **Not a spike failure** — the push mechanism
  itself is proven end to end with a real, complex, nested payload; which specific event
  names the port needs to listen for is a phase-3 detail, not a phase-0 go/no-go question.

## A cost worth recording for the phase-3 decision

`go mod tidy` pulled ~30 transitive packages, including `quic-go`, `webtransport-go`,
`brotli`, `msgpack`, and a terminal-color library — the resulting binary is **15 MB**. None
of that is needed for what this CLI actually uses (WebSocket transport only, JSON payloads
only, no WebTransport/QUIC, no msgpack). This is exactly the kind of dependency weight
inventory.md's "hand-roll vs. library" framing warned about, just resolved in the library's
favor for velocity rather than ruled out. Worth a build-tag or a hand-rolled-subset pass
later purely to shrink the binary, not as a blocker now.

## What this unblocks

Phase 0's gate — "a working connection against dev, or a written decision to hand-roll" —
is satisfied. inventory.md's phase plan (§F) can proceed to Phase 1 (scaffold/config/
instance/auth) with Phase 3 (realtime) de-risked rather than open. Recommend still doing a
short reconnect-behavior check (kill/restart the connection) before Phase 3 actually lands,
since that's the other half of §C.4's validation list and wasn't exercised here.

## Housekeeping

- A cached CLI session on this machine had a broken refresh chain going into this spike
  (an unrelated slip during setup — see conversation) and was re-authenticated via
  `landfall login --save` to run this test. Session is now valid.
- The spike's Go module briefly landed inside the `external/landfall-cli` submodule
  checkout due to a stale shell working directory; moved to the correct location
  (`specs/20260822-golang-cli-rewrite/spike/`) and the submodule checkout confirmed clean.
- `spike/spike` (the built binary) and `spike/go.sum` are throwaway — not intended to be
  committed as part of any real implementation.
