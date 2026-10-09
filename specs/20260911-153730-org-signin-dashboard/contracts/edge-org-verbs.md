# Contract: New Panel-Daemon IPC Verbs (Org Sign-In & Dashboard)

Extends `specs/20260831-105509-landfall-edge/contracts/panel-daemon-ipc.md` with a new verb category,
**`ORG_VERBS`**, callable by the panel. Every verb here follows the transport, framing, and permissions
model the existing contract already defines — nothing about the JSON-RPC envelope or socket path
changes. **Corrected after the senior design review** (research.md's outcome record) on three points:
the caching envelope, the room-independence requirement, and the two allow-lists (not one) that must be
updated.

**Hard invariant, unchanged from the existing contract**: no verb below returns `accessToken`,
`refreshToken`, or any other credential material to the panel. Every response is a display-shaped
summary the daemon derives from its own, panel-invisible `OrgSession` state (data-model.md §1).

## Wiring this category in, precisely (corrected)

Two separate allow-lists must include `ORG_VERBS`, not one:
- `apps/edge/src/panel/main.ts:314` builds `new Set([...READ_VERBS, ...WRITE_VERBS,
  ...LIFECYCLE_VERBS])` for its preload bridge.
- `apps/edge/src/panel/preload.ts:43-47` independently builds its own `ALLOWED` set from the same three
  constants.

Both need `...ORG_VERBS` added. `apps/edge/test/panel-surface.spec.ts:168` hard-asserts the exact
source text `[...READ_VERBS, ...WRITE_VERBS, ...LIFECYCLE_VERBS]` against `panel/main.ts` — this
assertion must be updated in the same change, not left to fail.

`ORG_VERBS` also needs a one-line comment at its declaration site in `protocol.ts` explaining why
`org.session` is safe despite `FORBIDDEN_VERBS` (`protocol.ts:298`) listing the bare name `'session'` —
the two are distinct strings and `org.session` never returns a token (see the hard invariant above),
but `protocol.ts`'s own convention is that a near-miss like this gets its rationale recorded at the
point of definition, not left implicit.

**Room-independence, unlike `TOOL_VERBS`**: `TOOL_VERBS` (`search`, `contribute`, `signals.catalog`,
`signals.query`) all assume a room is already joined — `us7-daemon-verbs.spec.ts:91` asserts the daemon
"refuses every tool verb before a room is joined." `ORG_VERBS` is the opposite: every verb below must
work with **no** room joined at all — a user signs in and sees the dashboard independently of ever
joining an incident. Implementation adds an explicit test asserting this (the mirror image of the
`TOOL_VERBS` room-gate test), rather than assuming the existing gate applies or silently omitting one.

## The `AgedOrg<T>` envelope (corrected — not literal `Aged<T>`)

`protocol.ts:426-432`'s existing `Aged<T>` carries `asOfSeq: number`, a timeline cursor meaningful for
one incident's event log. Org-wide data has no timeline, so `ORG_VERBS` reads use a sibling,
timestamp-based envelope instead:

```ts
interface AgedOrg<T> {
  value: T;
  fetchedAt: string;  // ISO timestamp of the underlying core-api call
  freshnessMs: number;
  stale: boolean;
}
```

## Read verbs (cached, `AgedOrg<T>`-wrapped)

### `org.session` → `AgedOrg<OrgSessionSummary>`
```ts
interface OrgSessionSummary {
  signedIn: boolean;
  email?: string;
  orgName?: string;
  orgSlug?: string;
  expiresAt?: string; // informational, for a future Settings screen
  expiresSoon?: boolean; // true when the daemon's background refresh has started failing — this, not a
                          // raw expiresAt comparison, is what the panel gates its warning on
}
```

### `org.dashboard` → `AgedOrg<DashboardSnapshot>`
```ts
interface DashboardSnapshot {
  incidents: AgedOrg<IncidentSummary[]>;
  postmortems: AgedOrg<PostmortemSummary[]>;
  members: AgedOrg<MemberSummary[]>;
}
```
Each sub-array carries its own `AgedOrg<T>` envelope (data-model.md §2) — one slow/unreachable
sub-fetch never blocks the others. Empty-but-fresh (FR-004's honest empty state) is structurally
distinct from stale (`stale: true`).

`PostmortemSummary` carries `postmortemStatus: "draft"` only — no `"finalized"` value exists (see
`contracts/core-api-endpoints.md`'s corrected `GET /o/:slug/postmortems`). `MemberSummary` carries
`{ userId, displayName, role }` — no `email` (see that same file's corrected `GET /o/:slug/members`).

### `org.list` → `AgedOrg<{ slug: string; name: string; role: string }[]>`
Proxies `GET /me/organizations` as-is (research.md R6).

## Write/action verbs (matching `WRITE_VERBS` conventions: idempotency key, `accepted`/`rejected-locally`)

### `org.signIn({ idempotencyKey })` → `WriteAck`
Triggers `signIn()`'s browser-handoff (opens the system browser via the daemon's new `openBrowser`
implementation, polls). Requires the daemon's new `webBase` config (research.md R1 — not previously
present in `DaemonOptions`). Returns `accepted` immediately; the panel learns the outcome by polling
`org.session`, exactly like every other long-running daemon action today.

### `org.switch({ slug, idempotencyKey })` → `WriteAck`
Calls `POST /auth/switch-organization`. Handles all **three** outcomes (research.md R6, corrected):
in-place re-mint (swaps the Keychain-held refresh token for the new chain); a `startUrl` case, handled
by running a **fresh `signIn()` cycle** rather than resuming the poll, with a post-hoc check that the
returned org matches what was requested (surfacing a clear mismatch error if the user's browser was
still pinned elsewhere — this is a real, disclosed limitation, not hidden); and a "no sign-in path
available" terminal case, surfaced as `rejected-locally` with a clear reason. The panel sees the same
`accepted` → poll `org.session` pattern for the first two; the third returns `rejected-locally`
synchronously.

### `org.signOut({ idempotencyKey })` → `WriteAck`
Calls `POST /auth/edge-logout`, deletes the Keychain-held refresh token via the new store's `delete()`
(research.md R3 — the existing `KeychainMirrorKeyStore` has no delete method, so this is a capability
the new store must actually implement), clears the in-memory `orgAccessToken`. Never touches the
incident-scoped `EdgeSessionGrant`/`accessToken` field or state (FR-007, spec's edge case on concurrent
single-incident sessions) — the two are held on separate fields precisely so this is structurally true
(data-model.md §1).

## Settings verbs (new; not org-specific, but introduced by this feature per data-model.md §5)

### `settings.get` → `AgedOrg<AppSettings>`
```ts
interface AppSettings { launchAtLogin: boolean; }
```

### `settings.set({ launchAtLogin, idempotencyKey })` → `WriteAck`
Writes `settings.json` (data-model.md §5) and calls Electron's `app.setLoginItemSettings({
openAtLogin: launchAtLogin })` in the same operation, so the persisted file and the OS's actual login
item never disagree.

## Unaffected

`READ_VERBS`, `WRITE_VERBS`, `LIFECYCLE_VERBS`, `CAPTURE_VERBS`, `GATE_VERBS`, `ACP_VERBS`, and
`TOOL_VERBS` are unchanged. `ORG_VERBS` is additive and panel-only — the MCP tool-server caller gains
nothing from it and needs nothing from it.
