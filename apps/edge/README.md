# `apps/edge` — Landfall Edge

The macOS desktop app: a **headless daemon** plus a **non-activating panel**, distributed as a
signed `.pkg` pushed by the customer's MDM.

Feature: `specs/20260831-105509-landfall-edge/`. All 8 user stories are implemented,
`lint`/`typecheck`/`test`/`build` all pass, and the built app has been run end to end against a
real local stack: a real declared incident, a real single-use `/j/<code>` join, and a real Claude
Code `PostToolUse` hook that put a real `edge.capture.summarized` entry on the incident timeline
(`package:mac` is the exception — it needs a macOS runner and a signing identity). The
6 tasks still open are US5 managed-deployment work blocked on Apple Developer enrollment or a
real MDM tenant (T001, T127, T128, T140, T141, T143) — `tasks.md` is the live status.

## What it does

Edge is the local half of Landfall: it puts an investigator's own coding agent into a shared war
room without asking them to write status updates. Concretely:

- **Join and read.** A single-use join link redeems into an edge session; the panel renders the
  same war-room React surface `apps/web` renders (through `libs/warroom-ui`), hydrated from an
  encrypted local mirror so an offline read shows *stale*, never empty.
- **Capture without reporting.** What the investigator's harness actually does is classified,
  redacted locally, summarized and spooled to the room. Capture is never allowed to block or
  break the investigator's turn.
- **Route by urgency.** Room updates reach the agent at the urgency they warrant, against an
  interrupt budget, rather than as an undifferentiated feed.
- **Propose, never execute.** Write verbs record proposals for a human; the guardrail PDP decides
  locally, with no network on the decision path.

## The two processes

The split is a security and availability property, not packaging tidiness, and it is enforced by
lint rather than by convention.

- **`src/daemon/`** — headless, long-lived, started at login by a user-level `LaunchAgent`
  (`build/ai.landfalls.edge.plist`). It runs on Electron's *bundled* Node under
  `ELECTRON_RUN_AS_NODE=1`, so a responder's machine needs no Node runtime installed. It owns the
  encrypted mirror, the control-plane connection, capture, the spool, the guardrail PDP and the
  panel socket. **`launchd` is the supervisor** — no PID file beyond the single-instance lock, no
  start/stop command, no hand-rolled restart logic.
- **`src/panel/`** — the Electron main process, preload and renderer: a non-activating panel plus
  tray. It is a *client* of the daemon over a Unix socket (`contracts/panel-daemon-ipc.md`), even
  in `nx serve` where the daemon is hosted in-process. Quitting or crashing the panel touches
  neither capture, the mirror, the control-plane connection nor any live ACP pipe (FR-040,
  SC-012).

Two further entry points exist because of *who runs them*, not for tidiness: `src/uninstall/`
(runs as root from an MDM removal script, must work with the app already gone) and
`src/acp-agent/` (the Full tier's process — in ACP the *editor* spawns it, not launchd and not
the panel).

**The `landfall-edge` command** (`build/landfall-edge.sh`, symlinked at
`/usr/local/bin/landfall-edge` by the pkg's postinstall; `nx run edge:serve` puts a dev copy from
`build/dev-bin/` on `PATH`) is the one stable name a third party is configured with. It dispatches
`landfall-edge acp` to `src/acp-agent/` and `landfall-edge mcp-serve` to `src/mcp-serve/` (the
stdio tool server every Full-tier `session/new` declares), running each on the bundled Node. It is
what Buzz Desktop's `buzz-acp` harness spawns per session
(`specs/20260905-104436-buzz-acp-integration/contracts/edge-buzz-attach.md`).

## The three attach tiers

`src/daemon/harness/discover.ts` measures which of these a given machine can actually do, and
`src/panel/ui/attach-modes.ts` is the copy the picker shows — including tiers it must show as
*unavailable with a reason* rather than hide.

| Tier | Mechanism | What it costs |
|---|---|---|
| **Minimum** | the unmodified `landfall` CLI's MCP tools (FR-032) | nothing is captured automatically; Landfall Edge writes nothing into the harness |
| **Default** | a real `PostToolUse` capture hook **and** a real `PreToolUse` gate, both registered in the harness's own config | the gate can deny a tool call (see below), but only for hosts whose hook contract has been round-tripped — Claude Code only, today |
| **Full** | Edge presents itself as an ACP *agent* to the investigator's editor and proxies to the real one | the harness's native interface — the terminal stops being where the work happens |

