// socket-path.ts — where the panel⇄daemon socket lives, and the length check
// that must happen BEFORE `listen()` (Landfall Edge, T023/T024;
// `contracts/panel-daemon-ipc.md`).
//
// ⚠️ THIS FILE EXISTS BECAUSE OF A BUG THIS PROJECT HAS ALREADY PAID FOR.
// `specs/20260822-golang-cli-rewrite/contracts/socket-ipc.md:38-46` records it:
// a Unix-domain socket path is capped by `sockaddr_un.sun_path` at **104 bytes
// on macOS**, and the default macOS `$TMPDIR` (`/var/folders/<30-char id>/T/`)
// produced ~112-byte paths that **silently broke 14 of the Node suite's 358
// tests**. Over-length bind fails with `EINVAL`, not `EADDRINUSE`, so a
// retry-on-EADDRINUSE loop never sees it and the failure surfaces as "the
// daemon is not running" — a diagnosis that sends whoever hits it looking in
// entirely the wrong place. That discovery is what forced the Go port to
// length-check explicitly, and it is why this check is at CONSTRUCTION time
// rather than in an error handler.
//
// TWO DELIBERATE NARROWINGS from `EDGE_AGENT_INTEGRATION.md` §6.1.1, both
// stated in `contracts/panel-daemon-ipc.md` rather than left to be discovered
// as a discrepancy:
//
//   1. DIFFERENT ROOT. `<state-dir>` (`XDG_STATE_HOME` /
//      `~/.local/state/landfall-edge/`), never `$XDG_RUNTIME_DIR` and never the
//      CLI's directory — the CLI's spool "assumes a single owner per file and
//      takes no cross-process lock", so two writers in one directory is a bug.
//      On macOS, the only FR-047 target, `XDG_RUNTIME_DIR` is unset anyway and
//      §6.1.1's own fallback is already a `~/.local/state/` path, so this is
//      closer to §6.1.1's real macOS behaviour than to a departure from it.
//
//   2. NO `<pid>` COMPONENT, AND THEREFORE NO UNION READ. §6.1.1 has one socket
//      per `serve` process because two agent windows on one repository are two
//      processes with two cursors. Edge is ONE launchd-supervised daemon per
//      user session, so one socket per workspace is correct and a union read
//      would have nothing to union. That narrowing DEPENDS on the
//      single-daemon-per-workspace invariant, which `main.ts` asserts with a
//      lock rather than assuming.
//
// What is REUSED unchanged is §6.1.1's hash derivation:
// `workspace-key = sha256(realpath(cwd))[0..16]`.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * `sockaddr_un.sun_path` on macOS/BSD. 108 on Linux, but FR-047 makes macOS the
 * only v1 target and the smaller number is the safe one to enforce on both.
 *
 * The budget is for the NUL-terminated path, so a 104-byte `sun_path` holds 103
 * path bytes. Enforcing the stricter bound costs nothing and removes an
 * off-by-one nobody would find twice.
 */
export const SUN_PATH_MAX_BYTES = 104;

/** Thrown when a socket path cannot be used. NEVER swallowed into "daemon not
 * running": the panel's handshake distinguishes *daemon absent* from *socket
 * unusable* and shows the difference, and it can only do that if this is a
 * distinct, named failure. */
export class SocketPathTooLongError extends Error {
  constructor(
    readonly path: string,
    readonly byteLength: number,
  ) {
    super(
      `Landfall Edge cannot create its local socket: the path is ${byteLength} bytes, ` +
        `over the ${SUN_PATH_MAX_BYTES}-byte sun_path limit on macOS. ` +
        `Path: ${path}. This is a configuration problem (a long HOME or XDG_STATE_HOME), ` +
        `not a crashed daemon — shorten the state directory or set XDG_STATE_HOME to a shorter path.`,
    );
    this.name = 'SocketPathTooLongError';
  }
}

/**
 * The Edge-owned state directory.
 *
 * `XDG_STATE_HOME` when set, else `~/.local/state/landfall-edge`. Hard-coded
 * rather than derived from `XDG_RUNTIME_DIR`: durable state belongs in a state
 * directory, and hard-coding it removes the question. (The Linux-shaped "never
 * `XDG_RUNTIME_DIR`, it is tmpfs and wiped on reboot" reasoning is inherited
 * from the CLI and does not literally apply on macOS, where the variable is
 * simply unset. The rule stands anyway.)
 */
export function edgeStateDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const xdg = env.XDG_STATE_HOME;
  if (xdg && xdg.length > 0) return join(xdg, 'landfall-edge');
  return join(home, '.local', 'state', 'landfall-edge');
}

/**
 * §6.1.1's hash derivation, reused verbatim: `sha256(realpath(cwd))[0..16]`.
 *
 * `realpath` matters and is not decoration — two paths that differ only by a
 * symlink are ONE workspace, and hashing the unresolved path would give them
 * two daemons and two mirrors of the same incident. A path that cannot be
 * resolved (deleted directory, permission) falls back to the absolute path
 * rather than throwing: a workspace key that is stable-but-unresolved is worse
 * than one that is resolved, and far better than no daemon at all.
 */
export function workspaceKey(cwd: string = process.cwd()): string {
  let target: string;
  try {
    target = realpathSync(cwd);
  } catch {
    target = resolve(cwd);
  }
  return createHash('sha256').update(target).digest('hex').slice(0, 16);
}

/**
 * The socket path for a workspace: `<state-dir>/run/<workspace-key>.sock`.
 *
 * ⚠️ LENGTH-CHECKED HERE, at construction, before any `listen()`. Throws
 * {@link SocketPathTooLongError} rather than returning a path that will fail
 * with an `EINVAL` nobody attributes correctly.
 *
 * Byte length, not character length: a state directory under a home folder with
 * non-ASCII characters is longer in bytes than in characters, and `sun_path`
 * counts bytes.
 */
export function socketPathFor(
  key: string = workspaceKey(),
  stateDir: string = edgeStateDir(),
): string {
  const path = join(stateDir, 'run', `${key}.sock`);
  assertSocketPathFits(path);
  return path;
}

/** The run directory the socket lives in. `0700`, which is the whole
 * access-control story — see `ipc/server.ts`. */
export function socketRunDir(stateDir: string = edgeStateDir()): string {
  return join(stateDir, 'run');
}

/**
 * The check itself, exported so a caller can ask rather than catch — the panel's
 * diagnostics want to REPORT this, not handle an exception.
 */
export function socketPathByteLength(path: string): number {
  return Buffer.byteLength(path, 'utf8');
}

export function socketPathFits(path: string): boolean {
  // `< MAX`, not `<= MAX`: the kernel needs a byte for the NUL terminator.
  return socketPathByteLength(path) < SUN_PATH_MAX_BYTES;
}

export function assertSocketPathFits(path: string): void {
  const bytes = socketPathByteLength(path);
  if (bytes >= SUN_PATH_MAX_BYTES) {
    throw new SocketPathTooLongError(path, bytes);
  }
}
