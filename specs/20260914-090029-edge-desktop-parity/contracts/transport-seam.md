# Contract: the transport seam, `api.request`, `room.events`, `attention`

**Feature**: `specs/20260914-090029-edge-desktop-parity` | research R1–R3, R5

This is the one architectural change in the feature. It has three halves: a small addition to
the shared UI lib's host seam, two new daemon verbs (one proxy write-through, one long-poll read),
and the preload allow-list that joins them. The renderer never gains a credential, a socket, or a
URL origin.

## 1. `WarRoomHost.transport` (libs/warroom-ui/src/host.ts)

```ts
export interface WarRoomTransport {
  /** Replaces global fetch for every request the lib makes. `url` is absolute (apiBase + path). */
  request(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<Response>;
  /** Replaces the Socket.IO client. Must emit the same events with the same payloads. */
  realtime(opts: { slug: string; incidentId: string; sinceSeq: number | null }): RealtimeConnection;
}
export interface RealtimeConnection {
  on(event: 'connect' | 'disconnect' | 'incident.event' | 'presence.updated' | 'voice.partial' | 'incident.delivery', handler: (payload: unknown) => void): void;
  emit(event: 'resync' | 'incident.subscribe', payload: { incidentId: string; sinceSeq?: number }): void;
  close(): void;
}
```

- `transport` is **optional**. Absent ⇒ `fetch` and `socket.io-client`, exactly today's behaviour
  (`api/client.ts:86-92`, `hooks/useLiveRoom.ts:49`). `apps/web` sets nothing.
- Exactly three lib call sites consult it: `api/client.ts` `request()`, `api/warroom.ts:181`
  (artifact blob), `hooks/useLiveRoom.ts` (socket). A grep for `fetch(`/`io(` in `libs/warroom-ui/
  src` outside those three is a contract violation and is asserted by a spec.
- `Response` in Edge is a real `Response` constructed by the transport from the envelope (§2) so
  `res.ok`, `res.status`, `res.json()`, `res.blob()` behave identically.

## 2. Daemon verb `api.request` (group `PROXY_VERBS`, panel-callable)

**Params**

```ts
{ method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;                       // MUST start with '/', MUST NOT contain '://' or '..'
  body?: unknown;                     // JSON only; ≤ 1 MiB serialized
  accept?: 'json' | 'blob';           // default json; blob returns base64 (artifact downloads)
  idempotencyKey?: string }           // forwarded as the lib already sends it in bodies
```

**Result envelope** (inside the standard `EdgeRpcEnvelope`)

```ts
{ status: number; ok: boolean; body: unknown | { base64: string; contentType: string };
  servedFrom: 'network' | 'mirror'; freshnessMs?: number }
```

**Rules**

1. Origin is the daemon's `resolveApiBase()`; the panel cannot name another.
2. `(method, path)` MUST match the allow-list in §3; anything else ⇒ `outcome: 'rejected-locally',
   reason: 'not an allowed Landfall call'` and an audit log line.
3. Token selection: paths under `/o/:slug/incidents/:id/…` for a room the daemon follows use that
   room's incident session; all other allowed paths use `orgAccessToken`. A path that needs an
   incident session for a room not followed ⇒ `rejected-locally` with `'open the incident first'`.
4. `401` ⇒ one daemon-side refresh, retry once, then return the 401 envelope (never a retry loop).
5. Reads listed as **mirror-served** in §3 are answered from the mirror when the room is followed,
   with `servedFrom: 'mirror'` and `freshnessMs`; they never await the network.
6. Nothing in the envelope is a token, a cookie, or a `Set-Cookie`; response headers are dropped
   except `content-type`.
7. Writes are **not spooled**: they are the web's own request/response semantics (the lib expects
   the server's answer). The existing spooled write verbs stay for the offline paths they serve.

## 3. Allow-list (generated from `libs/warroom-ui/src/api/*.ts` and the org modules moved by R4)

