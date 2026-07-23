# Plan — 021 Edge Live Investigation

## Design decisions

- **D1 — Ticket + edge session are stateless JWTs; single-use is event-sourced.**
  No new tables. The join ticket (15 min, `aud=landfall-edge-ticket`) and the edge
  session token (8h, `aud=landfall-edge`, claims `edge:{slug,incidentId}`) are HS256
  JWTs signed with the existing `authSessionSecret` / `landfall-core` issuer. Single
  use is enforced by appending `edge.ticket.redeemed {jti}` to the incident timeline
  and rejecting a jti that is already present — the timeline is the source of truth
  (Constitution IV), and the check is naturally tenant/incident-scoped.
- **D2 — Scoped guard extension, not a new guard.** `SessionAuthGuard` (and the
  gateway's `verifySession`) learn to recognize `aud=landfall-edge`: such tokens carry
  the same `sub/email` but are only valid on routes whose `:slug`/`:incidentId|:id`
  params match the token's `edge` scope (default-deny elsewhere). Plain session tokens
  are untouched, so every existing surface behaves exactly as before. OpenFGA
  member-check via `PoliciesGuard` still runs (the sub is a real member).
- **D3 — Share URL is API-origin.** `{publicBaseUrl}/o/:slug/incidents/:id/agent?ticket=…`
  so the bridge can derive baseUrl+slug+incident+ticket from the one string.
  `WARROOM_BASE_URL` still overrides the origin (dev: web on 5173, api on 3001; tests:
  ephemeral ports).
- **D4 — Pull is authoritative, push is a nudge.** `get_updates` does an HTTP delta
  read (`?sinceSeq=`) — durable cursor semantics per EDGE_AGENT_INTEGRATION §8.2. The
  bridge's Socket.IO watch is best-effort: it only prints stderr notifications (MCP
  hosts control context injection; we cannot force a mid-turn update).
- **D5 — Web realtime patches the existing query caches.** A `useLiveRoom` hook feeds
  pushed events into the `incident-events` cache (dedupe by seq) and invalidates
  `edge-presence`/`edge-summary` on `edge.*` types. The 1s/5s polls stay as fallback,
  so the page degrades gracefully when the WS is unreachable — no state fork.
- **D6 — Gate test drives the REAL bridge binary.** The integration spec spawns
  `node libs/edge-bridge/bin/warroom.mjs serve` twice (one per replica) and speaks
  newline-delimited JSON-RPC over stdio — the exact transport Claude Code/Codex use.

## Touched files

| Area | Files |
|---|---|
| core-api | `edge/edge-share.service.ts` (new), `edge/edge-join.controller.ts` (new), `edge/edge.controller.ts`, `edge/edge.module.ts`, `onboarding/session-auth.guard.ts`, `realtime/realtime.gateway.ts`, `incidents/incidents.controller.ts` |
| edge-bridge | `src/link.mjs` (new), `src/live.mjs` (new), `src/client.mjs`, `src/tools.mjs`, `src/narrate.mjs`, `src/index.mjs`, `bin/warroom.mjs`, `package.json` (+socket.io-client), `test/edge-bridge.test.mjs`, `README.md` |
| web | `features/warroom/hooks/useLiveRoom.ts` (new), `features/warroom/AgentShareDialog.tsx` (new), `WarRoomHeader.tsx`, `pages/WarRoomPage.tsx`, `api/warroom.ts` |
| tests | `apps/core-api/test/integration/edge-live-investigation.integration-spec.ts` (new) |

## Constitution check

- I (buy over build): reuses jose, socket.io(-client), existing gateway/adapter — no new infra.
- II (security/tenancy): edge tokens narrow authority (one incident), tickets single-use +
  short-lived, humanActorId always server-derived, OpenFGA member check retained.
- IV (event-sourced): single-use redemption and all edge writes are timeline events.
- V (human-in-the-loop): unchanged — `action` contributions remain propose-only.
- VII (test-backed): new gate integration spec + updated bridge unit tests.
