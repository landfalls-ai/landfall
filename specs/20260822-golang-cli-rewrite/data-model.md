# Data Model: Go/Cobra/Viper CLI Rewrite

Entities are drawn directly from the current implementation (inventory.md), not redesigned —
this is a rewrite, and the acceptance bar is behavioral parity. Each entity notes its Go
package home (see plan.md's Project Structure) and the specific parity risk from
inventory.md §D that governs its implementation, where one exists.

## Instance

The resolved Landfall deployment a given invocation targets.

| Field | Type | Notes |
|---|---|---|
| `name` | string | e.g. `"hosted"`, `"custom"` |
| `web` | URL | |
| `api` | URL | |
| `docs` | URL | |
| `source` | enum | how it was resolved — env / nomination / default |

**Resolution precedence** (highest first, MUST match today exactly — spec FR-004):
1. Per-endpoint env vars (`LANDFALL_WEB_URL`/`LANDFALL_BASE_URL`)
2. A nomination (`--url`, `LANDFALL_URL`, or the persisted config file)
3. The hosted default (frozen: `app.landfalls.ai`/`api.landfalls.ai`/`docs.landfalls.ai`)

**Validation**: non-http(s) refused; plain `http` refused for a non-loopback host (would send
a bearer token in clear text), accepted silently for loopback; trailing slashes stripped once.

**Reachability** (a classification, not a boolean): `OK | UNRESOLVED | REFUSED | LOCAL_DEAD |
TIMEOUT` (inventory.md §7 notes `NOT_LANDFALL` is a currently-dead branch — see inventory.md
§E.9; resolve whether to implement or drop it during Phase 1, default: drop, matching "don't
port 1:1" guidance).

**Owner**: `internal/instance`. Viper-backed for the persisted nomination only (data-model
concern), never for env/precedence logic (behavior concern — hand-written per research.md D
and inventory.md §B).

## Credential Session

Cached OAuth-derived access, kept deliberately separate from Instance/config.

| Field | Type | Notes |
|---|---|---|
| `access_token` | string | |
| `refresh_token` | string \| null | |
| `expires_at` | int64 (ms epoch) | **not seconds** — a real parity trap if ported carelessly |
| `instance` | Instance | the instance that *issued* this session — absence reads as a mismatch, never a match |
| `org_slug` | string \| null | valid even after token expiry (not itself a credential) |
| `iss` | string | distinguishes a legacy unrefreshable credential (`/realms/` substring) from an ordinary expired one. **Always written as the literal `"landfall-core"`** — never derived from the token. The `/realms/` branch can only ever match a file written by a pre-Keycloak-migration CLI |

**File**: `credentials.json`, mode 0600, at `~/.config/landfall/` (the XDG config path).
Written on login and on every silent refresh. **Never** Viper-owned (research.md/inventory.md §B).

**State transitions**: `absent → active` (login) → `active → refreshed` (silent refresh,
`REFRESH_SKEW_MS = 60_000` before expiry) → `active|refreshed → absent` (logout, revokes
server-side first, best-effort, before deleting locally).

**Five parity details verified against `src/auth.mjs` during senior design review** — each is
a silent-divergence risk in Go:

1. **Write is 0600 twice**: `writeFile(path, body, {mode: 0o600})` *and* an explicit
   `chmod(path, 0o600)` after. The mode argument only applies when the file is created, so a
   pre-existing file with looser permissions would otherwise keep them. Go's
   `os.WriteFile(path, b, 0o600)` has the identical gap — it needs the same explicit
   `os.Chmod` follow-up. Same belt-and-braces pattern as the 0700 socket directory.
2. **Refresh targets `cache.instance.api`**, the Landfall that *minted* the chain — never
   whichever instance is currently resolved. Endpoint: `POST {instance.api}/auth/cli-refresh`
   with `{refreshToken}`.
3. **Refresh eligibility requires BOTH `refresh_token` and `instance.api`.** A credential
   predating instance tracking has nothing to target and is treated as unrefreshable, not
   retried against a guess.
4. **Default expiry when the server returns no `expiresAt`**: `Date.now() + 3_540_000` (59
   minutes, i.e. one hour minus the refresh skew). `expiresAt` arrives as a **string** and is
   parsed with `Date.parse` → ms.
5. **Logout is best-effort and conditional**: `POST {instance.api}/auth/cli-logout` only when
   both `refresh_token` and `instance.api` are present; the local file is deleted regardless.

`explainExpiredCredential` speaks only for an *actually expired* credential (`expires_at <=
now`); a valid-but-near-expiry one is handled by the silent-refresh path, not an explanation.

## Hook Registration

A per-harness or per-host entry written into a **third-party** configuration file the CLI
does not own the schema of.

| Field | Type | Notes |
|---|---|---|
| `harnessId` / `hostId` | string | e.g. `claude-code`, `cursor`, `codex` |
| `configPath` | path | varies per harness |
| `entry` | `map[string]any` | **never a typed struct** — see Parity Risk below |
| `state` | enum | `present \| outdated \| conflict \| absent` (install) or `not-installed \| remove \| left-in-place` (uninstall) |

**Parity risk (inventory.md §D.2, §D.3)**: today's equality check is JSON-serialization-based
and therefore key-order sensitive; per spec FR-014 (resolved), the rewrite deliberately moves
to order-insensitive structural comparison (`reflect.DeepEqual`-equivalent on `map[string]any`
/`[]any`), a documented behavior change, not a bug. Unknown keys in a third-party file MUST
survive every write untouched — this rules out unmarshaling into any typed struct anywhere in
the merge path.

**Two independent merge cores**, both ported, not unified (inventory.md §5 explains why they
're genuinely different problems — single-key whole-value merge vs. list-of-elements merge):
- `internal/install` — MCP registration (`json-merge` equivalent): one key holds one object.
- `internal/hooks` — hook list registration (`merge` equivalent): one key holds an array the
  user also writes into; every operation must preserve every element it didn't add.

## Bridge Session

The in-memory state of one running `serve` process. Not persisted — exists for the process
lifetime only.

| Field | Type | Notes |
|---|---|---|
| `client` | EdgeClient | the authenticated HTTP+realtime client |
| `cursor` | int | starts at -1 |
| `pending` | `[]Event` | capped at `PENDING_MAX`; oldest dropped into a counter, not silently lost |
| `attention` | snapshot + dirty flag + in-flight marker | see Parity Risk below |
| `divergence` | snapshot + dirty flag + in-flight marker | same shape as attention |

**Parity risk (inventory.md §D.1 — the hardest concurrency behavior to port)**: coalescing
reads on `attention`/`divergence` must preserve properties no naive `singleflight` usage gives
you for free. Re-verified against `src/tools.mjs`'s actual `refreshAttention` (lines 219–246),
`settleAttention` (263–292) and `joinWarRoom`'s reset (lines 344–366) at commit `a5f8399`.

Today's mechanism is a **promise-identity guard**: `refreshAttention` captures the promise it
created into `session.attentionInFlight`, and every one of its three writes (the success
assign, the failure re-dirty, and the `finally` clear) is gated on
`session.attentionInFlight === inFlight`. Invalidating the read is therefore done by
*clearing the pointer*, not by starting a new read.

The four properties the Go port must reproduce:

1. **Only the current in-flight read may write the snapshot.** A superseded read discards its
   own answer and touches nothing — including on failure, where its re-dirty is also
   suppressed (its failure says nothing about the snapshot the current read owns).
2. **Coalescing**: a second caller arriving while a read is in flight *joins that read* rather
   than issuing another (`if attentionInFlight != nil { return attentionInFlight }`).
3. **`attentionDirty` is cleared on entry, not on success** — so an event arriving *during* a
   read re-dirties it, and the next caller reads again rather than trusting an answer computed
   before that event landed.
4. **A 150ms-budgeted read that misses its budget is abandoned.** `settleAttention` sets
   `attentionInFlight = nil` **and** `attentionDirty = true` at abandon time (so the next
   caller starts fresh instead of joining a wedged read). The abandoned read is still free to
   land later; when it does, property 1 makes it discard its answer and skip its own re-dirty.

**Design decision for Phase 2**: a `generation uint64` counter **plus** a shared future
(`chan struct{}` / `sync.Once` / `singleflight`) — the counter alone cannot provide property 2,
and the future alone cannot provide property 1. Every write guarded on `gen == current`.

**Two corrections to an earlier draft of this entity, both load-bearing:**

- The generation counter MUST be incremented on **every invalidation**, not merely "on every
  read start." Two invalidation points are not read starts:
  (a) `settleAttention`'s timeout abandon, and
  (b) **`joinWarRoom`'s room-switch reset**, which clears `attentionInFlight`/
  `divergenceInFlight` and nulls both snapshots because a different room asks different
  questions of a different participant. Bump-on-read-start alone would leave the old room's
  still-in-flight read satisfying `gen == current`, so it would write incident A's claims into
  incident B's snapshot — and `claimSeq` is a *per-incident* counter, so acting on the
  resulting "vote requested: claim #N" would record a position on an unrelated claim. This is
  exactly the failure `tools.mjs:344–357`'s comment exists to prevent.
- Property 4 is **not** "abandoned without re-dirtying". `settleAttention` deliberately *does*
  re-dirty at abandon time. What the guard prevents is the *later-landing* abandoned read
  writing or re-dirtying. Porting the earlier phrasing literally would drop the abandon-time
  `dirty = true` and silently disable every subsequent refresh.

**Divergence twin**: same fields and same guard, with one asymmetry — there is no
`settleDivergence`, so divergence has no timeout-abandon path. Its only invalidation points
are the room-switch reset and ordinary completion.

**Owner**: `internal/session`.

## Bridge Worker Registration (MCP tool set)

Not a data entity so much as a fixed contract — the 15 tools (`join_war_room`, `get_updates`,
`get_brief`, `read_timeline`, `search_context`, `post_finding`, `note`, `post_widget`,
`upload_artifact`, `propose_action`, `flag_context`, `corroborate_claim`, `contest_claim`,
`stage_claim`, `record_activity`) and their JSON-RPC `tools/list` shape. Full schema in
`contracts/mcp-tools.md`. `propose_action` in particular MUST remain reachable only through
this MCP surface with its existing approval-gate semantics — see plan.md's Constitution Check,
Principle V row, on `remediation approve`'s *opposite* constraint (human-CLI-only, never MCP).

## Outbound Queue Entry / Doorbell / Stage

Local, ephemeral, never Viper-owned:
- **Doorbell**: `<cwd>/.landfall/room_events` — a content-free marker file, written on the
  0→non-empty pending-queue edge only, never room content (inventory.md §3: "a file in a repo
  gets grepped, backed up and committed").
- **Stage**: `<runtime-dir>/pending-digest.json`, 0600 in a 0700 directory — per-socket peek
  answers, not rendered text (a stage can outlive several sessions whose delivery timing
  diverges).
- **Socket**: not persisted at all — `net.Listen("unix", …)` per `serve` process, named by the
  first **16 hex characters** of `sha256(realpath(cwd))` (8 bytes rendered as hex, not 16 raw
  bytes) + pid. This hash **must stay byte-identical** to today's (spec FR-007) or a Go and
  Node install cannot find each other's sockets during the transition. See
  `contracts/socket-ipc.md` for the exact derivation, the unmodified-input fallback, and the
  `sun_path` length limit that constrains where these can live.

## Release Artifact

Not a runtime entity — a build/distribution concern, tracked here because Phase 8 depends on
it: a platform-specific compiled binary (macOS/Linux, per spec FR-012's Windows descope) and
its corresponding Homebrew formula entry, replacing today's source-tarball formula (inventory
§9's "single biggest distribution change" finding).
