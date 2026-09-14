# Contract: the transport seam, `api.request`, `room.events`, `attention`, viewer identity

**Feature**: `specs/20260914-090029-edge-desktop-parity` | research R1–R3, R5, R16
**Revised 2026-09-14** after the senior design review: §2 rules 3/4/7 corrected, §3 regenerated
from the lib's source with a guest column, §4 rebuilt around the RPC client's timeout and the
mechanisms that do not exist yet, §5 adds the viewer's identity, §7's assertion fixed.

This is the one architectural change in the feature. The renderer never gains a credential, a
socket, or a URL origin.

## 1. `WarRoomHost.transport` (libs/warroom-ui/src/host.ts)

```ts
export interface WarRoomTransport {
  request(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<Response>;
  realtime(opts: { slug: string; incidentId: string; sinceSeq: number | null }): RealtimeConnection;
}
export interface RealtimeConnection {
  on(event: 'connect' | 'disconnect' | 'incident.event' | 'presence.updated' | 'voice.partial' | 'incident.delivery',
     handler: (payload: unknown) => void): void;
  emit(event: 'resync' | 'incident.subscribe', payload: { incidentId: string; sinceSeq?: number }): void;
  close(): void;
}
```

- Optional. Absent ⇒ `fetch` and `socket.io-client`, today's behaviour; `apps/web` sets nothing.
- Exactly three lib call sites consult it: `api/client.ts:87` (`request()`), `api/warroom.ts:181`
  (`fetchArtifactBlob`), `hooks/useLiveRoom.ts:49`. A spec greps `libs/warroom-ui/src` for
  `fetch(`/`io(`/`WebSocket`/`EventSource`/`sendBeacon` outside those three lines and fails on any
  new one.
- `useLiveRoom` loads `socket.io-client` with a dynamic `import()` only when `transport` is
  undefined, so the Edge renderer bundle carries no socket client (the daemon keeps its own,
  `electron.vite.config.ts:77`). Asserted on the built renderer bundle, not on source.
- The Edge transport builds a real `Response` from the envelope so `ok`/`status`/`json()`/`blob()`
  behave identically.

## 2. Daemon verb `api.request` (group `PROXY_VERBS`, panel-callable)

**Params**

```ts
{ method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;                 // MUST start with '/'; MUST NOT contain '://', '..', or a query beyond what §3 allows
  body?: unknown;               // JSON; ≤ 512 KiB serialized (ipc/server.ts:51 caps the whole frame at 1 MiB)
  accept?: 'json' | 'blob' }    // blob ⇒ base64 body; > ~700 KB is refused with 'open externally' (research R16)
```

**Result** (inside the standard `EdgeRpcEnvelope`)

```ts
{ status: number; ok: boolean; body: unknown | { base64: string; contentType: string };
  servedFrom: 'network' | 'mirror'; freshnessMs?: number }
```

**Rules**

1. Origin is the daemon's `resolveApiBase()`; the panel cannot name another.
2. `(method, path)` MUST match a row in §3; anything else ⇒ `rejected-locally`, reason
   `'not an allowed Landfall call'`, and an audit log line.
3. **Session**: signed in ⇒ `orgAccessToken` for every row (a plain org session authorizes every
   incident route the lib calls — all `@RequirePermission('member')`; research R2). Signed out and
   joined by link (guest) ⇒ the incident session, and only rows marked guest-OK in §3; the others
   ⇒ `rejected-locally` with reason `'sign in to use this'`.
4. **401**: on the org token, one daemon-side refresh (`/auth/edge-refresh`) then retry once;
   on the incident session there is no refresh (8 h, `control-plane/auth.ts:52-77`) — the 401 is
   returned with `reason: 'rejoin'` and the page shows the join affordance.
5. **Mirror-served** rows (§3) are answered from the mirror when the room is followed
   (`servedFrom: 'mirror'`, `freshnessMs`) and never await the network.