**The Default tier is genuinely wired, and that is recent.** The capture pipeline (classify →
redact → summarize → spool → post) was built and unit-tested from Phase 4, but until
`src/daemon/harness/install-hooks.ts` and `src/daemon/capture/hook-bridge.ts` landed, nothing
registered a hook in any harness's configuration and nothing exposed an IPC path into
`onHookEvent()` — so outside a test, the Default tier could capture exactly nothing. Those two
files close it, for **Claude Code only and deliberately so**: Codex's hook subsystem is behind a
feature flag and Cursor's config has never been round-tripped, so `attach` refuses both **by
name** rather than silently no-opping.

`install-hooks.ts` writes the real matcher-group schema (verified against a live Claude Code
2.1.246, not the flatter shape `test/sc010-residue.spec.ts`'s fixtures use for unrelated prune
testing), always through `ChangeJournal.writeRegistration` so the write is journaled, idempotent
and reversible, and it **appends** — a user's own `PostToolUse` hooks are somebody else's
configuration. `hook-bridge.ts` is the short-lived process the harness actually executes: it
reads one JSON document from stdin, forwards it uninterpreted to the daemon over the same socket
the panel uses, and exits — never throwing, never printing to stdout (Claude Code reads a hook's
stdout as control output or model context), and **exiting 0 even when the daemon is not running
at all**, because a quit daemon is the SC-012 case and must look identical to the harness whether
Edge is there or not.

**The Default tier's gate half landed in the same pass as the PR review, after the paragraph
above.** `hook-bridge.ts --mode=gate` + `capture/hooks/pre-events.ts` round-trip a real synchronous
deny verdict on `PreToolUse`, verified against the live Claude Code 2.1.246 deny contract: exit
code 2 (stderr is model-visible) together with `hookSpecificOutput.permissionDecision: "deny"` on
stdout JSON. `install-hooks.ts` now journals both hooks per install, gate first, so the only
reachable half-installed state is capture-without-enforcement, never the reverse. The guardrail UI
used to report `enforcement: 'blocking'` unconditionally, which was true of neither tier before
this — it now defaults to `'advisory'` until a tier that can actually enforce is attached. The Full
tier had the mirror bug in the other direction: `startAcpAgent`'s `onDecision`/`onCapture`/
`onDegradation` callbacks existed but shipped unset, so a Full-tier guardrail refused correctly and
recorded nothing. Both are wired now — full account in `EDGE_AGENT_INTEGRATION.md`'s "Landfall Edge
— multi-investigator incident context sharing" section.

## Build and run it locally

```bash
# once, from the repo root
git submodule update --init external/landfall-cli   # required — see the precondition section
pnpm install
(cd apps/edge/node_modules/electron && node install.js)   # fetch the Electron binary — see below

pnpm nx run edge:build     # electron-vite build → apps/edge/dist/{main,preload,renderer}
pnpm nx run edge:serve     # electron-vite dev; hosts the daemon in-process for convenience
```

`serve` runs the daemon inside the Electron main process, but **the panel still speaks the real
socket protocol in both modes**, so a bug that only appears across the process boundary cannot be
masked by it. To exercise the real split, run the built daemon the way launchd does and start the
panel separately:

```bash
ELECTRON_RUN_AS_NODE=1 apps/edge/node_modules/.bin/electron apps/edge/dist/main/daemon.js
```

A full local verification script — a real war room, reconnect-without-gaps, offline read,
quarantine replay, redaction, retention, CLI coexistence — is
`specs/20260831-105509-landfall-edge/quickstart.md`. It is written to be *run*; every section ends
in a check that can fail, and it needs `pnpm dev:up` plus `nx serve core-api`/`web` alongside.

## Why it lives in the monorepo

