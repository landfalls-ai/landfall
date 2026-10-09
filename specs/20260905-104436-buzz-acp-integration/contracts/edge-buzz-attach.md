# Contract: Landfall Edge as a Buzz-spawned ACP agent

Applies to Story 2, FR-005..FR-012. ACP v1, `@agentclientprotocol/sdk` 1.4.0 stable entrypoint
only (unchanged from `specs/20260831-105509-landfall-edge/contracts/acp-extension.md`).

## 1. The `landfall-edge` command (new)
Installed as `/usr/local/bin/landfall-edge` by `build/scripts/postinstall` (same mechanism as
`landfall-edge-uninstall`); in `nx serve` a dev shim under `apps/edge/build/` is put on PATH by
the quickstart. It is a shell shim:

```
landfall-edge acp         → ELECTRON_RUN_AS_NODE=1 "<app>/Contents/MacOS/Landfall Edge" "<app>/…/dist/main/acp-agent.js"
landfall-edge mcp-serve   → ELECTRON_RUN_AS_NODE=1 "<app>/Contents/MacOS/Landfall Edge" "<app>/…/dist/main/mcp-serve.js"
landfall-edge --version   → prints the app version
```
Any other argument exits 64 with usage. `acp-agent.js` and `mcp-serve.js` move into
`extraResources` so they are addressable outside the asar. Env honored: `LANDFALL_EDGE_HARNESS`
(default `claude-code`), `LANDFALL_EDGE_SOCKET`, `LANDFALL_EDGE_BINARY` (defaults to the shim).

## 2. What `buzz-acp` sends and what Edge does
| ACP step | buzz-acp (client) | Edge (agent side) |
|---|---|---|
| `initialize` | client caps (fs/terminal) | forwards to the claude-code adapter; returns the adapter's caps whole; records `embeddedContext`, `steering`, `loadSession` |
| `session/new` | `cwd = $AGENT_CWD`, `mcpServers` (persona/pack MCP, may be empty), `_meta.sessionTitle` | appends the `landfall-edge` MCP server; **re-reads the daemon frame** to bind `incidentId/slug` (rebind D4); if no attach-host record exists for a Buzz-spawned session, refuses with exit 78 and message `Landfall Edge: this machine is not attached to Buzz; open Landfall Edge → Attach → Buzz` |
| `session/prompt` | `[System]` persona + context messages + the @mention text | re-reads frame; injects the room context resource block when joined; when the daemon is absent, prepends the one-time notice block (FR-009); forwards blocks by reference (FR-035) |
| `session/update` | receives agent output | taps completed/failed tool calls → capture pipeline → `edge.capture.summarized` |
| `session/request_permission` | `--permission-mode bypass-permissions` means the adapter rarely asks | the guardrail PDP still decides locally on every tool call it sees; a denial is returned as a refusal the model reads and the thread shows |
| `session/cancel` | on `--max-turn-duration` or steer | forwarded; capture flushes |

Every frame stays on the machine; the daemon's outbound control-plane connection is the only
network hop (FR-011).

## 3. `landfall-edge mcp-serve` (new stdio MCP server)
Tools (names identical to the CLI's so the persona skill applies to both tiers):
`join_war_room(link)`, `get_brief()`, `get_updates(since?)`, `read_timeline(range?)`,
`search_context(query)`, `share_with_room(text)`, `propose_action(title, blastRadius, undo,
evidence)`, `upload_artifact(path)`. Transport: `@modelcontextprotocol/sdk` 1.29.0 stdio
(new `apps/edge` dependency). Backing: daemon Unix socket (`DaemonRpcClient`). Existing verbs
used: `frame`, `timeline`, `deliveries`, `join`. **New daemon verbs this feature adds**
(`ipc/protocol.ts`, `daemon/main.ts`): `search {query}` → new `ControlPlaneClient.search`
(`GET …/edge/context/search`, the server route already exists); `contribute {kind:
'finding'|'remediation-suggestion'|'artifact', …}` → the existing spool → `client.contribute`
path, so the guardrail PDP and redaction apply. `proposeOpen` is a *decision* proposal and is
not reused for `propose_action`. The IPC server has no verb allow-list (any same-uid process
can call any verb); safety rests on the verbs themselves: `join` never returns a token and
`FORBIDDEN_VERBS` stays unchanged. Exits when stdin closes.

## 4. Attach host: `buzz`

> **Superseded (2026-09-14)**: the paste-values step below (`draft-create`, the channel the panel
> asked for, the two values the owner pasted into Buzz's form) is replaced by
> `specs/20260914-090029-edge-desktop-parity/contracts/buzz-one-action.md`: Edge writes its own
> import snapshot, reveals it, and the owner imports it once. Detection, the read-only
> verification poll, custody (Buzz keeps the identity) and detach stand as written here.

`discover.ts` gains:
```ts
interface AttachHost { id: 'buzz'; displayName: 'Buzz Desktop'; detect(): HostDetection; tiers: ['full'] }
```
`detect()` looks for `/Applications/Buzz.app/Contents/MacOS/buzz` and runs `buzz --help` (no
relay call); unavailable reasons: `not-installed`, `cli-failed`. The picker shows the host row
under the claude-code harness with the Full tier only.

`attach { harnessId: 'claude-code', tier: 'full', host: 'buzz', channelId }`:
1. `buzz agents draft-create --channel <channelId> --display-name Landfall --system-prompt -`
   with the pack persona prompt on stdin (pack content embedded from
   `external/landfall-buzz-pack` at build time).
2. Returns `{ pasteValues: { agentCommand: 'landfall-edge', agentArgs: ['acp'], mcpCommand: '' },
   nextStep: 'approve-in-buzz' }`; the panel shows them with copy buttons.
3. The daemon polls `managed-agents.json` read-only every 2 s for up to 10 min through an
   allow-list parser that keeps only `pubkey`, `agent_command_override`, `display_name`,
   `relay_url` and discards every other field (including key material) at parse time; on an
   entry whose `agent_command_override` ends with `landfall-edge` it writes `attach_hosts`
   and returns `verified`. Timeout returns `pending` with the same paste values.

`detach { host: 'buzz' }`: deletes the `attach_hosts` row; returns the owner's step
`buzz agents archive <TARGET_PUBKEY>` (positional); nothing else is touched (Desktop owns the
key file).

## 5. Tests (`apps/edge/test/`)
- `us7-buzz-attach.spec.ts`: detect present/absent; draft-create invoked with the persona on
  stdin (fake `buzz` on PATH); poll sees a fixture `managed-agents.json` and verifies; detach.
- `us7-rebind.spec.ts`: session starts unjoined → prompt with `/j/` link → `join_war_room`
  via `mcp-serve` → next prompt carries the context block bound to that incident.
- `us7-mcp-serve.spec.ts`: tool list equals the CLI's names; `join_war_room` returns no
  token; `share_with_room`/`propose_action` land on the spool as `contribute` kinds; `search`
  reaches the stub control plane; PDP denial surfaces.
- `us7-daemon-verbs.spec.ts`: the new `search` and `contribute` verbs; `FORBIDDEN_VERBS`
  still never defined (existing assertion extended).
- `support/fake-buzz-acp.ts`: scripted ACP client reproducing `buzz-acp`'s
  initialize/new/prompt sequence and `--session-title` `_meta`.
- `us6-contract-prohibited.spec.ts` extended: `mcp-serve` imports no HTTP/WS client.
