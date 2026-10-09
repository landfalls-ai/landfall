// T008 — `external/landfall-cli` is a git SUBMODULE, and an uninitialized
// submodule is a directory that EXISTS and is EMPTY.
//
// `git submodule status external/landfall-cli` prints a leading `-` in that
// state (quickstart.md §0, CLAUDE.md). It is the common state in a throwaway
// worktree or a fresh clone that skipped `git submodule update --init`, and it
// is dangerous here for one specific reason: every Minimum-tier coexistence
// assertion this feature makes is a statement ABOUT the CLI's shipped
// behaviour. A test that globs an empty directory and finds nothing to
// contradict it passes VACUOUSLY — it reports green while having checked
// nothing at all.
//
// So the precondition is enforced, not documented: `assertCliSubmoduleReady()`
// throws a named, actionable error naming the exact command to run.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

/** Repo root, derived from this file's location rather than from `cwd`. */
export const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');

/** The submodule's working-tree path. */
export const CLI_SUBMODULE_PATH = resolve(REPO_ROOT, 'external', 'landfall-cli');

/**
 * The pin every Minimum-tier claim in this feature is anchored to.
 * `contracts/minimum-tier-mcp.md` and `apps/edge/test/fixtures/
 * minimum-tier-tool-surface.json` enumerate the tool surface at this pin;
 * `research.md` R6 records the hook vocabulary (unaffected by the bump below —
 * only the MCP tool surface changed). A fixture diffed against a DIFFERENT
 * commit is not the regression check it claims to be, so the pin is asserted
 * alongside the presence check.
 *
 * Re-pinned 2026-09-20 (20260920-132909-agent-corroboration-toolerror-gate):
 * landfalls-ai/landfall-cli#15 (every read names the agent instance) and #16
 * (share_with_room gains an optional `sourceQueryFailed` self-report) both
 * landed on `main` since the 2026-09-13 re-pin. Neither adds, removes, or
 * renames a tool — #15 only appends a query param to read calls
 * (internal/client/client.go), #16 only adds one optional argument to
 * share_with_room's existing InputSchema (internal/tools/tools.go).
 * Confirmed against the live source: `git diff c040288..5a04cc9 --stat`
 * touches no tool-registration file besides tools.go's +7-line schema
 * addition. The counts are UNCHANGED: 17 base / 19 direct / 12 bridge / 20
 * distinct names.
 *
 * Re-pinned 2026-09-21 (20260921-daemon-us3-us5), five bumps on this branch
 * after v0.8.1, all confined to internal/cli, internal/daemon, internal/spool and
 * internal/tools/instructions.go (no tool added, removed or renamed; counts
 * unchanged at 17 / 19 / 12 / 20):
 *   v0.8.2 landfalls-ai/landfall-cli#23  a front end re-attaches after a daemon
 *                                        restart; a restored room nobody reads idles out
 *   v0.8.3 landfalls-ai/landfall-cli#24  daemon log lines carry timestamps and
 *                                        attach/restore/stop events
 *   v0.8.4 landfalls-ai/landfall-cli#25  restore backfills the ring from the server;
 *                                        new readers start at the frame position
 *   v0.8.5 landfalls-ai/landfall-cli#26  join guidance: share working-directory
 *                                        content when the person explicitly asks;
 *                                        the hold is the safeguard
 *   v0.8.6 landfalls-ai/landfall-cli#27  `landfall held` / `allow-cwd` messages say
 *                                        the daemon must be alive
 *   v0.8.7 landfalls-ai/landfall-cli#28  the hooks read the daemon directly, one
 *                                        call for the person's own reader
 *   v0.8.8 landfalls-ai/landfall-cli#29  edge.interrupt.delivered is plumbing
 *   v0.8.9 landfalls-ai/landfall-cli#30  the daemon probe tolerates start-up load
 *   v0.8.10 landfalls-ai/landfall-cli#31 a room carries its attention for the hooks (5276149)
 *
 * Re-pinned 2026-09-21 (20260921-daemon-us3-us5): landfalls-ai/landfall-cli#21
 * (v0.8.1) adds the working-directory hold (`landfall held`, `landfall
 * allow-cwd`), the daemon-rung doorbell and the `subscribe` stream. No tool
 * added, removed or renamed (share_with_room's schema unchanged; only the
 * handler's result text differs), so the counts stay 17 / 19 / 12 / 20.
 *
 * Re-pinned 2026-09-21 (20260922-local-room-daemon): landfalls-ai/landfall-cli#20
 * (v0.8.0) adds the per-user room daemon (`landfall daemon`, `landfall rooms`)
 * and makes serve a front end of it. No tool added, removed or renamed
 * (internal/tools/tools.go untouched), so the counts stay 17 / 19 / 12 / 20
 * and only the pin moves.
 *
 * Re-pinned 2026-09-21 (20260921-cli-pin-v0.7.9): landfalls-ai/landfall-cli#19
 * (v0.7.9) joins in the person's own session (no fork), adds a person-facing
 * queue behind the status count, an OS notification for addressed chat, and an
 * OPTIONAL `kind` argument on share_with_room. `git diff cd15b06..c2ba637
 * --stat` touches tools.go only for that one optional property and the
 * instructions text — no tool added, removed or renamed — so the counts stay
 * 17 / 19 / 12 / 20 and only the pin moves.
 *
 * Re-pinned 2026-09-21 (20260921-cli-pin-v0.7.8): landfalls-ai/landfall-cli#18
 * (v0.7.8) makes the Claude Code status line refresh while idle
 * (`refreshInterval: 5`) and count only non-plumbing events. `git diff
 * c4bae81..cd15b06 --stat` touches internal/hooks only — no tool-registration
 * file — so the counts stay 17 / 19 / 12 / 20 and only the pin moves.
 *
 * Re-pinned 2026-09-21 (20260921-cli-pin-v0.7.7): landfalls-ai/landfall-cli#17
 * (v0.7.7) makes the Stop and prompt hooks ignore room plumbing and files a
 * hand-off addressed to a person as a note. `git diff 5a04cc9..c4bae81 --stat`
 * touches internal/hooks, internal/realtime and internal/bridge only — no
 * tool-registration file — so the counts stay 17 base / 19 direct / 12 bridge
 * / 20 distinct names and the fixture below only records the new pin.
 *
 * Re-pinned 2026-09-13 (20260913-harness-read-artifact): `read_artifact`
 * (landfalls-ai/landfall-cli#14) joined the base literal, so the fixture now
 * enumerates 17 base / 19 direct / 12 bridge / 20 distinct names.
 *
 * Re-pinned 2026-09-07 (20260907-cli-pin-drift-fix): the previous pin
 * (6d8c3ba6, recorded 2026-08-31) had drifted from `external/landfall-cli`'s
 * actual tip through two unrelated CLI-side changes that never updated this
 * fixture — `describe_widget_types` (feature 20260904-130050) and
 * `get_signal_catalog`/`query_signals` (feature 20260906-204144-data-source-sdk,
 * landfall-cli#12, the change that motivated this re-pin). Both are now
 * reflected in the tool-surface fixture.
 *
 * Re-pinned 2026-09-26 (20260921-101054-war-room-chat-context follow-up):
 * landfalls-ai/landfall-cli#33 makes `get_brief` render the scope a human
 * pinned to the room — the attachments, instructions, focus and listening
 * fields the frame has carried since monorepo PR #2265, which this CLI was
 * fetching and discarding. It touches internal/client/types.go (four optional
 * wire fields), internal/narrate/context_render.go (the rendering) and, in
 * internal/tools/tools.go, ONLY get_brief's description string. No tool added,
 * removed or renamed, and no InputSchema changed, so the counts stay 17 / 19 /
 * 12 / 20 — re-verified at this pin by the CLI's own TestTheNineteenToolsAre-
 * Exposed and by this fixture, not assumed. There is deliberately no write
 * verb for any of it: the server holds context.attached, steer.recorded and
 * beacon.listening.changed in HUMAN_ONLY_EVENT_TYPES.
 *
 * Re-pinned 2026-09-21 to v0.8.11 (landfall-cli#32): the CLI's widget enum had
 * fallen two types behind the server's catalog (`events` and `graph`, monorepo
 * feature 20260921-140000). That change adds no tool and moves no verb between
 * modes, so the Minimum-tier counts below are unchanged and were re-verified
 * against this pin rather than assumed — which is the whole point of pinning the
 * fixture to a commit instead of to a branch.
 *
 * Re-pinned 2026-09-28 to a355ef0 (landfall-cli#34, the CLI half of monorepo
 * #2279): one agent session per harness on a machine, one cursor per harness,
 * hooks that count only investigator news, the brief's `admission:` line, and
 * join_war_room accepting `url`/`link` for its share link. No tool is added,
 * removed or renamed and no verb moves between modes; join_war_room's only
 * schema change is a description on `shareUrl`. The Minimum-tier counts below
 * are unchanged and were re-verified against this pin, not assumed.
 *
 * Re-pinned 2026-09-29 to c2a25a3 (landfall-cli v0.8.14: #35 and #36, the CLI halves
 * of monorepo #2284 and #2285): the Stop hook informs instead of blocking, Codex gets
 * room news with the person's next message, refused shares are reported, widget
 * payloads are checked locally, suggest-only wording, the status line names the room
 * and shows votes awaited, a readable signal catalog, bounded query_signals output,
 * and room news treated as information. No tool is added, removed or renamed and no
 * verb moves between modes; the Minimum-tier counts are unchanged and were
 * re-verified against this pin, not assumed.
 *
 * Re-pinned 2026-09-29 to 8f112bc (landfall-cli v0.8.15: #37): an agent shares with the
 * room only what its person asks it to share, and offers the rest in one line; the join
 * line names the room. Instruction and description wording only; no tool is added,
 * removed or renamed and no verb moves between modes, so the Minimum-tier counts are
 * unchanged and were re-verified against this pin, not assumed.
 *
 * Re-pinned 2026-10-06 to 5ca4db5 (landfall-cli v0.9.0: #38, the CLI half of
 * specs/20261006-claude-code-mods): the Claude Code mod (plugins/claude-code), the
 * hidden `landfall watch` stream it reads, settings hooks that stand down under
 * LANDFALL_MOD, and `landfall hooks install` installing the mod on Claude Code
 * 2.1.287+. Nothing under internal/tools or internal/mcp changed (`git diff --stat
 * 8f112bc 5ca4db5 -- internal/tools internal/mcp` is empty), so the Minimum-tier
 * counts are unchanged and were re-verified against this pin, not assumed.
 *
 * Re-pinned 2026-10-06 to e5ebd63 (landfall-cli v0.9.1: #39), found by recording a
 * two-person incident on v0.9.0: the mod's band shows the newest room item, the room
 * pane closes when the person sends a message, and `hooks install` moves an installed
 * mod to its latest version. Again nothing under internal/tools or internal/mcp
 * changed, so the Minimum-tier counts are unchanged and were re-verified, not assumed.
 *
 * Re-pinned 2026-10-06 to 91d96f5 (landfall-cli v0.9.2: #40): share_with_room takes an
 * optional `fromQuery` (the arguments query_signals took) and builds a chart widget from
 * the read, and the mod's key 4 / `/chart` use it. This DID touch internal/tools: one new
 * optional input property on share_with_room and one instructions bullet. No tool is
 * added, removed or renamed and no verb moves between modes, so the Minimum-tier counts
 * are unchanged; re-verified against this pin, not assumed.
 *
 * Re-pinned 2026-10-06 to 8c297ea (landfall-cli v0.9.3: #41): only the Claude Code mod
 * under plugins/claude-code changed (a chart added with key 4 no longer raises a second
 * permission dialog). Nothing under internal/ moved, so the counts are unchanged.
 *
 * Re-pinned 2026-10-06 to 7398c81 (landfall-cli v0.9.4: #42): the mod matches the share
 * its key press makes by the call itself, so the approval holds for the installed mod.
 * Only plugins/claude-code changed; the counts are unchanged.
 *
 * Re-pinned 2026-10-06 to 619610d (landfall-cli v0.9.5: #43): the mod's key 4 runs a
 * hidden `landfall chart`, which has the room daemon make the read (a new daemon
 * `query` op) and queues the chart on the workspace spool, so a chart needs no MCP call
 * and no permission dialog. internal/tools and internal/mcp are unchanged
 * (`git diff --stat 7398c81 619610d -- internal/tools internal/mcp` is empty).
 *
 * Re-pinned 2026-10-07 to e798274 (landfall-cli v0.9.6: #44): the room daemon's peek
 * carries the room at a glance (status, severity, people with their agents, Beacon's
 * run, the leading theory) from the frame it already caches, and the mod draws it in
 * the status line, under the prompt, in /room and as toasts. client.Participant decodes
 * kind, humanActorId, agentInstanceId and doing, which the server already sent.
 * internal/tools and internal/mcp are unchanged
 * (`git diff --stat 619610d e798274 -- internal/tools internal/mcp` is empty).
 *
 * Re-pinned 2026-10-09 to a7c98a8 (landfall-cli v0.10.0: #45): the Claude Code mod becomes
 * one console, `/landfall [tab]`, on the terminal and the Code tab of Claude desktop, and the
 * CLI gains the read commands it runs (incidents, join --incident, whoami, login --json,
 * brief, artifacts, artifact, timeline, wall, lb, vote, lines, comms, brain, open, watch).
 * No MCP tool was added, removed or renamed: internal/mcp is unchanged and internal/tools
 * only exports `TextLike`, a wrapper over the existing `textLike`, so `landfall artifact`
 * and `read_artifact` agree on which files are text
 * (`git diff --stat e798274 a7c98a8 -- internal/tools internal/mcp`: textlike.go, +9).
 */
