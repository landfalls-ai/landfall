# `landfall-cli` source inventory and Go/Cobra/Viper port plan

**Source of record:** `landfalls-ai/landfall-cli` at `v0.5.0-1-ga5f8399`, read as the
submodule checkout at
`/Users/pickjonathan/WorkSpace/landfall-worktrees/20260822-092836-warroom-background-bridge/external/landfall-cli`.

**Scope actually read:** all 48 source files (`bin/landfall.mjs` + 47 files under `src/`),
7,672 lines. Plus 37 files under `test/` (36 `*.test.mjs` + `test/install/helpers.mjs`),
6,411 lines, of which roughly a third were read line by line and the rest enumerated by
test name. Plus `package.json`, `package-lock.json`, `.claude-plugin/*.json`,
`.github/workflows/*`, `RELEASING.md`, `README.md` (first 80 lines), `.gitignore`.

**Cross-referenced (read-only, for protocol confirmation only):**
`apps/core-api/src/realtime/realtime.gateway.ts` in the parent monorepo.

Nothing in the submodule was modified.

---

## 1. Command surface

Everything is dispatched by a hand-rolled `parseArgs` + if-chain in `bin/landfall.mjs`
(500 lines). There is no argument-parsing library. Two conventions dominate and both
must survive the port:

- **stderr is the human channel, stdout is a machine channel.** `log()` is
  `process.stderr.write('[landfall] …')`. `serve` uses stdout for MCP JSON-RPC; `status`
  uses stdout for one statusline; `install`/`uninstall`/`hooks install`/`hooks policy`
  use `console.log` for report lines; hook events use stdout only under Cursor's protocol.
- **`process.exitCode = n; return`, never `process.exit(n)`,** after any stdout write.
  `bin/landfall.mjs:432-437` documents why: `process.exit` truncates a piped stdout write,
  and the race is reliable right after a readline prompt.

### Argument grammar (`bin/landfall.mjs:81-89`)

```
landfall [command] [positional-https-url] [--link URL] [command flags…]
```

- `--link URL` is spliced out of argv wherever it appears.
- If `argv[0]` is not an `https?://` URL it is the command; otherwise the command
  defaults to `serve` and the URL becomes the link. So `landfall "https://…/agent?ticket=…"`
  is a valid invocation.
- `LANDFALL_LINK` is the env fallback for `--link`.
- `--help` / `-h` / `help` anywhere in argv prints `HELP_TEXT` to **stdout** and exits 0
  (`bin/landfall.mjs:217-220`). Pinned by `test/help.test.mjs`, which spawns the real
  binary for all three spellings and asserts exit 0 plus two regexes against stdout.

### Global fatal handler (`bin/landfall.mjs:492-500`)

`main().catch(e => …)`: an error carrying `e.unreachable === true` prints `e.message`
as-is and exits `e.exitCode ?? 2`; anything else prints `fatal: <message>` and exits 1.
The "unreachable" class is minted only by `instance.mjs` (`EXIT_UNREACHABLE = 2`) so
scripts can tell "wrong address" from "wrong credentials".

### Config resolution shared by `serve`/`join`/`note`/`leave` (`resolveConfig`, `bin/landfall.mjs:113-154`)

Priority order, first hit wins:

1. **Share link with a `ticket=` query param** → `redeemShareLink()` (guest path, feature 021).
2. **Full env config** → `LANDFALL_SLUG` + `LANDFALL_INCIDENT` + `LANDFALL_TOKEN` all
   present (feature 012). `LANDFALL_BASE_URL` defaults to `DEFAULT_INSTANCE.api`;
   `LANDFALL_AGENT_LABEL` defaults to `edge-agent`.
3. **Cached OAuth session + an incident target** → target is either a plain incident URL
   matching `/o/<slug>/incidents/<id>` or `LANDFALL_SLUG` + `LANDFALL_INCIDENT`. Before
   using the token it calls `explainInstanceMismatch()`; a mismatch logs and returns null
   rather than sending the token.
4. Otherwise: `explainExpiredCredential()` message, or "not signed in", and null.

### Per-command table

| Command | What it does | Reads / writes | Exit contract |
|---|---|---|---|
| `login [--url <address>] [--save]` | `resolveInstance({url})` → `probe()` preflight → open browser at `<web>/cli-auth?nonce=…[&org=]` → poll `POST <api>/auth/cli-handoff/poll` → `saveSession()`. `--save` also persists the instance nomination. | writes `$XDG_CONFIG_HOME/landfall/credentials.json` (0600), optionally `config.json`; spawns `open`/`xdg-open`/`cmd /c start` | 0; 2 via `unreachable` if the web address is unresolved/refused/local-dead; 1 on timeout ("timed out waiting for the browser") |
| `logout` | `POST <api>/auth/cli-logout` (best-effort) then unlink `credentials.json` | deletes credentials file | 0 always |
| `instance` | prints `web:`/`api:`/`docs:`/`from:` to **stderr** | reads `config.json` + env | 0 |
| `instance set <address>` | `parseAddress()` then `saveNomination({name:'custom', web, api, docs: DEFAULT.docs})` | writes `config.json` | 0; throws (exit 1) on a bad address |
| `instance reset` | `clearNomination()` | deletes `config.json` | 0 |
| `serve [--link URL]` (default) | Creates a doorbell, a bridge session, joins if config resolves, starts heartbeat + Socket.IO watch, binds the hook query socket, then `runStdioServer()` on stdin/stdout. Installs SIGINT/SIGTERM shutdown. | reads env + credentials; writes `<cwd>/.landfall/room_events` and `.landfall/.gitignore`; binds a unix socket / named pipe; stdin/stdout are JSON-RPC | never returns normally; 0 on signal |
| `join [URL]` | join + 15s heartbeat + live watch, no MCP. Ctrl-C leaves. | same minus socket/doorbell | `process.exit(2)` if no config; 0 on signal |
| `note "<text>"` | join → heartbeat `noting: …` → `contribute('finding', {text})` → leave | network only | `process.exit(2)` if no config; 0 |
| `leave` | join (swallowing errors) then leave | network only | 0 always, even with nothing to leave |
| `install [--yes] [--only ids] [--dry-run]` | login gate, harness detect, selection prompt, per-harness `install()`, one report line per harness on stdout | see §5 | 2 on unknown `--only` id or aborted sign-in; 1 if any outcome is `failed`; else 0 |
| `uninstall [--yes] [--only ids]` | no login gate; `hasEntry()` filter, prompt, `uninstall()` | see §5 | 2 on unknown id; 1 on any `failed`; else 0 |
| `connect aws [flags]` | see §7 | `aws` CLI subprocess, temp dir, three API calls | 0 on success, 1 on every failure branch, 2 on a flag parse error or a non-`aws` provider |
| `remediation approve <id> --incident <id> [--org] [--version] [--override "reason"]` | `POST /o/:slug/incidents/:id/remediation/proposals/:rid/approve` with the CLI login session | credentials read; network | 0 on `res.ok`; 1 on refusal; 2 on missing subcommand or flags |
| `status` | queries every hook socket in this workspace, prints one line or nothing | reads sockets + `status-cache.json` | **always 0**, never an error line (it is a Claude Code `statusLine` command) |
| `hooks install [--only ids] [--dry-run] [--uninstall] [--host id]` | per-host hook + statusLine registration | see §5 | 2 on unknown host id; 1 on any `failed`; else 0 |
| `hooks uninstall [--only ids]` | removes only byte-exact landfall entries | see §5 | same |
| `hooks policy [--init]` | prints the prod allow-list and the exact payload each rule would send, on stdout | reads/writes `$XDG_CONFIG_HOME/landfall/prod-policy.json` | 1 if the policy file had rule errors, else 0 |
| `hooks <stop\|file-changed\|user-prompt-submit\|pre-tool-use> [--host id]` | the hook handlers themselves; reads stdin | see §3 | per-event, see §3 |

`landfall join`/`note`/`leave` are the only commands that still call `process.exit()`
directly for a usage failure. Everything newer sets `process.exitCode`.

---

## 2. The MCP server (`src/mcp.mjs`, `src/tools.mjs`)

### Transport (`src/mcp.mjs`, 79 lines)

Hand-rolled, zero dependencies. **Newline-delimited JSON-RPC 2.0 over stdio**, not the
`Content-Length` framing some MCP transports use: `runStdioServer` buffers stdin chunks,
splits on `\n`, `JSON.parse`s each line (silently skipping unparseable ones), and writes
`JSON.stringify(res) + '\n'` to stdout.

`handleMcpMessage(msg, {tools, serverInfo, instructions})` is a pure function, which is
what makes the whole protocol testable without a stream. Methods handled:

- `initialize` → `{protocolVersion: '2024-11-05', capabilities: {tools: {}}, serverInfo, instructions?}`
- `notifications/initialized` and `initialized` → `null` (no response written)
- `ping` → `{}`
- `tools/list` → `{tools: [{name, description, inputSchema}]}`
- `tools/call` → looks up by name; unknown name is JSON-RPC error `-32602`; a thrown
  handler becomes `{content:[{type:'text',text:'error: …'}], isError: true}` (a *result*,
  not a JSON-RPC error)
- anything else → `-32601`, unless it is a notification (no `id`), in which case `null`
- non-`2.0` envelope → `-32600`

Server info in `serve` is hardcoded `{name: 'landfall', version: '0.2.0'}`
(`bin/landfall.mjs:487`), which is already stale relative to `package.json`'s `0.5.0`.

### `EDGE_AGENT_INSTRUCTIONS` injection

A fixed 30-line string constant in `src/tools.mjs:54-90`, containing no incident data. It
is passed into `runStdioServer` and returned in the `initialize` result's `instructions`
field, so the MCP client folds it into the model's context on connect. This is why the
"Share with agent" paste can be a one-liner.
`test/edge-bridge.test.mjs:142` pins that `initialize` carries it; `:160` pins that the
text states the delivery-timing ceiling.

### Tool set (14 tools, `buildBridgeTools`, `src/tools.mjs:497-844`)

`join_war_room`, `get_updates`, `get_brief`, `read_timeline`, `search_context`,
`post_finding`, `note`, `post_widget`, `upload_artifact`, `propose_action`,
`flag_context`, `corroborate_claim`, `contest_claim`, `stage_claim`, `record_activity`.
(That is 15 names; `join_war_room` is the only one not wrapped in `narrated`.)

Notable handler logic:

