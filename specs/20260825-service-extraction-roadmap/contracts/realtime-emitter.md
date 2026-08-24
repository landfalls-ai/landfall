# Contract: Realtime emitter seam (US3)

**Wire contract to browser/SPA: UNCHANGED.** Same `/realtime` namespace, same auth handshake (session token via existing verifier), same room key `tenant:<tenantId>:incident:<incidentId>`, same event names/payloads (`TimelineEvent` broadcast, voice partials, context-frame participants).

Topology:
- `REALTIME_MODE=local` (default): core-api mounts `RealtimeGateway` and binds it to `RealtimePublisher` exactly as today.
- `REALTIME_MODE=remote`: core-api mounts NO gateway; `RealtimePublisher` publishes via `@socket.io/redis-emitter` on the same Redis instance and adapter channel namespace; `apps/realtime-gateway` runs the Socket.IO server + `@socket.io/redis-adapter` and delivers to rooms.

Compatibility invariant: emitter and adapter MUST be version-matched to the same adapter protocol; both pinned in the root package.json, checked by an integration spec that boots gateway + emitter against a real Redis (Testcontainers) and asserts a published event reaches a subscribed client.

Caddy: `/socket.io/*` moves `core-api:3001 → realtime-gateway:<port>` only at environment cutover, and the deploy verification MUST include a live WS round-trip (the Caddyfile's own comment records this exact route silently dying once; FR-009/SC-007).

Publisher failure stays best-effort and non-fatal to the HTTP append (existing behavior preserved).