export const CLI_PINNED_COMMIT = 'a7c98a8fc43dce08d51abef7da217fc30f98935e';

/** A file that only exists when the submodule is genuinely checked out. */
const SENTINEL = resolve(CLI_SUBMODULE_PATH, 'internal', 'tools', 'tools.go');

export class CliSubmoduleNotInitializedError extends Error {
  constructor(detail: string) {
    super(
      `external/landfall-cli is not usable: ${detail}\n\n` +
        'Run:  git submodule update --init external/landfall-cli\n\n' +
        'Why this is fatal rather than a skip: every Minimum-tier coexistence ' +
        'assertion is a claim about the shipped CLI. Against an empty directory ' +
        'those assertions pass without checking anything (T008).',
    );
    this.name = 'CliSubmoduleNotInitializedError';
  }
}

/**
 * Throws unless `external/landfall-cli` is checked out. Returns nothing on
 * success — the point is the throw, and a boolean would invite a caller to
 * ignore it.
 */
export function assertCliSubmoduleReady(): void {
  if (!existsSync(CLI_SUBMODULE_PATH)) {
    throw new CliSubmoduleNotInitializedError('the directory does not exist');
  }
  if (readdirSync(CLI_SUBMODULE_PATH).length === 0) {
    throw new CliSubmoduleNotInitializedError(
      'the directory exists but is EMPTY — the submodule was never initialized',
    );
  }
  if (!existsSync(SENTINEL)) {
    throw new CliSubmoduleNotInitializedError(
      'internal/tools/tools.go is missing — the checkout is partial or points at an unexpected tree',
    );
  }
}

/** The submodule's currently checked-out commit, or `null` if git cannot say. */
export function currentCliSubmoduleCommit(): string | null {
  try {
    return execFileSync('git', ['-C', CLI_SUBMODULE_PATH, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
  } catch {
    return null;
  }
}

/**
 * Throws unless the submodule is checked out AT the pin the fixtures were read
 * from. Separate from `assertCliSubmoduleReady` because "the code is here" and
 * "the code is the version we measured" are different failures with different
 * fixes, and a test that conflates them reports the wrong one.
 */
export function assertCliSubmoduleAtPin(): void {
  assertCliSubmoduleReady();
  const head = currentCliSubmoduleCommit();
  if (head !== CLI_PINNED_COMMIT) {
    throw new Error(
      `external/landfall-cli is checked out at ${head ?? '<unknown>'}, but this feature's ` +
        `Minimum-tier fixtures were read from ${CLI_PINNED_COMMIT}.\n` +
        'Run:  git submodule update --init external/landfall-cli\n' +
        'If the pin moved deliberately, re-derive apps/edge/test/fixtures/' +
        'minimum-tier-tool-surface.json from the new tree and say so in the fixture (T009).',
    );
  }
}
