# Research: Claude Code mods for the investigator terminal

**Feature**: `20261006-claude-code-mods` | **Date**: 2026-10-06 | **Status**: spike

The question (operator, 2026-10-06): Anthropic released Claude Code **mods**. Do they fit Landfall,
can they replace our hooks, and above all can they make an investigation feel more seamless for the
person working in their own Claude Code session?

Every claim about Claude Code below was read from Anthropic's own pages and from the TypeScript
declarations Claude Code 2.1.291 writes beside a loaded mod, not from memory:

- https://code.claude.com/docs/en/plugins/mods/overview
- https://code.claude.com/docs/en/plugins/mods/reference (events, API, render sites, limits; "as of v2.1.289")
- https://code.claude.com/docs/en/plugins/mods/api, `/events`, `/interface`, `/create`, `/test`, `/admin`
- https://code.claude.com/docs/en/channels and `/channels-reference`
- `plugins/claude-code/.claude-plugin/types/claude-code/index.d.ts` as written by 2.1.291 (not committed; regenerated on every load)

## R1. What a mod is

A mod is a Claude Code plugin whose `hooks/hooks.json` names a JavaScript or TypeScript module.
Claude Code calls that module's functions **inside its own process** on events: a tool call, a
submitted prompt, a turn ending, a part of the interface being drawn. A hook can observe, rewrite
or answer the event. Mods are generally available from Claude Code **v2.1.287** (terminal) and
v2.1.286 (Desktop app), on by default. Hooks run everywhere the plugin loads; drawing appears only
in the terminal and the Desktop app's Code tab (not the VS Code chat panel, `claude -p`, the Agent
SDK, or cloud sessions).

The capabilities that matter here, none of which a settings hook has:

| Capability | API | Why it matters for a war room |
|---|---|---|
| Draw while idle, without a turn | `$.ui.status`, `$.ui.toast`, the `AbovePrompt` band, panes | room news can reach the person the moment it happens |
| One long-lived child process | `$.process.spawn` (streams; killed with the module) | one stream from the room daemon instead of a process per event or per 5 s redraw |
| Commands with no model call | `$.command.register` + `command.run` | `/room` works mid-turn and costs nothing |
| Add context only Claude reads | `prompt.submit` returning `context` | the same delivery the UserPromptSubmit hook makes |
| Draft, never send | `$.prompt.fill`, `$.prompt.suggest` | a one-key catch-up that leaves the turn to the person |
| Run a process with stdin | `$.process.run(argv, { stdin })` | the mod can call the existing Go hooks unchanged |
| Set env for later children | `$.env.set` ("this process and everything it starts after") | the settings hooks can learn a mod is speaking for the room |

Limits: 10 s per hook (50 ms for `prompt.edit`), redraws throttled to 10/s (30 in the terminal),
toasts 4 s unless told otherwise. A mod is **not sandboxed**: it runs with the person's permissions.

## R2. Mods versus our settings hooks

Today (`landfall-cli` v0.8.15) `landfall hooks install` writes four settings hooks and a status
line into `~/.claude/settings.json`:

| Settings hook today | What it can do | Mod equivalent |
|---|---|---|
| `UserPromptSubmit` → `landfall hooks user-prompt-submit` | add room updates to the person's next message | `prompt.submit` adds `context`; the mod runs the same Go hook with `--from-mod` |
| `Stop` → `landfall hooks stop` | one `systemMessage` line when a turn ends | not needed: the band is on screen the whole time; `turn.complete` offers a dim suggestion |
| `FileChanged` on `.landfall/room_events` → `landfall hooks file-changed` | stage + a stderr nudge; Claude Code ignores its output | replaced by `landfall watch` (the daemon's own push) |
| `PreToolUse` (Bash) → `landfall hooks pre-tool-use` | the person's opt-in intent policy, confirmed on `/dev/tty` | **left as a settings hook** in the spike; a later mod version could hold the call with buttons |
| `statusLine` → `landfall status` (refresh 5 s) | one line; takes the person's only status-line slot | `$.ui.status` (one per plugin, beside the engine's own) |