`external/landfall-cli` is outside the monorepo because a `brew install`-able artifact needs an
unauthenticated-readable repo and this one is private (feature 050's Constitution Check). **That
rationale does not transfer to Edge** — it ships as a signed `.pkg` from a Landfall-controlled HTTPS
URL and needs no public repo read — so Principle VI applies unmodified. Keeping it here buys three
things: `libs/contracts`' zod DTOs stay a *single declaration* validated by the daemon, the panel
and core-api alike; the panel reuses `apps/web`'s shipped war-room React surface through
`libs/warroom-ui` instead of reimplementing a Socket.IO client and its resync protocol; and a change
spanning wire contract, server and client is one atomic commit. See plan.md's Structure Decision.

## Nx targets

| Target | What it does | Runs in CI? |
|---|---|---|
| `serve` | `electron-vite dev` (daemon hosted in-process) | no |
| `build` | `electron-vite build` — passes; emits `dist/{main,preload,renderer}` | no (this repo dropped `build` from `verify` — see `.github/workflows/ci.yml` header item 7) |
| `lint` | real ESLint over `apps/edge` | **yes** |
| `typecheck` | `tsc --noEmit` over app + spec projects | **yes** |
| `test` | jest | **yes** |
| `scenario` | prints quickstart §7's relevance / interrupt-budget eval, from the same module the specs import | no |
| `package:mac` | `electron-builder --mac`, gated to a macOS runner | **never in verify** — tag-triggered only (T137) |

`apps/edge` is covered by `pnpm-workspace.yaml`'s existing `apps/*` glob; nothing was added there.

### `lint` is a real lint here

Every other project's `lint` target in this repo is a placeholder `echo`. `apps/edge` runs actual
ESLint against `eslint.config.mjs`, which composes the repo-root flat config and adds one
process-boundary rule: **`src/daemon/**` may not import `electron`.** The daemon runs headless under
`ELECTRON_RUN_AS_NODE=1`; importing the GUI runtime there would quietly undo the process split that
FR-040 and SC-012 depend on.

Flat config, not the `.eslintrc` tasks.md names: ESLint 9 is the pinned major, and a `.eslintrc`
here would be **silently ignored** — worse than either option.

## `package:mac` must never join the per-PR verify path

Every current `runs-on:` in this repo is `ubuntu-*`, and macOS bills **10×** against a hard-capped
Actions budget. Two things enforce that rather than describe it:

- `build/assert-macos-runner.mjs` fails the target loudly off macOS instead of half-building;
- `test/ci-wiring.spec.ts` asserts `ci.yml` and `verify-feature.yml` run only `lint`/`typecheck`/
  `test`, mention no macOS runner, and name no signing/notarization step — and that **no** workflow
  other than the tag-triggered `release-edge.yml` (which now exists, T137) uses a macOS runner.

That spec also checks `libs/warroom-ui` and `libs/edge-redaction` **conditionally**: silent until the
directory exists, mandatory the moment it does. Both now exist, so both checks are live. A project
that does not declare `lint`/`typecheck`/`test` is simply skipped by `nx run-many`/`affected` — no
error, no warning, an untested project in a green pipeline.

## Dependencies, and the two deliberate non-installs

`@agentclientprotocol/sdk` is pinned at **exactly 1.4.0**, stable `"."` entrypoint only. Everything
under `./experimental/` — including protocol v2 — is out of scope for v1.

**Node floor is `>=22.5`**, above the repo root's `>=22`: `node:sqlite`'s `DatabaseSync` is the
primary local store, and `>=22` does not guarantee it exists.

Two things are named but not installed, each for a stated reason (see `package.json`'s `landfall`
block):

1. **`better-sqlite3`** is the *named fallback*, not the default. It is a native module needing
   per-arch prebuilds inside a notarized, MDM-deployed bundle, and this repo's
   `pnpm.onlyBuiltDependencies` allow-list would leave it installed-but-unbuilt. Adopt it only if
   `node:sqlite` is *measured* insufficient, and add it to that allow-list in the same change.
2. **Electron's binary.** The `electron` npm package installs (JS + `electron.d.ts`, which is what
   `typecheck` needs), but its postinstall download is blocked repo-wide by the same allow-list.
   That is deliberate: it keeps a ~200 MB per-arch download off every CI install, and CI only runs
   `lint`/`typecheck`/`test`. To run the app or the panel spike locally, fetch it once:

   ```bash
   (cd apps/edge/node_modules/electron && node install.js)
   ```

## Chromium CVE maintenance commitment (T215)

**Shipping Electron means this repo now carries Chromium's CVE cadence.** That is a real recurring
cost Tauri and Swift do not have, `research.md` R1 accepted it with eyes open, and this section is
the commitment R1 said was owed rather than a restatement of the risk.

**The commitment.** `apps/edge`'s pinned `electron` major is bumped, and a new signed build shipped,
**within 14 days of an upstream Electron release carrying a Chromium security fix that reaches
`apps/edge`'s attack surface** — and unconditionally often enough that the pin never falls outside
Electron's supported window (upstream supports the **latest three stable majors**; a new major lands
roughly every **8 weeks**, so the window is roughly **24 weeks**, and two majors of slack is the
point at which this stops being a schedule and becomes an incident).

**Whose cost this is, stated plainly.** A desktop app is not a service: a fixed server is fixed for
everybody the moment it deploys, whereas a fixed Edge build only protects an investigator who
*installs* it. So the 14 days is a bound on **shipping**, and FR-048's update channel is what turns
a shipped build into an installed one. A maintenance commitment written without that second half is
a commitment to feel current rather than to be current.

**Why the panel and not the daemon sets this clock.** The daemon runs headless under
`ELECTRON_RUN_AS_NODE=1` and imports no GUI runtime (`eslint.config.mjs` enforces that boundary), so
it executes no Chromium at all. The renderer does, and the renderer is where remote-authored
incident content is displayed. That is the surface a Chromium CVE reaches, and it is why that split
is a security property rather than packaging tidiness.

