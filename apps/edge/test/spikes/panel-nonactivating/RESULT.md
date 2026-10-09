# T004 spike result — PASS (4/4)

**Run:** 2026-08-31 · macOS **26.6.2** · Electron **44.0.0** · arm64 · unsigned dev binary
**Verdict:** `BrowserWindow({ type: 'panel', frame: false })` really does behave as
`NSWindowStyleMaskNonactivatingPanel` here. **Phase 3's panel tasks can be sized.**

| # | Claim | Result | Evidence |
|---|---|---|---|
| 1 | Visible over a full-screen app | PASS | `isVisibleOnAllWorkspaces=true`, `isAlwaysOnTop=true` after `setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true})` + `setAlwaysOnTop(true,'screen-saver')` |
| 2a | `show()` does not steal focus | PASS | frontmost `iTerm2` → `iTerm2`; window `visible=true focused=false` |
| 2b | `showInactive()` does not steal focus | PASS | frontmost `iTerm2` → `iTerm2`; `visible=true focused=false` |
| 3a | Posting a notification does not activate the app | PASS | frontmost unchanged (`iTerm2`) |
| 3b | Notification *delivery* | **Not asserted** — see below | `Notification.isSupported()=true`, `show` event never fired |

## Why 2a is the load-bearing one

A plain `BrowserWindow` activates its app on `show()`. This one did not: the frontmost macOS
process (sampled through System Events, not through Electron's own view of itself) was `iTerm2`
before and after, while the window reported `visible=true, focused=false`. That is the behaviour
FR-047 and the whole panel design assume, and it is now observed on a running build rather than
inferred from documentation and upstream PRs.

`app.dock.hide()` runs before any of it, so the app is an accessory — without that, claim 2 could
have passed for the wrong reason.

## The one thing this run cannot settle

**Notification delivery.** The `show` event never fired, and that is expected from an *unsigned*
dev binary: it has no stable bundle identity to register with Notification Center. The half that
is a *panel* question — does posting a notification yank the app forward — is claim 3a and it
passed. The half that is a *code-signing* question is deliberately reported as INFO rather than
folded into the verdict, because a red mark here would be about signing, not about panel
semantics, and would have blocked Phase 3 for a Phase 7 reason.

**Carry into Phase 7 (US5):** notification delivery is a real acceptance check against the
**signed, notarized** bundle. It is not covered by anything in Phase 3.

## Matrix coverage

`FR-047` names macOS **14 / 15 / 26**. This run covers **26.6.2 only** — the machine available.
14 and 15 remain unverified for panel semantics; the risk is low (the API is long-standing and the
regression history cited in research.md R1 predates all three), but it is unverified, not verified.
Fold 14/15 into the US5 fleet-pilot matrix rather than assuming this result transfers.

## Reproducing

```bash
(cd apps/edge/node_modules/electron && node install.js)   # once — binary postinstall is blocked repo-wide
./node_modules/.pnpm/electron@44.0.0/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron \
  apps/edge/test/spikes/panel-nonactivating/main.js
```

Run it attached to a real GUI login session. Launching it fully detached (`… &` with stdout
redirected) produced no output at all in this environment — the process started and never reached
`app.whenReady()`. Invoke it directly, or through `spawnSync`, and read stdout.
