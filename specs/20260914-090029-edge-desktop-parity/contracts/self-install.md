# Contract: self-install — bundled config, adapters, the CLI, removal, updates

**Feature**: `specs/20260914-090029-edge-desktop-parity` | research R9–R11, R13, R14

## 1. Bundled control-plane config (`apps/edge/build/edge-config.json`)

```json
{ "apiBase": "https://api.landfalls.ai", "webBase": "https://app.landfalls.ai",
  "updateFeed": "https://edge-dl.landfalls.ai" }
```

- Shipped by `electron-builder.yml` `extraResources` to `Contents/Resources/edge-config.json`.
- Read by the daemon (`resolveApiBase`/`resolveWebBase`, `main.ts:688-702`) as the lowest-priority
  source; located from `process.execPath` (bundle root → `Contents/Resources`), with
  `process.resourcesPath` preferred when defined.
- `status.config = { apiBase, webBase, source }` exposes which source won; Settings → This machine
  shows "Connected to app.landfalls.ai" and, if `source !== 'bundled'`, "set by your organization".
- The `join` verb's `params.apiBase` override is retired (the panel never sent it).

## 2. Full-tier adapters (`apps/edge/build/adapters/`)

- Build step `build/vendor-adapters.mjs`: `npm install --omit=dev --ignore-scripts` of exactly
  `@agentclientprotocol/claude-agent-acp@0.70.0` and `@agentclientprotocol/codex-acp@1.7.0` into
  `build/adapters/node_modules`, then an assertion that no `.node` native binary is present (a
  native dependency would need signing and is a stop, not a warning).
- Shipped via `extraResources` to `Contents/Resources/adapters/`.
- `ADAPTER_PINS` (`src/daemon/acp/adapters.ts`) gains `launch: { kind: 'bundled', entry }` for the
  two; `spawnAdapter()` (`acp/connect.ts`) runs
  `ELECTRON_RUN_AS_NODE=1 <process.execPath> <Resources>/adapters/node_modules/<pkg>/<bin>` with
  the investigator's env (FR-034 unchanged: their model credentials, never Landfall's).
- `discover.ts` `fullTier()`: until the bundled launch exists for a harness, precondition
  `isOnPath('npx')` with reason "needs Node and npx on your PATH" — shown disabled in the sheet.
- Version parity: `ACP_CAPABILITIES` pins (`discover.ts:107-113`) must equal the vendored
  versions; `us6-fallback.spec.ts` already asserts the pin table and gains the vendored-manifest
  check.

## 3. One-click `landfall` CLI install

| Step | Behaviour |
|---|---|
| Offer | The CLI-tier sheet shows **Install the landfall CLI** when `landfall` is neither on PATH nor at the managed path. |
| Fetch | Daemon downloads `https://github.com/landfalls-ai/landfall-cli/releases/download/v<X>/landfall-cli_darwin_<arch>.tar.gz` and `checksums.txt` for the pinned `<X>` (a constant in `src/daemon/harness/cli-install.ts`, bumped by PR). |
| Verify | sha256 of the archive equals the `checksums.txt` line; mismatch ⇒ `failed('checksum mismatch')`, nothing extracted. |
| Place | `~/Library/Application Support/ai.landfalls.edge/bin/landfall`, mode 0755, `com.apple.quarantine` cleared on the file Edge itself wrote (user-owned; no privilege). |
| Register | `landfall install --harness <id>` run from the managed path — the CLI writes its own MCP registration (the Minimum tier is the CLI's, FR-032 of the Edge spec); Edge writes nothing into the harness for this tier. |
| Observe | `components` reports `landfall-cli: present, version, path`; the tier flips available on the next `harnesses` read; no restart. |
| Discovery | `isOnPath('landfall') || existsSync(managedCliPath())` in `discover.ts:304`. |

**Open (research R11 Verify)**: if `landfall install` writes the bare `landfall` command, the
registration cannot resolve when the binary is only at the managed path. Then the CLI needs a
follow-up in `landfalls-ai/landfall-cli` (write the absolute path it was invoked from), sequenced
after this feature per the two-PR rhythm. Until it lands, the sheet says "installed; add
`~/Library/Application Support/ai.landfalls.edge/bin` to your PATH" — one line, in the sheet.

## 4. Removal (Settings → This machine → Remove Landfall Edge…)

- Runs the bundled `uninstall.js` as the user: reverses every journaled harness change
  (`change_journal`), removes `~/Library/LaunchAgents/ai.landfalls.edge.plist` after `bootout`,
  removes `~/Library/Application Support/ai.landfalls.edge` and the run dir, prints the same four
  statuses (`removed`, `left-in-place`, `not-installed`, `failed`).
- Root-owned artifacts of a prior `.pkg` install (`/usr/local/bin/landfall-edge*`,
  `/Library/LaunchAgents/ai.landfalls.edge.plist`) are reported `left-in-place` with the fleet
  page's `sudo` command, never attempted.
- Docs (`/edge`) and `build/version-manifest.json` point DMG users here; the `.pkg`/MDM path is
  unchanged.

## 5. Updates (`electron-updater`, gated)

- Enabled only when the build is Developer-ID signed (the release workflow passes
  `EDGE_SIGNED=true`; an unsigned build compiles the updater out).
- Feed: `updateFeed` from §1, generic provider, `latest-mac.yml` published by the release
  workflow alongside the DMG/zip it already builds.
- Self-disables when the managed preference `ai.landfalls.edge` `UpdatesDisabled` is forced
  (`build/appcast/README.md` semantics), so a fleet keeps control.
- Until signing exists: no menu item, no check, and the docs page says "update by downloading the
  new DMG".

## 6. Third-party components (never installed by Edge)

`components` reports each with `kind: 'third-party'` and `obtainFrom`: Cursor, VS Code, Claude
Desktop, Windsurf, Gemini CLI, Copilot CLI (their vendors), Buzz Desktop (Block's DMG). The tile
says "Not installed — get it from <vendor>" and nothing else.