**Two things kept honest mechanically rather than by memory:**

- `test/chromium-maintenance.spec.ts` asserts the `electron` pin in `package.json` and the major
  named in this section agree, and that this section still states a bound in days. A bump that edits
  one and not the other fails the run, so this commitment cannot quietly describe a version nobody
  is on.
- The supported-window numbers above are upstream's and **must be re-read from upstream, not from
  this file**, at each bump — `https://www.electronjs.org/docs/latest/tutorial/electron-timelines`
  plus the release notes for the major being adopted. A cadence recorded in a README is how a
  cadence becomes wrong silently.

**Currently pinned: Electron 44** (`package.json`).

## The `external/landfall-cli` precondition

In a fresh worktree `git submodule status external/landfall-cli` shows a leading `-`: the directory
**exists and is empty**. Every Minimum-tier coexistence assertion is a claim about the shipped CLI,
and against an empty directory those assertions pass **vacuously**.

So it is enforced, not documented — `test/setup/global-setup.ts` runs
`assertCliSubmoduleReady()` before any spec and fails the run with the exact fix:

```bash
git submodule update --init external/landfall-cli
```

`assertCliSubmoduleAtPin()` additionally pins it to `c040288…`, the commit
`test/fixtures/minimum-tier-tool-surface.json` was read from (re-pinned 2026-09-13 for
`read_artifact`, landfall-cli#14; before that 2026-09-07,
`20260907-cli-pin-drift-fix`, after the pin drifted past the fixture's original `6d8c3ba…` through
two unrelated CLI-side changes). A fixture diffed against a different commit is not a regression
check.

## Layout

```
apps/edge/
├── build/                       packaging + deployment
│   ├── ai.landfalls.edge.plist  the LaunchAgent: KeepAlive, ThrottleInterval
│   ├── assert-macos-runner.mjs  fails package:mac loudly off macOS
│   ├── make-pkg.sh, distribution.xml, component.plist, scripts/postinstall
│   ├── entitlements.mac.plist   hardened-runtime entitlements
│   ├── profiles/                MDM payloads: managed-login-items, pppc (+ render.sh)
│   ├── appcast/                 update channel (FR-048)
│   └── autopkg/                 AutoPkg download recipe
├── src/
│   ├── daemon/                  headless; launchd is the supervisor; may not import electron
│   │   ├── main.ts              composition root: lock → mirror → socket → reaper → shutdown
│   │   ├── ipc/                 socket path, JSON-RPC server, read/write/capture verbs
│   │   ├── mirror/              encrypted local store, crypto, freshness, reconcile
│   │   ├── control-plane/       auth, HTTP client, live room, lazy socket.io entry
│   │   ├── capture/             classify → redact → summarize → spool; hook-bridge + hosts/
│   │   ├── harness/             discover (tiers), install-hooks, change-journal
│   │   ├── guardrails/          PDP, rules, hook-gate, classify, flush
│   │   ├── delivery/            urgency surface + downgrade
│   │   ├── acp/                 the Full tier: proxy, adapters, handoff, interrupt, capture-tap
│   │   └── spool/, retention/, verify/, single-instance.ts
│   ├── panel/                   Electron main + preload + renderer
│   │   ├── index.ts             the real main-process entry; calls main.ts's bootstrapPanel()
│   │   ├── main.ts              testable module: window options, tray, daemon supervision
│   │   ├── preload.ts, rpc-client.ts
│   │   └── ui/                  thin React shell over @landfall/warroom-ui
│   ├── acp-agent/               the Full tier's process — spawned by the EDITOR, not launchd
│   └── uninstall/               landfall-edge-uninstall: runs as root from an MDM script
└── test/
    ├── fixtures/                minimum-tier-tool-surface.json  (T009)
    ├── setup/                   submodule precondition + jest globalSetup (T008)
    ├── support/                 daemon process/runner, fake socket, stub control plane, acp harness
    ├── scenarios/               the `scenario` target's eval (six-investigators, gate-off)
    └── spikes/                  throwaway; panel-nonactivating (T004) — see its RESULT.md
```

`electron.vite.config.ts` emits **six** entries, and each extra one exists because of *who runs
it*: `index` (the panel's main process), `daemon`, `uninstall` (root, from MDM), `acp-agent` (the
editor), `socket-io` (a lazy CJS `require` Rollup will not trace as a static import) and
`hook-bridge` (the harness, once per tool call). The last two were added after the built app was
actually run — neither absence was reachable by lint, typecheck or any unit test, because those
all run against source.