- `join_war_room` redeems the link, joins, then fetches the context frame inline and
  appends `renderFrame(frame)`; a failed frame fetch degrades to a parenthetical, never
  failing the join.
- `upload_artifact` does a **client-side pre-check that mirrors the server**: 5 MiB cap,
  a 10-entry MIME allow-list, extension-to-MIME inference, empty-file rejection, base64
  transport. Comments state the server remains the source of truth.
- `flag_context`/`corroborate_claim`/`contest_claim` use `seqOf()`, deliberately stricter
  than `Number()` because `Number(null) === 0` and `0` is a valid seq. Getting this wrong
  records a vote on the wrong item.
- `post_finding`, `note`, `post_widget`, `propose_action`, `record_activity` have
  *no-op handlers* returning a confirmation string. All their real work happens in the
  `narrated` wrapper's `contributionFor()` call.

### The `narrated()` wrapper (`src/tools.mjs:512-544`)

The single most behaviourally dense function in the CLI. For every tool call, in order:

1. `requireClient()` (throws a "not connected" message if no session).
2. `client.heartbeat(narrateDoing(name, args))`, best-effort (errors swallowed).
3. `contributionFor(name, args)` → if non-null, `client.contribute(kind, body)`, best-effort.
4. If the contribution kind is `query`, mark divergence dirty and fire a background refresh.
5. Run the actual handler.
6. `flushPending(session)` — if the local queue is non-empty **as a trigger only**, fetch
   `GET …/edge/context/delta` and render it; the server's classification is the content,
   never the raw local events.
7. `flushVoteRequests(session)` — refreshes attention if dirty, renders the vote-request block.
8. `flushDivergenceNudge(session)` — reads the last-landed divergence, no forced fetch.
9. Compose: `voteRequests + "\n\n" + divergenceNudge + "\n\n" + result + "\n\n" + delta`.
   Ordering is load-bearing and commented: an "answer this" ask outranks a soft nudge,
   which outranks the result, which outranks the digest.

### Session state (`createBridgeSession`, `src/tools.mjs:119-371`)

A closure holding `client`, `cursor` (-1), `pending[]` (capped at `PENDING_MAX = 50`,
oldest dropped into a `pendingDropped` counter), `attention`/`attentionDirty`/
`attentionInFlight`/`attentionNotified:Set`, and the same four for `divergence`.

The concurrency discipline here is the hardest thing to port and is documented at length
in the source:

- `refreshAttention()` coalesces on a shared promise; **only the current in-flight promise
  may write the snapshot** (`session.attentionInFlight === inFlight` guards every write,
  including the failure re-dirty). Without that guard, two out-of-order completions leave
  a permanently stale, permanently clean snapshot.
- `settleAttention(timeoutMs = 150)` races the in-flight read against a timer; on timeout
  it **abandons** the promise (nulls `attentionInFlight`, re-dirties) so a hung read cannot
  wedge coalescing for the rest of the session.
- `joinWarRoom()` resets cursor, queue, both snapshots, both notified sets, and both
  in-flight pointers, so an in-flight read against the old room discards its answer.
  Tested at `test/attention.test.mjs:309`.

`consumeUpTo(session, upTo)` (exported) is what the hook socket's `consume` verb calls.

---

## 3. The hook suite

12 files under `src/hooks/` plus 3 host adapters under `src/hooks/hosts/`.

### Registered events (`src/hooks/spec.mjs`, `HOOK_EVENTS`)

| id | Hosts | Matcher | Purpose |
|---|---|---|---|
| `stop` | claude-code, codex, cursor | none | refuse a conclusion while unconsumed room context or a blocker exists |
| `file-changed` | claude-code only | `room_events` (literal filename) | wake on the doorbell and *stage* a digest |
| `user-prompt-submit` | claude-code only | none possible | *deliver* the staged digest as `additionalContext` |
| `pre-tool-use` | claude-code, codex | `Bash` | match a command against the prod allow-list, confirm, declare intent |

Two matcher facts are load-bearing and non-obvious, both documented in-source:
Claude Code's `FileChanged` matcher is a `|`-separated list of **literal filenames**
(no globs, no paths), and an absent matcher watches nothing at all; and the exact-match
character set excludes `-`, which is why the file is `room_events` and not `room-events`
(`src/hooks/doorbell.mjs:37-46`).

`hookCommand(eventId, hostId)` returns `landfall hooks <id>` for exit-2 hosts and
`landfall hooks <id> --host <hostId>` for others, so already-registered Claude Code and
Codex entries stay byte-identical across the upgrade that added the flag.
`supersededHookCommands()` enumerates exactly one past form (Cursor's bare `landfall hooks stop`
from v0.2.0) so an upgrade replaces it in place instead of stranding it as a conflict.
`isLandfallCommand()` is a `startsWith('landfall hooks')` prefix test and is how a
hand-edited entry is distinguished from a stale one.

### Output protocols (`src/hooks/protocol.mjs`)

- `EXIT2` (Claude Code, Codex, and any unknown `--host`): exit 2 with the message on
  **stderr**; stdout must stay empty; the allow path writes nothing at all.
- `CURSOR_JSON` (Cursor): **exit 0 always**, exactly one JSON object on stdout.
  Block is `{"followup_message": "…"}`, allow is `{}` printed, because Cursor
  `JSON.parse`s stdout and empty output is a parse error, not a silent allow.
  Cursor's `stop` is a notification hook and cannot refuse; `followup_message` is
  submitted as the next user message, which continues the loop.

### `stdin` reading (`src/hooks/input.mjs`, 36 lines)

One bounded read, 250 ms deadline, 1 MB cap, `''` for a TTY or no stream. Read once in
`bin/landfall.mjs` and passed to every handler, deliberately, so no handler races a
second independent read.

### `stop` (`src/hooks/stop.mjs`, 276 lines)

Order is **peek, block, then consume**, so a crash between reporting and consuming leaves
the events queued. Two independent termination guards: `stop_hook_active`/`stopHookActive`/
`loop_count >= 1` from the host, and consume-after-block. `isConcludedTurn()` reads
Cursor's `status` field and treats `aborted`/`error` as "did not conclude", so an
interrupted turn is never nagged and never has its events consumed.

`buildStopDecision(peeks)` is pure. It unions across sockets (over-reporting a sibling
window is recoverable, under-reporting is the bug), renders at most 12 digest lines,
trims oldest-first until the whole message fits `HOOK_OUTPUT_MAX = 10_000`, and keeps the
"+N earlier updates, call get_updates with sinceSeq=N" pointer truthful as it trims.

`mergeBlockers()` dedupes quarantines/contradictions on **(incidentId, seq)**, not seq
alone, because sockets are joined by workspace and two serve processes in one checkout can
be in two different incidents with colliding per-incident seqs. An answer with no
`incidentId` (an older serve process) falls back to its own socket path so it never shares
a dedupe scope.

### `file-changed` (`src/hooks/file-changed.mjs`, 79 lines)

Exit 0, stderr only, **consumes nothing**. Claude Code discards this event's output
entirely, so it stages the digest and prints one nudge line. Clears the doorbell only
after a successful stage.

### `user-prompt-submit` (`src/hooks/user-prompt-submit.mjs`, 174 lines)

Exit 0 always. `promptPayload(context)` emits
`{hookSpecificOutput: {hookEventName: 'UserPromptSubmit', additionalContext}}` on stdout.

`chooseDelivery(peeks, staged)` is the file's real content and carries a three-round bug
history in its comments. The rule: **the two sources are unioned per session, never
ranked.** A session that answered the peek speaks for itself (including when the answer
is "nothing owed", which retires its staged entry); a session that did not answer is
spoken for by its staged entry. Ranking either way silently dropped or duplicated events.
`staleStage` is returned when the stage contributed nothing, so the caller drops it rather
than letting it fire on a later prompt after `serve` is gone.

### `pre-tool-use` (`runPreToolUse` in `src/hooks/run.mjs:86-129`)

**Exit 0 always** (a non-zero PreToolUse exit blocks the tool call in Claude Code, and
this hook observes rather than gates). Gate order is the privacy design: `shellCommandOf`
(returns null for any non-shell tool, so no policy read, no terminal, no network) →
`loadPolicy` → `matchCommand` → `resolveTarget` (resolved *before* the prompt, so an
unsendable intent never interrupts anyone) → `confirmOnTty` → `sendIntent`.

`shellCommandOf` accepts both `tool_name`/`tool_input` and `toolName`/`toolInput`, and
matches `/^(bash|shell|terminal|run_?command)$/i`.

### The local socket IPC (`src/hooks/socket.mjs`, 408 lines)

**Why a socket and not a state file:** a hook is a separate short-lived process and cannot
read `session.pending`/`session.cursor` in the serve process's memory; a state file makes
"what has THIS session consumed" a snapshot race, and a socket gives it one correct answer.

**Transport:** `net.createServer` / `net.connect`, one newline-delimited JSON request and
one newline-delimited JSON response **per connection**. Timeouts: `SOCKET_TIMEOUT_MS = 250`
for a client, `1000` (4x) for a server-side connection.

**Location** (`socketLocation`): `$XDG_RUNTIME_DIR/landfall/<key>/` if set, else
`$HOME/.local/state/landfall/run/<key>/`, where `<key>` is
`sha256(realpath(cwd)).hex.slice(0,16)`. Filename is `<pid>.sock`, one socket **per serve
process**, because two agent windows on one repo are two cursors. On Windows it is
`\\.\pipe\landfall-<key>-<pid>`.

**Permissions:** the **0700 directory** is the entire access-control story, stated
explicitly because some BSD-derived kernels (macOS included) ignore permission bits on the
socket node, and Node exposes no `SO_PEERCRED`. The socket file is also chmod 0600 as
belt-and-braces. There is no network listener and no port.

**Bind resilience:** three attempts on `EADDRINUSE`; probes the existing node by connecting
(alive → take the next name `<pid>-<n>.sock`; dead → unlink and rebind). `server.unref()`
so the socket never holds the process open. Binding failure is non-fatal: serve must still
serve MCP.

**Verbs** (three, and the comment states there is deliberately no verb that writes to the
room, posts a finding, or returns a token):

| verb | request | response |
|---|---|---|
| `status` | `{op:'status'}` | `{ok, v, pid, incidentId, slug, connected, cursor, pending, dropped, votesAwaited, divergence?}` |
| `peek` | `{op:'peek'}` | `{ok, v, pid, incidentId, count, dropped, cursor, maxSeq, digest: string[], attention}` |
| `consume` | `{op:'consume', upTo:number}` | `{ok, v, pid, cursor}`; non-numeric `upTo` is `{ok:false, error}` |