**Decision**: for Claude Code ≥ 2.1.287 the mod replaces the Stop, FileChanged and
UserPromptSubmit hooks and the status line. It does **not** replace the Go hook code: the mod calls
`landfall hooks user-prompt-submit --from-mod`, so every delivery invariant the Go hook already
proves stays where it is (never consume without delivering, the stage, per-harness readers).

**Why the settings hooks stay installed**: Codex and Cursor have only settings hooks
(`internal/hooks/hosts/hosts.go`); Claude Code older than 2.1.287; and an organization that sets
`allowManagedModsOnly` stops user-installed mods while settings hooks keep running. So both are
installed, and the mod tells the settings hooks to stand down (R3).

## R3. One voice per session

If both the mod and the settings hooks delivered, the agent would hear an update twice and the two
would race for the same terminal reader's cursor. A mod could swallow `classic.UserPromptSubmit`
by not calling `next`, but that also silences every other settings hook the person has on that
event (the classic chain is all-or-nothing; types: "The chain is [managed settings hooks,
...hooks modules, the other settings hooks as core]").

**Decision**: at `session.start` the mod sets `LANDFALL_MOD=claude-code` with `$.env.set`. Claude
Code starts every later settings hook and status-line command with it, and the Landfall ones exit 0
with no output when they see it, unless invoked with `--from-mod` (`internal/cli/hookevents.go`
`modOwnsEvent`; `landfall status` stays blank). `pre-tool-use` never yields. Nothing else the person
has installed is touched.

## R4. Channels are not the default

Channels (`--channels`, research preview) let an MCP server push events into a running session.
They look like the answer and are not, for three reasons read from the channels page:

1. A channel event is something Claude reads and acts on, so it starts a turn the person did not
   ask for. That is exactly what `internal/hooks/stopnotice.go` stopped doing on 2026-09-28
   ("Landfall must never interrupt a human's interaction with their own agent").
2. Research preview: `--channels` accepts only plugins on Anthropic's allowlist or an org's
   `allowedChannelPlugins`; a custom one needs `--dangerously-load-development-channels`.
3. Blocked by default on claude.ai Team and Enterprise until an Owner enables them.

**Decision**: not used. A channel fits only an opt-in "unattended investigator" mode, or a room
request explicitly addressed to the agent. Recorded for later, not built.

## R5. The stream: `landfall watch`

A mod has no socket API (`$.fs`, `$.process`, `$.http` only), so it cannot speak to
`<runtimeDir>/daemon.sock` directly. **Decision**: a hidden `landfall watch [--host <id>]` command
holds the daemon's existing `subscribe` stream (research R10 of `20260922-local-room-daemon`) for
each room the workspace reads and writes one JSON line whenever what the person would see changes:
the daemon's `peek` for this workspace's terminal reader, plus the status line. It never moves a
cursor, so watching is never counted as telling. A 2 s tick picks up a newly joined room, a
restarted daemon, and the held count only the spool knows. It exits on SIGTERM, a closed stdout, or
when its parent is gone.

## R6. Distribution (not built in the spike)

A mod installs as a plugin from a marketplace (`claude plugin install <name>@<marketplace>`). The
public `landfalls-ai/landfall-cli` repository can serve as that marketplace (a
`.claude-plugin/marketplace.json` at its root naming `plugins/claude-code`). `landfall install`
would then install the plugin when `claude --version` is ≥ 2.1.287 and keep writing the settings
hooks for every host. The plugin name must not start with `claude-` (`claude plugin validate`
refuses names that look like Anthropic's own); it is `landfall`. Enterprise reviewers can read the
mod's whole surface from `claude plugin validate`, so it should stay small: it calls only
`landfall`, never `$.http` or `$.fs`.
