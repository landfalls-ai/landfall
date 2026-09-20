# Data Model: Local Room Daemon

All state is local to one machine and one user; nothing here is a server-side table. The incident
timeline on the server stays the source of truth (Constitution IV); everything below is a
projection of it plus per-reader bookkeeping that only this machine can know.

## Room

One incident this machine has joined.

| Field | Type | Notes |
|---|---|---|
| `key` | string | `<baseUrl>/<slug>/<incidentId>`; the identity a second join attaches to |
| `config` | client.Config | base URL, slug, incident id, edge token, human actor id (from the redeemed link) |
| `agentInstanceId` | string | the one presence identity this machine holds in the room |
| `connection` | enum `connecting \| live \| disconnected` | the realtime state every surface shows (FR-014) |
| `events` | ring of client.Event | pushed events kept in seq order, bounded (`PendingMax`), the source of every reader's untold set |
| `frame` | client.ContextFrame | last ranked frame fetched; refreshed on join and on demand |
| `readers` | map name → Reader | |
| `cwdAllowed` | bool | the person allowed working-directory content for this room (FR-008) |
| `lastReaderLeftAt` | time or null | drives the idle exit (R7) |

Validation: one Room per `key` per daemon (attach, never open twice: FR-001). `cwdAllowed` is set
only by the person command, never by a verb an MCP tool can reach.

## Reader

A named consumer of one room.

| Field | Type | Notes |
|---|---|---|
| `name` | string | stable prefix + uniqueness suffix, see research R2 |
| `kind` | enum `agent \| terminal \| panel \| push` | which surfaces may advance which cursor |
| `room` | Room key | |
| `cursor` | int64 | last seq this reader was shown (starts at the room's frame cursor at attach) |
| `workspaceKey` | string | `hooks.WorkspaceKey(cwd)`; what the hooks and status line look up |
| `host` | string | `claude-code`, `cursor`, `codex`, `edge-panel`, `unknown` |
| `attachedAt`, `lastSeenAt` | time | a silent reader is forgotten after one hour (R6) |
| `connected` | bool | a live socket currently holds this name |

Rules:
- An `agent` reader's cursor advances on its own tool results (`get_updates`, `read_timeline`,
  `get_brief`, any narrated tool flush) and on a hook injection into its session.
- A `terminal` reader's cursor advances **only** on a hook delivery (`consume` from a hook process
  in that workspace) or an explicit `told` from a passive surface. Never on a tool call.
- A `panel` reader's cursor advances when the panel acknowledges a render.
- No verb advances another reader's cursor (FR-002).

## Untold set (derived)

For a reader: `{ e ∈ room.events : e.seq > reader.cursor ∧ ¬plumbing(e.type) }`, ordered
addressed-first (a `chat.message` naming a person), then by seq. Never stored; recomputed per
request. The `plumbing` predicate is `realtime.IsPlumbing` (FR-009).

## HeldShare

A share stopped by the working-directory rule.

| Field | Type | Notes |
|---|---|---|
| `entryId` | spool entry id | the spooled entry, state `held` |
| `room` | Room key | |
| `sharer` | Reader name | |
| `matched` | []string | which fingerprints matched (paths, hashes, names); shown to the person |
| `heldAt` | time | |

Transitions: `held → queued` when the person allows cwd content for the room (all held entries of
that room at once); `held → abandoned` (the spool's existing terminal state, with reason `dropped by
person`) when the person discards (`landfall held drop <id>`), audited in the daemon log; `held →
abandoned` also when the room changes under it, exactly as the spool already abandons a queued entry
whose room changed; never `held → published` by any agent action.

## WorkspaceFingerprints

Computed by `landfall serve` at join and sent with the attach.

| Field | Type | Notes |
|---|---|---|
| `workspaceKey` | string | |
| `paths` | []string | tracked relative paths, cap 5,000 |
| `commits` | []string | short and full hashes of the last 50 commits |
| `names` | []string | repository directory name and package name if a manifest is present |

Matching: a share is held when its text contains any `commits` entry, any `paths` entry longer
than 8 characters, or any `names` entry as a whole word. Deliberately simple and explainable.

## Spool Entry (existing, one field added)

`internal/spool.Entry` gains `State: Held` alongside the existing `Queued | Publishing | Published |
Abandoned` (`internal/spool/entry.go:55-60`; there is deliberately no `Failed` state, lines 44-49)
and a `Held *HeldShare` reason. `Kind` (v0.7.9) is unchanged.

## Persisted state file

`<runtimeDir>/daemon/state.json`, 0600, written on every cursor change:

```json
{
  "v": 1,
  "rooms": {
    "<key>": {
      "config": { "...redeemed config without secrets that can be re-derived..." },
      "cwdAllowed": false,
      "readers": { "<name>": { "kind": "terminal", "cursor": 52, "workspaceKey": "…", "lastSeenAt": "…" } }
    }
  }
}
```

The room's redeemed edge token **is** stored in this file (0600, in a 0700 directory), because the
daemon must rejoin the room after a restart and a short-link ticket cannot be re-redeemed. This is
the same trust level as the person's login session today (`credentials.json`, 0600, a file:
`internal/auth/credentials.go:34,130-143`); no keychain is used anywhere in the CLI. `landfall daemon
stop` and the idle exit both leave the file in place; `landfall leave` removes the room from it.