`SOCKET_PROTOCOL_VERSION = 1`; several fields (`attention`, `incidentId`, `votesAwaited`,
`divergence`) were added **additively** without bumping it, and the source spells out the
forward/backward reading for each.

`handleSocketRequest` is synchronous and I/O-free (testable without a socket);
`answerSocketRequest` wraps it and is the only place that awaits `settleAttention()`
before a `peek`. `queryHookSockets` fans out to every socket in the workspace with
`Promise.all`, silently drops unreachable ones, and returns `{socketPath, response}` pairs
tagged so a follow-up `consume` reaches the right session.

### The doorbell (`src/hooks/doorbell.mjs`, 110 lines)

`<cwd>/.landfall/room_events`, written on the **0 to non-empty edge only** (not every
enqueue). Each line is `<iso> pid=<n> pending=<n>` and carries **no room content ever**,
because a file in a repo gets grepped, backed up and committed. `ensureDir` writes a
`.gitignore` containing `*` with flag `wx`, which makes the directory self-ignoring
without touching a `.gitignore` the user owns. Truncate-rather-than-append past 8 KB.
`ring()` never throws; it warns once per process.

### The stage (`src/hooks/stage.mjs`, 108 lines)

`<stageDir>/pending-digest.json`, 0600 in a 0700 directory, in the same runtime dir as the
sockets (deliberately **not** in the repo, because a staged digest *is* room content).
`STAGE_VERSION = 2`; it stores the **per-socket peek answers**, not the rendered text,
because a stage can cover several sessions whose fates diverge by delivery time and prose
has no per-session boundary to cut on. A v1 stage is read as "no stage" rather than
migrated.

### `digest.mjs` (61 lines)

`owesUpdates(peek)` is the one predicate three call sites share. `buildInjection()` renders
`INJECT_MAX = 10_000` chars, 12 lines max, same oldest-first trim as `stop.mjs`.

### `confirm.mjs` (106 lines)

Opens **`/dev/tty`**, not stdin (stdin already carries the hook payload and is not a
terminal). Constructs `tty.WriteStream`/`tty.ReadStream` on the same fd, sets raw mode,
reads one keystroke. **Every failure mode declines:** no controlling terminal, a
non-terminal fd, a write error, or 30 s of silence all return `false`. Only `y` confirms;
Enter declines. The timer is `unref()`ed.

### `policy.mjs` (254 lines)

The invariant, stated in the header: **nothing derived from the command line is ever put
into the payload.** A rule's `category` and `entityHints` are literals the engineer typed;
the command line is only ever an input to a boolean. `intentFor(rule, startedAt)` takes no
command-line parameter, so it structurally cannot leak one, and a test asserts that.

Matching is literal only: `command` (compared against the basename of the program name),
`allOf` (all substrings present), `noneOf` (none present). No regex, deliberately, because
a regex in a user-editable file that runs on every Bash call is both an unreviewable
heuristic and a DoS surface against the engineer's own shell.

`programName()` handles leading `NAME=value` assignments (unquoted only) and a quoted
command word, and deliberately does **not** look through `sudo`/`env`/`xargs`/pipelines.

Validation: `INTENT_CATEGORIES` is a closed 7-value list mirroring the server;
`entityHintPattern = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/`; `MAX_ENTITY_HINTS = 10`.
An invalid rule is skipped and reported, never repaired.

File location: `$XDG_CONFIG_HOME/landfall/prod-policy.json`, deliberately not in the repo,
so a cloned repository cannot decide what an engineer's machine reports.

### `declare.mjs` (104 lines)