| Method | Path pattern | Session | Mirror-served |
|---|---|---|---|
| GET | `/me`, `/me/organizations` | org | |
| GET | `/o/:slug/incidents` (query: cursor, limit, status…) | org | |
| POST | `/o/:slug/incidents` | org | |
| GET | `/o/:slug/incidents/:id` , `/state`, `/meta` | incident\|org | |
| GET | `/o/:slug/incidents/:id/events` (query: sinceSeq) | incident | **yes** |
| POST | `/o/:slug/incidents/:id/events` | incident | |
| POST | `/o/:slug/incidents/:id/{resolve,reopen,stage,category}` | incident | |
| GET/POST/DELETE | `/o/:slug/incidents/:id/widgets/…` , `/artifacts/…`, `/artifacts/:id/open` (blob) | incident | |
| GET | `/o/:slug/incidents/:id/{presence,activity-summary,live-metrics}` | incident | |
| GET/POST | `/o/:slug/incidents/:id/{vetting,vetting/feed,path-confidence,attention}` and their vote/flag/restore/override routes | incident | |
| GET/POST | `/o/:slug/incidents/:id/context/…` (admission: claims, stage, position, verify, withdraw, override, admin-admit) | incident | |
| GET/PUT | `/o/:slug/incidents/:id/governance`, `/o/:slug/governance/settings` | incident / org | |
| GET | `/o/:slug/incidents/:id/oncall/…` | incident | |
| GET/POST/PUT | `/o/:slug/incidents/:id/paging/…` | incident | |
| GET/POST | `/o/:slug/incidents/:id/{postmortem,postmortem/export,comms,comms/…,status}` | incident | |
| POST/GET | `/o/:slug/incidents/:id/voice/…` (join, room, recording, stream, transcribe, summary) | incident | |
| POST/GET | `/o/:slug/incidents/:id/share/…`, `/agent-share`, `/assistants/…` | incident | |
| GET/POST/DELETE | `/o/:slug/{integrations,marketplace,vendor-status,architecture-map,memory,metrics,slo,audit,workflows,maintenance-windows,guest-join,api-keys,self-monitoring,tenant-idp,scim,sso,members,demo}/…` | org | |
| GET | `/o/:slug/postmortems` | org | |

The exact regexes live in `apps/edge/src/daemon/ipc/proxy-allowlist.ts` and are covered by a spec
that walks every exported function in the lib's api modules and asserts its path matches exactly
one row. A new api function without a row fails the build, not the customer.

## 4. Daemon verb `room.events` (group `READ_VERBS`, long-poll)

```ts
params: { incidentId: string; sinceSeq: number; timeoutMs?: number }   // timeoutMs ≤ 25000, default 20000
result: { events: IncidentEvent[]; presenceChanged: boolean; deliveries: Delivery[];
          voicePartials: VoicePartial[]; asOfSeq: number; connected: boolean; freshnessMs: number }
```

- Resolves immediately if the mirror already has entries after `sinceSeq`; otherwise waits for
  the next `LiveRoom` write or the timeout, then returns (possibly empty).
- Served from the mirror only — never awaits the control plane (read-verb rule).
- `connected` mirrors `status.controlPlane.connected` so the transport can emit
  `connect`/`disconnect` faithfully; the Edge realtime implementation emits `resync` semantics by
  simply continuing from its last `asOfSeq`.

## 5. Daemon verb `attention` (group `READ_VERBS`)

`params: {}` → `Attention` (data-model §6). Folded from the mirror for every followed room.

## 6. Preload (apps/edge/src/panel/preload.ts)

- `ALLOWED` gains `...PROXY_VERBS` (`api.request`) and the two reads above (they are `READ_VERBS`,
  so they arrive through the existing spread).
- A second narrow bridge `landfallEdgeNav` with exactly `onNavigate(cb)` and `report(page)` for
  the application menu (research R5). No generic `invoke`.
- `FORBIDDEN_VERBS` unchanged; `us6-contract-prohibited.spec.ts`, `panel-surface.spec.ts`,
  `ipc-server.spec.ts` are updated for the new names and continue to assert that no verb returns
  a token.

## 7. Edge transport implementation (apps/edge/src/panel/ui/transport.ts)

- `request(url, init)`: strips `apiBase` (known to the renderer only as an opaque prefix the
  daemon reports in `status.config.apiBase` — used for matching, never for fetching), calls
  `api.request`, rebuilds a `Response`.
- `realtime(opts)`: loops `room.events` from `sinceSeq`, dispatching to handlers; `close()` stops
  the loop; backoff 1s → 5s on verb failure.
- No `fetch`, no `WebSocket`, no `io` import anywhere under `apps/edge/src/panel/` — asserted by a
  spec, the same way `panel-surface.spec.ts` guards the bridge.
