# US6 live check — the app installs what it needs

**Date**: 2026-09-14 · **Build**: commit `d6caa67a` plus the two fixes this check found (below),
packaged DMG (`Landfall Edge-0.1.0-arm64.dmg`, 152 MB; `Contents/Resources/adapters` 69 MB)
installed to `/Applications`, driven from CDP, the main-process inspector and the shell.

**Not a clean account.** quickstart §6 asks for a clean macOS user account or VM with no
Homebrew and no Node. Creating a second account needs an administrator (`sysadminctl`), which
this session did not do on the operator's machine. Every "no Node" claim below was made the
next-best way: the process was started with `env -i … PATH=/usr/bin:/bin` (no `node`, no `npx`,
no Homebrew) and `ps` shows what actually ran. The Minimum-tier install was exercised with the
CLI already on PATH, so the sheet's offer was asserted by `attach-grid.spec.tsx` rather than seen.

| quickstart §6 step | Result |
|---|---|
| 1. Attach Claude Code at Full → succeeds; `ps` shows the adapter running under the app's own binary, no `npx` | ✅ `landfall-edge acp` (the shim Buzz spawns) with `PATH=/opt/homebrew/bin:/usr/bin:/bin` (`claude` present, no `node`/`npx`) answered ACP `initialize` with the adapter's real capabilities. `ps`: `…/Contents/MacOS/Landfall Edge …/Resources/main/acp-agent.js` and `…/Contents/MacOS/Landfall Edge …/Resources/adapters/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js`. The bundled codex adapter also starts under the app binary; `codex app-server` on this machine did not answer `initialize` within 20 s on its own either, so that one is the harness's, not the adapter's. `mcp-serve` (the tool server every Full session declares) answered MCP `initialize` the same way. |
| 2. Minimum tier sheet → Install the landfall CLI → progress → tier available without restart; the managed binary works; `components` shows it present with a version | ⚠️ Partly. `installComponent { id: 'landfall-cli' }` through the panel bridge (binary only, no harness registration, so nothing was written into the operator's harness) was `accepted` and 5 s later `~/Library/Application Support/ai.landfalls.edge/bin/landfall` existed (0755, 12 MB, `landfall.version` = `0.7.5`, no quarantine attribute), downloaded from the v0.7.5 release and checksum-verified. The sheet's button could not be seen live because `landfall` is on this machine's PATH (the offer is asserted in `attach-grid.spec.tsx`; the tier flip and the PATH caveat in `cli-install.spec.ts`). The managed copy was removed afterwards. |
| 3. Cursor absent: its tile says "Not installed — get it from Cursor" | ✅ Cursor is present here, so Windsurf/Gemini CLI/Copilot carried it: tiles read `Not installed — get it from Windsurf` / `Google` / `GitHub`; the Windsurf sheet has `Not installed — get it from Windsurf` linking `https://windsurf.com/`. Screenshots `t094-grid.png`, `t094-sheet-windsurf.png`. |
| 4. Unsigned build: no updater anywhere in the UI or the menus; docs say "download the new DMG" | ✅ Panel stderr at launch: `updater: off (unsigned build: update by downloading the new DMG)`; `components` reports `updater absent` with the same reason; no menu item or Settings row mentions updates (`updater.spec.ts`). `latest-mac.yml` was generated beside the DMG/zip (152 MB / 156 MB) for the day a signed build publishes it. |
| 5. Settings → Remove Landfall Edge… → harness changes reversed, LaunchAgent gone, app state gone; root-owned leftovers `left-in-place` | ⚠️ Dry run only, on purpose: the operator's own machine, with a `.pkg` receipt and journal entries from earlier features. The sheet (reached signed out, through Settings… ⌘,) listed the uninstaller's real dry run: `.claude/settings.json not-installed` ×2, `Landfall Edge application removed`, `LaunchAgent (per user) removed`, `state (mirror, spool, sockets) removed`, `application support not-installed`, `/usr/local/bin/landfall-edge` and `landfall-edge-uninstall` `left-in-place — root-owned; run landfall-edge-uninstall with sudo`. Screenshot `t094-remove-dryrun.png`. The real run is covered by `us5-uninstall-report.spec.ts` (DMG case) and `sc010-residue.spec.ts`. |

Also on this build: `components` lists the bundled config (`from bundled`), both adapters
`present` at 0.70.0 / 1.7.0 with their bundle paths, the CLI at `/opt/homebrew/bin/landfall`,
five harnesses and Buzz Desktop `present`.

## Found by this check, fixed before it passed

1. **Every script run outside the asar was broken.** electron-vite splits shared code into
   sibling chunks, and `Contents/Resources/{uninstall,acp-agent,mcp-serve}.js` were copied as
   single files: `uninstall.js` threw `Cannot find module './reverse-….js'`, and `acp-agent.js` /
   `mcp-serve.js` required `@agentclientprotocol/sdk` / `@modelcontextprotocol/sdk` by bare name
   from a directory Node's resolution never reaches. So `landfall-edge-uninstall`, Buzz's
   `landfall-edge acp` and the tool server had never worked from a packaged bundle. Fix: ship
   `dist/main` whole as `Resources/main/` (shim, postinstall symlink and the Settings removal
   repointed) and bundle the three packages (plus `ajv`, which the MCP SDK's validators
   require). `bundle-layout.spec.ts` now asserts both.
2. **Settings… while signed out showed Welcome.** `selectView` let only Attach open the shell
   without a session; the app's own Settings page (launch at login, control plane, removal) is
   machine-level too. Fixed in `view-selection.ts`, asserted in `org-picker-view.spec.tsx`.