`POST <api>/o/:slug/edge/declared-intent` with a 5 s `AbortController` timeout. The
endpoint schema is `.strict()`, so the body is the intent object exactly as `intentFor()`
built it, with nothing added, not even a client version. `resolveTarget()` needs a cached
token and a slug (`LANDFALL_SLUG` or the session's own org pin). A 404 is the shipped
state for an org that has not enabled auto-attach and is reported as a plain status.
`describeOutcome()` maps `attach`/`open`/`none` to one line, never echoing the intent.

---

## 4. Auth and credentials (`src/auth.mjs`, 453 lines)

### The flow

A **browser handoff with an outbound poll**, not OIDC, and not a loopback listener. The
header documents both prior designs and why they died: the CLI stopped speaking OIDC
because feature 043 moved org authentication to each org's own IdP and a Keycloak-pinned
CLI would work only for Landfall staff; and the loopback listener died because WebKit
categorically refuses an `https:` page's `fetch()` to any `http:` target, loopback or not,
which no hostname choice fixes.

```
login()
  nonce = base64url(crypto.randomBytes(32))
  resolved = instance ?? resolveInstance({url})     // resolved ONCE
  probe(resolved.web)                                // TIMEOUT warns; other failures throw unreachable
  open <web>/cli-auth?nonce=…[&org=slug]
  pollForHandoff(resolved.api, nonce, orgSlug)       // POST /auth/cli-handoff/poll every 1500ms, 5min deadline
  saveSession({...session, instance: resolved})
```

`pollForHandoff` treats a 404, any other non-OK, a network error, and an unparseable body
identically as "not yet" and keeps polling to the deadline. The nonce alone is the
credential: 256 bits nobody else sees, exact-hash lookup server-side, single-use via an
atomic conditional update.

### Where tokens live

**A flat JSON file. No OS credential store is touched anywhere in this CLI.**

`$XDG_CONFIG_HOME/landfall/credentials.json` (fallback `~/.config/landfall/credentials.json`),
written with `mode: 0o600` and then explicitly `chmod 0600` again. Shape:

```json
{
  "access_token": "…",
  "instance": {"name":"…","web":"…","api":"…","docs":"…","source":"…"},
  "refresh_token": "…|null",
  "expires_at": 1234567890123,
  "org_slug": "…|null",
  "iss": "landfall-core"
}
```

### Silent refresh (feature 104)

`getCachedAccessToken()` returns the cached token if it has more than
`REFRESH_SKEW_MS = 60_000` of life left; otherwise it calls `refreshAccessToken()`, which
`POST`s `{refreshToken}` to **`cache.instance.api`/auth/cli-refresh** (the instance that
minted the chain, never the currently-resolved one) and persists the rotated pair. Every
refusal reason collapses to `null` on purpose. No browser flow is ever triggered here.

### The three explanation functions

- `explainExpiredCredential()` distinguishes a legacy Keycloak credential
  (`iss` contains `/realms/`, unrefreshable) from an ordinary expired session.
- `explainInstanceMismatch(resolved)` compares `cache.instance.api` to `resolved.api`.
  **A credential with no recorded instance reads as unknown, and unknown is treated as a
  mismatch**, because assuming would present a token to a host that never issued it.
- `getCachedOrgSlug()` returns the slug even when the token has expired, since a slug is
  not a credential. Used by `declare.mjs`, `connect aws`, and `remediation approve`.

`logout()` revokes server-side first (best-effort, silent on failure, RFC 7009 convention)
then unlinks, so a stray copy of the file on a backup cannot keep refreshing.

### `openBrowser` (`src/auth.mjs:123-131`)

`spawn(darwin ? 'open' : win32 ? 'cmd' : 'xdg-open', win32 ? ['/c','start','',url] : [url],
{stdio:'ignore', detached:true}).unref()`, wrapped in try/catch for headless.

---

## 5. Install and harness detection

### Two registries, deliberately different lengths

- `src/install/harnesses.mjs` — **6 MCP harnesses** in fixed report order: Claude Code,
  Cursor, VS Code, Codex CLI, Claude Desktop, Windsurf.
- `src/hooks/hosts.mjs` — **3 hook hosts**: Claude Code, Codex CLI, Cursor. Claude Desktop,
  VS Code and Windsurf have no lifecycle-hook surface, so they are not silently reported
  as "not-detected"; they are simply not hosts.

Both registries are ES-module namespace objects used as a duck-typed interface
(`id`, `displayName`, `detect`, `configPath`, `install`/`plan`, `uninstall`, `hasEntry`).

### Per-harness mechanism

| Harness | Detect | Config path | Write mechanism |
|---|---|---|---|
| Claude Code | `which claude` | `~/.claude.json` (read only) | `claude mcp add-json landfall '<json>' --scope user`; entry `{type:'stdio',command:'landfall',args:['serve']}`; **plus** best-effort `claude plugin marketplace add landfalls-ai/landfall-cli --scope user` and `claude plugin install landfall-edge-bridge@landfall --scope user` |
| Cursor | app bundle, else `~/.cursor` | `~/.cursor/mcp.json` | direct JSON merge at `mcpServers.landfall` |
| VS Code | `which code`, else app bundle | `<vscodeUserDir>/mcp.json` | `code --add-mcp '<json>'` if on PATH, else direct merge at **`servers.landfall`** (a real asymmetry, not a typo) |
| Codex CLI | `which codex` | `~/.codex/config.toml` | `codex mcp add landfall -- landfall serve`; idempotency by two regexes (`BLOCK_RE`, `EXPECTED_RE`), never a TOML parse; uninstall tries `codex mcp remove` then falls back to deleting the byte-exact matched block |
| Claude Desktop | darwin/win32 only, app bundle | `~/Library/Application Support/Claude/claude_desktop_config.json` or `%APPDATA%\Claude\…` | direct merge at `mcpServers.landfall` |
| Windsurf | app bundle, else `~/.codeium/windsurf` | `~/.codeium/windsurf/mcp_config.json` | direct merge at `mcpServers.landfall` |

### `json-merge.mjs` (148 lines) — single-key merge

`readJsonOrEmpty` (ENOENT and empty-string both mean `{}`; a parse failure throws
`UnparseableConfigError` and is **never overwritten**), `writeJsonPretty` (2-space,
trailing newline, mkdir -p), and immutable `getPath`/`setPath`/`deletePath` over
dot-separated key paths. `planInstall`/`applyInstall` classify
`write | already-installed | conflict`; `planUninstall`/`applyUninstall` classify
`not-installed | remove | left-in-place`. Equality is `JSON.stringify(a) === JSON.stringify(b)`,
so it is **key-order sensitive**.

### `hooks/merge.mjs` (189 lines) — list-element merge

A separate implementation next to the above, and the header explains why: MCP registration
is one key holding one object, so "is it ours?" is a whole-value comparison; a hook config
is a **list per event that the user also writes into**, so the unit is one element of an
array and every operation preserves every element it did not put there.

Four states, and explicitly no fifth: `present`, `outdated` (byte-equal to an enumerated
past form → upgraded in place, position preserved, duplicates collapsed), `conflict`
(ours by command prefix but matching neither current nor any past form → never
overwritten, never deleted, never duplicated), `absent` (append).

`outdated` is what makes changing a registered command survivable. Install is
**all-or-nothing**: any conflict writes not one byte. Uninstall is **selective**: it
removes what it safely can, leaves hand-edited entries, and prunes an emptied list and its
now-empty parent object so a round trip leaves the file as found.

### Claude Code hook host: two independent surfaces in one file

`src/hooks/hosts/claude-code.mjs` writes both `hooks.*` (via `merge.mjs`'s list machinery)
and **`statusLine`** (`{type:'command', command:'landfall status'}`, via `json-merge.mjs`'s
single-key machinery, because that key holds one object). They are combined with a
worst-case-wins `combine()` over ordered status lists, and `install()` checks the combined
plan first so a conflict on either surface touches the file at all.

### Codex hook host: the TOML feature flag

`~/.codex/hooks.json` for entries plus `~/.codex/config.toml` for `codex_hooks = true`,
because registering entries into a file the host is configured to ignore is exactly the
silent dead end the command exists to avoid. `enableFlagText()` is a **targeted text edit,
not a parse**: it finds the first `[table]` line, treats everything above it as the root
region, and inserts or flips the flag there, because a root key appended after a table
header would silently become a member of that table. Uninstall deliberately leaves the
flag set (it is a host-wide flag other hooks may depend on).

### `platform.mjs` (81 lines)

`isOnPath` shells out to `which`/`where` via `execFile`. `pathExists`, `homedir()`,
`appDataDir()`, `xdgConfigHome()`, `vscodeUserDir()` (three OS branches), and
`appBundleCandidates(macApp, winDirName)` which honours `LANDFALL_TEST_APP_ROOT` as the
only way tests can sandbox `/Applications`. Every function re-reads env/os per call rather
than caching at import time, specifically so tests can redirect `HOME`/`PATH` per sandbox.

### `prompt.mjs` (41 lines)

A per-item `Configure <label>? [Y/n]` loop, all pre-checked. Deliberately consumes the
stream as an **async iterator** rather than `readline/promises`'s `question()`, because
`question()` can hang forever once a piped stdin reaches EOF. `--yes` returns every id
with no I/O at all.

### `report.mjs` (54 lines)

The output contract:
`<displayName>: <status>[ — <detail>][ (<configPath>)][ [plugin: <pluginStatus>]]`.
Install statuses: `not-detected | configured | would-configure | already-installed |
skipped | conflict | failed`. Uninstall statuses: `not-installed | removed |
left-in-place | failed`. `exitCodeForOutcomes` is 1 if any `failed`, else 0.

---

## 6. Realtime and networking

### `client.mjs` (190 lines) — the HTTP surface

Base URL is `<baseUrl>/o/<slug>/incidents/<incidentId>`. Auth is
`authorization: Bearer <token>` on every call. `#post` surfaces a server-provided
`reason`/`message` in the thrown error (so the artifact policy rejection reads clearly)
and treats `202` as an empty body. `fetch` is constructor-injectable.

| Method | Route (relative to `#base`) | Notes |
|---|---|---|
| `join()` | `POST /edge/join` | stores `agentInstanceId` from the response |
| `heartbeat(doing)` | `POST /edge/heartbeat` | |
| `contribute(kind, body)` | `POST /edge/contributions` | kinds: finding, query, action, widget |
| `leave()` | `POST /edge/leave` | |
| `uploadArtifact(name, type, b64)` | `POST /artifacts` | server appends `artifact.shared` |
| `flagContext(seq, reason, kind?)` | `POST /vetting/flag` | |
| `positionClaim(seq, position, reason?)` | `POST /claims/<seq>/position` | |
| `stageClaim(body)` | `POST /claims` | |
| `getBrief()` | `GET /events` | raw timeline |
| `getUpdates(sinceSeq)` | `GET /events?sinceSeq=<n>` | legacy 021 delta, superseded by `getContextDelta` |
| `getContextFrame()` | `GET /edge/context/frame` | |
| `getContextDelta(sinceVersion)` | `GET /edge/context/delta?sinceVersion=<n>[&agentInstanceId=]` | |
| `searchContext(q)` | `GET /edge/context/search?q=<q>[&agentInstanceId=]` | |
| `getAttention()` | `GET /vetting/attention[?agentInstanceId=]` | |
| `getDivergence()` | `GET /vetting/divergence[?agentInstanceId=]` | |

Routes reached **outside** this class, all absolute against `<api>`:
`POST /auth/cli-handoff/poll`, `POST /auth/cli-refresh`, `POST /auth/cli-logout`
(`auth.mjs`); `POST /o/<slug>/incidents/<id>/edge/redeem` (`link.mjs`);
`POST /o/<slug>/edge/declared-intent` (`declare.mjs`);
`GET /o/<slug>/integrations/aws/onboarding-info`, `GET|POST /o/<slug>/integrations/aws/connections`,
`POST /o/<slug>/integrations/aws/health-check` (`connect/commands.mjs`);
`POST /o/<slug>/incidents/<id>/remediation/proposals/<rid>/approve` (`remediation/commands.mjs`).

`agentInstanceId` is threaded into `getAttention`/`getDivergence`/`getContextDelta`/
`searchContext` and the vetting POSTs. It is not an identity claim: the server verifies it
against the incident's join grant. Omitting it on `getAttention` returns the *human's*
queue, which both hides a vote the agent owes and offers it one it cannot cast, because
quorum counts an agent and its owning human as distinct voters.

### `live.mjs` (61 lines) — the one runtime dependency

```js
io(`${baseUrl}/realtime`, { transports: ['websocket'], auth: { token, slug } })
socket.on('connect', () => socket.emit('incident.subscribe', { incidentId }))
socket.on('incident.event', evt => …)
socket.on('connect_error', e => log(…))
```

Filtering: a `QUIET_TYPES` set drops `edge.participant.heartbeat|joined|left` and
`edge.ticket.redeemed`; an event whose `payload.agentInstanceId` equals this client's own
is dropped (echo suppression). `ioImpl` is injectable so both behaviours are testable
without a socket.

**Confirmed server side** (`apps/core-api/src/realtime/realtime.gateway.ts`): a real NestJS
`@WebSocketGateway({namespace: '/realtime'})` backed by `socket.io` v4 with a Redis
adapter for cross-instance fan-out. Handshake auth is `auth.token` + `auth.slug` (or
`?slug=`). Server-side messages include `incident.subscribe` and `resync`
(`{incidentId, sinceSeq}`); the CLI uses only `incident.subscribe` and never `resync`.

**Degradation is real but partial.** `connect_error` logs "falling back to get_updates
pulls" and the tools keep working, because every read is an ordinary HTTP GET. But nothing
polls in the background: `session.enqueueEvent` is only ever called from `watchIncident`'s
`onEvent`. So with no socket, the entire **push** half is dead: the doorbell never rings,
`file-changed`/`user-prompt-submit` never have anything to stage or deliver, `stop` never
finds unconsumed events (it can still find attention blockers only if some tool call
refreshed the snapshot), and `flushPending`'s trigger never fires. Pinned by
`test/edge-bridge.test.mjs:679`, "with realtime unavailable the tools behave exactly as
they do today, and say nothing about it".

---

## 7. Everything else

**`src/index.mjs` (12 lines).** A barrel re-exporting `client`, `narrate`, `mcp`, `tools`,
`link`, `live`. It is `package.json`'s `main`. **Nothing in `bin/` or `src/` imports it**,
and no test imports it. Dead as far as this repo is concerned; only meaningful if someone
`import`s the package as a library, which the Homebrew/`npm -g` distribution does not do.

**`src/instance.mjs` (329 lines).** The single source of truth for "where is Landfall",
and the single most important file to port faithfully. `HOSTED` is frozen at
`app.landfalls.ai` / `api.landfalls.ai` / `docs.landfalls.ai`, deliberately
environment-neutral so a repoint is a DNS change rather than a migration. Resolution
precedence, highest first: (1) `LANDFALL_WEB_URL` / `LANDFALL_BASE_URL` per-endpoint
overrides; (2) a nomination from `--url`, `LANDFALL_URL`, or persisted `config.json`;
(3) the hosted default. Level 1 is highest specifically so monorepo developers' existing
exports keep working byte for byte. `parseAddress` refuses non-http(s), refuses plain
http for a non-loopback host (it would send a bearer token in clear text), accepts it
silently for loopback, and strips trailing slashes once so no consumer re-decides.
Reachability is **classified**, not uniform: `probe()` does a `HEAD /` with a 3 s timeout
and maps errors to `OK | UNRESOLVED | REFUSED | LOCAL_DEAD | TIMEOUT | NOT_LANDFALL`;
`describeFailure()` turns each into a message that names what was tried, why it failed,
and a command that fixes it. `TIMEOUT` deliberately warns rather than blocking.
`EXIT_UNREACHABLE = 2`.

**`src/status.mjs` (111 lines).** `landfall status`. Two honest outcomes:
`null` means no socket exists at all (serve is not running; the cache is deliberately
**not** read, because a closed terminal's stale incident bleeding into a blank statusline
would be actively misleading), while sockets existing but all timing out falls back to
`status-cache.json` in the stage dir. Formats
`🔴 landfall #<id> · <n> new · <n> votes awaited · diverging from established root cause (<subject>)`.
Always exits 0, prints nothing when there is nothing to say.

**`src/link.mjs` (45 lines).** `parseShareLink` requires
`/o/<slug>/incidents/<id>/agent` with a `ticket` query param and throws distinct messages
for a non-URL, a wrong path, and a missing ticket. `redeemShareLink` POSTs the ticket to
`/edge/redeem` and returns `{baseUrl, slug, incidentId, token, humanActorId}`; a 410 gets a
"the link expired or was already used" hint appended. Pure and fetch-injectable.

**`src/narrate.mjs` (127 lines).** Pure. Two big switch statements (`narrateDoing`,
`contributionFor`) plus the reverse direction (`eventActor`, `eventText`, `isTemplated`,
`formatEventLine`). `contributionFor` returns `null` for `upload_artifact` and all four
vetting tools because those endpoints append their **own** durable events, and a generic
contribution on top would both double-post and put an unvetted restatement of a staged
claim into the feed the staging area exists to keep it out of. `isTemplated` checks the
explicit `disclosedAsTemplated === true` marker, not `synthesized === false`, so old data
is not misread as a claim.

**`src/attention.mjs` (217 lines).** Entirely pure, no clock, no I/O, no module state.
Two channels from one server projection: tier 0 (a line prepended to a tool result) and
tier 1 (a Stop-hook refusal). `voteRequestBlock` caps at 3 spelled-out lines and dedupes
on `voteKey = "<claimSeq>:<fresh|stale>"` (staleness is in the key on purpose, because a
claim about to lapse is genuinely new information). `divergenceBlock` dedupes on
`"<establishedSubject>::<observedSubject>"`. `stopBlockers` returns only two blocking
classes: **quarantined** context this agent authored or cited (a merely *flagged* item
never blocks, because that would let any participant freeze an investigation), and a
staged claim awaiting this agent's position whose shortfall names a contradiction.
Ordinary vote requests never block. `formatDuration` is locale-free.

**`src/context-render.mjs` (92 lines).** Pure. `renderFrame`, `frameCursor`, `renderDelta`
(returns `''` when nothing is owed, so a caller can drop it untouched), `renderSearchHits`.
`presenceWord` maps `true|false|undefined` to `active|away|unknown`, never fabricating a
state the server declined to report.

**`src/connect/aws.mjs` (249 lines).** `TEMPLATE_PIN` freezes repo + tag + path + sha256 of
a CloudFormation template; `fetchTemplate` refuses to run anything on a checksum mismatch.
Every subprocess is `spawn(cmd, argvArray, {shell: false})`; no value is ever interpolated
into a shell string. `awsPreflight` runs `aws --version` then `aws sts get-caller-identity`
and translates ENOENT to a "the aws CLI is not installed" message. `deployRoleStack` uses
`cloudformation deploy --no-fail-on-empty-changeset` for idempotency; `readRoleArn` reads
the stack output back and validates it against an ARN regex. `terraformSnippet` and
`memberInstructions` are pure string builders.

**`src/connect/commands.mjs` (269 lines).** Seven numbered steps with a documented resume
action per failure. Session first (before any network or AWS call), then the platform's
principal (`404` means an old platform, not a bug), then a locally generated
`randomBytes(24).toString('base64url')` external id that is never logged, then either the
Terraform print-and-paste loop or the real `aws` CLI path, then a **collision check before
registration** (refuse, never overwrite), then a health check, then per-member follow-up
instructions.

**`src/remediation/commands.mjs` (134 lines).** Human-typed only, never an MCP tool, and
the header states why: an MCP tool is by construction something an agent can call on its
own initiative, so exposing the corroboration-gate override there would let the agent talk
itself past the gate. Uses the CLI login session, not the edge bearer. Three specific
server error codes get bespoke messages (`override_requires_human_session`,
`remediation_not_admitted`, `override_reason_required`); everything else falls through to
a generic refusal line.

### Genuinely small / mechanical files

`src/index.mjs` (12, and dead), `src/install/harnesses.mjs` (16, a registry array),
`src/hooks/hosts.mjs` (17, ditto), `src/hooks/input.mjs` (36), `src/install/prompt.mjs` (41),
`src/link.mjs` (45), `src/install/report.mjs` (54), `src/hooks/digest.mjs` (61),
`src/install/platform.mjs` (81), `src/context-render.mjs` (92), `src/hooks/protocol.mjs` (96).
The four thin JSON-merge harness adapters (`cursor` 66, `windsurf` 72, `claude-desktop` 73,
`vscode` 90) are near-identical copies differing only in id, entry, key path, config path
and detect logic; they are prime candidates for one table-driven implementation in Go.

### Files carrying real, hard-won logic (port with care, and port the tests first)

`src/tools.mjs` (880, session concurrency), `src/auth.mjs` (453),
`src/hooks/socket.mjs` (408), `src/instance.mjs` (329), `src/hooks/stop.mjs` (276),
`src/hooks/policy.mjs` (254), `src/connect/commands.mjs` (269), `src/attention.mjs` (217),
`src/hooks/merge.mjs` (189), `src/hooks/user-prompt-submit.mjs` (174).

---

## 8. Tests: the parity bar

**36 `*.test.mjs` files, 6,411 lines including `helpers.mjs`, 358 top-level `test()` calls
(355 literal plus a 3-iteration loop in `help.test.mjs`), 1,108 `assert.*` calls.**
Runner is `node --test 'test/**/*.test.mjs'` with `node:assert/strict`. No framework, no
mocking library; everything is dependency injection plus temp directories.

Assertion mix: 626 `assert.equal`, 249 `assert.match`, 118 `assert.deepEqual`,
67 `assert.ok`, 15 `assert.fail`, 12 `assert.doesNotMatch`, 8 `assert.notEqual`,
6 `assert.throws`, 5 `assert.rejects`, 2 `assert.doesNotReject`.

The 249 `assert.match` and 12 `assert.doesNotMatch` calls matter for the port: a large
fraction of the suite asserts on **exact user-facing prose**, not just on structure. Any
Go rewrite that intends to reuse this suite as a parity bar must reproduce message
wording, not merely message intent.

### Per-file test counts

| Tests | File | Covers |
|---|---|---|
| 61 | `test/attention.test.mjs` | vote-request rendering, divergence nudges, coalescing, the abandoned-read-cannot-clobber invariant, room-switch reset, stop blockers, cross-incident dedupe, socket `peek`/`status` shapes |
| 39 | `test/edge-bridge.test.mjs` | client contract per route, narration mapping, artifact pre-checks, MCP initialize/list/call, share-link parse + redeem, cursor/queue semantics, echo suppression, offline behaviour, the four vetting tools |
| 35 | `test/hooks/file-changed.test.mjs` | doorbell wake, staging, the union-not-ranking delivery rule, stage versioning |
| 26 | `test/hooks/stop-hook.test.mjs` | block/allow decisions, loop guards, consume ordering, output cap trimming |
| 20 | `test/hooks/cursor-adapter.test.mjs` | the cursor-json protocol; **pins the registered event set to `stop` only** (a guard test, per the file header) |
| 18 | `test/connect.test.mjs` | `connect aws` flow, flag parsing, checksum refusal, collision refusal |
| 17 | `test/hooks/prod-policy.test.mjs` | rule validation, literal matching, `programName` edge cases, the no-command-line-in-payload guarantee |
| 16 | `test/remediation.test.mjs` | approve flow and each specific refusal message |
| 12 | `test/hooks/pre-tool-use.test.mjs` | gate ordering: non-shell tool stops before the policy read; no match reaches neither terminal nor network; no confirm sends nothing |
| 11 each | `status.test.mjs`, `instance.test.mjs`, `cli-refresh.test.mjs` | statusline outcomes and cache fallback; resolution precedence and reachability classification; silent refresh and rotation |
| 9 | `test/hooks/hosts.test.mjs` | host registry, per-host registration shapes |
| 8 | `test/hooks/idempotent-and-nondestructive.test.mjs` | the "not one byte written on conflict" guarantee |
| 7 each | `hooks/prod-policy-cli.test.mjs`, `hooks/hooks-cli.test.mjs`, `hooks/claude-code-host.test.mjs`, `cli-handoff-poll.test.mjs` | command-level behaviour; the statusLine surface; handoff polling |
| 5 each | `narrate.test.mjs`, `instance-mismatch.test.mjs` | |
| 3 each | `install/us1-login-gate.test.mjs`, `install/claude-code-plugin.test.mjs` | |
| 1-3 | 13 remaining `install/*` and the two structural guards | |

### Two structural guard tests that must survive the port in some form

- **`test/no-monorepo-coupling.test.mjs`** — fails CI if any `bin`/`src`/`test` file
  references `libs/`, `apps/`, or `../../../`. Guards spec 050's extraction invariant.
- **`test/no-hardcoded-address.test.mjs`** — fails CI if any file except `src/instance.mjs`
  names a `landfalls.ai` hostname or a port-bearing loopback URL, after stripping comments.
  Its header records that review failed to catch this class of bug four separate times and
  that a failing build is the only thing that does.

Neither is a behaviour test; both are lint rules expressed as tests, and both are cheap to
re-express in Go (a `go test` walking the AST, or a `golangci-lint` custom rule).

---

## 9. Distribution

**`package.json`** (verified): `name: landfall-cli`, `version: 0.5.0`, `type: module`,
`main: src/index.mjs`, `bin: {landfall: ./bin/landfall.mjs}`, `engines: {node: ">=22"}`,
`license: MIT`, one script (`test`).

**Dependencies: the claim of exactly one runtime dependency is accurate.**
`dependencies: {"socket.io-client": "^4.7.5"}`, and there are **no** `devDependencies`.
The lockfile resolves `socket.io-client@4.8.3` plus 7 transitives:
`@socket.io/component-emitter`, `debug`, `engine.io-client`, `engine.io-parser`, `ms`,
`socket.io-parser`, `ws`, `xmlhttprequest-ssl`. So it is one direct dependency and 8
packages in `node_modules` total.

**Claude Code plugin manifest** (present in this checkout):

- `.claude-plugin/plugin.json` — `landfall-edge-bridge` v0.2.0, declaring
  `mcpServers.landfall = {command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/landfall.mjs', 'serve']}`.
  **Note the version skew: the plugin says 0.2.0, the package says 0.5.0.** It also ships
  `agents/investigation-dashboard.md` (136 lines).
- `.claude-plugin/marketplace.json` — marketplace `landfall` with one plugin sourced at `./`,
  deliberately sharing the marketplace name used inside the monorepo so
  `plugin@landfall` resolves the same either way.

**Workflows** (`.github/workflows/`, two files, no `.goreleaser.yml` and no release-build
workflow of any kind, because there is no compile step today):

- `test.yml` (17 lines) — `push: [main]` and `pull_request`; ubuntu-latest, Node 22,
  `npm install && npm test`. No lint, no matrix, no coverage.
- `bump-homebrew-tap.yml` (32 lines) — on `push: tags: v*.*.*`, guarded by
  `github.repository == 'landfalls-ai/landfall-cli'`, runs
  `mislav/bump-homebrew-formula-action@v4` against `landfalls-ai/homebrew-landfall`,
  formula name `landfall`, using secret `HOMEBREW_TAP_TOKEN` (a fine-grained PAT scoped
  Contents:RW to the tap only).

**Homebrew formula shape, inferable from `RELEASING.md`:** the formula's `url` points at
this repo's **auto-generated source tarball** for the tag
(`archive/refs/tags/<tag>.tar.gz`) and `sha256` is that tarball's checksum, computed by
the action. `RELEASING.md` states plainly that "no separate build artifact is needed
- there's no compile step". So today the formula is a source install that presumably
depends on `node` and links `bin/landfall.mjs`.

**This is the single biggest distribution change the Go rewrite forces.** A Go binary
cannot be a source-tarball formula. The tap would move to per-platform bottles or
prebuilt release assets, and `bump-homebrew-formula-action` (which computes one tarball
checksum) is no longer the right tool. Also note the secondary install path the README
documents, `npm install -g "github:landfalls-ai/landfall-cli#<tag>"`, which disappears
entirely, and the Claude Code plugin manifest, whose `command: 'node'` +
`${CLAUDE_PLUGIN_ROOT}/bin/landfall.mjs` invocation has no Go equivalent unless the plugin
ships a platform-specific binary or falls back to a `landfall` already on PATH.

---

# Go / Cobra / Viper port plan

## A. Proposed Cobra command tree

```
landfall                                    # PersistentPreRun: resolve instance, set up logging to stderr
├── (no args, or a bare https:// URL)  →  alias to `serve`     [see note 1]
├── login        --url <address>  --save
├── logout
├── instance
│   ├── (no sub)  show
│   ├── set <address>
│   └── reset
├── serve        --link <url>                                   [default command]
├── join         [url]  --link <url>
├── note         <text...>  --link <url>
├── leave        --link <url>
├── status                                                      [always exit 0]
├── install      --yes --only <ids> --dry-run
├── uninstall    --yes --only <ids>
├── connect
│   └── aws      --terraform --name --region --org
│                --management --member <acct,…> --member-role-name
├── remediation
│   └── approve  <remediationId> --incident --org --version --override
└── hooks
    ├── install    --only <ids> --dry-run --uninstall
    ├── uninstall  --only <ids>
    ├── policy     --init
    ├── stop                --host <id>    [hidden]
    ├── file-changed        --host <id>    [hidden]
    ├── user-prompt-submit  --host <id>    [hidden]
    └── pre-tool-use        --host <id>    [hidden]
```

**Note 1 (a real Cobra fight).** Cobra has no first-class "default subcommand", and the
current grammar has two behaviours Cobra resists: a bare `landfall` runs `serve`, and a
bare `https://…` positional is a link for `serve`. The clean approach is
`cobra.Command{Args: cobra.ArbitraryArgs}` on the root with a `RunE` that (a) rewrites
`os.Args` before `Execute()` when `args[0]` is empty or matches `^https?://`, or (b) uses
`root.SetArgs(append([]string{"serve"}, os.Args[1:]...))` when no known subcommand name is
present. Do (b): it keeps Cobra's own help/completion intact. The four `hooks <event>`
commands should be `Hidden: true` so `landfall hooks --help` shows only the three human
subcommands, matching today's usage string.

**Exit codes** must not go through Cobra's default error path, which prints usage and
returns 1. Define a small `type exitError struct{ code int; msg string }`, have `main()`
switch on it, and keep the three-way convention: 0, 1 (fatal), 2 (usage / unreachable
instance / missing config). Suppress `SilenceUsage`/`SilenceErrors` on every command and
print errors yourself to stderr with the `[landfall] ` prefix.

**The stdout/stderr split has to be enforced structurally**, not by convention, because
`serve` and the hook events break if a stray log line lands on stdout. Give every command
a `*ui` struct with `Out io.Writer` and `Err io.Writer`, wire `serve` and the exit-2 hook
events with `Out = io.Discard`, and never call `fmt.Println` directly.

## B. What Viper owns, and what it must not

**Viper owns** the persisted instance nomination and the prod policy, both of which are
plain declarative config:

| Viper key | Env binding | File | Today's source |
|---|---|---|---|
| `instance.web` | `LANDFALL_WEB_URL` | `$XDG_CONFIG_HOME/landfall/config.json` | `instance.mjs` |
| `instance.api` | `LANDFALL_BASE_URL` | same | `instance.mjs` |
| `instance.docs` | (none) | same | `instance.mjs` |
| `instance.name` | (none) | same | `instance.mjs` |
| (nomination) | `LANDFALL_URL` | same, plus `--url` | `instance.mjs` |
| `agentLabel` | `LANDFALL_AGENT_LABEL` | not persisted today | `bin/landfall.mjs` |
| `slug` / `incident` / `token` | `LANDFALL_SLUG` / `LANDFALL_INCIDENT` / `LANDFALL_TOKEN` | not persisted, env only | `bin/landfall.mjs` |
| `link` | `LANDFALL_LINK` | not persisted | `bin/landfall.mjs` |

**Viper's default precedence is wrong for this CLI and must be overridden.** Viper's order
is flag > env > config > default. The current CLI's order for the *instance* is:
per-endpoint env (`LANDFALL_WEB_URL`/`LANDFALL_BASE_URL`) **above everything**, then a
nomination from `--url` or `LANDFALL_URL` or the config file, then the hosted default.
So `LANDFALL_BASE_URL` outranks `--url`, which Viper will never do on its own. Do **not**
try to bend Viper into this. Instead: let Viper own file reading and env binding as a data
source, and keep a hand-written `ResolveInstance()` that reads from Viper and applies the
documented precedence explicitly, exactly as `instance.mjs` does today. `instance.mjs`'s
precedence is deliberate (it exists so monorepo developers' existing exports keep working
byte for byte) and it is guarded by 11 tests.

**Viper must NOT own:**

- `credentials.json`. It is a secret with a strict 0600 mode requirement, is rewritten on
  every silent refresh, and is deliberately kept separate from `config.json` so that
  signing out does not discard a self-hoster's instance choice
  (`instance.mjs:143-144`). Write it with `os.OpenFile(..., 0o600)` and an explicit
  `os.Chmod` after, mirroring today's belt-and-braces.
- Anything in the runtime state directory: sockets, `pending-digest.json`,
  `status-cache.json`. These are per-process, per-workspace ephemera with their own
  0700/0600 discipline.
- `prod-policy.json` **schema validation**. Viper can read the file, but the validation in
  `policy.mjs` (closed category list, entity-hint regex, per-rule skip-and-report) is
  behaviour with 17 tests behind it, not config plumbing. Keep it hand-written and keep
  the "one bad rule does not disarm the others" semantics.
- The doorbell file. It is a marker, not config.

Also note Viper's default is a single config file. The CLI has three separate files with
three different lifecycles (`config.json`, `credentials.json`, `prod-policy.json`); use
one Viper instance for the first and plain `encoding/json` for the other two.

## C. Library choices for the hard parts

### C.1 MCP server over stdio

**Recommendation: hand-roll it, and do not take an SDK dependency.**

Reasons drawn from the source rather than from a preference:

- The implemented surface is **five methods** (`initialize`, `initialized` notification,
  `ping`, `tools/list`, `tools/call`) in a 79-line file with a pure message handler. There
  is no resources support, no prompts, no sampling, no notifications outbound, no
  progress, no cancellation.
- The framing is **newline-delimited JSON**, which is `bufio.Scanner` plus
  `encoding/json`. An SDK that assumes `Content-Length` framing would be a behaviour
  change against every already-installed harness registration.
- The protocol version is a pinned literal `2024-11-05`. An SDK would negotiate whatever
  version it was built for, silently changing what installed clients see.
- The error semantics are specific and tested: an unknown tool is a JSON-RPC `-32602`
  error, but a **throwing handler is a successful result with `isError: true`**. SDKs
  differ on this and it is asserted in `test/edge-bridge.test.mjs`.
- The `instructions` field on `initialize` is load-bearing and pinned by two tests.

If an SDK is wanted anyway, `github.com/modelcontextprotocol/go-sdk` is the official Go
SDK (it reached a stable v1 in 2025) and `mark3labs/mcp-go` is the widely used community
one. Either is a reasonable choice for a *new* server; neither is worth the behaviour risk
for a 1:1 port of a 79-line, five-method, five-tests-deep surface. Budget: roughly 150
lines of Go plus a table-driven test, versus an SDK dependency whose framing and version
negotiation you would then have to pin down anyway.

### C.2 Unix domain socket IPC

**Confirmed: stdlib `net` is sufficient, with two platform caveats.**

`net.Listen("unix", path)` / `net.Dial("unix", path)` covers the Linux and macOS paths
directly, including the one-request-one-response-per-connection pattern
(`bufio.Reader.ReadBytes('\n')` then write and `Close()`), and `net.Conn.SetDeadline`
covers both the 250 ms client timeout and the 1000 ms server-side one. `queryHookSockets`'s
fan-out becomes a `sync.WaitGroup` over `os.ReadDir` results.

Caveats:

1. **Windows named pipes are not `net.Listen("unix", …)`.** Node's `net` module transparently
   accepts `\\.\pipe\name` through the same API; Go does not. You need
   `github.com/Microsoft/go-winio` (`winio.ListenPipe` / `winio.DialPipe`) behind a build
   tag, or you drop Windows support for the hook socket. Note that modern Windows 10+ does
   support `AF_UNIX`, so a third option is to use unix sockets everywhere and change the
   Windows path, but that changes the socket location for any existing Windows install.
   Given the doorbell/`FileChanged` path is Claude-Code-only and the whole hook feature is
   developer-machine-oriented, confirm whether Windows is actually in scope before paying
   for `go-winio`.
2. **`server.unref()` has no Go equivalent and does not need one.** In Node the listener
   would otherwise hold the event loop open; in Go you control the process lifetime
   directly. Drop the concept.

The 0700-directory-is-the-access-control note carries over unchanged: `os.MkdirAll(dir, 0o700)`
then an explicit `os.Chmod(dir, 0o700)` for a pre-existing directory, exactly as
`socket.mjs:251-252` does, because `MkdirAll`'s mode only applies to directories it creates
(the same Node caveat, for the same reason). Go does expose `SO_PEERCRED` via
`syscall.GetsockoptUcred` on Linux and `LOCAL_PEERCRED` on macOS, so the port *could*
strengthen the boundary Node could not. That is an improvement, not a port, and should be
a separate decision.

### C.3 Credential storage

**Recommendation: port the flat 0600 file as-is for phase 1. Treat a keyring as a
follow-up, not part of the rewrite.**

What exists today is `~/.config/landfall/credentials.json` at 0600 with a documented shape,
and `logout` revokes server-side before deleting. A Go keyring library
(`github.com/zalando/go-keyring` is the common choice, wrapping Keychain / libsecret /
Windows Credential Manager) would be a genuine security improvement, but:

- It changes the migration story: every existing install has a file, and the Go binary
  would need to read the file, move it into the keyring, and delete it, with a fallback
  for headless Linux where no secret service is running. That fallback is a 0600 file, so
  you end up maintaining both paths.
- `go-keyring` shells out to `secret-tool`/`dbus` on Linux and can block or fail in exactly
  the environments (CI, containers, SSH sessions) where a CLI is often used.
- Nothing in the current test suite would catch a keyring regression, so the parity bar is
  weaker precisely where the risk is higher.

Port the file. Keep the two non-obvious behaviours: `expires_at` is a millisecond epoch
number, and the `instance` field being **absent reads as a mismatch**, never as a match
(`auth.mjs:331-344`, guarded by `test/instance-mismatch.test.mjs`).

For the browser open, `github.com/pkg/browser` is the standard answer and matches
`openBrowser`'s three-platform behaviour, including the "swallow the error and let the
user click the printed URL" semantics.

### C.4 Realtime client: the biggest risk in the whole port

**`client.mjs` shows no degradation to plain HTTP polling for the push path, and the
server is a real Socket.IO v4 gateway. This needs an explicit design decision before any
code is written.**

The facts, established above:

- `live.mjs` connects with `transports: ['websocket']` and handshake `auth: {token, slug}`,
  which is Socket.IO's own handshake mechanism, not a plain WebSocket subprotocol.
- The server is `@WebSocketGateway({namespace: '/realtime'})` on NestJS/`socket.io` v4 with
  a **Redis adapter**, so the wire format is Engine.IO v4 packet framing wrapped around
  Socket.IO v5 packet framing, with a namespace CONNECT handshake, and it is not
  negotiable from the client side.
- HTTP reads do keep working without the socket, but **nothing polls in the background.**
  `enqueueEvent` is called from exactly one place. Without a working socket the doorbell
  never rings, the `file-changed`/`user-prompt-submit` pair never has anything to stage or
  deliver, `stop`'s event-based refusal never fires, and `flushPending`'s trigger never
  fires. Roughly a third of the hook suite's reason to exist depends on this connection.

Three options, in order of preference:

1. **Use a Go Socket.IO v4 client.** The realistic candidates are
   `github.com/googollee/go-socket.io` (primarily a *server*; its client support has
   historically lagged and v4 support is the sticking point) and
   `github.com/zishang520/socket.io-client-go` (a newer, more actively maintained v4-targeting
   client). Neither has the maturity of `socket.io-client` itself. **Spike this first,
   against the real dev gateway, before committing to the phase plan.** Validate
   specifically: the `auth` payload reaching the server's handshake, the `/realtime`
   namespace CONNECT, receiving a server-emitted `incident.event`, and reconnect behaviour.
2. **Implement the subset by hand over `gorilla/websocket` or `nhooyr.io/websocket`.** The
   subset the CLI needs is genuinely narrow: Engine.IO handshake (`40` namespace connect
   with an auth payload, `2`/`3` ping/pong, `42` event frames), one outbound emit, one
   inbound event. That is a few hundred lines and fully testable against a real server.
   Riskier than it looks (the Engine.IO ping/pong and reconnect state machine is where
   hand-rolled clients break), but the surface is small and entirely under your control,
   which the library option is not.
3. **Ask the server for a plain path.** The gateway already implements `resync`
   (`{incidentId, sinceSeq}`), which the CLI never uses, and `getContextDelta` already
   provides a cursor-based HTTP read. A polling fallback in the Go client, at, say, a 5 s
   interval when no socket is available, would make the push path degrade to "slightly
   late" instead of "dead". This is a genuine improvement over today's behaviour and is
   worth doing regardless of which of 1 or 2 is chosen, because today's silent total loss
   of the push path when the socket is down is arguably a latent bug.

**Flagging this clearly: option 1 failing its spike is the single scenario most likely to
blow up the schedule.** Sequence the spike before phase 1 is scoped, not inside phase 4.

### C.5 Everything else maps cleanly

| Node | Go |
|---|---|
| `fetch` + injectable `fetchImpl` | `net/http` with an injectable `*http.Client` or a `Doer` interface |
| `AbortController` 5 s timeout | `context.WithTimeout` |
| `crypto.randomBytes(32)` + base64url | `crypto/rand` + `base64.RawURLEncoding` |
| `createHash('sha256')` | `crypto/sha256` |
| `spawn(cmd, argv, {shell:false})` | `exec.Command` (already argv-array, never a shell) |
| `execFile('which'/'where')` | `exec.LookPath` (drops a subprocess; strictly better) |
| `readline` per-item prompt | `bufio.Scanner` over stdin |
| `/dev/tty` raw-mode single keystroke | `os.OpenFile("/dev/tty", os.O_RDWR, 0)` + `golang.org/x/term.MakeRaw` |
| `setInterval` heartbeat | `time.Ticker` in a goroutine with a `context.Context` |
| `process.on('SIGINT'/'SIGTERM')` | `signal.NotifyContext` |
| Promise-based coalescing (`attentionInFlight`) | `golang.org/x/sync/singleflight`, **but see D.1** |
| `JSON.stringify(a) === JSON.stringify(b)` deep-equal | see D.2 |

## D. Genuine parity risks

### D.1 The attention/divergence coalescing invariant

`singleflight.Group.Do` gives you coalescing but **not** the two properties `tools.mjs`
actually depends on: (a) only the current in-flight read may write the snapshot, keyed on
promise identity, so an abandoned slow read discards its own answer when it lands; and
(b) `settleAttention` can *abandon* the in-flight read on a 150 ms budget while leaving it
free to complete harmlessly. `singleflight` has `DoChan` plus `Forget`, which gets you
close, but the "a superseded read must not re-dirty the snapshot its successor owns" rule
(`tools.mjs:236`, tested at `test/attention.test.mjs:630`) needs an explicit generation
counter. Design this deliberately: a `generation uint64` incremented on every start, with
every write guarded on `gen == current`. Do not assume the Go concurrency primitive is a
drop-in for the promise-identity check; it is not.

### D.2 Deep equality on arbitrary third-party JSON

Both merge cores compare with `JSON.stringify(a) === JSON.stringify(b)`, which is
**key-order sensitive** in JavaScript because `JSON.stringify` preserves insertion order.
Go's `encoding/json` marshals `map[string]any` with **sorted keys**, so a Go
`json.Marshal`-based comparison is *not* equivalent: two configs that Node calls
`conflict` (same keys, different order) Go would call `present`, and vice versa for entries
Node wrote in a specific order. This directly affects the four-state
`present|outdated|conflict|absent` classification that the entire "never clobber a user's
config" guarantee rests on, and `test/hooks/idempotent-and-nondestructive.test.mjs` (8
tests) pins it.

Decide explicitly. `reflect.DeepEqual` on `map[string]any` is order-insensitive and is
almost certainly the *better* semantic (a user reordering keys in their settings file
should not turn our entry into a permanent conflict), but it is a **behaviour change** from
today, and one that changes which existing installs get upgraded in place versus reported
as conflicts. Write it down in the plan rather than discovering it in review.

### D.3 Preserving unknown fields and formatting in third-party config files

This is the deepest Node-vs-Go mismatch in the whole port. `~/.claude/settings.json`,
`~/.cursor/hooks.json`, `~/.cursor/mcp.json` and friends are **files other people own**,
containing arbitrary keys the CLI has never heard of. Today `readJsonOrEmpty` parses to a
plain object, the merge functions spread-copy it, and `writeJsonPretty` re-serialises with
2-space indent and a trailing newline. Unknown keys survive because JavaScript objects are
untyped bags.

In Go the equivalent is `map[string]any` throughout, never typed structs, or every unknown
key is silently dropped on the first write. That is a config-destroying bug in a program
people install with elevated trust. Consequences:

- All merge code operates on `map[string]any` and `[]any` with explicit type switches.
  This is verbose but non-negotiable.
- `json.MarshalIndent(v, "", "  ")` plus an appended `\n` matches
  `JSON.stringify(data, null, 2) + '\n'` for output shape, but **key order will change**
  (Go sorts, Node preserves). A user diffing their settings file after `landfall hooks
  install` will see the whole file reordered. That is not a correctness bug but it is a
  trust-eroding one, and it may be worth using a key-order-preserving JSON library
  (or `json.RawMessage` surgery on the specific key path) rather than a full
  unmarshal/remarshal round trip.
- `applyHookUninstall`'s "prune an emptied list and its now-empty parent" logic
  (`merge.mjs:171-176`) exists precisely so a round trip leaves the file as it was found.
  Key reordering would break that promise even though the pruning logic ports fine.

### D.4 Node-specific behaviours with no direct equivalent

- **`process.exitCode` versus `process.exit`.** The comment at `bin/landfall.mjs:432-437`
  describes a real, reliably-reproduced stdout truncation race. Go's `os.Exit` has the same
  hazard with buffered writers. The Go idiom (return an error from `RunE`, let `main`
  flush and then exit) solves it, but only if every writer is explicitly flushed before
  `os.Exit`. Write one `func exit(code int)` that flushes and use nothing else.
- **`readline`'s EOF hang.** `prompt.mjs:6-12` documents that
  `readline/promises.question()` hangs forever on a piped stdin at EOF. Go has no such
  hazard; `bufio.Scanner` returns `false`. The workaround (async iterator) can be dropped,
  but the *behaviour* it produces (a `done` iteration is treated as an empty answer, which
  means "yes" since only a leading `n` declines) must be preserved.
- **`.gitignore` with flag `wx`.** `fs.writeFile(path, '*\n', {flag:'wx'})` is
  create-only-if-absent. Go: `os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)`.
  Direct equivalent, just spell it out.
- **`realpathSync` in `workspaceKey`.** Go's `filepath.EvalSymlinks` is the equivalent and
  errors the same way (the Node code hashes the raw input on failure; match that).
  **The workspace key must hash to the same 16 hex chars as today**, or a Go `landfall hooks
  stop` cannot find a Node `landfall serve`'s socket. During any mixed-version window this
  matters. `sha256(realpath).hex[:16]` is trivially reproducible; just do not "improve" it.
- **npm install-time behaviour.** There is none to port. The package has no install
  scripts, no postinstall, no build step. This is one thing the Go rewrite makes strictly
  simpler.
- **`${CLAUDE_PLUGIN_ROOT}` in the plugin manifest.** `.claude-plugin/plugin.json` invokes
  `node <root>/bin/landfall.mjs serve`. There is no Go equivalent of "the plugin directory
  contains a runnable script"; a Go plugin would have to either ship platform binaries in
  the plugin directory or change the manifest to `{command: 'landfall', args: ['serve']}`
  and depend on PATH. The latter is simpler and matches what every non-Claude-Code harness
  already does, but it makes the plugin no longer self-contained. This is a product
  decision, not a technical one, and it should be made explicitly.

### D.5 Prose parity

249 `assert.match` calls means a large share of the suite pins exact user-facing wording:
`describeFailure`'s three-part failure messages, `describeStopBlockers`'s refusal text,
`BLOCKER_HEAD`/`BLOCKER_FOOT`, the digest head/tail/foot lines, the remediation refusal
messages, `EDGE_AGENT_INSTRUCTIONS` itself. If the Go port is to use the existing suite as
its parity bar (see phase plan), these strings must be copied verbatim, not paraphrased.
Consider extracting them into one `messages.go` so drift is visible in a single diff.

## E. What NOT to port 1:1

Concrete, with the file cited:

1. **`src/index.mjs` (12 lines) — delete outright.** It is a barrel re-exporting six
   modules as a library surface. Nothing in `bin/`, nothing in `src/`, and no test imports
   it. It is `package.json`'s `main`, which matters only for `import 'landfall-cli'`, which
   neither the Homebrew nor the `npm -g` install path does. A Go binary has no equivalent
   concept.

2. **`EdgeBridgeClient.getUpdates()` (`client.mjs:172-175`) — drop.** `GET /events?sinceSeq=`
   is the feature-021 delta read, superseded by `getContextDelta` (`/edge/context/frame`
   and `/edge/context/delta`, feature 116). The `get_updates` **tool** uses
   `getContextDelta`, not this. The only remaining caller is
   `test/edge-bridge.test.mjs:703` ("client.getUpdates hits the sinceSeq delta endpoint"),
   which is testing a method nothing in production calls. Confirm against the server that
   the route can go, then drop both method and test.

3. **`EdgeBridgeClient.getBrief()` / the `read_timeline` tool — evaluate for removal.**
   `getBrief()` is `GET /events`, the whole raw timeline, returned to the model as
   `JSON.stringify(events)`. `get_brief` (the tool) now uses `getContextFrame`, and the
   comment at `tools.mjs:554-558` says the frame replaced "a bare event-type histogram".
   `read_timeline` is the last user of the raw dump, and dumping an entire incident
   timeline as raw JSON into a model's context is exactly what `renderDelta`'s
   classify-and-count design exists to avoid. Worth asking whether it earns its place.

4. **The four thin JSON-merge harness adapters — collapse to one table.**
   `install/harnesses/cursor.mjs` (66), `windsurf.mjs` (72), `claude-desktop.mjs` (73), and
   `vscode.mjs`'s fallback branch are the same 40 lines four times over, differing only in
   `id`, `displayName`, `configPath()`, `KEY_PATH`, `ENTRY`, and `detect()`. In Go this is
   one `type jsonHarness struct` and four literals. Claude Code and Codex genuinely differ
   (CLI-delegating writes, plugin install, TOML) and stay bespoke.

5. **`src/mcp.mjs`'s `serverInfo` version literal `'0.2.0'`
   (`bin/landfall.mjs:487`) — do not port the constant.** It is already three minor
   versions stale against `package.json`'s `0.5.0`. Wire the real build version through
   (Go makes this easy with `-ldflags -X`), and do the same for
   `.claude-plugin/plugin.json`'s `"version": "0.2.0"`, which has the same drift.

6. **`getPath`/`setPath`/`deletePath`'s dot-splitting (`json-merge.mjs:53-87`) — reconsider,
   do not transliterate.** They split on `.` unconditionally, so a config key containing a
   literal dot is unreachable and, worse, `setPath` would silently create a nested object
   where a flat key was meant. No current key path has a dot in a segment, so this is
   latent rather than live, but a Go port that takes `[]string` segments instead of a
   dotted string removes the hazard for free and reads better at every call site.

7. **`supersededHookCommands()` (`spec.mjs:109-114`) — port the mechanism, audit the data.**
   It enumerates exactly one past form: Cursor's bare `landfall hooks stop` from v0.2.0.
   The mechanism is essential (it is what makes changing a registered command survivable).
   The specific entry is now several releases old; check whether v0.2.0 installs are still
   plausibly in the field before carrying it forward, and if the Go binary changes the
   registered command string at all, that new-versus-old pair becomes the entry that
   matters.

8. **Windows named-pipe support in `socket.mjs` — confirm before paying for it.**
   `socketLocation` has a full `win32` branch, and `stage.mjs` has a `LOCALAPPDATA` branch.
   In Go, Windows pipes cost a `go-winio` dependency and a build-tagged implementation.
   Meanwhile the doorbell/`FileChanged` half of the feature is Claude-Code-only, no CI job
   runs on Windows (`test.yml` is `ubuntu-latest` only), and no test exercises the win32
   branch. Decide whether Windows is a supported platform for the hook subsystem before
   implementing it; if it is, it needs a CI runner too.

9. **`describeFailure`'s `NOT_LANDFALL` case (`instance.mjs:314-318`) — dead branch.**
   `probe()` can return `OK | UNRESOLVED | REFUSED | LOCAL_DEAD | TIMEOUT` and **never**
   returns `NOT_LANDFALL`; the comment at `instance.mjs:261-265` explains that
   distinguishing Landfall from any other HTTP server is deliberately left to the real
   request. So the constant and its message are unreachable. Either implement the check or
   drop both.

## F. Suggested phase breakdown

Each phase is a separately reviewable PR against a new `landfall-cli-go` layout (or a `go/`
subtree in the same repo during the transition). **Phase 0 is a spike and gates the rest.**

| Phase | Scope | Size | Risk | Gate |
|---|---|---|---|---|
| **0. Socket.IO spike** | Prove a Go client can complete the `/realtime` handshake with `auth:{token,slug}`, join the namespace, `emit('incident.subscribe')`, and receive an `incident.event` from the real dev gateway. Try `zishang520/socket.io-client-go` first, then a hand-rolled Engine.IO/Socket.IO subset. Time-box it. | ~300 lines, throwaway | **High** | A working connection against dev, or a written decision to hand-roll |
| **1. Scaffold, config, instance, auth** | Cobra root + exit-code convention + the ui/stdout-stderr split; `ResolveInstance` with its explicit precedence; `probe`/`describeFailure`; `parseAddress`; `login`/`logout`/`instance`; the credentials file with silent refresh; both structural guard tests re-expressed in Go. | ~1,200 lines + tests | Low-medium | The 11 `instance.test.mjs`, 11 `cli-refresh.test.mjs`, 7 `cli-handoff-poll.test.mjs` and 5 `instance-mismatch.test.mjs` cases pass as Go tests |
| **2. HTTP client, MCP server, tools, `serve` (no realtime)** | `EdgeBridgeClient` over `net/http`; the JSON-RPC stdio loop; all 15 tools; `narrate`, `context-render`, `attention` (all pure, easy); `createBridgeSession` **including the generation-counter coalescing** from D.1; `join`/`note`/`leave`. Realtime stubbed behind an interface. | ~2,000 lines + tests | **Medium-high** (the session concurrency) | The 39 `edge-bridge` and 61 `attention` cases pass |
| **3. Realtime** | Drop in whatever phase 0 concluded, behind the phase-2 interface. Consider adding the polling fallback from C.4 option 3. | ~200-600 lines | Medium (de-risked by phase 0) | An event pushed by the server reaches a tool result, end to end, against dev |
| **4. Hook socket + `status`** | `net`-based server and client, the three verbs, `workspaceKey` producing byte-identical hashes, fan-out query, stage, doorbell, `status` with its two honest outcomes. | ~900 lines + tests | Medium | Cross-language check: a Go `landfall hooks stop` finds a **Node** `landfall serve`'s socket and vice versa |
| **5. Hook handlers** | `stop`, `file-changed`, `user-prompt-submit`, `pre-tool-use`; both output protocols; `/dev/tty` confirm; the prod policy with its full validation; `declare`. | ~1,100 lines + tests | Medium | The 35 + 26 + 20 + 17 + 12 cases across the five hook test files pass, prose included |
| **6. Install/uninstall + hooks install/uninstall** | Both merge cores on `map[string]any` (with D.2 and D.3 decided in writing first), the six harness adapters collapsed per E.4, the three hook hosts, the report format, the prompt. | ~1,400 lines + tests | **Medium-high** (this is the code that edits other people's files) | All 13 `install/*` plus `idempotent-and-nondestructive` pass; manual before/after diff of a real `~/.claude/settings.json` |
| **7. `connect aws` + `remediation approve`** | Both are self-contained, dependency-light, and touch nothing else. Deliberately last because they are the least entangled. | ~700 lines + tests | Low | The 18 `connect` and 16 `remediation` cases pass |
| **8. Distribution** | Goreleaser config, per-platform release assets, a rewritten Homebrew formula (bottle or prebuilt binary rather than a source tarball), retirement or replacement of `bump-homebrew-tap.yml`, a decision on the Claude Code plugin manifest (E / D.4), a CI matrix covering at least linux+darwin, and a documented cutover for the `npm install -g github:…` path that disappears. | ~300 lines of config | **Medium-high** (it is the user-visible half, and the current automation does not transfer) | `brew install landfall` from the tap yields a working Go binary on a clean machine |

**Sequencing notes.** Phases 1, 2 and 7 are independent of the hook subsystem and could run
in parallel with 4-6 if more than one person is on this. Phase 4's cross-language socket
check is worth keeping green for the whole transition, because it is what lets you ship
the Go binary to some users while others are still on Node. Phase 8 should be started
early as a spike even though it lands last: discovering that the tap automation needs
replacing is much cheaper in week one than in week eight.

**On reusing the Node tests as the parity bar.** The 358 tests are the best asset this port
has, and most of them are pure-function tests that translate mechanically. The ones that
will not translate are the ones that spawn the real binary (`help.test.mjs`,
`hooks-cli.test.mjs`, `prod-policy-cli.test.mjs`, `install-cli.test.mjs`) and those are
actually the *most* valuable ones to keep, because they can be pointed at either binary.
Consider keeping a small Node-based end-to-end harness that runs against
`$LANDFALL_BIN`, so the same subprocess-contract tests run against both implementations
throughout the transition.
