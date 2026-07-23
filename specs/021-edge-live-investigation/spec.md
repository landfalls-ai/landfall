# Feature 021 — Edge Live Investigation (magic link + realtime MCP sync)

**Status:** Implemented
**Branch:** `021-edge-live-investigation`
**Traces to:** PRODUCT_PLAN §4.5–4.6 (edge agents), §6 (realtime sync, two-way MCP); `EDGE_AGENT_INTEGRATION.md` §7 (joining & identity), §8 (push/pull sync), §17 Phase 1; completes the follow-ups left open by features 006 (edge consolidation) and 012 (edge bridge).

## Problem

Features 006 + 012 gave every teammate a `warroom` stdio-MCP bridge that consolidates
their local agent's investigation onto the ONE shared incident timeline. Three gaps kept
the "killer feature" from being real:

1. **No magic link.** Connecting an edge agent required hand-copying a raw 1h session
   JWT plus slug/incident IDs into env vars. There was no shareable, incident-scoped
   join artifact, and the full session token over-granted (every org the user belongs to).
2. **No live sync back to investigators.** The bridge could only re-read the full
   timeline; there was no cursor (`get_updates`) and no push, so an edge agent never
   learned what other investigators found. The war-room web UI itself only *polled*
   (1s/5s) even though the Socket.IO `/realtime` gateway existed.
3. **Never proven live.** The bridge↔server loop had no end-to-end test (012 T009 was
   left unchecked); two concurrently connected instances were never exercised.

## User stories

- **US1 — Magic link.** As a war-room member I click **Share with agent**, get a copyable
  instruction block containing an HTTPS share link, and paste it to any teammate. Pasting
  it into Claude Code / Codex (with the `warroom` MCP server configured) makes the agent
  call `join_war_room(shareUrl)` and reach an investigating state — no tokens, IDs, or env
  edits by hand.
- **US2 — Centralized live investigation.** When any connected edge agent publishes a
  finding, (a) the main war-room window updates in real time (no poll delay), and (b) every
  other connected edge agent can pull it via `get_updates` and is nudged over stderr the
  moment it lands.
- **US3 — Two live instances.** Two `warroom serve` instances (different machines/replicas)
  connected to the same room each see the other's findings, and the main incident window
  receives both — proven by an automated gate test against two app replicas.

## Functional requirements

- **FR-1** `POST /o/:slug/incidents/:id/edge/share-link` (member-guarded) mints a
  single-use **join ticket** (JWT, 15 min TTL, `aud=landfall-edge-ticket`, `jti`) and
  returns `{ shareUrl, instructions, expiresAt }`. The instruction block is generated from
  a fixed template — no user-controlled text is interpolated (prompt-injection safe).
- **FR-2** `POST /o/:slug/incidents/:id/edge/redeem` (unauthenticated route; the ticket IS
  the credential) verifies the ticket (signature, expiry, slug/incident binding) and
  enforces **single use** by appending `edge.ticket.redeemed { jti }` to the incident
  timeline and rejecting any jti already present (410 Gone). It returns a short-lived
  **edge session token** (8h) scoped via `aud=landfall-edge` + `edge:{slug,incidentId}`.
- **FR-3** Edge session tokens are accepted by `SessionAuthGuard` and the realtime
  gateway **only** for their bound slug+incident (default-deny elsewhere: 401). Full
  session tokens behave exactly as before.
- **FR-4** `GET /o/:slug/incidents/:id/events?sinceSeq=N` returns only events with
  `seq > N` (cursor delta reads for the bridge).
- **FR-5** The bridge exposes new MCP tools: `join_war_room({shareUrl})` and
  `get_updates({sinceSeq?})` (durable in-session cursor, auto-advancing). `warroom`
  also accepts the link directly (`warroom serve --link <url>` / `WARROOM_LINK`,
  `warroom join <url>`); `WARROOM_BASE_URL` overrides the link origin (dev/tests).
- **FR-6** While serving, the bridge keeps an outbound Socket.IO connection to
  `/realtime` (best-effort) and notifies the teammate on stderr when new shared context
  lands, prompting a `get_updates` call at the next task boundary.
- **FR-7** The war-room web page subscribes to `/realtime` and applies pushed
  `incident.event`s straight into the TanStack Query caches (timeline instantly;
  presence/summary invalidated on `edge.*`), with existing polling kept as fallback.
- **FR-8** Every edge write remains attributed `humanActorId` (from the verified token,
  never the body) + `agentInstanceId`; contribution `action` stays propose-only
  (`needsApproval: true`) — Constitution V is untouched.

## Gate (integration-tested)

Against two app replicas sharing Redis (startRealtimeStack):
1. Two REAL `warroom serve` processes (stdio JSON-RPC), joined via two magic links, one
   per replica.
2. A posts a finding → B's `get_updates` returns it; B posts → A's `get_updates` returns it.
3. A socket.io "main window" client subscribed to the incident receives BOTH
   `edge.finding` events live (cross-replica fan-out).
4. Redeeming the same ticket twice → 410.
5. An edge token used on a different incident → 401.

## Non-goals

Browser PKCE/device-auth (the ticket is minted by an already-authenticated member from
the web UI), signed installers / `landfall://` helper, redaction policies, knowledge
projection, vendor-specific adapters — all remain per `EDGE_AGENT_INTEGRATION.md`
phases 2–4.