6. No token, cookie, `Set-Cookie` or header other than `content-type` crosses the bridge.
7. **Writes are not spooled.** The lib's write paths get the server's answer or a visible failure
   (spec FR-009 as amended). The panel stops calling the spooled `vote`/`proposeOpen`/
   `proposeWithdraw`/`lineClaim`/`lineRelease`/`lineTransferConfirm` verbs (App.tsx's `castVote`
   path) once the incident page mounts the lib; those verbs remain in `WRITE_VERBS` for their
   tests and are marked "not used by the panel" in `protocol.ts`.

## 3. Allow-list — generated from `libs/warroom-ui/src/api/*.ts` (2026-09-14)

`I` = `/o/:slug/incidents/:id`. Guest = accepted with the incident session (`session-auth.guard.ts:170-178`, `policies.guard.ts:118-126`). Mirror = served from the mirror when following.

| Method | Path | Source | Guest | Mirror |
|---|---|---|---|---|
| GET | `/me/organizations` | me.ts:34 | ✗ 401 | |
| GET | `/me/assistants` · DELETE `/me/assistants/:id` | assistants.ts:40,45 | ✗ 401 | |
| POST | `/mcp/authorize/decision` | assistants.ts:33 | ✗ 401 | |
| GET | `/o/:slug/incidents?…` · POST `/o/:slug/incidents` | incidents.ts:138,121 | ✗ 401 | |
| GET | `I/events?sinceSeq=…` | incidents.ts:154 | ✓ | **✓** |
| POST | `I/events` (chat, resolve, reopen, stage, category, pin/unpin, mark-applied — all typed events, incidents.ts:162-233) | incidents.ts:162 | ✓ (human event types only, incidents.controller.ts:115-117) | |
| GET | `I/state` | incidents.ts:236 | ✓ | |
| POST | `I/diagnose` | warroom.ts:13 | verify (R2) | |
| GET | `I/live-metrics?…` | warroom.ts:59 | ✓ | |
| POST | `I/edge/share-link` · POST `I/share` · POST `I/share/redeem` | warroom.ts:80,98,124 | ✓ | |
| GET | `I/edge/presence` · GET `I/edge/summary` | warroom.ts:131,138 | ✓ | |
| GET | `I/artifacts?…` · GET `<openUrl>` (blob; server-derived path under `I/artifacts/`) | warroom.ts:166,181 | ✓ | |
| GET | `I/widgets/:id/data` · POST `I/widgets/data` | warroom.ts:199,227 | ✓ | |
| GET/POST | `I/postmortem` · POST `I/postmortem/export` | warroom.ts:278,283,298 | ✓ | |
| GET | `I/vetting` · `/feed` · `/paths` · `/attention` | vetting.ts:141-155 | ✓ | |
| POST | `I/vetting/{flag,vote,restore,override,path}` | vetting.ts:163-200 | ✓ | |
| GET | `I/claims` · `I/claims/:seq/explanation` | admission.ts:141,145 | ✓ | |
| POST | `I/claims` · `I/claims/:seq/{position,verify,withdraw,override}` | admission.ts:157-175 | ✓ | |
| POST | `I/claims/:seq/admit` | admission.ts:186 | ✗ 403 (needs `admin`) | |
| GET/PATCH | `/o/:slug/admission-policy` | admission.ts:192,206 | ✗ 401 | |
| GET | `/o/:slug/governance-settings` · GET `I/governance` | governance.ts:248,257 | ✗ 401 · ✓ | |
| POST | `I/edge/proposals/:proposalId/vote` | governance.ts:270 | ✓ | |
| GET | `I/oncall/join-states` · GET/POST `I/oncall/schedule-resolution` | oncall.ts:24,66,74 | ✓ | |
| GET | `I/comms/paging-links` · POST `I/comms/messages` · POST `I/comms/messages/:id/{approve,send}` | paging.ts:16,49,56,70 | ✓ | |
| GET | `/o/:slug/integrations/paging-writes` · POST `/o/:slug/integrations/:provider/write-enable` | paging.ts:25,79 | ✗ 401 | |
| POST | `I/voice/token` · POST `I/voice/recording/{start,stop}` · GET `I/voice/summary` | voice.ts:17-36 | ✓ | |
| (Phase 3) | the `libs/org-ui` modules' routes, appended by the same generator when they move | — | ✗ 401 | |

