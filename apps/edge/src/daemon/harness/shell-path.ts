// shell-path.ts — asking the user's real shell for PATH (Landfall Edge, found
// live 2026-09-11).
//
// ⚠️ DELIBERATELY NOT IN `discover.ts`. `discover.ts`'s own tests
// (`us5-harness-fallback.spec.ts`, "is read-only in source: no write, no
// spawn, no socket") assert that file contains no `child_process`, no
// `execFileSync(`, nothing that spawns a process at all — a real,
// deliberate invariant, not an oversight: discovery runs at daemon start,
// before any consent, and a probe that could have a SIDE EFFECT to find out
// what it wanted to know would be FR-036's violation committed in the name of
// FR-043. This file's one function has a necessary side effect (it spawns a
// shell), so it lives here, outside that guarantee, called once by
// `daemon/main.ts` BEFORE discovery ever runs — not by discovery itself.
import { execFileSync } from 'node:child_process';

/**
 * The PATH a real login shell would build — Homebrew's shellenv, nvm, asdf,
 * volta, whatever else a person's dotfiles add. Found live (2026-09-11): a
 * machine with `claude` genuinely on PATH in every interactive shell had
 * Landfall Edge report it "not found on this machine." `discover.ts`'s
 * `isOnPath` was never wrong — it correctly read `process.env.PATH`. What was
 * wrong is WHICH PATH: launchd hands a GUI/agent process a bare
 * `/usr/bin:/bin:/usr/sbin:/sbin`, never the one a shell profile builds, and
 * the daemon runs under launchd (`build/ai.landfalls.edge.plist`), not a
 * terminal. `nx run edge:serve` never surfaces this — a dev shell already has
 * the right PATH — which is exactly this session's running theme: a path only
 * the REAL packaged daemon exercises.
 *
 * Asking the user's own shell is the same fix iTerm2's shell integration and
 * VS Code's integrated terminal use, and for the reason a hand-maintained
 * list of "common install prefixes" (`/opt/homebrew/bin`, `/usr/local/bin`, …)
 * would not be a substitute: it goes stale the moment somebody's setup
 * doesn't match it, and this has no such failure mode.
 *
 * `-ilc` — INTERACTIVE and LOGIN. PATH exports live in `.zprofile` (read by a
 * login shell) as often as `.zshrc` (read ONLY by an interactive one)
 * depending on which install script wrote them — Homebrew's own installer
 * favours `.zprofile`; nvm's favours `.zshrc`. Either flag alone silently
 * misses whichever tools use the other.
 *
 * Bounded and fail-soft on purpose: a slow or broken shell config must never
 * hold up daemon startup — FR-042 requires the daemon running BEFORE an
 * incident, not eventually. On any failure or timeout this returns the
 * daemon's own `process.env.PATH` unchanged, exactly today's (limited but not
 * wrong) behaviour, rather than throwing past its one caller
 * (`daemon/main.ts`'s startup).
 *
 * `execFn` is a seam, not a production knob: a test supplies a fake "shell"
 * so this is exercised without ever spawning a real one.
 */
export function resolveLoginShellPath(execFn: typeof execFileSync = execFileSync): string {
  const shell = process.env.SHELL || '/bin/zsh';
  try {
    const out = execFn(shell, ['-ilc', 'echo -n "$PATH"'], { encoding: 'utf8', timeout: 3000 });
    const resolved = out.toString().trim();
    return resolved !== '' ? resolved : (process.env.PATH ?? '');
  } catch {
    return process.env.PATH ?? '';
  }
}
