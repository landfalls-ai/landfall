# T004 spike — non-activating panel

Throwaway by contract. Delete or promote it once Phase 3's panel tasks are sized.

## Why it exists

`research.md` R1 chose Electron partly on `BrowserWindow({ type: 'panel', frame: false })`
mapping to `NSWindowStyleMaskNonactivatingPanel` — verified **from documentation and upstream
PRs, not from a running build**, and non-activating panel semantics have had real regressions
(electron/electron#35815). `tasks.md` T004: *"Do not size any Phase 3 panel task before this
passes."*

## Run it

Electron's binary postinstall is blocked repo-wide (`pnpm.onlyBuiltDependencies` at the repo
root lists only `nx`, `esbuild`, `@swc/core`). That is deliberate — it keeps a ~200 MB
per-arch download off every CI install, and CI only ever runs `lint`/`typecheck`/`test`,
none of which need the binary. Fetch it once, locally:

```bash
(cd apps/edge/node_modules/electron && node install.js)
```

Then:

```bash
pnpm --filter edge exec electron apps/edge/test/spikes/panel-nonactivating/main.js
```

It prints PASS/FAIL per claim and exits non-zero if any claim fails.

## What it asserts, and what it cannot

| Claim | How |
|---|---|
| Visible over a full-screen app | `setVisibleOnAllWorkspaces(true, {visibleOnFullScreen:true})` + `setAlwaysOnTop(true,'screen-saver')` accepted and read back. The screen composite itself is the operator check. |
| Focus retained by the harness terminal | The real assertion. Samples the frontmost macOS process via System Events before/after `show()` and `showInactive()`. A plain `BrowserWindow` activates the app on `show()`; a genuine non-activating panel does not. |
| Notification without activation | A real `Notification`, then the frontmost process is sampled again. |

`app.dock.hide()` runs first so the app is an accessory — that is what a non-activating panel
is for, and without it claim 2 could pass for the wrong reason.

## Result

See `RESULT.md` in this directory for the recorded run.