Rows are the exact regexes in `apps/edge/src/daemon/ipc/proxy-allowlist.ts`; a spec walks every
exported function in the lib's api modules and asserts it matches exactly one row, so a new api
function without a row fails the build. No `I/meta`, no `/paging/…`, no `/context/…`, no
`I/voice/{join,room,stream,transcribe}` — those were errors in the first draft.

## 4. Daemon verb `room.events` (group `READ_VERBS`, long-poll) — and what it needs built

```ts
params: { incidentId: string; sinceSeq: number; presenceGeneration?: number; timeoutMs?: number }  // ≤ 20000
result: { events: IncidentEvent[]; asOfSeq: number; presenceGeneration: number;
          deliveries: Delivery[]; voicePartials: VoicePartial[]; connected: boolean; freshnessMs: number }
```

| Need | Today | Change |
|---|---|---|
| A call that stays open 20 s | `rpc-client.ts:58` inactivity timeout 5 s; `panel/main.ts:354` no override | `DaemonRpcClient.call(verb, params, { timeoutMs })`; `registerRpcBridge` passes it; poll uses 20 s / socket 25 s. Server needs nothing (`ipc/server.ts:140` dispatches per line). |
| Waking on a new event | `LiveRoom.onEntries` is one consumed callback (`live-room.ts:96`) | a per-incident `EventEmitter` in the daemon, notified after every mirror write |
| Presence | `presence.updated` → `refreshFrame()` (`live-room.ts:255-258`), no record | `presenceGeneration` counter bumped per frame snapshot write; waiters wake on it |
| Deliveries | in memory, `main.ts:1607` `deliveries()` | returned from that set; waiters wake on `onDelivery` (`live-room.ts:244`) |
| `voice.partial` | **not received** (no handler in `live-room.ts`) | `socket.on('voice.partial')` → bounded ring (50) per incident; waiters wake. Recorded as a network-filled buffer read by a read verb (Complexity Tracking). |

Served from the mirror and the two buffers only; never awaits the control plane. `connected`
mirrors `status.controlPlane.connected`.

## 5. Daemon verbs `attention` and the viewer's identity (group `READ_VERBS`)

- `attention {}` → `Attention` (data-model §6), folded from the mirror with the panel's fold.
- **`status.viewer: { humanActorId: string | null; source: 'org' | 'incident' | null }`** — the
  subject of whichever session the daemon holds. A *subject*, not a credential: it is the same
  string every participant row already carries (`daemon.ts:93`), needed because the lib's
  composition derives "me" from the token (`WarRoomPage.tsx:200`) and the panel has no token.
  `us6-contract-prohibited.spec.ts` gains the assertion that `status.viewer` never contains a
  token-shaped string.

## 6. Preload and allow-lists (apps/edge/src/panel/preload.ts, panel/main.ts:356)

- Both allow-lists gain `...PROXY_VERBS`; `room.events`/`attention` arrive via `READ_VERBS`.
- `landfallEdgeNav` bridge: exactly `onNavigate(cb)` and `report(page)`.
- Tests to update: `panel-surface.spec.ts:150`, `us6-contract-prohibited.spec.ts:242-248`,
  `ipc-server.spec.ts:168` (asserts `READ_VERBS` exhaustively). `preload.ts:12` cites a
  `test/preload-surface.spec.ts` that does not exist — corrected in Phase 0.

## 7. Edge transport (apps/edge/src/panel/ui/transport.ts)

- `request(url, init)`: strips the sentinel origin `https://landfall-edge.invalid`
  (`EDGE_SENTINEL_ORIGIN`, the `apiBase` the panel configures synchronously before first render —
  no bridge read at boot; analysis finding I1), calls `api.request` with the remaining path, and
  rebuilds a `Response`. The real origin is known only to the daemon.
- `realtime(opts)`: loops `room.events` from `sinceSeq`/`presenceGeneration`; `close()` stops it;
  backoff 1 s → 5 s on verb failure; emits `connect`/`disconnect` from `connected`.
- No `fetch`, `WebSocket`, `io` in `apps/edge/src/panel/**` **and** none of `socket.io-client` in
  the built renderer bundle (the meaningful assertion, per §1).
