# Phase 0 Research: Landfall Edge

**Feature**: `20260831-105509-landfall-edge` | **Date**: 2026-08-31 | **Plan**: [plan.md](./plan.md)

Ten topics, one decision block each. Every reuse claim below was read against source in this
worktree unless the block says otherwise. Where a finding contradicts the spec's own appendices or
`specs/OPEN-WORK.md`, the contradiction is stated rather than smoothed over — plan.md's
"Corrections this plan makes to the spec" section collects them.

**Standing provenance caveat for every block.** `external/landfall-cli` is **uninitialized in this
worktree** (`git submodule status` shows a leading `-` on pin `6d8c3ba66d5b96c0c6f0d0f0866ac94f8c9d6e8c`),
so CLI source was read from the main checkout's object store via `git show 6d8c3ba:<path>`, never
from a working tree. Critically, **the CLI is Go, not Node** — commit `5e698b4` deleted the Node
implementation — while `EDGE_AGENT_INTEGRATION.md` and `CLAUDE.md` still describe the Node CLI. The
mandatory senior design review must `git submodule update --init external/landfall-cli` before
re-verifying any FR-032/FR-043/FR-044 claim.

---

## R1 — Desktop app framework for a macOS-only v1

**Decision.** **Electron (TypeScript)**, added as a new Nx app at `apps/edge`, built with
`electron-vite` and packaged by `electron-builder` into a Developer-ID-signed, notarized `.pkg`
(plus a signed `zip` for the self-update lane), structured as **two processes**:

1. an **Edge daemon** — headless, owning the control-plane connection, the local mirror (A6), the
   capture pipeline and the Full-tier ACP proxy — started at login by an MDM-deployed `LaunchAgent`
   in `/Library/LaunchAgents`, running on Electron's bundled Node via `ELECTRON_RUN_AS_NODE=1`;
2. an **Electron panel** — `BrowserWindow({ type: 'panel', frame: false })`, which applies macOS's
   `NSWindowStyleMaskNonactivatingPanel` at runtime: floats over full-screen apps, joins all Spaces,
   does not steal focus. This is Appendix A5's always-on companion, and it is the same primitive
   Raycast and CleanShot use.

The split is not gold-plating. US5 AC6, FR-040 and SC-012 all require the harness to keep working
when Landfall fails, and Appendix B already orders "Edge daemon and local mirror" (2) ahead of
"Desktop panel" (3). A quit or crashed panel must not tear down a live ACP pipe, and vice versa.

**Rationale.**

*It is the only candidate that needs no new-language deviation.* `.specify/memory/constitution.md:314-319`
fixes the stack at TypeScript/NestJS + React and permits Go for exactly two named cases; the v1.5.0
Sync Impact Report (`:33-37`) says that carve-out is "deliberately narrow… not a general exception
for CLI-adjacent or developer-tooling code." Rust (Tauri's backend) and Swift appear nowhere.
Electron keeps the whole app in the constitution's primary language on a feature that already has
plenty of novel surface.

*The panel's content already exists as React, and only Electron reuses it on the engine it is
tested against.* `apps/web/src/features/warroom/` holds 77 `.ts`/`.tsx` files including
`RoomPanel.tsx`, `ChatStream.tsx`, `PresenceStrip.tsx`, `VettingPanel.tsx`, `StagingPanel.tsx` and
`OnCallPanel.tsx`, over the `apps/web/src/ds/` design system. Tauri reuses that React too — the
reuse argument is not Electron-exclusive — but `apps/web/playwright.config.ts:46` configures exactly
**one** project, `chromium`. Electron ships Chromium, so that coverage transfers; Tauri renders in
WKWebView, so it does not, and the panel becomes a second, untested rendering target.

*FR-002/FR-003 are already implemented, in TypeScript.*
`apps/web/src/features/warroom/hooks/useLiveRoom.ts` subscribes to `/realtime`, patches the timeline
cache deduped by `seq`, replays via `resync { sinceSeq }` on reconnect, and publishes
`realtimeConnected` so polling is a fallback only while the socket is down. That is US1 AC2/AC3 and
FR-002/003/004 verbatim. A Swift panel reimplements a Socket.IO client and this reconnection
protocol from scratch.

*Contracts stay single-sourced (Principle VII).* `libs/contracts` is TS + zod, so the daemon
validates ACP `_meta` payloads (A3) and every control-plane DTO with the same schemas core-api uses.
Rust or Swift forces a second declaration of the same wire contract.

*The Full tier is a stdio-subprocess problem, and Node does it without ceremony.* `child_process.spawn`
plus bidirectional piping is unrestricted. Tauri's `tauri-plugin-shell` scope is a **static
allowlist** — a program not pre-configured in `tauri.conf.json` is rejected — which collides
directly with A4 ("the per-harness ACP adapters are third-party packages the application installs
and keeps current"): those paths are not known at build time. The escape hatch is raw
`std::process::Command`, i.e. more Rust.

*Managed deployment wants a `.pkg` — but this is **not** a point in Electron's favour, and an
earlier draft wrongly counted it as one.* That draft argued "only Electron has one first-class,"
noting that Tauri v2's macOS bundle targets are `app` and `dmg` and its `.pkg` path is the App Store
one, so a Developer-ID `.pkg` for MDM must be hand-assembled with `pkgbuild`/`productbuild`. **R9
then decided to hand-assemble Electron's the same way, for the same reason** (MDM needs precise
control of the postinstall script and the component plist), so the two frameworks are level here and
this bullet differentiates nothing. It is struck. FR-041/SC-009 still make a signed Developer-ID
`.pkg` a requirement rather than a nicety — it is simply a requirement both candidates meet by the
same hand-rolled route. **The Electron decision stands on its other five grounds**, each verified
independently: the constitution-language fit (no new language, no Platform-Constraints carve-out),
the 77-file `apps/web/src/features/warroom/` React reuse, Chromium/Playwright coverage transferring
from `apps/web`'s existing `chromium`-only project, single-sourced zod contracts in `libs/contracts`,
and unrestricted subprocess spawning for A4's not-known-at-build-time adapter paths (against Tauri's
static `tauri-plugin-shell` allowlist).

*Windows is an explicit fast-follow* (spec.md:45, FR-047 at spec.md:303). Electron and Tauri both
carry that work over; Swift discards all of it.

*It removes the runtime-dependency problem that drove the CLI to Go.* Constitution v1.5.0's Go
rationale is "a static binary with no runtime dependency… is itself the point." Electron bundles its
own Node, so the daemon runs under `ELECTRON_RUN_AS_NODE=1` and the investigator installs nothing
else — the same end-state without a new language.

**The honest cost, accepted**: ~150–250 MB installed and a comparable idle RSS, against Tauri's
~10–20 MB and Swift's ~5 MB. Accepted because SC-008's 200 ms budget governs the **proxy path**
(stream piping of JSON-RPC-sized frames, sub-millisecond per message), not the UI; because the panel
opens on machines already running an IDE, a browser and an AI harness (spec.md:374); and because it
is a one-time MDM push, not a per-incident cost. If footprint later proves an adoption blocker, the
daemon is already a separate headless process — the panel shell is the replaceable half.

**Alternatives considered.**

- **Tauri v2** (Rust backend + system WKWebView, same React frontend). Best footprint of the
  cross-platform options, but: Rust has no carve-out anywhere in `constitution.md:314-319` and the
  v1.5.0 report explicitly declines to read the Go carve-out as a general developer-tooling
  exception; WKWebView is not the engine `apps/web` is tested against, so none of the existing e2e
  coverage transfers; `tauri-plugin-shell`'s static allowlist contradicts A4's runtime-installed
  adapters, and the workaround is writing the ACP proxy in Rust and re-declaring `libs/contracts`'
  zod-typed wire shapes a second time; and there is no first-class Developer-ID `.pkg`.
- **Native Swift/SwiftUI** (`NSPanel` + `SMAppService` + `Process`/`Pipe`). Highest native fidelity
  and smallest footprint, and genuinely the best answer to A5/FR-042 *in isolation* — but it
  discards every reuse lever: zero reuse of the 77 files under
  `apps/web/src/features/warroom/`, zero reuse of `apps/web/src/ds/`, zero reuse of
  `libs/contracts`' zod DTOs, and `useLiveRoom.ts`'s resync/dedupe protocol reimplemented in Swift.
  A third language with no carve-out and no repo precedent, and FR-047's Windows fast-follow carries
  none of it forward. Electron's `type: 'panel'` closes most of the panel-fidelity gap that is
  Swift's main remaining advantage.
- **Extend the shipped Go `landfall-cli` with a menu-bar GUI.** Superficially attractive since the
  CLI already owns subprocess spawning, stdio MCP, hooks and socket IPC. Rejected on three grounds:
  the spec keeps `landfall-cli` explicitly unmodified as the Minimum tier (spec.md:13, FR-032); the
  Go carve-out is for "a distributed single-binary CLI tool an end user installs and runs directly"
  and a GUI app is not a CLI; and Go has no credible first-class macOS GUI toolkit, so this collapses
  back into embedding a webview anyway.
- **Browser-only panel (PWA, or a route in `apps/web`), no desktop app.** Cheapest possible option,
  satisfies US1 alone, and structurally cannot reach FR-042 (start on login), FR-037/038 (refuse a
  destructive action mid-turn — requires being in the subprocess path), FR-043 (discover harnesses
  on the machine), FR-009 (redact before anything leaves), or FR-041/SC-009.
- **Single-process Electron** (ACP proxy and capture inside the Electron main process). Simpler and
  viable for the Default tier alone, but a proxy living inside a Chromium-hosting process the user
  can quit from the Dock makes FR-040/SC-012's guarantee fragile.

**Reuse targets.** `apps/web/src/features/warroom/hooks/useLiveRoom.ts` (parameterize the transport
base and token source so the same hook runs against the daemon's mirror rather than core-api
directly); `apps/web/src/features/warroom/` (extract into `libs/warroom-ui` — a real narrow-layout
pass plus dependency-injecting the query client and auth, **its own task group, not free**);
`apps/web/src/ds/` (self-contained barrel, imports as-is; verify `fonts.css` resolves under a custom
protocol rather than an HTTP origin); `libs/contracts/` (add the new Edge entities *here* so core-api
and Edge cannot drift); `EDGE_AGENT_INTEGRATION.md` §6.1.1 (reuse the socket-path **hash**
derivation and permission model; `contracts/panel-daemon-ipc.md` states the two narrowings Edge
makes to the path around it); **`apps/core-api/src/tenant-idp/cli-handoff*.ts`** — the shipped
browser-handoff + outbound-poll sign-in (`POST /auth/cli-handoff` → `/auth/cli-handoff/poll`), which
is the real "no new auth mechanism" answer for a desktop client. ⚠️ **Corrected after the senior
design review:** an earlier draft cited §5.2.1's RFC 8252 §7.3 loopback redirect here instead. That
rule is the hosted MCP gateway's RFC 7591 registration policy for the `aud: landfall-mcp` family
this design explicitly rejects — and separately, the CLI **removed** its own loopback listener
because WebKit categorically refuses an https: page's `fetch()` to any http: target
(`internal/auth/login.go`'s header, pin `6d8c3ba`). Do not build a loopback listener.
`specs/20260822-golang-cli-rewrite/contracts/socket-ipc.md:38-46`
(the `sun_path` 104-byte cap — a constraint to inherit, not change);
`apps/web/project.json` (the `nx:run-commands` pattern for a non-Nest app).

**Open risks.**

- **No Apple Developer account and no macOS CI runner exist today — this blocks US5 regardless of
  framework.** `grep -rn "macos-" .github/workflows/` returns nothing; every workflow is Linux. And
  `specs/20260822-golang-cli-rewrite/tasks.md` (~line 54) records that `brew install landfall`
  shipped unsigned and un-notarized, producing a broken symlink until a goreleaser quarantine
  workaround was added, with the durable fix logged as "real code signing + notarization (paid Apple
  Developer account)" — still open. Procurement plus new CI, raised before tasks are sized.
- **EDR/endpoint-security allowlisting is likelier for an Electron app than a native one.**
  Notarizing Electron needs hardened runtime plus `com.apple.security.cs.allow-jit`, and the daemon
  spawns third-party adapter binaries. A JIT-enabled binary spawning subprocesses and opening
  sockets is exactly the shape EDR flags. The spec already defers this (spec.md:48, spec.md:391);
  this choice raises its probability. Plan a stable Team ID, a published bundle identifier and a
  documented process tree from the start.
- **`.pkg` and Squirrel.Mac self-update are not the same channel.** FR-048 accepts either, so pick
  deliberately: ship both targets and self-update, or ship `.pkg` only and hand FR-048 to the
  customer's MDM. Shipping `.pkg` alone while assuming auto-update works is the silent failure.
- **The warroom UI extraction is not free** (77 files assuming a wide layout and inheriting auth +
  TanStack Query context from `apps/web`'s shell).
- **Electron adds Chromium's CVE cadence to this repo** — roughly an 8-week major cadence upstream —
  a real ongoing cost Tauri and Swift do not carry. Worth an explicit maintenance commitment.
  **CLOSED 2026-09-01 (T215): the commitment is made, and it is enforced rather than merely
  written.** `apps/edge/README.md` § "Chromium CVE maintenance commitment" states the bound — bump
  the pinned `electron` major and ship a signed build within **14 days** of an upstream release
  carrying a Chromium security fix that reaches `apps/edge`'s surface, and never let the pin fall
  outside upstream's supported window (latest three majors, ≈24 weeks). Two things there are not
  restatements of this risk: the bound is explicitly on **shipping**, with FR-048's update channel
  named as the only thing that turns a shipped build into an installed one (a desktop fix protects
  nobody who does not install it — the difference from a server fix, and the half a maintenance
  promise usually omits); and `apps/edge/test/chromium-maintenance.spec.ts` asserts the README's
  stated major and `package.json`'s pin agree, so the commitment cannot drift into describing a
  version nobody runs.
- **`type: 'panel'` was verified from documentation and upstream PRs, not a running build.**
  Non-activating panel semantics have had real bugs (electron/electron#35815). Prove it with a
  throwaway spike — panel visible over a full-screen app, focus retained by the harness terminal,
  notification delivered without activation — before US1's panel tasks are sized.
- Footprint is the weakest criterion here and is a judgment call, not a measured one.

---

## R2 — ACP verification for the Full attach tier (Appendix A9)

**Decision.** **Build the Full tier.** `specs/OPEN-WORK.md` gap #7's blocker does not apply to this
design, and adapter coverage is real and current: **39 agents** in the live machine-readable registry
at `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json` (schema 1.0.0), all
versioned within the last month. Ship against **Claude Agent** (`@agentclientprotocol/claude-agent-acp`
0.70.0) and **Codex** (`@agentclientprotocol/codex-acp` 1.7.0) first, with **Cursor** (native
`agent acp`, v2026.08.11) as the cheap third; Gemini CLI 0.57.0 and GitHub Copilot 1.0.82 are
near-zero marginal additions. Stay on `@agentclientprotocol/sdk` **1.4.0**, stable `"."` export only.

Three qualifications the plan carries: **fix A2** (roles inverted — see below), **narrow FR-039**,
and **soften A3**.

**Rationale.**

*The blocker is directional, and the distinction holds.* Gap #7 killed feature 033 because a hosted,
horizontally-scaled Landfall needed to be *invoked through* ACP, and ACP is a client-spawns-agent-subprocess
protocol with nothing for a multi-tenant service to listen on. Here nothing invokes Landfall through
ACP. Every ACP frame stays on one macOS laptop (FR-047): editor ⇄ Edge proxy ⇄ adapter subprocess.
The network hop is Edge's own outbound control-plane connection — topologically identical to what
`landfall serve` has shipped since feature 012 (`EDGE_AGENT_INTEGRATION.md` §6.1, §8.1-8.4:
outbound-only HTTPS plus an outbound WebSocket, "the bridge should not listen on a public network
interface"). I checked the three places it could leak: the control-plane hop is clean; hosted/mobile
participants are structurally excluded from the Full tier forever (consistent with A5/A6, but write
it down as a scope boundary); and **cross-machine session handoff genuinely leaks** — see open risks.

*Gap #7's factual premise has also aged.* It was written 2026-07-31. A Transports Working Group was
announced 2026-04-22 with a draft WebSocket/HTTP RFD; `@agentclientprotocol/sdk` 1.4.0 (published
2026-08-20) ships `./experimental/http-client`, `./experimental/ws-client` and `./experimental/server`,
and the Rust SDK ships `agent-client-protocol-http`. The v1 transports doc still marks Streamable
HTTP "In discussion" and says implementations "SHOULD support stdio whenever possible." So: do not
build on it, but correct gap #7's wording from "no network transport" to "no *stable* network
transport" — the current phrasing reads as a permanent architectural fact and is not one.

*Exactly one adapter is a vendor-SDK wrapper, it is the most likely harness, and A9's fear is weaker
than it looks.* Claude is the one — its README says it "implements an ACP agent by using the official
Claude Agent SDK," pinning `@anthropic-ai/claude-agent-sdk` 0.3.232. A9's warning is correct in the
letter. But reading the shipped code, the fidelity gap is much smaller than "wraps an SDK" implies:
it **spawns the real Claude Code CLI** (`claudeCliPath()` resolves the SDK's native binary, or honours
`CLAUDE_CODE_EXECUTABLE`); it reads the investigator's real config (`settingSources: ["user","project","local"]`,
plus a separate `resolveSettings({settingSources: []})` pass that "picks up MDM sources on macOS and
HKLM/HKCU on Windows"), using "the SDK's `resolveSettings` merge engine so the values we see match
what `query()` would observe"; skills, plugins, subagents, hooks, custom slash commands, MCP servers
and terminals are all present; auth includes "Use Claude Subscription." Real residual deltas, each
worth a task: version-pin drift (0.70.0 pins SDK 0.3.232 from 2026-08-13 while 0.3.251 shipped
2026-08-28); `AskUserQuestion` force-disabled unless the client advertises elicitation form support;
nested subagent transcripts gated on a DRAFT `clientCapabilities._meta["subagent-transcript"]`
capability (Edge is the client, so it can and should advertise it); and TUI-only text leaking as
noise. Codex's adapter wraps the real thing (`@openai/codex` ^0.148.0, co-authored by OpenAI);
Cursor, Gemini CLI and Copilot are first-party native. **Plan against the `agentclientprotocol` org
packages only** — the docs site still links `zed-industries/codex-acp`, which is archived, and both
`zed-industries` packages are stale.

*Mostly a buy — but the forwarding layer itself is a build, and the earlier draft of this block
overstated it (Principle I).* **Correction, applied after the senior design review.** This block
previously claimed ACP has a "first-class **Proxy role**" with its own methods (`proxy/initialize`,
`proxy/successor`) and a Conductor, and plan.md's Constitution Check used that as the buy-over-build
justification for the largest new surface in the feature. **That is RFD-stage, not shipped
protocol.** Verified against the pin: grepping `@agentclientprotocol/sdk@1.4.0` for `proxy/` returns
**zero methods** across `schema/schema.json`, `schema/v2/schema.unstable.json` and all of `dist/`;
the only occurrences of the word anywhere in the package are **18 instances of *proxying*** inside
boilerplate `_meta` descriptions; `Conductor` appears **zero** times. ACP v1 *anticipates* proxies;
it defines no proxy role, so Landfall is not "filling a standard protocol role" — it is
hand-writing a forwarding layer between two shipped connection classes.

What *is* genuinely bought remains substantial, and is what keeps that build modest. The protocol
surface lines up with the FRs better than the spec assumes; verified in the shipped schema:
`session/cancel` (FR-016's immediate interruption, US6-AC4),
`session/request_permission` (FR-037/038 — **the agent asks the client**, so the proxy is
architecturally the right place for guardrails and audit), `session/update` (FR-008 capture),
`terminal/*`, `fs/read_text_file`/`fs/write_text_file`, `session/new|load|resume|fork|list|close|delete`,
`session/set_mode`, and `McpServer` declarations at session setup — which is how A1's zero-config tool
wiring actually happens: the proxy injects Landfall's tool server into every session without touching
the investigator's harness config, satisfying FR-036 by construction. Add to that list
`promptCapabilities.embeddedContext`, which the schema itself nominates as the client's way to
attach referenced context to a prompt — the inbound channel `contracts/acp-extension.md` §2 is
built on, after `_meta` was found not to reach the model (see the correction at the end of this
block).

*One shipped-adapter finding invalidates A3's nominated channel, and it is recorded here because it
changes the design, not just the wording.* In `@agentclientprotocol/claude-agent-acp@0.70.0`,
`promptToClaude()` (`dist/acp-agent.js:6101`) — the function that turns an ACP prompt into what the
model sees — iterates `prompt.prompt` only and **never reads `_meta`**; the `prompt()` handler
(`:973`) reads `params._meta` at exactly two points (`agentFileChangeReportRequestId` at `:997`,
`steering.idleBehavior` at `:1147`), with no generic passthrough. A custom `_meta` key on
`session/prompt` is therefore **silently discarded**. The replacement carrier is a
`ContentBlock::Resource` on `prompt[]`, gated on `embeddedContext` (advertised `true` at
`:697-700`) and rendered by the adapter as a fenced `<context ref="…">…</context>` block
(`:6125-6136`). Two further mechanisms this adapter *does* read, both capability-negotiated and both
missed by the first pass: `_session/steering` (`:61`, registered `:6924`, advertised via
`InitializeResponse._meta.steering.supported` at `:734-737`) injects into a **running** turn at
`priority: "now"` — a better interrupt than `session/cancel` — and `_meta.systemPrompt` at
`session/new` (`:4747-4748`) carries standing session framing.

*Stay in TypeScript.* The proxy/conductor conveniences are Rust-only (`agent-client-protocol-conductor`,
`sacp-proxy`), and as established above they are conveniences around an RFD, not an implementation of
a v1 protocol role. Unpacking `@agentclientprotocol/sdk` 1.4.0 confirms no Proxy or Conductor class in
the TS build — but the stable `"."` export ships both halves a proxy needs, `AgentSideConnection` and
`ClientSideConnection implements Agent`, plus `ndJsonStream` and typed handler registries. Composing
those two is a modest amount of forwarding code — modest, but ours to write and to test.

**Alternatives considered.**

- **Defer the Full tier until ACP's HTTP/WS transport stabilizes.** Waits on something the design
  never needed — a remote transport would let a hosted Landfall *be* an agent, which A2 explicitly
  refuses. Deferring parks the only tier that delivers FR-037, FR-038 and protocol-level interrupt.
- **Revive the Claude Agent SDK streaming-input lane** (issues #196/#242, PR #283). Already measured
  in-repo and it lost on its own evidence: `tools/spikes/agent-sdk-streaming/FINDINGS.md` records
  push at 0-1 ms and interrupt at ~2 ms, but "push is a tie between this lane and the ACP client," it
  "still owns an agent subprocess and its lifecycle, so it does not dodge the ownership question,"
  and "the whole UX surface is ours to build." Also Claude-only by construction.
- **Fork or vendor the per-harness adapters.** Violates A4 and Principle I, and its premise is now
  false: the adapters moved to the neutral `agentclientprotocol` org and the registry lists vendors
  as co-authors (Claude Agent: Anthropic/Zed/JetBrains; Codex: OpenAI/JetBrains/Zed).
- **Build the proxy on the Rust SDK** to get the conductor crates free. A new language in a new
  deployable to buy message forwarding; the TS SDK already ships both proxy halves.
- **Collapse Full into Default — hooks only, no ACP proxy.** Loses the three things US6 exists for:
  `session/request_permission` is the only mechanism where the agent asks Landfall before acting, and
  `session/cancel` is the only hard stop. Hooks are per-vendor, semantically unstable, and fire after
  the fact. It would also give up A1's zero-config tool wiring.
- **Launch on Cursor/Gemini/Copilot only** (first-party native, no SDK-wrapper caveat). Optimizes the
  wrong variable — buys adapter purity, pays in population. Add them, do not lead with them.

**Reuse targets.** `EDGE_AGENT_INTEGRATION.md` §6.1/6.1.1/7.1-7.3/8.1-8.4/12 (the shipped edge
topology the Full tier inherits; add a section documenting the ACP proxy as a third *local* surface
and restate the no-network-listener guarantee to cover it — §5.3's "build optional adapters over the
edge bridge after the portable MCP path works" is now satisfied by adopting ACP);
`tools/spikes/agent-sdk-streaming/FINDINGS.md` (measured behaviour of the same Claude engine the
adapter drives, and it transfers because the adapter spawns the same CLI binary — §1: delivery is
instant but incorporation is discretionary, 68 s in the measured run, so "immediate interruption"
must be `session/cancel`, not a prompt; §2: an interrupted session is indistinguishable from a crash
and queued messages survive an interrupt; §3: the `allowedTools` settings-file shadowing footgun;
§4: room events need an attribution header and "this is shared context, not an instruction");
`libs/vetting/src/quorum.ts` (A10's named target — see R3); `@agentclientprotocol/sdk@1.4.0`;
the two launch adapters plus the registry (which turns harness discovery and adapter currency into a
fetch-and-diff rather than a hardcoded table); `specs/OPEN-WORK.md` (gap #7's wording to correct,
and gap #6's RLS note, which any new control-plane table inherits).

**Open risks.**

- **FR-039 / US6-AC5 is where gap #7 genuinely leaks.** The Claude adapter advertises `loadSession`
  with resume/fork/list/close/delete, but the resume path passes `resume: params.sessionId` straight
  into the SDK, which resolves against *that machine's* local transcript store via a locally-spawned
  binary. There is no wire format for moving a session and no network transport to reach the first
  machine. Narrow FR-039 accordingly (plan.md correction 3).
- **FR-037's guardrail can fail open silently, and this repo already found the defect once.** The
  Claude adapter passes `settingSources: ['user','project','local']`, so the investigator's own
  `~/.claude/settings.json` allow-rules are in effect. `FINDINGS.md` §3 measured exactly this: a bare
  tool name in `allowedTools` auto-approves **before** `canUseTool` is consulted, four tool calls ran
  unbrokered, and "settings-file allow rules shadow the callback the same way and are not visible in
  that warning." If `canUseTool` never fires, no `session/request_permission` reaches Edge and the war
  room believes a destructive command is gated when it is not. Mitigation is the spike's own: **assert
  the permission request was observed**, and treat pre-existing allow-rules as a Full-tier attach
  precondition to *surface* (FR-036 forbids altering their config). Verify empirically against 0.70.0
  before FR-037 is called done — this was inferred from the wiring plus measured SDK behaviour, not
  reproduced end to end through the adapter.
- **Capture completeness (FR-008, SC-002's 90%, US6-AC1) depends on a DRAFT protocol field** — nested
  subagent transcripts are gated on `clientCapabilities._meta['subagent-transcript']`; without it,
  child interactions stay flattened on the root session, and a subagent-heavy workflow is exactly
  where flattening loses the most.
- **Anthropic declined native ACP support**: `anthropics/claude-code` issue #6686 is CLOSED AS NOT
  PLANNED, so the SDK-mediated adapter is the permanent route for Claude, not a stopgap. Survivable
  (Anthropic is a registry co-author), but do not assume a first-party `claude acp serve` arrives.
- **Commercial watch item, deferred not withdrawn.** Zed published that Anthropic would split Claude
  subscription billing into first-party-tools and third-party-agent/SDK pools, naming "anything
  running through ACP, `claude -p`, or other third-party tools," originally effective 2026-06-15; on
  2026-06-16 Anthropic said the change "is not taking effect yet." The adapter already carries a
  `--hide-claude-auth` flag that throws "This integration does not support using claude.ai
  subscriptions." Belongs in US6 pilot planning alongside the deferred EDR question.
- **Version pinning is a live attach-breaking surface** — the spec's own Edge Cases name it. Needs an
  explicit pin-test-promote policy per adapter plus a Default-tier fallback on attach failure
  (FR-040), not latest-always.
- **ACP v2 exists and is moving.** State the targeted version (v1, `PROTOCOL_VERSION 1`) and expect a
  migration inside the product's lifetime.
- **A1's Full-tier cost column is imprecise** in a way that will mislead rollout. "Investigator loses
  their harness's native interface" is ACP's cost, not Landfall's — anyone driving Claude Code through
  Zed or a JetBrains IDE has already paid it. What they lose is the *terminal TUI specifically*; they
  gain their editor's ACP rendering. FR-033 requires stating the tradeoff plainly; state it accurately.

### Adapter-capability matrix — VERIFIED against running adapters (T002, 2026-08-31)

plan.md Prerequisite P3. Measured, not read from documentation: each adapter was launched as a real
subprocess and sent one newline-delimited JSON-RPC `initialize` frame
(`{"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}}`),
and the three fields below were read off its actual `InitializeResponse`. Every pin was taken from
the live registry (`https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, schema
`1.0.0`, 39 agents) using the `agentclientprotocol` org packages only — the ACP docs site still links
the **archived** `zed-industries/codex-acp`. The registry's pins matched tasks.md's exactly, which is
itself a currency check. No authentication was performed and none was needed: `initialize` is the
pre-auth handshake and returns `authMethods` rather than requiring one.

| Adapter | Pin (registry) | `promptCapabilities.embeddedContext` | `_meta.steering.supported` | `loadSession` |
|---|---|---|---|---|
| Claude Agent (`@agentclientprotocol/claude-agent-acp`) | 0.70.0 | **true** | **true** | **true** |
| Codex (`@agentclientprotocol/codex-acp`) | 1.7.0 | **true** | **true** | **true** |
| Gemini CLI (`@google/gemini-cli --acp`) | 0.57.0 | **true** | absent | **true** |
| GitHub Copilot (`@github/copilot --acp`) | 1.0.82 | **true** | absent | **true** |
| Cursor (native `cursor-agent acp`) | 2026.08.11 | **FALSE** | absent | **true** |

Raw responses, trimmed to the fields that matter:

- **Codex 1.7.0** — `agentCapabilities: {auth:{logout:{}}, providers:{}, loadSession:true,
  promptCapabilities:{embeddedContext:true, image:true}, sessionCapabilities:{resume,list,close,delete,
  additionalDirectories,subagents}, mcpCapabilities:{acp:false,http:true,sse:false}}`;
  `_meta: {steering:{supported:true}, goal:{version:1, controlMethod:"_session/goal",
  actions:["set","pause","resume","clear"]}, jetbrains:{…}}`. Codex is the **second** adapter
  confirmed on all three fields, and it advertises a richer `_session/goal` control surface than
  Claude's (`pause`/`resume` as well as `set`/`clear`).
- **Claude Agent 0.70.0** — re-verified rather than assumed: `promptCapabilities:{image:true,
  embeddedContext:true}`, `_meta.steering.supported:true`, `loadSession:true`,
  `sessionCapabilities:{additionalDirectories,close,delete,fork,list,resume}`,
  `agentCapabilities._meta.claudeCode.promptQueueing:true`, `authMethods: []`.
  **`loadSession` was listed as unverified for this adapter and is now confirmed true** — which does
  NOT reopen FR-039: the narrowing stands on where the adapter *resolves* a resumed session (that
  machine's local transcript store, via a locally spawned CLI binary), not on whether it advertises
  the capability.
- **Gemini CLI 0.57.0** — `agentCapabilities:{loadSession:true, promptCapabilities:{image,audio,
  embeddedContext:true}, mcpCapabilities:{http:true,sse:true}}`. **No `_meta` on the response at all.**
- **GitHub Copilot 1.0.82** — `agentCapabilities:{loadSession:true, mcpCapabilities:{http,sse},
  promptCapabilities:{image:true,audio:false,embeddedContext:true}, sessionCapabilities:{close,list}}`.
  No `_meta`.
- **Cursor 2026.08.11** — `agentCapabilities:{loadSession:true, mcpCapabilities:{http,sse},
  promptCapabilities:{audio:false, embeddedContext:FALSE, image:true}, sessionCapabilities:{list}}`.
  No `_meta`, and **no `agentInfo` block either** — the only adapter of the five that omits it, which
  matters for FR-043's discovery and version-pinning story since there is no in-band version to record.

**What this changes, stated plainly:**

1. **Cursor cannot receive inbound shared context through the nominated channel.** §2's entire
   inbound path is a `ContentBlock::Resource` on `prompt[]` gated on `embeddedContext`, and Cursor
   advertises it **false**. Under `contracts/acp-extension.md`'s own rule — never send a custom
   request toward a peer whose capability is unconfirmed — Cursor at the Full tier delivers
   **`available-on-read` only**: the agent reaches shared context by calling Landfall's injected MCP
   tools, and Landfall never pushes context into a prompt. That is a materially different product
   experience from US1/US3's "it just appears", and it must be known before US6 (Phase 8) is
   estimated. Do not lead the Full tier with Cursor; this block's own "add them, do not lead with
   them" now has a concrete reason beyond population.
2. **The preferred mid-turn interrupt exists on two of five adapters.** `_session/steering` at
   `priority:"now"` is available on Claude Agent and Codex only. On Gemini, Copilot and Cursor,
   FR-016's immediate interruption degrades to `session/cancel` — a hard stop that ends the turn
   rather than injecting into it. FR-019's interrupt triggers must therefore be capability-branched
   per session, not written once against steering.
3. **`loadSession` is universal (5/5)** and is the one capability needing no branch — and also the
   one the design deliberately does not lean on, per FR-039's narrowing.
4. **Four of five carry `embeddedContext`**, so §2's inbound channel remains the right primary
   design. The `available-on-read` fallback is not hypothetical, though, and now has a named first
   customer.

**Reproduce:** the probe takes no repo state — spawn the adapter, write one `initialize` frame to
stdin, read the first line carrying `"id":1`. Re-run it whenever a pin moves; "version pinning is a
live attach-breaking surface" is already an open risk above, and this matrix is what makes a pin bump
checkable rather than hopeful.

---

## R3 — `libs/vetting` quorum reuse for Proposal / Agent Signal / Human Vote (US4, Appendix A10)

**Decision.** **Extend `libs/vetting` as the host library, but do NOT extend or parameterize
`meetsCorroborationQuorum`.** Add a sibling module `libs/vetting/src/proposals.ts` exporting a
three-valued `decideProposal(tally, joinedHumans, opts) -> { verdict: 'accepted'|'rejected'|'pending',
humanFor, humanAgainst, required }`, reusing the lib's identity primitives (`voterKey`,
`isAgentActor`, `tallyPositions`, `hasMemberIn`) plus **one additive change** to `ActorTally`.
Concretely: (1) leave `meetsCorroborationQuorum` untouched; (2) add an opposition-side kind split to
`tallyPositions`'s `ActorTally`; (3) put `decideProposal` beside `decideQuarantine`/`decideAdmission`,
for exactly the reason `libs/vetting/src/index.ts:19-24` records for keeping 034 inside this lib
rather than a sibling `libs/context-fabric`; (4) give Agent Signal its own event type and record
shape — never `claim.corroborated` — and enforce FR-025 **structurally** by never passing agent
positions into the tally, asserted by a test mirroring `quorum.spec.ts:135-139`; (5) reuse
`ParticipantActorService.assertHumanDecision()` verbatim on the vote write path for FR-026.

**Separately, and this is the larger half of the work:** the "currently-joined humans" denominator
does not exist anywhere today and must be specified and built as its own task.

**Rationale — five deltas separate what the primitive does from what FR-024-031 asks, and only one
is cheap.**

**Delta 1, decisive: agent votes COUNT today.** `tallyPositions` puts agents into `support`/`net`
(`quorum.ts:76-80`), and `meetsCorroborationQuorum(supporters, humanSupporters, min)` is
`supporters >= min && humanSupporters >= 1` (`quorum.ts:113-115`). One human plus one agent therefore
meets a bar of 2, and `quorum.spec.ts:131-133` asserts that as **desired** behaviour. FR-025 says
agent signals must not count toward quorum at all. "A human is required among the supporters" and
"only humans count" are different rules, and the existing function cannot express the second without
a parameter its own docstring forbids ("No policy value can weaken the human requirement, it is a
fixed conjunct here, not a parameter", `quorum.ts:108-111`) and that `quorum.spec.ts:110-113` tests
for the *absence* of. Adding such a parameter recreates the "two different agent-alone guards" drift
the module header says it was extracted to prevent (`quorum.ts:5-14`).

**Delta 2, structural blocker: `ActorTally.byKind` counts SUPPORTING actors only.** The `else` branch
increments `oppose` and nothing else (`quorum.ts:81-83`). A majority rule must count human NO votes,
and that number is simply not in the type. A data-shape gap, not a threshold setting.

**Delta 3: shape of the answer.** `meetsCorroborationQuorum` returns a boolean for one direction;
`decideQuarantine` returns `{quarantine, trigger?}`. Neither can express REJECTED, which FR-031 needs
as a first-class outcome to route an interruption to anyone working a contradicted line (spec.md:136,
261). Simple majority is genuinely three-valued.

**Delta 4: different entity, lifecycle, consequence.** `rg implicated` across the repo hits only spec
prose, so Proposal is new. Claims are `staged|admitted|withdrawn`, context items are
`clean|flagged|quarantined|restored`, and both decide *membership in shared context*.
`admission.service.ts:16-19` states outright that admission "is NOT approval" and that the service is
deliberately structurally incapable of touching approval state. FR-026 says human votes MUST change
incident state, so a Proposal verdict is the thing 034 was explicitly built not to be. Admission is
also sticky (`claims.ts:15-20`) whereas a Proposal is one-shot with a withdraw race already listed as
an edge case (spec.md:224).

**Delta 5:** `Corroboration` is `{claimSeq, position, actor, reason?, at}` (`types.ts:361-368`) with
no confidence and no examined-artifacts fields, and `positionEvent` emits the *same* event type for
humans and agents discriminated only by `actor.kind` (`events.ts:200-211`). FR-024 requires separate
record types and FR-050 requires them structurally separable in the export.

So the quorum **arithmetic** is not where reuse pays — `decideQuarantine` is 52 lines and
`meetsCorroborationQuorum` is a two-line body. Reuse pays in the **identity and event discipline**
around it, which took two features plus a shipped-bug fix (#249) to get right: `voterKey` collapsing a
person's direct vote and their bridge's vote into one voter (`types.ts:587-592`, with
`libs/vetting/test/bridge-quorum.spec.ts` already the test for US8 scenario 2's "counts once");
`ParticipantActorService` resolving who is speaking server-side, whose header documents precisely the
failure FR-025 exists to prevent; and the append-attributed-event → re-project → append-derived-transition
pattern in `AdmissionService.position()`.

One more reason a separate decision path is required rather than a mode of `projectClaims`: 034's
entire surface is default-OFF (`ADMISSION_GATE_ENABLED=false`, `.env.example:85`), and the
`!gateEnabled` branch admits every claim unconditionally (`claims.ts:288-291`). A Proposal built as a
claim variant would **silently auto-accept every proposal in every environment where that flag is
off, which today is all of them.**

**Alternatives considered.**

- **Add `countAgents: false` / `humanOnly: true` to `meetsCorroborationQuorum`** (the literal reading
  of A10). The function's contract is that the human requirement cannot become a policy value, and
  `quorum.spec.ts:110-113` asserts no argument can disable it. A mode flag makes one function answer
  two contradictory questions on the same call site — the exact drift `quorum.ts:5-14` was extracted
  to prevent. It also solves neither Delta 2 nor Delta 3.
- **Call it degenerately**: `meetsCorroborationQuorum(humanFor, humanFor, floor(joined/2)+1)`. Compiles
  and passes for ACCEPT only. Passing the same value as both arguments is a tell that the abstraction
  does not fit; it silently discards every opposing vote, has no REJECT equivalent, and leaves the
  agent-exclusion rule implicit at the call site.
- **Model a Proposal as a new `ClaimClass` and reuse `decideAdmission`.** Wrong decision, wrong
  consequence, wrong default — see Delta 4, plus it inherits `ADMISSION_GATE_ENABLED=false`.
- **A fresh, self-contained quorum module in the new Edge code.** Rebuilds `voterKey` and the
  human/agent classification, reintroducing the bridge double-vote hazard (US8 scenario 2) and the
  agent-vote-labelled-as-human hazard (`participant-actor.service.ts:1-45`, a real shipped bug, #249)
  from scratch — and **both fail silently**: a proposal simply reaches quorum sooner than it should,
  in a room where people are deciding under pressure.
- **A separate `libs/proposals` package.** `index.ts:19-24` records the 034 decision verbatim: a
  sibling lib was rejected because "two libs guarantee two quorum implementations," with
  promotion/quarantine drift named as the top risk.

**Reuse targets.** `libs/vetting/src/types.ts` (`voterKey`:587-592, `isAgentActor`:595, `isHumanKind`:600 —
additive new interfaces only, appended in a delimited section the way 034's own block was);
`libs/vetting/src/quorum.ts` (`tallyPositions`:60-87 is FR-028 already implemented and tested — **one**
additive change, `byKindOppose` alongside `byKind`, leaving `byKind`/`support`/`oppose`/`net`/`distinct`
byte-identical so `decideQuarantine`, `decideAdmission`, `computeTally` and `attention.ts` are
untouched); `libs/vetting/src/policy.ts` (the template for a pure, total, never-throwing decision
function — copy the *shape*, not the rule); `apps/core-api/src/vetting/participant-actor.service.ts`
(`assertHumanDecision`:92-96 is FR-026 implemented — reuse as-is, never reimplement: a client-supplied
kind must never be trusted and this is the one place that is enforced);
`apps/core-api/src/vetting/admission.service.ts` (the event-sourced write pattern — a new
`ProposalsService` mirrors it); `libs/vetting/test/bridge-quorum.spec.ts` (extend with the same
scenarios against `decideProposal` so the vote-once guarantee is *asserted* on the new path, not
assumed inherited); `libs/vetting/src/attention.ts` (the stated discipline that a notification layer
must DERIVE from the gates' projections and own no quorum rule of its own — the model FR-015/FR-023's
router must follow; `votesAwaited`:198-224 is the natural place to surface an open Proposal).

**Open risks.**

- **The spec's own premise is wrong and should be corrected before `/speckit.plan` output is
  inherited.** spec.md:44 and spec.md:438 both call simple-majority "consistent with `libs/vetting`'s
  existing human-required corroboration pattern." It is not (Delta 1). Leaving the wording invites a
  plan that reuses the wrong function.
- **There is no authoritative "currently-joined humans" set anywhere**, so FR-030's denominator is
  entirely new build and is the largest piece of this work. `projectPresence` skips any participant
  lacking BOTH ids (`libs/edge-consolidation/src/projections.ts:43`), making it a roster of
  human-plus-edge-agent *pairs*, not of humans; `RoomStateService`'s live store defaults `kind` to
  `'agent'` with a 24 h TTL (`room-state.port.ts:105,172`); there is no `IncidentParticipant` model in
  `schema.prisma`. **A web-only human investigator with no edge agent is invisible to every roster
  that exists.**
- **A majority whose denominator moves during the vote is a correctness hazard the spec has not
  resolved**: a proposal can flip from accepted to pending purely because someone joined or dropped,
  with no vote cast. Decide explicitly whether the denominator is snapshotted at open time or
  evaluated live, and record it; either choice must be replayable under Principle IV, so "whatever the
  roster says right now" is not admissible without a stored snapshot event.
- **Simple majority has no forcing function.** Five joined humans, two votes ⇒ pending indefinitely.
  No timeout, abstention rule, or participation floor is defined, and unlike 034 there is no
  freshness/decay machinery to fall back on.
- **Both existing consumers of this lib are default-OFF in every environment**, so its integration
  paths are comparatively unexercised. Budget real integration coverage for the proposal path.
- **The residual at `participant-actor.service.ts:36-45` applies directly to FR-025**: an agent that
  omits `agentInstanceId` is attributed to its owning human and would have its signal counted as that
  human's vote. A standing property of the edge surface (feature 006 INV-1), but FR-025 makes it
  materially worse because Edge's premise is that agents produce signals continuously. Close it (a
  `for: 'agent'` token claim at redeem time) or explicitly re-record it as accepted.

  **RESOLVED 2026-08-31 (T116) — the AMPLIFICATION is closed, the BASE residual is re-recorded as
  accepted, and the two are different things.** Splitting them is the whole content of this
  resolution, because "close it or accept it" reads as one decision and is in fact two:

  - **Closed, structurally: an agent's continuous stream of positions can no longer be miscounted as
    human votes, whatever its attribution.** `POST …/edge/proposals/:id/signal` writes
    `proposal.signal`, a *different event type* with a different payload shape, and
    `tallyHumanVotes` folds `proposal.voted` **only** — so no agent position reaches a tally by any
    path, attributed or misattributed. The route additionally **refuses** a caller who does not
    resolve to `kind: 'agent'` (`ProposalsService.signal`), so an agent that omitted its instance id
    gets a 403 rather than having its evidence silently filed under a person's name. This is the half
    Edge *introduced* — "agents produce signals continuously" — and it is closed by construction
    rather than by a check somebody has to remember.
  - **Accepted, and re-recorded rather than papered over: an agent holding its human's edge session
    and omitting `agentInstanceId` can still cast a VOTE that is recorded as that human's.** That is
    feature 006's INV-1 verbatim (`humanActorId` is trusted from the session; a delegated session can
    already post findings as its human), it is unchanged by this feature, and it is not narrower than
    the edge surface it has always applied to. Closing it needs the token itself to say *"an agent
    holds me"* — a `for: 'agent'` claim minted at redeem time in `edge-share.service.ts` — which
    **changes the token family and therefore the CLI contract**, and FR-032 binds this feature to
    leaving the shipped CLI unmodified. So it is a separate, cross-repo change, on the two-PR rhythm
    every CLI-touching feature since 050 has used, not something to smuggle in here.
  - **What makes the acceptance tolerable rather than merely convenient:** the residual requires an
    agent to *omit* the id it is issued at join and that every other Edge call path already sends,
    and the result is one vote attributed to the human whose credential it is holding — not a quorum
    of agents outvoting a room. FR-025's catastrophic case (correlated model guesses reading as
    independent corroboration) runs entirely through the signal path, which is closed above.

---

## R4 — `libs/scribe` reuse for the Post-Incident Record (US7)

**Decision.** **EXTEND `buildPostmortem`/`PostmortemDraft`** — it stays the single post-incident
record projection; do **not** build a second parallel record. But do not put the new decision logic
inside `postmortem.ts` either. Follow the precedent features 029/034/113 already established in that
file: the domain projection **and its section builder** live in the lib that owns the domain,
`postmortem.ts` imports the builder and folds in one optional section, and `libs/scribe/src/types.ts`
re-exports the section type. Three things are needed: (1) new optional sections on `PostmortemDraft` —
`decisions` (Proposal/Vote/Signal), `ruledOut` (lines with windows), `ownership` (line claims) — built
outside scribe; (2) small additive fields on existing types (`TimelineEntry.actorKind`, display-name
resolution for `RemediationLedgerEntry.approvedBy`/`executor`, new switch cases for the Edge capture
vocabulary); (3) a genuinely new **redaction + export boundary** in `apps/core-api/src/scribe/` for
FR-051, which has zero coverage today.

FR-049 is largely already satisfied for existing event vocabularies. FR-050 is **half** satisfied —
the per-voter identity and human/agent split exist upstream in the vetting projections but are
deliberately flattened away by the two section builders. **FR-051 is not satisfied at all, anywhere.**

**Rationale.**

*Already covered.* `buildPostmortem(incidentId, events)` (`postmortem.ts:31`) is a pure, total,
deterministic fold locked by a whole-object `toEqual` determinism test
(`libs/scribe/test/postmortem.spec.ts:327`), served read-only at
`GET /o/:slug/incidents/:incidentId/postmortem`. `PostmortemDraft.timeline` (`types.ts:41-47,124`) is
US7-AS1's timeline; `ParticipantSection` keyed `humanActorId::agentInstanceId` (`libs/scribe/src/postmortem.ts:128`,
key reused at `:220` for artifacts) is "what each participant investigated," with the central
diagnosis agent getting its own section exactly like a human (`postmortem.ts:54-66`).
`ParticipantSection.kind: 'member'|'guest'|'agent'` (`types.ts:62`) already carries FR-050's
human-vs-agent distinction at *participant* granularity. `RemediationLedgerEntry`
(`postmortem.ts:149-180`) is a proposal ledger — but only for *remediation* proposals, not the spec's
implicated-resource Proposal. `wrongContext` (via `buildWrongContextSummary`) and
`consideredNotAdmitted` (via `appendix.ts`) are adjacent ruled-out material, folded at
`postmortem.ts:277-291`.

*Genuinely new.* (a) **Proposal/Vote/Signal with a verdict** — vetting's `Claim` (`types.ts:313`) is
nearest but differs precisely where FR-025 cares: `decideAdmission` counts AGENT corroborations into
`effectiveCorroborators` (`admission.ts:127-139,182`) and only requires ≥1 human somewhere in the
chain. Reusable as-is: `tallyPositions` (giving FR-028 free), `humanSupport`, `voterKey`. Not
reusable: `decideAdmission`'s evidence lattice. (b) **Ownership claim over a line** — nothing in the
repo models it (grep for `ownershipClaim`/`lineOfInvestigation` returns nothing); closest is
`projectActivitySummary`'s advisory "doing" string (`projections.ts:95`), which is non-exclusive,
unarbitrated and not retained. **Name collision**: `Claim` in `@landfall/vetting` already means an
evidentiary assertion. (c) **Timing windows (FR-006 / US7-AS3)** — `TimelineEntry` has no window
field; the underlying timestamps exist (`AdmissionDecision.at`, `QuarantineDecision.at`) but *both
section builders discard them*: `summary.ts:15-19` collapses quarantine-then-restore to a
`contested: boolean`, and `appendix.ts:23-33` maps five fields with no timestamps. (d) **FR-050 at
DECISION granularity** — `WrongContextSummaryEntry.voteOutcome` is a flattened string "3 concur / 1
dissent" (`summary.ts:12`) that throws away the human/agent split its own source already has
(`ConfidenceTally.concurByKind`) and never names a voter; `ConsideredNotAdmittedEntry` drops
`Claim.positions` (the `Corroboration[]` carrying a full `ActorRef` per voter) entirely. Separately,
`RemediationLedgerEntry.approvedBy`/`executor` are **raw payload id strings**
(`postmortem.ts:161,168`) rendered raw in the UI, violating the codebase's own display-name-never-raw-id
rule that `libs/vetting/src/appendix.ts:28` and `libs/vetting/src/claims.ts:75-76` both enforce. (e) **FR-051 redaction — zero coverage**:
`buildPostmortem` copies payload text verbatim (`s(p.text)` at `postmortem.ts:76`; the voice digest is
verbatim **by design**, `postmortem.ts:364-389`), the controller returns the draft unfiltered, and the
store itself is unredacted (`incidents.service.ts:263-289` persists payloads as-is with no secret
filter). The only redactors in the repo are `libs/mcp-gateway/src/redact.ts` and
`libs/product-analytics/src/redact.ts`. (f) **Export** — there is none; `apps/web/src/pages/PostmortemPage.tsx:291`'s own
footer says "export/publish is a later feature."

*Why extend rather than layer a second projection.* `postmortem.ts` is already the established
consumer-of-owning-libs seam — its header names four event vocabularies it reads, and 029/034/113 each
added a section without adding a second record. A parallel Edge record would re-derive root cause,
participants and timeline from the same events and drift the moment either changes. It also
contradicts FR-049's own "a post-incident record", singular.

**Alternatives considered.** A new standalone `libs/edge-record` projection (two records that both
re-derive the same things — guaranteed drift, abandons the 029/034/113 precedent visible at
`postmortem.ts:277-297`); folding the quorum and arbitration logic into `buildPostmortem`'s switch
(its own comments at lines 40-49 and 244-248 say the quorum/admission logic "lives in
`@landfall/vetting` (single source of truth); here we only note that vetting activity occurred," and
`quorum.ts`'s header records that it was *extracted* precisely because the same rule had drifted into
two inline implementations); reusing `decideAdmission` verbatim as the Proposal verdict (counts agent
corroborations, wrong denominator); piping the draft through `mcp-gateway`'s `serializeToolResult`
(its `RAW_ID_KEYS` set at `redact.ts:56-69` drops `humanactorid`/`remediationid`/`incidentid` — keys
the draft legitimately carries — and `assertNoRawIdentifiers` would **throw on
`PostmortemDraft.incidentId` today**); treating FR-051 as met by FR-009's edge-side redaction (chat,
voice and telemetry event families predate Edge and never pass an edge redactor); representing
Proposals as extra `TimelineEntry` rows (`{seq, at, kind, text, actor}` with a bare id string and no
kind cannot carry FR-050's structural distinction or FR-006's window).

**Reuse targets.** `libs/scribe/src/postmortem.ts` (add switch cases for the Edge capture vocabulary,
stamp `actorKind` onto `timeline.push` calls, resolve `approvedBy`/`executor` to display names, add
three conditional folds mirroring the `hasVetting`/`hasClaims` pattern at 244-248);
`libs/scribe/src/types.ts` (its section-optionality convention: optional when *absence* is meaningful,
non-optional when empty is ordinary — the artifacts docblock at 126-135);
`libs/vetting/src/quorum.ts` (nothing changes for FR-027/FR-028 — `voterKey` dedupe gives one-live-vote
free); `libs/vetting/src/appendix.ts` (the canonical "section builder lives in the owning lib" pattern,
plus the display-name rule at line 28 and the explicit-empty-note convention);
`libs/vetting/src/summary.ts` (widen `voteOutcomeStr` for FR-050 and `wasContested` for FR-006);
`libs/mcp-gateway/src/redact.ts` (reuse the **detectors and the fail-closed posture**, not the
function — `RedactionViolation` deliberately carries no sample of the offending value);
`libs/edge-consolidation/src/projections.ts` (`projectPresence`:36 is the natural source for FR-030's
denominator; nothing here models *exclusive* ownership); `apps/core-api/src/scribe/scribe.service.ts`
(where the FR-051 redaction boundary and the export surface belong — the projection stays pure, the
service owns redact-then-serialize, matching how `mapping.ts` owns `serializeToolResult`);
`apps/web/src/api/warroom.ts:232` (the hand-written `Postmortem` mirror).

**Open risks.**

- **FR-051 says "no unredacted secrets OR customer data."** There is a reusable secret/identifier
  detector but **nothing anywhere detects customer data/PII**, and the class is unbounded. Scope this
  explicitly (secrets + identifiers enforced structurally; customer data handled by FR-009's edge
  redactor plus a human review gate) or record a deviation — otherwise SC-007's "zero across a full
  test corpus" is unfalsifiable.
- **The voice digest is copied verbatim BY DESIGN** (`postmortem.ts:364-389`: "Text is copied
  verbatim — untrusted conversation data folded into the draft, never interpreted (constitution V)").
  Redacting it at the record boundary is in direct tension with that invariant and with 020d's tests.
  Needs an explicit decision, not a silent regex pass.
- **Name collision** (`Claim`): both would appear in the same record. Rename before `/speckit.tasks` —
  data-model.md adopts **`LineClaim`** for the ownership entity.
- **FR-030's denominator is time-varying, but a record must reproduce the verdict deterministically.**
  Materialize the verdict as a timeline event carrying the denominator snapshot (the 034
  `outcomeSnapshot` precedent, `types.ts:464`) rather than recomputing at record time — otherwise
  `buildPostmortem` stops being a pure fold and `postmortem.spec.ts:327` breaks.
- **The web `Postmortem` type already lags the server projection by two shipped sections** (artifacts/113,
  onCall/028, plus timeline). Extending the draft does **not** make the record visible; budget the
  mirror + `PostmortemPage.tsx` edits, or move the type into `libs/contracts`.
- **No export artifact exists.** If SC-013's "available" means an exported, redacted document, that is
  net-new build, not an extension.
- **FR-049's completeness depends on which event types Edge capture emits.** Reusing the `edge.*`
  vocabulary that `ParticipantSection` already keys on is cheaper and safer than new types; state the
  choice.

---

## R5 — Realtime sync and control-plane connection reuse (FR-001–007)

**Decision.** Landfall Edge **MUST reuse the existing edge-session credential and the existing
`/realtime` Socket.IO gateway verbatim.** No second gateway, no second namespace, no new token
family. Specifically: **credential** = `EdgeShareService.mint`/`redeem` unchanged (single-use 15 min
ticket behind an opaque `/j/<code>`, redeemed for an 8 h `aud: landfall-edge` session carrying
`edge:{slug,incidentId}`), which already authenticates both REST via `SessionAuthGuard` and the WS
handshake via `RealtimeGateway.handleConnection`; **transport** = the same `/realtime` namespace, same
`incident.subscribe`/`incident.event`/`resync {sinceSeq}` contract, same `tenant:<tid>:incident:<iid>`
room, same `@socket.io/redis-adapter` fan-out; **local-first hydration** = the shipped
`GET .../edge/context/frame` (returning `version`/`asOfSeq` plus an established-vs-working-theory
brief and participants) chained into `GET .../edge/context/delta?sinceVersion=` — exactly FR-004 and
FR-007's shape, already cursor-chain tested.

Four narrow **additive** changes are then required, because the current push path was only ever built
for the web UI:

**A. Apply the mandatory agent-context filter on the push path.** `context-filter.ts:20` documents the
required composition `admittedOnly(excludeQuarantined(timeline), viewer, opts)` and warns: "If you add
a new place that assembles context for an agent, it MUST call this same composition." Four call sites
honour it (`incidents.controller.ts:170`, `edge/room-state.port.ts:251`, `diagnosis/diagnosis.service.ts:181`,
`diagnosis/chat-reaction.service.ts:250`). **The realtime path honours it nowhere**:
`realtime.gateway.ts:239` replays a bare `getTimeline`, and `realtime.publisher.ts:40-59` broadcasts
the raw `TimelineEvent`. Benign today only because the sole WS consumer is `apps/web`, which filters
client-side (`ChatStream.tsx:192`). An Edge mirror fed by push is precisely "a new place that assembles
context for an agent."

**B. Add per-viewer classification and per-participant addressing at the push seam.** Promote the
shipped, pure `classifyEvent` (`libs/context-frame/src/delta.ts:71`) from pull-only to shared and stamp
its class onto delivered events. It already gives FR-017 free (`isOwnEvent` returns `routine`, checked
first and unconditionally, line 77) and FR-022 free (`byNameOf`, line 51). FR-018 additionally needs a
per-participant room; today `incidentRoom(tenantId, incidentId)` is the only key and
`realtime.publisher.ts:61-73` records "constructed no other way (GR-004)" as a deliberate invariant, so
this is a conscious widening, not an oversight to route around.

**C. Thread a CLIENT-supplied idempotency key** through `EdgeController.contribute` → `EdgeService.append`
→ the driver parameter that already exists. The storage side is fully built
(`ContextAppendIdempotency`, `schema.prisma:971`, `@@unique([incidentId, idempotencyKey])`;
advisory-lock plus replay-returns-original in `postgres-context-driver.ts:235-300`). The wiring is not:
`EdgeService.append` mints `randomUUID()` per call (`edge.service.ts:387`) and the controller accepts no
key, so the mechanism only protects the driver's own internal retries. **A client retrying after a
timeout duplicates the entry today**, breaking FR-003 and FR-010.

**D. Push `sinceSeq` into the SQL.** `getTimelineByTenant` supports `throughSeq` and `types` but no
`sinceSeq`, so `onResync` loads the whole timeline and filters in JS one `client.emit` at a time
(`realtime.gateway.ts:239-244`). CLAUDE.md records a real 3-agent incident producing 2,034 events, and
FR-008 capture increases volume; SC-001 wants context inside 5 s.

**Rationale.** `EDGE_AGENT_INTEGRATION.md` §6.2/§7/§8 is mostly **shipped, not aspirational**, and each
claim was verified against source. Real today: FR-001 (`timeline_events` with
`@@unique([incidentId, seq])`, seq server-assigned as `MAX(seq)+1` in one transaction under
`withTenant` with an optional `expectedSeq` OCC check); FR-002 (`RealtimePublisher.publishIncidentEvent`
→ `incidentRoom`, with `RedisIoAdapter` wiring `@socket.io/redis-adapter` — proven, not asserted:
`test/integration/realtime.integration-spec.ts:110` "delivers an event appended on A to a subscriber on
B within 2s", and a split topology already exists via `REALTIME_MODE=remote`); FR-003
(`RealtimeGateway.onResync`:216-245 rejoins the room **before** replaying, commented "Rejoin first so no
live event appended during replay is lost", with the client half real in `useLiveRoom.ts:38,61-62,118,122`);
the edge session and ticket exchange (single-use is event-sourced as `edge.ticket.redeemed {jti}` under
optimistic concurrency, so two concurrent redeems race on seq and the loser sees the winner's event —
no shared mutable store needed, correct across replicas); FR-004/FR-007 (`readFrame` composes timeline,
admission gate, presence-with-durable-fallback and projected state with `version = asOfSeq + 1`, ordering
established facts ahead of working theories via `assembleFrame`); and partial FR-015/017/022
(`libs/context-frame/src/delta.ts` is a genuine per-viewer 3-class relevance function, already shipped
and pure — better aligned to this spec than expected, just wired to the wrong side of the connection).

Not real today, each a specific plan obligation: push is a uniform broadcast (nothing scores per
participant at delivery, nothing carries a delivery urgency, nothing can address one participant — FR-015,
016, 018 have no push-side implementation); the filter gap (A); client idempotency unwired (C — §8.3's
"Every command needs an idempotency key" is documented intent that never reached the HTTP boundary);
**FR-006 has no general mechanism** — searching `apps/core-api/src` and `libs` for validity windows and
supersession finds only per-family latest-wins (`agent.remediation.superseded`,
`context.quarantined`/`restored`, `claim.demoted`), none recording the *window* in which a fact held, and
US7 AC3 depends on it; and FR-020's interrupt ceiling has no counterpart anywhere.

Constitution: reuse-over-build at every point (I); state stays external and replica-agnostic (III);
event log stays truth (IV); no new service (VI, and CLAUDE.md's explicit "Do not reintroduce a service
without a route"). **Item A is a Principle II fix, not just a feature** — it closes a real trust-boundary
hole that stayed harmless only because the current consumer happened to be a browser.

**Alternatives considered.** A dedicated Edge control-plane gateway as a new deployable (contradicts the
`apps/gateway`/`apps/billing` precedent, and the scale escape hatch already exists as configuration —
`REALTIME_MODE=remote`, proven by `realtime-split.integration-spec.ts:99,106`); a second namespace such
as `/edge` (two independent handshake auth paths that must agree forever — `realtime.gateway.ts:116-122`
makes the argument itself, and feature 043's SC-010 forbids a second divergent verification path); the
hosted MCP gateway's `aud: landfall-mcp` token family (wrong credential class by design — distinct
signing key, 30-minute TTL, pinned to one resource URL, "refused by every other interface in the
platform", six read-only capabilities; it exists for third-party assistant clients that cannot run a
local process); push everything uniformly and filter locally (cannot satisfy FR-018, makes FR-020
unenforceable, and — more seriously — relevance and *visibility* are entangled: `classifyEvent` operates
on input the caller must already have filtered, so shipping the unfiltered stream to the endpoint inverts
the chokepoint 034 exists to guarantee); SSE or long-poll (loses the cross-instance guarantee and the
bidirectional `resync`); a parallel Edge event store (§6.2 forbids it explicitly, and the shipped code
obeys — `attemptAppend` calls `appendEventInTx` inside the *same* transaction, with a review note
recording that bypassing the wrapper once silently dropped the realtime publish).

**Reuse targets.** `apps/core-api/src/edge/edge-share.service.ts` (nothing changes; confirm only that an
8 h TTL suits a long incident with a Full-tier handoff); `apps/core-api/src/realtime/realtime.gateway.ts`
(two changes: apply the vetting composition on resync; push `sinceSeq` to SQL and batch the emit);
`apps/core-api/src/realtime/realtime.publisher.ts` (the single fan-out seam — add a per-viewer delivery
path alongside the room broadcast, keeping `incident.event` intact so `apps/web` needs no change; note
`publishVoicePartial`/`publishPresenceUpdated` establish the pattern for non-durable broadcasts);
`libs/context-frame/src/delta.ts` (promote to shared; two substantive additions — FR-023 has no
counterpart, since `SUBSTANTIVE_TYPES` treats `edge.finding` and `agent.hypothesis.raised` identically,
and FR-016's three *urgencies* are a different axis from `DeltaClass`'s three *relevance classes*);
`apps/core-api/src/vetting/context-filter.ts` (no change to the filter — it gains two new call sites;
**the highest-value item in this topic**, because reusing the gateway without it is the one way this
design could ship a genuine safety regression rather than merely a missing feature);
`apps/core-api/src/edge/room-state.port.ts` (nothing structural — Edge hydrates from `context/frame`,
chains `asOfSeq` into `sinceVersion`, then follows push, falling back to polling exactly as
`useLiveRoom.ts` degrades; confirm the mirror surfaces `freshnessMs` for FR-004's "marked with its age");
`apps/core-api/src/edge/postgres-context-driver.ts` (nothing in the file — the `idempotencyKey` parameter
it already accepts must simply be fed a client-supplied value);
`apps/core-api/src/incidents/incidents.service.ts` (add a `sinceSeq` predicate — `types` was added for
exactly this reason, so the precedent and the shape both exist);
`apps/web/src/features/warroom/hooks/useLiveRoom.ts` (read it as the **specification** for the daemon's
mirror loop — the `error`-means-disconnect handling at 89-93 and the connect-time refetch at 66-72 are
both hard-won); `apps/core-api/src/realtime/redis-io.adapter.ts` (read before assuming anything about
origins — it overrides the decorator's placeholder `origin: true` with the config-driven allow-list at
65-88).

**Open risks.**

- **Submodule uninitialized** — nothing about `landfall serve`'s actual local cache, cursor durability,
  offline queue or hook query socket was verified from source here.
- **SECURITY, highest priority: the realtime push path applies no quarantine or admission filter**
  (enumerated call sites above). Treat as a required fix in the same change, not a follow-up.
- **FR-016's urgencies and `DeltaClass`'s classes are different axes** that happen to both have three
  values. A 1:1 mapping is tempting and probably wrong: `addressed` currently includes every
  `status.changed` and `severity.changed`, which FR-019 would only *sometimes* make an interruption.
- **`SUBSTANTIVE_TYPES`/`ADDRESSED_INCIDENT_TYPES` are hardcoded allow-lists** (`delta.ts:13-25`), and
  `classifyEvent` returns `routine` for anything unlisted — every new capture event type defaults to
  invisible-in-the-delta. A quiet correctness trap for SC-002: events would land on the timeline and
  still never surface to a teammate.
- **FR-006 is genuinely new build** — size it as such.
- **FR-020's ceiling needs a deliberate durability choice.** Recommend durable (a timeline event,
  replayable, correct across replicas and restarts). Note that feature 116 moved presence *off* the
  durable timeline precisely because heartbeats were 98.6% of one real incident's events — so reusing
  the presence store here would reuse the wrong half of that decision.
- **Guest edge sessions cannot use realtime at all.** `RealtimeGateway.authorize`:271-284 requires an
  active `Membership` row for `state.sub`, but a guest's subject is `guest:<uuid>`
  (`edge-share.service.ts:178`) with no `User` or `Membership` row. Guests are REST-only today. Either
  widen `authorize` for edge-scoped guest sockets or state explicitly that guests are out of scope for
  push.
- **`presence.updated` is deliberately NOT authoritative** — a receiver should invalidate and refetch,
  because only `EdgeService.getPresence` knows how to fall back to durable join/left identity. A mirror
  that caches the broadcast payload directly will drift from the server's view of who is present, which
  matters for FR-030's denominator.
- **Widening the room key is tenant-isolation-adjacent** — any per-participant room needs its own
  isolation test proving a participant in tenant A can never be addressed from tenant B, and must
  resolve tenancy through `resolveTenantIdBySlug` + `withTenant` (dev runs as `landfall_app`, so RLS is
  enforced and a bare by-slug read matches zero rows).
- **Not verified**: whether a non-browser desktop client's WS handshake passes `buildCorsOriginCheck`
  (`redis-io.adapter.ts:77-80`). Worth a five-minute check before the plan assumes the transport is free.

---

## R6 — Local capture, redaction, and encrypted local-mirror storage (FR-008–014)

**Decision.** *First, a provenance correction that changes this topic's premise.* The main checkout's
`external/landfall-cli` **working tree** is at `a5f8399` (v0.5.0-1, the old Node CLI), but its object
store contains the worktree's pin, and `git log a5f8399..6d8c3ba` shows the pin is far ahead and on a
rewritten implementation: `5ac3f55` Go/Cobra/Viper rewrite, `5e698b4` delete the Node implementation,
`60e470b` background war-room bridge (spool, mirror, worker), `1faf0c7` activity lane + redaction +
vetting, `a325998` short join links + structured widgets, `6d8c3ba` bridge-mode instructions.

*Second, the topic's "intended vs. actually implemented" premise is half wrong.* At the pinned commit,
§12.1 local redaction, §6.1's durable cursor and §6.1's local cache are all **built and unit-tested**.
What is genuinely absent is narrower: **encryption at rest, any age-based retention/purge, and automatic
(unreported) capture.**

Shipped at `6d8c3ba`: `internal/spool/redact.go` — real content-level redaction, five regex families
(bearer tokens; vendor-prefixed keys `sk-`/`ghp_`/`gho_`/`github_pat_`/`xox[baprs]-`/`AKIA`;
`key=value` secret assignments; URLs with inline credentials; PEM private-key blocks), applied **at
accept time, before the entry touches disk**, with the reason stated (an entry survives crash, restart
and reboot, so redacting on the way out would durably store the raw credential); `looksRedacted`/`anyRedacted`
set `Entry.Redacted` so the responder is told rather than silently rewritten, and **refs are checked as
well as text** because "a hand-off's TEXT can be perfectly clean while a ref carries a URL with inline
credentials." Its own doc comment disclaims completeness: "a safety net for the obvious cases, not a DLP
engine… It cannot catch a secret that does not look like one." `internal/spool/spool.go` — append-only
JSONL per incident, `fsync` per write, last-record-wins fold, torn trailing line discarded; state machine
Queued → Publishing → Published/Abandoned with `Claim` *before* the network call so a crash reads as
"outcome unknown"; `Compact` via temp-file + rename; bounded at `Max = 50` and **refuses** (`ErrFull`)
rather than dropping; `stateDir` uses `XDG_STATE_HOME`/`~/.local/state`, explicitly **not**
`XDG_RUNTIME_DIR` ("tmpfs, wiped on reboot… catastrophic for a queue whose entire job is surviving one");
`0700`/`0600`; `Entry.CreatedAt` already exists, so an age-based reaper has its field.
`internal/mirror/mirror.go` — durable local materialization idempotent by seq, doing two jobs (crash
reconciliation via `FindOwn(agentInstanceID, text, minSeq)`, and local reads), recording the **verified
server fact** that the edge write endpoints accept no client-supplied idempotency key, and using
`GetUpdates` (raw) not `GetContextDelta` (server-classified, drops the viewer's own events) with the
warning that a delta-based mirror "would pass every test that does not kill the process at the wrong
moment, and then republish duplicates in production."

Absent at `6d8c3ba`, verified by `git grep` over `internal/`: **no at-rest encryption anywhere**
(`crypto/aes|GCM|keychain|/usr/bin/security|Encrypt` → zero hits; same in the monorepo:
`createCipheriv|aes-256-gcm|scryptSync|hkdf` over `libs`+`apps` → zero hits); **no retention/purge/TTL
of any kind** (every `expire` hit is OAuth token expiry; `Compact` is state-based, `mirror.Forget` is
leave-triggered — a responder who never leaves keeps the mirror forever); **no automatic capture**
(hooks are `PreToolUse`, `Stop`, `UserPromptSubmit`, `FileChanged` — **no `PostToolUse`**;
`internal/bridge/activity.go` narrates the hand-off the agent *chose* to make, it does not observe tool
calls); and **read routing is not local-first** (`mirror.Records` exists, but the MCP read tools still
call `internal/client`).

**Recommendation — port the proven design into TypeScript, add the three missing pieces, share nothing
as code.** There is no code-sharing path: the CLI is a separate public Go repo, every `libs/*` package is
`"private": true`, and the spec forbids modifying the CLI. Reuse is therefore genuine TS modules shared
between Edge and core-api, the already-shared wire contract, and pattern-level reuse re-implemented in TS.

*Layer 1 — minimize at the source. This is the primary FR-009 control, and it is not redaction.* Extend
the `edge-intent.ts` discipline: a new `CapturedActivitySchema` in `libs/contracts` beside
`DeclaredIntentSchema`, same `.strict()` (unknown key = 400, never silently stripped), closed-enum kind,
and `entityHintPattern` (`/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/`, capped at 10) so — in that file's own
words — "a raw command line cannot be smuggled through a field that cannot hold a space." Default-tier
hooks emit *classified* capture, never raw tool output. This is what makes SC-007 provable rather than
probabilistic: the set of transmittable strings is enumerable from source.

*Layer 2 — scan only the paths that genuinely need free text* (agent-proposed findings FR-012, artifact
uploads, summarized entries FR-011). New pure-TS `libs/edge-redaction`, seeded by porting `redact.go`'s
five tested families, then extended from **gitleaks' published rule corpus (MIT, rules-as-TOML data)**
rather than hand-writing more regexes. Preserve the two non-obvious earned behaviours: redact refs as
well as text, and tell the responder. Never store or log the removed value.

*Layer 3 — one chokepoint.* `serializeCapture()` mirroring `libs/mcp-gateway/src/redact.ts`'s
`serializeToolResult()`: redact → serialize → assert → throw. Run the identical module again server-side
(§12.2, FR-051), following `libs/artifacts/src/policy.ts`'s two-sided "same pure module, server is source
of truth" shape.

*Store + 7-day reaper.* Keep the CLI's append-only + fsync + state-machine + temp-rename semantics;
change the container. `node:sqlite` `DatabaseSync`, one file per workspace under an **Edge-owned** state
dir at `0700`/`0600` — never the CLI's, since two writers to one directory is a bug. WAL +
`secure_delete=ON`. The reaper becomes one atomic `DELETE FROM capture WHERE created_at < ?` instead of a
scan-and-unlink loop with a torn window. **Encryption**: `node:sqlite` cannot encrypt, so encrypt the
payload *column* — AES-256-GCM via `node:crypto`, per-row nonce, `(id, created_at)` as AAD; key in the
macOS Keychain, never a config file (Constitution II). Keep `id`/`created_at`/`incident_id`/`kind`/`redaction_count`
plaintext so the reaper and the offline queue work without the key. FileVault is not an answer — it
protects a powered-off disk, not a running laptop, which is FR-014's actual threat. **Reaper ordering:
mirror `voice-retention.service.ts` exactly** — bytes first, then the row conditionally
(`deletedAt IS NULL`, which is what makes a concurrent second pass a no-op), then record the purge — so a
crash mid-purge converges and never claims data is gone while it exists. Trigger on start + hourly timer
+ incident close, on **wall-clock `created_at`**: a laptop closed for 10 days must purge on wake, which an
interval timer alone misses.

**Rationale.** Three things drove this. (1) *The CLI already solved the hard parts, correctly, and its
comments record why* — refuse-don't-drop, Publishing-means-outcome-unknown, `XDG_STATE_HOME`-not-`XDG_RUNTIME_DIR`,
redact-at-accept-not-at-publish, and mirror-on-`GetUpdates`-not-`GetContextDelta` are decisions reached the
expensive way (several annotated as live-run or senior-review findings). Reimplementing from spec text
alone would rediscover each as a production bug; since the code cannot cross the Go/TS repo boundary, the
reuse actually available is the design and its recorded rationale, which is worth more than the lines.
(2) *FR-009's weight should sit on structural minimization, not scanning* — `redact.go`'s own comment is
the argument, SC-007 demands zero, and no regex corpus delivers zero, while `edge-intent.ts` can, because
the schema is `.strict()`, the vocabulary is a closed enum, and the free-text field is shaped so a
command line physically will not fit. That is also the ordering §12 itself states ("Redaction is defense
in depth, not permission to collect everything. Data minimization comes first"). (3) *The encryption claim
needed empirical checking, and the obvious approach silently fails* — probed on Node 22.23.1:
`PRAGMA key='...'` is **accepted without error and silently ignored** (SQLite no-ops unknown pragmas), the
file keeps its `SQLite format 3.` header, and a plaintext canary is readable both by reopening without the
key and by grepping raw bytes. A plan that writes `PRAGMA key` and moves on ships an unencrypted store
while believing it is encrypted, with nothing surfacing the error.

On the reaper: `voice-retention.service.ts` is the only shipped auto-purge in the repo and its ordering
constraint is the transferable part — "a crash between steps never claims audio is gone while it still
exists" — a property FR-014 needs *more* locally, where crashes are likelier than on a server. SQLite over
JSONL specifically because purge is the one operation an append-only log handles badly: age-based deletion
means a full rewrite, reintroducing the torn-file window `Compact`'s temp-rename was built to avoid.

**Alternatives considered.** Vendor or port the Go packages directly (no sharing path; a Go sidecar inside
a macOS app adds a second binary to notarize and manage-deploy for no gain); treat §12.1 as unimplemented
and build redaction from scratch (factually wrong at the pinned commit — the premise holds only against
`a5f8399`, where `grep -rniE "redact|scrub|sanitiz" src/` really does return nothing); hand-write the
regex corpus (Principle I violation for a capability with a mature OSS corpus); **trufflehog** (AGPL, and
its distinguishing feature makes live network calls *using the discovered secret* — disqualifying on a
responder's machine during an incident); **detect-secrets** (needs a Python runtime on every managed
laptop, defeating FR-041) or **secretlint** (MIT/Node and viable, but source-code oriented with a thinner
corpus for the cloud-credential and connection-string shapes that dominate incident output); keep JSONL
and add an age sweeper (reintroduces the torn-file window; JSONL stays right for the *spool*, whose access
pattern is append-and-drain); `better-sqlite3` (native module needing per-arch prebuilds inside a
notarized, MDM-deployed app — keep as the named fallback, the API surface used here maps almost
unchanged); FileVault (protects a powered-off disk); SQLCipher via `PRAGMA key` on `node:sqlite`
(empirically does not work, **and fails silently**); redact at publish time (already rejected in-tree with
the right reason, in `spool.AcceptWidget`); build the mirror on `GetContextDelta` (`mirror.go` documents
this as silently fatal).

**Reuse targets.** `internal/spool/redact.go` at pin `6d8c3ba` (port the corpus and both behaviours as the
seed of `libs/edge-redaction`); `internal/spool/spool.go` + `internal/mirror/mirror.go` at the same pin
(re-implement in TS; keep the spool append-only, move the 7-day store to SQLite, and **route A6's reads
through the mirror** — the store exists but the MCP read tools still call the server);
`libs/contracts/src/dto/edge-intent.ts` (the strongest FR-009 mechanism in the codebase, and it is
structural rather than redaction — add a sibling `CapturedActivitySchema` under identical discipline);
`libs/mcp-gateway/src/redact.ts` (the chokepoint idiom; the value-shaped assertions are reusable as-is,
the key lists are gateway-view-specific); `apps/core-api/src/voice/voice-retention.service.ts` (reproduce
the ordering and idempotence; drop the Nest `@Cron`/Redis-lock/RLS machinery — Edge is a single login-item
process); `libs/artifacts/src/policy.ts` (copy the two-sided shape so §12.1 and §12.2 are provably the same
rules — note `libs/artifacts/src/sanitize.ts` is *filename* sanitization only despite the name);
`libs/edge-consolidation/src/types.ts` (pure TS, "no NestJS, no DB, no transport" — the natural output
shape for FR-011, likely adding a capture *contribution kind* following the existing additive precedent
rather than a new event type); `apps/core-api/src/triggers/normalize.ts`'s `redactSecretScanningPayload`
(the allowlist-of-fields-to-KEEP discipline: "an allow-list of fields to KEEP, not a deny-list of fields to
strip, so a payload shape neither this function nor its author anticipated is redacted by default").

**Open risks.**

- **The desktop runtime decision gates this task** — resolved in R1 as Electron/Node, which forces the
  `node:sqlite` + `node:crypto` + Keychain design above. Had it been Tauri, rusqlite + SQLCipher would
  have given real database-level encryption and changed this design materially.
- **FR-010 and FR-014 conflict and the spec does not resolve it.** FR-010 requires captured content be
  retained and delivered when connectivity returns; FR-014 requires unconditional 7-day purge. A responder
  offline more than 7 days hits both. FR-014 is written unconditionally, so the spool should be purged too
  **and the participant told what was dropped** — consistent with `spool.Abandon`'s existing rule that
  silently dropping a responder's findings is the quiet failure FR-012 forbids. Needs an explicit decision
  in plan.md/tasks.md, not discovery during a pilot.
- **SC-007 is not achievable by scanning.** Either scope it to the layer-1 structural path, where the
  transmittable set is enumerable, or restate it as a measured rate against a named corpus with the
  residual owned.
- **`node:sqlite` is experimental on Node 22** (emits `ExperimentalWarning`; available unflagged on
  22.23.1, needs a >=22.5 floor against the repo's `engines.node: ">=22"`).
- **The spec's own edge case "redaction removes so much of a captured entry that it is no longer
  meaningful" has no specified policy** — and `redact.go` errs toward redacting by design, making this
  likely, not hypothetical. Decide: drop the entry, or post a stub naming what was removed and by which
  rule.
- **Clock skew interacts badly with a wall-clock reaper.** A backward jump must be "do not purge," never
  "purge everything." Needs an explicit guard and a test.
- **CLAUDE.md and `EDGE_AGENT_INTEGRATION.md` both still describe the deleted Node CLI**, and that stale
  description underpins the spec's Minimum-tier claims (A1, FR-032) and A9's verify-before-planning
  instruction.
- **The CLI's own credential file is plaintext JSON at mode 0600** holding a refreshable 30-day token
  (`internal/auth/credentials.go`). Edge must not repeat it, and Constitution II argues it should not.
  Fixing the CLI is out of scope — record it as a pre-existing exposure rather than letting Edge inherit
  the pattern by imitation.
- **Edge and the CLI will both run on the same machine** and both want workspace-scoped local state.
  They must not share a state directory (the spool "assumes a single owner per file and takes no
  cross-process lock"). Assert the separation in a test.
- **FR-008 has no hook to hang on today** — no `PostToolUse` in the CLI's registered set. Whether the
  target harnesses expose a usable post-execution capture event is unverified and belongs in the same
  A9 verification pass as the ACP adapter check.
  **CLOSED 2026-08-31 by T002/T003 — see the two subsections below. The risk as written conflated two
  different things and the answer is favourable: the CLI does not REGISTER a post-execution hook, but
  all three Default-tier harnesses SHIP one. FR-008 needed no narrowing.**

### The two R6 scope questions — both now SETTLED (T010, 2026-08-31)

Mirrored here so an implementer reads one settled account rather than rediscovering them mid-phase.
Both live in `spec.md`'s Clarifications as the authoritative text; this is the research-side record of
what they mean for the local-capture design.

**(a) FR-010 vs FR-014 — the offline-retention collision. SETTLED: FR-014 wins, and the participant
is told what was dropped.** A responder offline more than 7 days hits "retain until connectivity
returns" and "unconditional 7-day purge" at the same time. The purge is unconditional, it takes the
**outbound spool** as well as the capture store, and on reconnect the participant is told how many
entries were purged unpublished and what window they covered. The alternative — exempting the spool
— fails on its own terms: a 7-day retention promise that any offline stretch can extend indefinitely
is not a 7-day promise, and it puts the un-redacted-window material outside the only mechanism that
bounds it, on the machine of someone who by definition is not looking at it. The "tell the
participant" half is the same discipline `spool.Abandon` already encodes and that FR-009's
over-redaction drop encodes again: silently dropping a responder's findings is exactly the quiet
failure FR-012 exists to prevent. Implemented by **T072** (`retention/spool-purge.ts`), alongside
**T071**'s reaper — same wall-clock `created_at` basis, same backward-clock-jump guard.
*Provenance note: recorded from `tasks.md` T010(a)'s own stated recommendation rather than from a
`/speckit.clarify` answer. It is the one decision in the feature with that provenance, and it is
cheap to overrule — one purge path and one counter.*

**(b) Over-redaction — SETTLED: DROP the entry, do not publish a stub.** (Clarifications, 2026-08-31
follow-up; already encoded in `spec.md` FR-009.) Where redaction removes so much of a captured entry
that the entry is no longer meaningful, the entry is **dropped, not published**. A meaningless
redacted entry is worse than a gap: it takes a line on a timeline a human is reading under time
pressure, asserts an investigation step whose content nobody can check, and invites a teammate to
re-derive what it might have said. It is a **publication decision only** — the raw entry stays in the
local `capture` table for its FR-014 window — and the drop MUST be **counted and surfaced to the
investigator**, the same "tell the responder" rule the `redacted` marker already carries, so an
over-aggressive redactor is visible rather than silent. This matters here specifically because
`redact.go` **errs toward redacting by design**: this path is expected traffic, not a corner case.
Implemented by **T065**'s meaningfulness gate (immediately after redaction, before the spool
enqueue, with the threshold defined in one place and named in the drop record); asserted by **T058**.
A stub entry is explicitly NOT emitted.

### Default-tier capture hook — VERIFIED (T003, 2026-08-31)

plan.md Prerequisite P2. The premise above is confirmed **and is about the CLI's own registration
choice, not about harness capability** — a distinction that matters, because only the second one
could have forced a scope cut.

*Confirmed, re-checked at pin `6d8c3ba`:* `external/landfall-cli/internal/hooks/` contains
`pretooluse.go`, `stop.go`, `userpromptsubmit.go` and `filechanged.go`; `grep -r PostToolUse` over
the whole repository returns **nothing**. The registered vocabulary is
`internal/hooks/hosts/hosts.go:191-194` (`claudeCodeEventKey`: `Stop`, `FileChanged`,
`UserPromptSubmit`, `PreToolUse`), `:316` (`codexEventKey`: `Stop`, `PreToolUse` only) and `:511`
(`cursorEventKey`: `stop` only). Three hook hosts exist in total (`Hosts()`, `:70-71`):
**claude-code, codex, cursor** — which is exactly the Default tier's target set.

*The new fact:* **every one of those three harnesses ships a usable post-execution capture event.**
Read from the shipped binaries and bundles on this machine, not from documentation:

| Harness | Version probed | Post-execution event(s) | Does the payload carry the RESULT? |
|---|---|---|---|
| Claude Code | 2.1.246 (Homebrew cask) | `PostToolUse`, a tool-failure variant, and a batch-resolution event | **Yes** — "After tool execution. Input to command is JSON with fields `inputs` (tool call arguments) and `response` (tool call response)." The batch event carries `tool_calls: [{tool_name, tool_input, tool_use_id, tool_response}]`. |
| Codex | 0.145.0 (bundled by `codex-acp` 1.7.0) | `PostToolUse` (plus `PermissionRequest`, `PreCompact`, `PostCompact`, `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `SubagentStart`, `SubagentStop`, `Stop`) | **Yes** — the binary ships a `PostToolUseHookSpecificOutputWire` JSON schema definition. Gated behind `codex_hooks = true` in `~/.codex/config.toml`, which the CLI already handles by targeted text edit. |
| Cursor | 2026.08.11 (`agent-cli-package`) | `postToolUse`, `postToolUseFailure`, `afterShellExecution`, `afterMCPExecution`, `afterFileEdit`, `afterAgentResponse` | **Yes** — `afterShellExecution` is dispatched with `{command, output, duration, sandbox}`; the full enum also carries `beforeShellExecution`, `beforeMCPExecution`, `beforeReadFile`, `beforeTabFileRead`, `afterTabFileEdit`, `stop`, `beforeSubmitPrompt`, `afterAgentThought`, `sessionStart`, `sessionEnd`, `preCompact`, `subagentStart`, `subagentStop`, `preToolUse`. |

**Scope decision, taken here rather than during Phase 4: FR-008's Default-tier claim is NOT narrowed,
and SC-002's 90% target stands as written.** A post-execution event carrying both the invocation and
its result exists on 3/3 Default-tier harnesses, which is what FR-008 needs. What the CLI registers
is irrelevant to that: Edge registers **its own** hook entries under **its own** marker and change
journal (`data-model.md` §11, FR-044/045), and `contracts/minimum-tier-mcp.md` explicitly forbids
Edge changing the CLI's registration at all. T066 therefore implements against a real
`PostToolUse`-family event rather than approximating one from `Stop`/`PreToolUse`.

*Three consequences an implementer must carry:*

1. **The event NAME differs per harness** (`PostToolUse` / `PostToolUse` / `postToolUse`
   + `afterShellExecution`), as does the payload shape (`inputs`/`response` vs a wire-schema struct
   vs `{command,output,duration,sandbox}`). T066 needs a per-host adapter, which is the same shape
   `hosts.go` already uses — one `eventKey` map per host, not a shared assumption.
2. **Codex's hooks are feature-flagged off by default.** Registering entries into a file the host is
   configured to ignore is the silent dead end the CLI's installer already guards against
   (`hosts.go`'s Codex block). Edge's Default-tier attach must set/verify `codex_hooks = true` and
   report when it cannot, or capture is silently zero on Codex.
3. **This is exactly the FR-036 carve-out.** Adding a `PostToolUse` entry is Edge writing into the
   investigator's harness config — permitted only under FR-036's qualification to *pre-existing*
   configuration, with anything Edge adds marked and exactly reversible. T172's
   prohibited-by-contract assertion and T120's coexistence check both apply.

---

## R7 — Relevance-routing / event-scoring engine (FR-015, 016, 019, 020, 021, 023)

**Decision.** **Extend the existing per-viewer classifier in `libs/context-frame` into a three-tier
router; make it a rule-based, ordered, named-condition ladder (NOT a weighted feature score); run the
routing DECISION in core-api and the SURFACING in Landfall Edge; spend the interrupt budget as durable
timeline events.** Four parts:

**1. Scoring = rule ladder.** Add `libs/context-frame/src/route.ts` exporting a pure
`routeEvent(event, participant, roomContext, policy, now): RoutingDecision`, where
`RoutingDecision = { tier: 'available-on-read' | 'next-turn' | 'interrupt' | 'suppressed', trigger,
attribution, rank }`. It **composes — never re-derives** — the shipped `classifyEvent`
(`delta.ts:71`). Evaluation order **is** the safety property, copying
`libs/mcp-gateway/src/confidence.ts`'s documented discipline:
- (0) **author suppression, first and unconditionally** — reuse `isOwnEvent` (`delta.ts:27`), which
  already compares `humanActorId` **and** `agentInstanceId` so an edge agent never matches its owner's
  web session or a sibling agent. FR-017.
- (1) **interrupt allow-list** — a closed, structural four-member set (confirmed root cause / this
  participant's own line ruled out / newly prohibited destructive action / severity escalation).
  Structural, like `PRODUCT_FLOOR.maxAgentOnlyClass` in `libs/vetting/src/kinds.ts:130-131` — not a
  threshold a weight can drift past.
- (2) **budget clamp** — at the ceiling, the item **demotes to `next-turn`, never drops**
  (`decideAdmission`'s invariant 4: "staged is never silently lost").
- (3) **exclusionary-over-speculative ordering (FR-023)** — a two-key total sort, exclusionary-first
  then `seq`, mirroring `attention.ts:348`'s `byUrgencyThenSeq` replay-stable tiebreak.
  Exclusionary/speculative is read off the vocabulary that already exists: `classifyClaims`'s
  `established`/`recorded-fact` vs `working-theory`, surfaced as `FrameBrief.established`/`.workingTheory`/
  `.disproved`/`.open` (`libs/context-frame/src/types.ts:43`).
- A numeric `rank` exists **only to order within a tier** and must be documented as explanation-only —
  the exact role `deriveLevel()` plays at `libs/vetting/src/admission.ts:224` ("The lattice rung —
  EXPLANATION ONLY. It never decides anything above.").

**2. Interrupt ceiling as policy-data-with-a-floor.** Copy `libs/vetting/src/kinds.ts` verbatim in
shape: an `INTERRUPT_POLICY` table (shipped default `maxInterruptsPerParticipant: 4`), a per-incident
override, a hard structural cap the override cannot cross, and `clampToCeiling()` applied **inside** the
decision function rather than only at the write path — `kinds.ts:9-11` gives the reason ("a caller that
skips validation, or a value that reached the database by any other route, still cannot weaken the
gate"). Override merging should be strict-only in the interrupt direction, the way `tightenOnly()`
(`kinds.ts:186`) is.

**3. Budget accounting = durable timeline events, not a counter.** Append
`edge.interrupt.delivered {humanActorId, agentInstanceId, trigger, causeSeq}` and fold it with a pure
function over the same timeline the router already loaded. No Redis counter, no session object — this is
`libs/vetting/src/divergence.ts:24-42`'s stated discipline, and it makes SC-004 auditable from the
post-incident record (FR-049) for free.

**4. Placement: decide centrally, surface locally.** A new `EdgeRoutingService` in
`apps/core-api/src/edge/`, sibling to `RoomStateService`, resolves tenancy once into a `ContextScope`,
loads the viewer-visible timeline through the existing `visible()` path (quarantine → admission, in that
order), resolves the tenant's **real** admission gate via `AdmissionGateService.effectiveGate()`, calls
the pure router, appends the budget-spend event, and hands the stamped decision to the publisher. It must
**not** live in a `ContextDriver` — `room-state.port.ts:69-70` states the binding rule: *"architecture doc
§5: ranking/policy stays in core-api, a driver supplies primitives, not meaning."* Landfall Edge receives
an already-tiered, already-attributed delivery and owns only *when* to surface it (turn boundary,
immediate cancel, or silent into the mirror) plus session-local politeness — the exact truth/politeness
split `divergence.ts:31-42` already ships.

This satisfies FR-004/A6 without a network read: the local mirror is *populated* by pushed pre-scored
deliveries, so every agent read still hits local storage and a partition degrades to stale-marked.

**Rationale — why a rule ladder rather than a weighted score, five grounded reasons.** (1) *The codebase
already made this exact call for the analogous decision and recorded why*: `admission.ts:4-7` — "It is
deliberately NOT a numeric threshold: it is a CONJUNCTION of named conditions, tiered by claim class, each
of which is individually reportable, individually testable, and individually explainable to the person
whose claim did not get in." An interrupt is the most expensive action this product takes against a
person; SC-005 is only diagnosable if each interrupt names the rule that fired, and `admission.ts` even
ships a `Shortfall` explaining which named condition failed. (2) *FR-019 is written as a closed allow-list,
and only a structural allow-list can hold it* — a weighted score with a cutoff can promote a fifth event
class through weight drift, by construction (`kinds.ts:110-111`: "Two of the four floor rules are
STRUCTURAL rather than fields, because a field could be forgotten"). (3) *The classifier already exists and
is one tier short* — `classifyEvent` is already a per-viewer, three-class, ordered rule ladder over
allow-listed type sets plus per-participant `addressedSeqs` from `projectAttention`, and feature 116's
FR-006–FR-009 (`specs/116-war-room-context-frame/spec.md:90-80`) are near-verbatim precursors of FR-015/016/017/023,
including "addressed is never reduced to a count and routine can never push it out," which is structurally
FR-023. A parallel scorer would recreate exactly the failure `quorum.ts:6-16` was extracted to prevent.
(4) *There is no data to fit weights to* — the Clarifications call the ceiling "provisional pending real
incident data" and there are no design partners; hand-tuned weights are constants wearing a model's
clothes, and they destroy the replay determinism Principle VII depends on. (5) *Principle I* — the reuse
is intra-repo, the strongest form: `classifyEvent` + `projectAttention` + `classifyClaims` +
`computeDivergence` + `clampToFloor` cover roughly the whole surface except the interrupt tier and the
budget.

*Why the budget must be central.* The spec's own Edge Case — "the relevance router scores an event as
critical for every participant simultaneously — the interrupt budget must still hold" — is unenforceable
from the edge: six laptops counting independently are six budgets, and a restarted laptop silently resets
its own ceiling. FR-017 and FR-018 additionally require comparing author identity to recipient identity,
which only the control plane holds; a locally-computed "this is critical for you" that then reaches
another participant is an authorization decision, and Principle II requires those to default-deny
server-side. The durable-event form makes the ceiling replayable and auditable rather than a Redis number
nobody can reconstruct after the incident.

*Why the split preserves FR-004.* A6 is a statement about *reads*, not about routing. Pre-scored
deliveries land in the mirror over the push channel; the agent's read is still local; an offline
participant reads last-known state marked stale (AS 1.4). Same shape `divergence.ts` already ships, with
the boundary written down rather than assumed.

**Alternatives considered.** Weighted feature score with per-tier thresholds (cannot structurally hold
FR-019's closed allow-list; produces no per-interrupt explanation, so SC-005's survey has nothing to
correlate against; no data to fit; contradicts `admission.ts:4-7` and leaves two same-repo decision
engines built on opposite philosophies); **LLM-based relevance judging** (non-deterministic, so it cannot
be replayed and breaks Principle VII's "deterministic scenarios double as evals"; per-event model cost
across every event × participant pair; cannot be evaluated on the local mirror during a partition; nothing
in `libs/vetting` or `libs/context-frame` calls a model on a decision path, deliberately); score entirely
inside Edge (makes FR-020 unenforceable — the exact Edge Case the spec calls out — and cannot satisfy
FR-017/018); score centrally and fetch per read (breaks A6 outright: a read would hang on a partition);
reuse `@nestjs/throttler` + `RedisThrottlerStorage` with a per-participant key (wrong shape and **wrong
failure direction** — it is a sliding *time* window, FR-020 is per-incident for the incident's whole life,
and its storage is deliberately **fail-OPEN**, documented at `redis-throttler-storage.ts:11-32`, while an
interrupt budget must fail **CLOSED**; it is also invisible to the post-incident record); a new standalone
`libs/relevance` (a second implementation of "is this event relevant to this viewer" next to
`classifyEvent`/`buildDelta` — the exact drift `quorum.ts:6-16` documents; reconsider only if the surface
grows enough that context-frame stops being one coherent library, in which case the correct move is to
*extract* the shared classifier the way `quorum.ts` was, not fork it); putting the router behind the
`ContextDriver` port (explicitly forbidden by `room-state.port.ts:69-70`, and feature 116's FR-011 forbids
a runtime-selectable choice behind that boundary); reusing `computeDivergence()` directly as the "own line
ruled out" trigger (its `establishedSubjects()` half is genuinely reusable, but it *infers* a
participant's line from consecutive `edge.query` READ history — inference, not an ownership claim — so
binding the interrupt to it would interrupt people for reading around and miss the person who declared the
line and is now acting on it).

**Reuse targets.** `libs/context-frame/src/delta.ts` (add `route.ts` beside it; `classifyEvent`'s
signature must not change so the shipped `GET context/delta` stays byte-identical — one judgment call to
make explicit: an own-authored event becomes `routine`, which still increments `routineCount`
(`delta.ts:108-111`), so decide whether a count constitutes "delivery" under FR-017);
`libs/vetting/src/admission.ts` (pattern source, not a dependency — mirror `Contribution[]` and
`Shortfall` in `RoutingDecision`); `libs/vetting/src/kinds.ts` (add a structurally identical
`INTERRUPT_POLICY`/`clampToCeiling`/`ceilingViolations` trio); `libs/vetting/src/quorum.ts` (use
`voterKey` as the per-participant budget key so a human session and their edge agent are correctly the
same or distinct recipients by the same rule the room already counts votes with);
`libs/vetting/src/divergence.ts` (reuse `establishedSubjects()`:99 as one input to the confirmed-root-cause
trigger; its exact-normalized-string compare, explicitly no NLP, is the right v1 bar for subject matching);
`libs/mcp-gateway/src/confidence.ts` (use its existing vocabulary as the exclusionary-vs-speculative
discriminator rather than inventing a second one, and **inherit the degrade-toward-caution rule**: with the
admission gate off, nothing may be promoted to interrupt on "confirmed root cause" grounds);
`apps/core-api/src/edge/room-state.port.ts` (the exact service shape to copy, including translating
`ContextDriverNotFoundError` to `NotFoundException`; do **not** extend `RoomStateService` itself — it is
documented as "the ONE place presence and the context frame are read or written from");
`apps/core-api/src/vetting/vetting.service.ts` (copy its identity discipline verbatim — the participant is
ALWAYS the verified session subject, never a query parameter: "an attention feed keyed on a client-supplied
identity is a read of somebody else's queue");
`apps/core-api/src/realtime/realtime.publisher.ts` (needs a genuinely NEW capability — a per-participant
room joined at edge join and a `publishAddressedDelivery`; **a client-side filter over the broadcast is not
acceptable**, since the budget must be spent once, server-side); `libs/vetting/src/attention.ts` (keep as
the source of per-participant addressedness, and inherit its content-vs-metadata split — an interrupt about
someone else's ruled-out line should carry attribution and the ruling, not arbitrary captured content).

**Open risks.**

- **FR-019's highest-value interrupt cannot fire today: there is no "ruled out" event.**
  `libs/context-frame/src/brief.ts:20-24` records this honestly — `AdmissionState` is only
  staged/admitted/withdrawn, `FrameBrief.disproved` is always `[]`, and a withdrawn claim is deliberately
  not smuggled in as a disproven one. Both FR-019's own-line trigger and FR-023 depend on it.
- **No ownership-claim entity exists.** `libs/vetting/src/claims.ts` models *evidence* claims, not
  ownership of a line. The Claim entity must land before or with the router, not after.
- **`isOwnEvent` currently downgrades to `routine`, which still increments `routineCount`.** Whether an
  anonymous count constitutes delivery under FR-017 is a real question to answer explicitly rather than
  inherit silently from feature 116.
- **Realtime has no per-participant addressing.** Related unresolved question: what an "immediate
  interruption" physically *is* at the Default tier — A1 states Default has "No interrupt," so the router
  will produce decisions the Default tier cannot execute. Define the Default-tier degradation (surface at
  next turn boundary + a panel alert?) rather than leave it implied.
- **Ceiling arithmetic across participants.** FR-020 is per-participant, so six participants × 4 = 24
  total interrupts is within spec even if all fire in the same second. If a per-incident total is also
  intended, that is not what FR-020 or SC-004 say — flag it back to the spec rather than invent it.
- **Fail direction.** If the timeline read backing the spend fold fails or is stale, the router must fail
  **closed** (demote to next-turn) — the opposite of `RedisThrottlerStorage`'s documented fail-open and of
  `decideAdmission`'s never-throw totality (which is safe *there* because its failure mode is "do not
  admit"). Write the direction down.
- **Clock skew and ordering.** Take `now` injected and order strictly by control-plane `seq`, never a
  local timestamp.
- **The admission gate is default-OFF in production**, so `projectClaims` admits everything — any
  interrupt rule reading "admitted causal claim" as its confirmed-root-cause trigger fires on every
  unverified guess. `confidence.ts:14-30` documents this exact trap ("the natural implementation is
  exactly backwards") and its fix: an explicit gate-off branch **above** the admission lookup. Without it,
  interruptions become the loudest possible amplifier of ungated guesses.
- **SC-004/SC-005 are unvalidated**, so the design must be cheaply retunable and must **log the fired rule
  per interrupt**. A design that cannot answer "which rule caused the interruptions people rated as not
  worth it" cannot be tuned at all.

---

## R8 — Guardrails: destructive-action refusal and audit (US6, FR-037/038)

**Decision.** Build the Full tier's refusal as a **LOCAL, default-deny policy decision point inside the
ACP proxy**, modeled on the shipped proxied-signals deny path
(`apps/core-api/src/signals/signals.controller.ts`), **NOT** on the remediation approval state machine.
The existing propose→approve→execute flow cannot do synchronous refusal and is not a near-miss — it
authorizes a different object, at a different time, in a different direction. Flag it as a genuine
architectural gap rather than paper over it. Six decisions:

1. **Intercept at ACP's own permission handshake.** The proxy already sits in the message path when the
   adapter asks the client for permission to run a tool. Refuse there, returning the deny outcome and
   reason in the protocol's own permission response, so "tell the agent why" (FR-037) rides a field the
   agent already reads. Per A3, incident state and the reason travel in `_meta`/underscore-prefixed
   extensions.
2. **The decision is local and never round-trips.** A6, SC-008 and FR-013 all forbid a network call per
   tool call. The PDP evaluates a guardrail rule set cached in the local mirror, pushed at join and
   refreshed over the existing realtime channel. **Fail-closed on the rules** (a stale-but-present rule
   set still refuses); **fail-open only when the daemon is absent entirely**, which FR-040/SC-012 require —
   and surface that state in the panel rather than letting it be assumed.
3. **Rules are tenant configuration, not timeline truth.** A `guardrailConfig` JSON column on
   `Organization`, following `workflowConfig`/`ssoConfig`/`edgeAutoAttachEnabled` exactly
   (`schema.prisma:65-100`). Default-OFF, admin-gated, and **invisible-not-403** when off — the posture
   `DeclaredIntentService` already argues for. Give the rule vocabulary a closed server-side enum the way
   `INTENT_CATEGORIES` is closed.
4. **Audit both halves through `AuditService.record`, in the `writeAuditEntry` shape.** One action name
   (`edge.action.decided`) with `outcome: 'allowed' | 'denied'`, `actorType: 'agent'`,
   `actorId: agentInstanceId`, `targetType: 'agent_action'`, `targetId: '<tool>:<classification>'`,
   metadata `{ humanActorId, agentInstanceId, incidentId, ruleId, reason, decidedOffline }`. Writing on
   `allowed` too is what satisfies FR-038's "every permission decision" — exactly what
   `recordInvoke`/`recordDenied` already do through one shared path. **Never the raw command** —
   classification + rule id only. Append to the existing hash chain, never a parallel log.
5. **The audit write is async and at-least-once — a recorded Principle-IV deviation.** Queued locally,
   flushed with an idempotency key (§8.3 already mandates one on every bridge→Landfall command). Mirror
   the signals precedent: the audit record is the durable copy, and a best-effort `edge.action.refused`
   SYSTEM-actor timeline event (the `appendDeniedTimelineEvent` pattern) makes the room see it.
6. **Refusal is a new endpoint, not a new remediation status.**
   `POST /o/:slug/incidents/:incidentId/edge/action-decisions` on the existing `EdgeController` guard
   stack, gated on a live grant using `SignalsProxyGrantService.isLive()`'s exact
   `(tenantId, incidentId, humanActorId, agentInstanceId)` tuple, throttled with `SessionThrottlerGuard`
   (a misconfigured local matcher firing on every command is an already-observed failure mode — see that
   guard's own header). Separately: where a human genuinely must **decide** (US6 scenario 3), that is not
   a refusal — route it to `RemediationService.propose` + the war-room approve UI, with the proxy holding
   the tool call pending against the protocol's permission request. That is the one place the existing
   approval state machine is the right reuse, and it is asynchronous by design.

**Rationale — the gap, stated precisely, all verified by reading source.** The remediation gate authorizes
*Landfall* executing a change through its own registered `WriteAdapter`. FR-037 needs Landfall to refuse a
tool call the agent runs on the investigator's own machine with the investigator's own credentials.
`canExecute` never sees that call and has no adapter for it — `libs/remediation/src/guard.ts:15` returns
`{ok:false, reason:'no-adapter'}` for exactly this shape, which is the gate *declining to answer*, not
refusing. **Timing**: `RemediationService.propose()` returns `{status:'proposed'}` immediately
(`remediation.service.ts:114`) and the guard does not run at propose time at all — it runs inside
`execute()` (line 223). Propose, approve and execute are three separate HTTP requests by potentially three
different actors, and **there is no wait, no timeout, no long-poll, and no server→client RPC anywhere**:
`RealtimePublisher` only `.emit()`s, and `RealtimeGateway` exposes only `incident.subscribe`/`unsubscribe`/`resync`.
**Direction**: the remediation guard is default-deny at the point of EXECUTION; FR-037 needs default-deny
at the point of the CALL — a distinction that exists only because in the Full tier Landfall is not the
executor, which is also why `libs/edge-consolidation/src/events.ts:63-67` drops any `execute`/effect field
from an `action` contribution (INV-4): the current model's answer to "an edge agent wants to act" is "it
cannot," not "it is refused with a reason." **Audit**: `AuditInterceptor` cannot serve FR-038 — it returns
early for non-HTTP contexts (line 109), fires only on POST/PUT/PATCH/DELETE (line 17), derives `action`
from the HTTP verb and `target` from the URL, and hardcodes `actorType: 'human'` (line 214). A refusal
decided on a laptop produces no HTTP request at all.

*Why the signals-proxy pattern is the right model.* `SignalsController.invoke` is the only place in this
codebase that already does synchronous, per-call, fail-closed allow/deny of an agent-initiated action and
records it properly: it re-checks a live grant on **every** request rather than trusting an un-revoked row;
re-checks incident status every call and synchronously revokes to close the reopen race; returns a real
visible reason (`out-of-scope` 403) rather than silently degrading; and writes allow and deny through ONE
`writeAuditEntry` path into the SAME hash-chained log with `actorType:'agent'` and the human preserved in
metadata — with the stated rule "append to the existing hash-chained log, never a parallel one."
`ActorType` already has `agent` and `AuditOutcome` already has `denied` (`schema.prisma:49-58`), and
`AuditQueryService` can already filter by `actorType` and `metadata.incidentId`. **Every primitive
FR-037/FR-038 need is shipped; what is missing is a decision point at the tool call.**

*Precedent that the local-hook shape works here.* The CLI's `PreToolUse` hook already intercepts a Bash
call pre-execution, matches it against a LOCAL prod allow-list, and POSTs a *classification* (never a raw
command) to `declared-intent`, which audits before resolving.
`specs/20260822-092836-warroom-background-bridge/pre-spec-research.md:92-95` calls this "the single most
important precedent in the codebase" for a hook (not the agent) talking to Landfall. It stops short of
FR-037 only because it *asks the human on the tty* rather than applying a Landfall-authored rule.

**Alternatives considered.** Extend `libs/remediation`'s state machine with a `refused` status and a
synchronous `canRun(toolCall)` (its entire subject is Landfall's own `WriteAdapter` execution; for a tool
call there is no proposal, no version and no adapter, and bolting a second meaning onto
`RemediationStatus` puts "may Landfall execute this?" and "may your agent run this?" in one fold — the
two-implementations-drift risk `attention.ts:12-20` was written to avoid); route every destructive tool
call to core-api (violates A6, blows SC-008, and converts a partition into a hung tool call); do the audit
in `AuditInterceptor` (structurally cannot — see above); push the refusal over the realtime socket as a
server-to-client command (no server-to-client RPC exists, and building one reintroduces network latency
into the decision path anyway — realtime is the right transport for *distributing the rule set*, wrong for
*deciding a call*); **reuse the CLI's `PreToolUse` hook as the refusal point** (*not rejected outright* —
flagged as a genuinely cheaper partial answer that should be priced: it already intercepts Bash
pre-execution and already talks to Landfall, but today it asks the human rather than applying a rule, it
is Bash-only so it cannot cover non-Bash destructive tools, it lives in the repo this spec keeps
unmodified, and A1 assigns command guardrails to the Full tier — record it as the Default-tier
*degradation* of FR-037 rather than letting "weaker" stand undefined); adopt OPA/Rego or Cedar for the
rule language (deferred, recorded rather than skipped so the buy-over-build check is honest: no
policy-engine dependency exists anywhere today, the surface FR-037 needs is a closed classification match
of the same shape `INTENT_CATEGORIES` already ships, and embedding a general policy engine into a macOS
desktop binary is a large adoption for a small closed decision — revisit if the rule surface outgrows a
closed enum); model the refusal as a timeline event only (the timeline is not hash-chained the way
`audit_log_entries` is, and `SignalsService` already settled this in the opposite direction: the audit
record is "the durable copy of record," the timeline event is the best-effort room-visible mirror — do
both, in that order of authority).

**Reuse targets.** `apps/core-api/src/signals/signals.controller.ts`:97-180 (**the model to copy** —
reproduce its exact ordering: resolve context, verify live grant, fail closed, record denied, append the
system-actor timeline event, return the reason); `apps/core-api/src/signals/signals.service.ts`
(`recordDenied`:113-125, `appendDeniedTimelineEvent`:141-170, the shared private `writeAuditEntry`:227-276);
`libs/observability/src/audit/audit.service.ts` (no code change needed — `record()` already accepts
`actorType:'agent'` and `outcome:'denied'` — but its own comment at 71-79 warns about chain forking under
concurrent same-tenant writes, and a burst flush is exactly that shape);
`apps/core-api/src/signals/signals-proxy-grant.service.ts` (either reuse `SignalsProxyGrant` as-is or
generalize it to an `EdgeSessionGrant`; decide in the plan, **do not create a second parallel grant
table**); `libs/contracts/src/dto/edge-intent.ts` (add a sibling `ActionDecisionSchema` with the identical
posture — closed enum, `.strict()`, no free-text field wide enough to hold a command line);
`apps/core-api/src/edge/declared-intent.service.ts` (copy both properties: default-OFF with 404 when off —
"a refusal that says 'not allowed' also says 'this exists and your org could turn it on'" — and
audited-before-resolved); `apps/core-api/src/workflows/workflow-config.types.ts` (the tenant-config-as-JSON-column
shape, with the same doc-comment rationale, and validation against the closed enum at save time);
`apps/core-api/src/edge/edge.controller.ts` (add the route here, inheriting the guard stack — note
`PoliciesGuard`'s feature-024 edge-session short-circuit (`libs/auth/src/policies.guard.ts:74-84`) is why
`SignalsController` had to add its OWN explicit grant check, and the new route needs the same for the same
reason); `apps/core-api/src/edge/session-throttle.guard.ts` (its header records the exact failure this
exists for: "one laptop's misconfigured local matcher — the realistic failure for #233, where a bad
allow-list entry fires on every command"; shipping the route unthrottled would be a known-mistake repeat);
`apps/core-api/src/remediation/remediation.service.ts` (**nothing changes, deliberately** — this stays the
path for US6 scenario 3; do not add a `refused` status, do not add a synchronous variant);
`apps/core-api/src/audit/audit-query.service.ts` (the compliance read works the day the entry is written,
but note its owner/admin restriction: an investigator seeing why their OWN agent was refused cannot come
from here — another reason to append the system-actor timeline event).

**Open risks.**

- **ACP's permission model is entirely unverified against this repo** — grep for "Agent Client
  Protocol"/ACP across `apps/` and `libs/` returns ONLY the new spec file. Whether the target harness's
  ACP adapter actually routes destructive tool calls through a permission request the proxy can deny
  (rather than executing in-process and merely notifying) is **the single load-bearing unknown for
  FR-037**. If it does not, the Full tier's protocol-level guardrail collapses back to the `PreToolUse`
  hook and A1's Full-tier "command guardrails" column is not deliverable as written. A9 already demands
  this be verified before planning — this topic makes it **blocking, not advisory**.
- **A local PDP is only as trustworthy as the process running it.** An investigator can quit Edge and the
  guardrail is gone — and FR-040/SC-012 *require* exactly that. So FR-037 is a guardrail against an
  agent's mistake, not a control against a determined human. A regulated buyer will read "refuse a
  destructive action" as the stronger claim. This limit belongs in the spec's own words.
- **Async at-least-once audit delivery is a real Principle IV deviation** (recorded in plan.md's
  Complexity Tracking). FR-014's 7-day retention bounds how long a pending decision survives locally.
- **Hash-chain forking under concurrent writes** is already a recorded limitation, and this traffic
  pattern widens it — re-read the note against the new pattern rather than inherit it.
- **Two different meanings of "permission decision" risk being conflated in FR-038.** A synchronous
  rule-based refusal and a human answering a permission request are different mechanisms with different
  latency, actors and audit shapes. If they land on one endpoint or one action name, the post-incident
  record (FR-050) cannot cleanly separate "a rule refused this" from "a named human refused this." Keep
  them structurally distinct from the first commit.
- **The Default tier's guardrail story is under-specified** in a way this analysis exposes — state what
  Default-tier refusal actually is rather than letting "weaker" stand undefined.
- **Rule-set distribution has no verified freshness guarantee.** A newly-prohibited destructive action
  (one of only four interrupt-worthy events) reaches a partitioned edge late or not at all. State what a
  stale rule set may do — recommended: keep enforcing the last known rules, refuse to relax on staleness,
  and surface the staleness — and do not assume SC-003's 3-second claim covers rule propagation to an
  offline machine.

---

## R9 — Fleet/MDM deployment mechanics for macOS (US5, FR-041–046, FR-048)

**Decision.** Ship **ONE artifact**: a Developer-ID-Installer-signed, notarized, stapled macOS
**distribution `.pkg`** (`ai.landfalls.edge`), plus **two `.mobileconfig` profiles** and **one bundled
uninstaller**. Every MDM already knows how to push a signed distribution pkg unattended (Jamf
`InstallEnterpriseApplication`/policy, Kandji Custom Apps, Intune macOS, Mosyle, Munki
`uninstall_method: uninstall_script`, plain `installer -pkg`), so Landfall builds **no fleet-deployment
machinery of its own** (Principle I).

**1. Package payload — one owner per path, no writes into user homes from root postinstall.**
`/Applications/Landfall Edge.app` built by electron-builder (signed `Developer ID Application`, hardened
runtime, secure timestamp, no `get-task-allow`), then packaged by a checked-in script:
`pkgbuild --component-plist` with **`BundleIsRelocatable=false`** (without it the installer silently
installs over a stray copy elsewhere on disk — a classic, silent MDM failure), `productbuild --distribution`,
`productsign` with `Developer ID Installer`, `xcrun notarytool submit --wait`, `xcrun stapler staple`.
Roll the pkg by hand rather than via electron-builder's `pkg` target: MDM distribution needs precise
control of the postinstall script and the component plist.
`/Library/LaunchAgents/ai.landfalls.edge.plist` — root:wheel 0644, `RunAtLoad=true`,
`LimitLoadToSessionType=Aqua`, `KeepAlive={SuccessfulExit:false}`, `ThrottleInterval` set so a crash-loop
cannot hot-spin. **System-wide LaunchAgent, not `~/Library/LaunchAgents`** — it runs per-GUI-session as
each user, works when no user is logged in at install time, and works on multi-user Macs.
`/usr/local/bin/landfall-edge-uninstall` → the uninstaller inside `…app/Contents/Resources/` (the
"left behind at a known path" requirement, and what Jamf/Kandji/Munki call). `postinstall`: idempotent;
`launchctl bootstrap gui/$(stat -f %u /dev/console)` when a console user exists, else exit 0 and start at
next login. Never `launchctl load` (deprecated), never write to `$HOME`.

**2. Auto-start actually being permitted — the part FR-042 does not get from the plist alone.** On macOS
13+, a pkg-installed LaunchAgent surfaces as a user-toggleable Login Item with a "Background Items Added"
notification; the user can switch it off, so "running before an incident begins" is not guaranteed. The
managed answer is a shipped **`com.apple.servicemanagement` profile** (`ServiceManagementManagedLoginItems`,
`RuleType: TeamIdentifier`) that auto-approves the agent and removes the user's ability to disable it.
Ship it as a deliverable `.mobileconfig`, not a docs paragraph. FR-047's window is entirely ≥13.

**3. TCC — the real SC-009 blocker.** If harness discovery/capture reads files inside other apps'
containers or drives them, Edge needs Full Disk Access and/or Apple Events. **A postinstall script cannot
grant TCC**; only a user click or an MDM **PPPC** profile can. Ship a second `.mobileconfig` with a
`com.apple.TCC.configuration-profile-policy` payload keyed on bundle id plus the designated requirement
string from `codesign -dr - "…app"`. Constraint to design around: **Screen Recording cannot be *allowed*
by PPPC** (deny-only) — any capture design needing it makes SC-009 unachievable on that path.

**4. Update — dual-path, policy-switched, nothing bespoke.** *Managed default*: the MDM re-pushes the same
signed pkg; publish a static version manifest JSON, a Jamf external patch source feed, and an AutoPkg
recipe so Jamf/Kandji/Munki enforce versions themselves. *Unmanaged/BYO*: **Sparkle 2** with an
EdDSA-signed appcast (adopt, don't build), which MUST self-disable when a managed preference forces it off
(`CFPreferencesAppValueIsForced`) so IT keeps version control. Honest constraint: Sparkle updating
`/Applications` on a non-admin managed Mac needs an auth prompt or its installer XPC — which is exactly why
managed machines must be MDM-first. Host the pkg, the MDM `ManifestURL` plist, the appcast and the version
manifest on a new `static_site` instantiation (e.g. `edge-dl.landfalls.ai`).

**5. Uninstall — three layers, exact and reported.** *Own files*: the **pkg receipt is the bill of
materials** — `pkgutil --pkg-info/--files ai.landfalls.edge` enumerates exactly what this version
installed; remove those, then `pkgutil --forget`. No hardcoded path list to drift. *Third-party config
written at runtime* (not in the BOM — this is what FR-044 exists for): an append-only **change journal** in
JSONL at `/Library/Application Support/Landfall/edge-changes.jsonl` and
`~/Library/Application Support/Landfall/edge-changes.jsonl`, one record per write — absolute target path,
dotted key path or array position, the exact value written, sha256 before and after, ISO timestamp, Edge
version, stable `changeId`. Every written value **also** carries an inline marker so a lost or truncated
journal still leaves the change identifiable. *The reversal algorithm already exists in this org and should
be ported, not reinvented*: feature 049's model — classify each registration `present` / `outdated`
(byte-equal to an enumerated `superseded` form an older version wrote) / `conflict` (ours by marker but
hand-edited → **never touched, never deleted**) / `absent`; on removal drop only byte-equal elements and
**prune containers we emptied** so an install→uninstall round trip leaves the file as found. *Report*
(FR-045): emit 049's Installation Report vocabulary per target — `removed` / `left-in-place` /
`not-installed` / `failed` — in human text plus `--json`, nonzero exit only on `failed`.
*SC-010 verification harness*: snapshot every candidate config path (sha256 + mtime) → install → run →
uninstall → re-hash and diff.

**Task zero, and it is not code.** This repo has **no Apple Developer Program membership, no Team ID and
no signing identity today** — verified: zero `APPLE_*`/`NOTARY`/certificate secrets anywhere in
`.github/workflows/` or `deploy/`, and `specs/20260822-golang-cli-rewrite/tasks.md:40-54` records the Go
CLI shipping unsigned and un-notarized, producing a real broken-symlink Gatekeeper failure on
`brew install`, papered over by goreleaser's `xattr` quarantine-strip cask hook and flagged there as
"Apple can disable it at any time." **An MDM-pushed pkg has no equivalent workaround**:
`InstallEnterpriseApplication` requires a Developer-ID-Installer-signed pkg, and both `.mobileconfig`
payloads are keyed to a Team Identifier that only exists with a membership. Enroll as an **organization**
(D-U-N-S verification, multi-week lead time), obtain Developer ID Application + Developer ID Installer
certs and an App Store Connect API key for `notarytool`, **before implementation starts**.

**CI**: no macOS runner exists anywhere (every `runs-on` is `ubuntu-*`), and this is a private repo on a
hard-capped Actions budget where macOS bills 10×. Add a **tag-triggered** `release-edge.yml` on
`macos-latest` only; keep signing/notarization out of the per-PR `verify` path.

**Repo placement**: keep Edge in the monorepo (Principle VI). The CLI's Principle VI deviation was granted
for repo *visibility*; Edge is distributed by MDM from a Landfall-controlled HTTPS URL, so that reason does
not transfer.

**Rationale.** *The signing gap is real and is the critical path* — the golang-rewrite record is
first-hand evidence of what unsigned macOS distribution costs this project, and neither profile payload can
be authored at all without a Team Identifier. *FR-042 needs more than a LaunchAgent, and that is easy to
miss* — a plan that stops at "postinstall drops a plist" satisfies the letter and fails the stated purpose,
because one dismissed notification and one toggle turns it off. *FR-044/045/SC-010 are already solved here,
in the CLI, under feature 049* — `internal/install/hooksmerge.go:15-26` defines
`present`/`outdated`/`conflict`/`absent`,
enumerates `superseded` past forms so changing a registered command stays survivable across upgrades,
preserves element position, and prunes emptied containers "so an install→uninstall round trip leaves the
file as it was found rather than littered with `\"Stop\": []`" — which maps one-to-one onto SC-010. Its
comments cite issue #228 by number; reinventing it would build a second, worse implementation of a contract
that has already been through real upgrade bugs. *But that model has one gap Edge cannot inherit*: the CLI
derives "is this ours?" from a compiled-in constant plus a compiled-in superseded list, which works when
there is exactly one frozen entry. Edge writes hooks, ACP adapter registrations (A4) and per-harness config
across three tiers, and an uninstall run by a **newer** Edge must reverse what an **older** Edge wrote —
hence the persisted change journal: the marker makes a change identifiable without the journal, the journal
makes it reversible exactly. *The pkg receipt is free and nobody uses it* — using it instead of a hardcoded
removal list is how the uninstaller stays correct across versions, since that drift is invisible until a
year later.

*This reverses a recorded decision, deliberately.* `EDGE_AGENT_INTEGRATION.md:383-384` states "**No
separate daemon process is introduced**… there is nothing to supervise, no PID file, and no start/stop
command," and `specs/20260822-092836-warroom-background-bridge/research.md:76-96` re-affirmed it. FR-042
requires exactly that daemon. The reversal is justified — Edge must run before any incident and independent
of any agent session, which §6.1.1's in-`serve` design structurally cannot provide — and it is cheap
precisely because **launchd is the supervisor**: the PID files, start/stop commands and hand-rolled
supervision R2 was avoiding are what a LaunchAgent removes. Recorded in plan.md's Complexity Tracking
rather than slipped in.

**Alternatives considered.** Mac App Store / ABM Custom Apps (the App Sandbox forbids exactly what the
product is — reading and writing other applications' configuration and spawning/instrumenting harness
processes; App Review latency on an IR tool is a second problem); `.dmg` drag-install or the existing
Homebrew tap as the fleet channel (neither installs unattended; keep Homebrew as the unmanaged convenience
channel only, and it is also the CLI's channel); a per-user LaunchAgent written into `~/Library/LaunchAgents`
by root postinstall (breaks on multi-user Macs, on machines imaged with no console user, and at pre-login
FileVault stages, while still hitting the macOS 13+ approval prompt); a LaunchDaemon instead of a
LaunchAgent (Edge needs the user's GUI session for A5's panel, the user's identity for FR-027 attribution,
and per-user harness config paths — a root daemon reading and writing user-owned config is a
privilege-escalation shape for zero gain); build a Landfall-specific fleet installer/updater (direct
Principle I violation, and the component IT security asks the hardest questions about); Sparkle as the
primary path on managed machines (takes version control away from the IT owner); a hardcoded uninstall path
list (drifts silently); a full pre-install backup restored verbatim (discards every legitimate change the
user made to their own config after install — the journal + byte-equality model removes only what Landfall
wrote, which is what 049 already settled on: a conflict is "never overwritten, never deleted, never
duplicated"); sign and notarize from Linux with `rcodesign` (**not rejected — deferred pending
verification**: attractive given the capped budget, but its flat-package signing and full notarize+staple
support must be confirmed first; default to a tag-triggered `macos-latest` job since releases are rare);
Tauri instead of Electron (a third language outside the Platform Constraints, needing its own recorded
deviation — see R1).

**Reuse targets.** ⚠️ **Corrected after the senior design review — the first draft of this list cited
`.mjs` paths that no longer exist.** This block's own standing caveat (*"any reading that assumes
`.mjs` sources is planning against a deleted implementation"*) applies to this block: `src/hooks/merge.mjs`,
`src/install/json-merge.mjs`, `src/install/report.mjs` and `src/install/platform.mjs` were all verified
**MISSING** at pin `6d8c3ba` — they exist only at the superseded Node commit `a5f8399`. **The substance
survived the Go rewrite intact**, so no design decision changes; only the paths do:

- `external/landfall-cli/internal/install/hooksmerge.go` (was `src/hooks/merge.mjs`) — **the exact
  reversal algorithm** for array-shaped registrations, the Default tier's shape. `:15-26` carries
  `present`/`outdated`/`conflict`/`absent` verbatim, `:48-51` carries `Registration.Superseded` and the
  issue-#228 rationale, and the emptying-container pruning that *is* SC-010's assertion is intact. Port
  the model, driving `registrations` from the persisted journal rather than a compiled-in list.
- `external/landfall-cli/internal/install/jsonmerge.go` (was `src/install/json-merge.mjs`) — the
  single-key case; keep the deterministic 2-space + trailing-newline output rule verbatim, it is
  load-bearing for byte comparison.
- `external/landfall-cli/internal/install/report.go` (was `src/install/report.mjs`) — FR-045's contract
  already settled; `:17-25` still enumerates `removed`/`left-in-place`/`not-installed`/`failed`. Add `--json`.
- `external/landfall-cli/internal/install/platform.go` (was `src/install/platform.mjs`) — per-OS path
  resolution, and more valuable, the testability seams: `:80-91` still re-reads env per call and still
  honours `LANDFALL_TEST_APP_ROOT` to redirect the hardcoded `/Applications` probe. The SC-010 harness
  depends on being able to run against a sandboxed root.

Also: `deploy/aws/modules/static_site/` (one new instantiation; plus a deploy-role S3/CloudFront grant
mirroring the marketing one — CLAUDE.md records that marketing shipped gated behind
`MARKETING_DEPLOY_ENABLED` until that grant was applied, the same trap here); `apps/docs/src/nav.ts` (a
page cannot appear without routing, prev/next, head metadata and a sitemap entry — `section` is a closed
union, so either reuse "Get started" or widen it deliberately); `.github/workflows/release.yml` (the shape
to model a `release-edge.yml` on).

**Open risks.**

- **No Apple Developer Program membership exists today, and organization enrollment needs D-U-N-S
  verification with multi-week lead time.** It blocks pkg signing, notarization, PPPC and managed login
  items. Start before implementation, not during it.
- **The account must be enrolled as the landfalls-ai / Landfall organization, never a personal Apple ID.**
  The Team Name is displayed to every installing customer in Gatekeeper dialogs and appears in both
  profiles, so a personal enrollment would re-de-anonymize the operator — directly against CLAUDE.md's
  binding 2026-08-17 identity rule.
- **SC-009's "zero interactive input" holds only where the customer's MDM is user-approved/supervised AND
  the PPPC profile is deployed.** Settle what TCC surface Edge actually needs before committing to SC-009;
  Screen Recording is not grantable.
- **This reverses a twice-recorded architecture decision** — see plan.md's Complexity Tracking.
- **The 049 reversal model gets PORTED, and two implementations of "is this entry ours?" can drift.** If
  Edge and the CLI both register with the same harness — entirely likely, since A1 makes the CLI the
  Minimum tier that coexists — a divergent marker means one tool's uninstall can strand or clobber the
  other's entry. Needs a shared, versioned, written contract even though the code is duplicated.
- **SC-010's "byte-for-byte against a pre-install snapshot" is stricter than is achievable in general** —
  a harness can reformat its own config between snapshot and uninstall, failing the assertion for a reason
  Landfall did not cause. Restate as "no Landfall-authored residue and no Landfall-caused byte delta on a
  quiesced machine," with byte diffing as the method rather than the requirement.
- **No macOS CI exists at all**, and Electron's notarization surface is large (many nested Mach-O
  binaries, framework signing order, hardened runtime, a stray `get-task-allow`). Budget real time for the
  first successful notarization.
- **MDM behavior cannot be verified without a real MDM tenant.** Name which one the US5 pilot uses, or
  FR-041 stays an unverified claim — the same gap class `specs/OPEN-WORK.md` already records for the
  global connector ("it was checked with curl, not a real handshake").
- **The change journal is only as good as its write ordering** — journal-before-write (intent record, then
  confirm) is the safer ordering and should be specified explicitly, which is also why the inline marker is
  mandatory rather than nice-to-have.
- **Several macOS specifics should be re-verified against current Apple documentation at task time** — the
  exact `ServiceManagementManagedLoginItems` payload keys, `notarytool`'s current auth flags, PPPC's
  current allowable-services list, and `rcodesign`'s flat-package support. Apple changes this surface
  roughly annually.

---

## R10 — Chat-workspace bridge integration approach (US8)

**Decision.** Reuse, but **asymmetrically** — and the headline correction to the framing is that this repo
does **not** have "zero prior Slack posting code": it has a complete, tested **outbound** Slack posting
stack (feature 028), and genuinely zero **inbound** chat code of any kind.

**(1) OUTBOUND (US8 scenarios 1, 3, 4) — REUSE, do not build.** Extend
`apps/core-api/src/oncall/channel-mirror.service.ts` and the `libs/comms` egress gate. Every hard property
US8 asks for already exists and is tested: a NATS-subscribed reactor with a fixed loop-safe event
allow-list, per-incident in-flight lock, per-minute rate cap, content-hash de-dupe, freeze-on-close,
background-role gating, per-tenant credential resolution, default-OFF real egress, and a Landfall-owned bot
identity (the Slack bot token). Scenario 3 ("bridge unavailable → incident unaffected") is already
structurally true — the mirror `.catch()`es its egress check, swallows subscribe failure, and the adapter
records `comms.message.failed` rather than throwing. New work here is a message **shape** change (a
per-entry attributed post alongside the existing single pinned in-place status), not new infrastructure.

**(2) INBOUND / vote-from-chat (US8 scenario 2) — GENUINELY NEW**, but built as a fifth webhook guard
inside the existing `apps/core-api/src/triggers` pattern, not a new subsystem. There is no Slack Events
API, interactivity or slash-command route anywhere (verified by enumerating every `@Controller()` in
core-api and grepping `block_actions`, `x-slack-signature`, `signingSecret`, `slash command` — all zero
hits; no `@slack/bolt`). The `OpsgenieWebhookGuard`/`PagerDutySignatureGuard` **shape** transfers directly
(ordered cheap-checks-first, uniform reason-free 401, fail-closed, `WebhookRejectionAudit` aggregation,
route-scoped body cap, raw-body capture); the PagerDuty HMAC helper itself does **not**.

**(3) The duplicate-vote guard is free; the identity resolution it depends on is the real work.**
`voterKey()` + `tallyPositions()`'s latest-wins map already implement exactly one-live-vote-per-human-actor
and are already reused by two shipped features. They key humans on `humanActorId`, so a Slack-cast vote
de-duplicates against a panel-cast vote **if and only if** the inbound Slack `user.id` can be resolved to
the same `humanActorId`. Today only the FORWARD direction exists (Landfall email → Slack user id, via
`users.lookupByEmail`), computed on the paging path, stored only on the on-call roster projection, and only
for PagerDuty responders. **This reverse mapping is the single hardest and riskiest new item in US8.**

**(4) "Teams-style" is NOT covered by prior work.** Teams and Telegram are `verify()`-only stubs with no
send operation and no `CommsAdapter`. **Scope US8 v1 to Slack and say so explicitly**, or budget a second
provider from scratch.

**Rationale.** *What exists (outbound, feature 028)*: `libs/integrations/src/slack-adapter.ts` — a real
`@slack/web-api` `WebClient` with `chat.postMessage`, `chat.update`, `conversations.create`,
`users.lookupByEmail`, plus an injectable client factory so tests never hit slack.com; the bot token IS the
Landfall-owned workspace identity scenario 4 asks for. `@slack/web-api ^7.0.0` is already a dependency.
`libs/comms/src/slack-comms-adapter.ts` — the `CommsAdapter` port with per-tenant credential resolution
that **refuses rather than falling back to another tenant's creds**, and `encodeUpdateTarget(channelRef, ts)`
for in-place `chat.update`. `comms.service.ts:59-69` — `adaptersFor(slug)` prepends the real adapter only
when `isRealEgress(slug)`, with `SimulationCommsAdapter` always registered and always last, so nothing
posts to a real workspace by default. `channel-mirror.service.ts` — the outbound bridge in full.

*What does not exist*: any inbound chat HTTP surface; Teams/Telegram send; **a Slack-user → Landfall-human
mapping, in code or in the schema** (`grep '^model '` shows `OpsgenieAlertLink` but no chat-identity model;
the Slack channel binding itself is event-sourced as `oncall.channel.bound`; the only Slack identity data
persisted is `OnCallResponder.slackHandle`); a per-entry attributed message stream (the mirror maintains
ONE pinned status message refreshed in place); and a Proposal/implicated-resource Vote model —
`libs/vetting` votes on flagged CONTEXT ITEMS (`ContextItemKind = 'chat.message' | 'finding'`), not on
resource proposals, so **US8's vote-from-chat is blocked on US4 defining what is being voted on**.

*Closest precedent for acting from outside the app*: `ack-ticket.service.ts` + `ack-redeem.controller.ts`
(feature 055) — a short-lived signed JWT (`jose`, HS256, dedicated `landfall-oncall-ack-ticket` audience,
24 h TTL) embedded in a Slack DM link, redeemed on the module's ONE unguarded route, with at-most-once
decided downstream by the timeline rather than by consuming the ticket. This is a materially cheaper
alternative to a Slack interactivity webhook — no app manifest change, no public Request URL, no signature
guard, **no reverse identity lookup** (the ticket names the human) — at the cost of a link-click leaving
Slack.

*Design tensions the plan must resolve.* **(a) Approval gate vs. "entries appear."** With real egress ON,
the mirror DRAFTS through the feature-009 approval gate (`channel-mirror.service.ts:148` →
`comms.draft(...)`), as does paging. US8 scenario 1's "entries appear" implies auto-posting, which would
violate Principle V as currently structured. The sanctioned precedent is feature 056's **standing
approval**: `oncall.service.ts` (~line 690) documents that "the standing approval
(`EscalationApprovalService`) is precisely what authorizes skipping the per-message human click for THIS
narrow class of message," bound to a content hash of the approved config. **Extend that; do not bypass the
gate.** **(b) The docs page makes an explicit outbound-only promise** — `apps/docs/src/pages/integrations/Slack.tsx:8-13`:
"Slack is a notification channel, not a context source… Landfall never reads your Slack workspace's message
history." Vote-from-chat adds an inbound path and new Slack app configuration.

*Mechanical gotchas for the inbound guard.* Slack v0 signing is
`HMAC-SHA256(signing_secret, "v0:" + timestamp + ":" + rawBody)` with a ~5-minute replay window;
`libs/triggers/src/pagerduty.ts:169-171` computes `HMAC-SHA256(secret, rawBody)` with no timestamp component
and no replay check — the guard **shape** transfers, the function does not (`hexEquals`:174-179 is reusable
as-is). `apps/core-api/src/main.ts:38` sets `rawBody: true` globally, which Slack verification requires.
`webhook-body-limit.ts:27,43`'s `jsonWebhookRequestMatcher` matches `application/json` ONLY, while Slack
interactivity posts `application/x-www-form-urlencoded` with a `payload=<json>` field — so it needs its own
matcher and cap, and the urlencoded raw-body capture must be **verified, not assumed**.
`libs/triggers/src/types.ts:5` — `TriggerSource` has no Slack.

**Estimate impact**: outbound is roughly a third of US8 and is an extension of a working service. Inbound is
the other two thirds and is new: controller + signature guard + per-tenant signing-secret storage + Block Kit
interactive rendering + a Slack app manifest change (interactivity Request URL, publicly reachable endpoint)
+ the reverse identity mapping + the docs gate. **The identity mapping is the highest-risk single item**,
because without it the duplicate-vote guard silently degrades to "the same human votes twice under two keys"
— a correctness failure that looks like consensus.

**Alternatives considered.** Build a new generic provider-agnostic chat-bridge subsystem (Principle I
violation against tested code; `ChannelMirrorService` already solves loop-safety, in-flight locking, rate
limiting, content de-dupe and freeze-on-close, and `CommsAdapter`/`selectAdapter` is already the
provider-agnostic seam — a parallel bridge would create a second, ungated path to a real Slack workspace);
reuse `verifyPdSignature` directly (different HMAC base string and no replay-window analogue); **implement
vote-from-chat with signed-link redemption (the feature-055 ack-ticket pattern)** — *not rejected;
recommended as a serious fallback and possibly the right v1*: it removes the entire inbound guard, the
manifest change, the public Request URL and the reverse identity mapping, and is rejected as the *primary*
only because US8's wording is "a participant votes from the chat workspace" and a link that navigates out of
Slack is a weaker read of that; **price both and let the operator choose — if scope pressure appears, this
is the first thing to fall back to**; include Teams in v1 (factually wrong against the source — `verify()`-only
stubs, and Teams incoming webhooks are one-way so inbound needs Bot Framework/Graph, sharing nothing beyond
the port); auto-post bypassing the approval gate (Principle V violation; use feature 056's standing approval
instead).

**Reuse targets.** `apps/core-api/src/oncall/channel-mirror.service.ts` (add a second output shape and widen
`MATERIAL_TYPES` — or add a parallel `BRIDGEABLE_TYPES` — carrying `ActorRef.displayName` into the rendered
post; generalize the binding lookup so it is not exclusively `oncall.channel.bound`);
`libs/comms/src/slack-comms-adapter.ts` (nothing structural for outbound; threading would grow a `threadTs`
mirroring how `updateRef` is already encoded); `apps/core-api/src/comms/comms.service.ts` (add a
`kind: 'bridge-entry'` message class to `draft()`'s `extra` payload so bridged entries stay inside this
family rather than opening a parallel path, paired with a standing-approval check);
`libs/integrations/src/slack-adapter.ts` (add a reverse `users.info(user)` lookup, Block Kit `blocks`, and a
`signingSecret` field in `configSchema` — scope additions must be reflected in the docs page);
`libs/vetting/src/quorum.ts` + `libs/vetting/src/types.ts` (**nothing changes** for the duplicate-vote
property; the change is upstream — whatever handles an inbound Slack vote MUST construct an `ActorRef` whose
`humanActorId` equals the one a panel vote would carry, or `voterKey` yields a different key and the same
human silently counts twice); `apps/core-api/src/triggers/pagerduty-signature.guard.ts` (the canonical guard
shape with its reasoning documented in-file — ordered checks, uniform reason-free 401 that makes the route
non-enumerable, unconditional fail-closed, `WebhookRejectionAudit`, capped `readRawBody`);
`apps/core-api/src/triggers/opsgenie-link.service.ts` (the external-ref → incident index pattern with its
failure modes already reasoned through — `@@unique([tenantId, externalId])` so an unknown ref and another
tenant's ref are the same miss, compare-and-swap re-pointing with a named conflict error, `withTenant`
scoping with an explicit `tenant_id` predicate on top of RLS — model a `ChatBridgeBinding` on this shape,
since the event-sourced binding is fine for outbound but the wrong index for an inbound payload carrying
only a channel id); `apps/core-api/src/oncall/ack-ticket.service.ts` (a `VoteTicketService` with its own
audience — because the ticket names the human, this route needs no reverse lookup and `voterKey` dedupe
works for free); `libs/oncall/src/escalation-approval.ts` (`escalationPolicyVersionOf(config)` — a
deterministic content hash binding a standing approval to the exact configuration it approved, so any edit
structurally invalidates it with no counter to forget to bump);
`apps/core-api/src/triggers/webhook-body-limit.ts` (needs a sibling `formWebhookRequestMatcher` and a
`slack-body-limit.ts`); `apps/docs/src/pages/integrations/Slack.tsx` (revised framing, the Interactivity
setup step, new scopes, the signing-secret field, and annotated screenshots — item 1 requires a visual
walkthrough, not text alone; the shared Integrations Architecture page also needs the inbound path added).

**Open risks.**

- **THE ONE HARD NEW PIECE: reverse identity resolution.** A war-room participant who never appeared on an
  on-call roster has no mapping at all. If this is fudged with a Slack-scoped synthetic id, the same human
  votes twice under two keys and **the failure LOOKS like consensus rather than like a bug** — the exact
  failure mode FR-028 exists to prevent.
- **Approval-gate conflict, unresolved in the spec.** Either bridged entries get a feature-056-style
  standing approval (recommended), or the wording softens to "appear once approved," or Principle V is
  violated. The spec currently does not acknowledge this tension at all.
- **US8 is blocked on US4's data model.** Appendix B already sequences chat bridges (11) after proposals
  (7), which is correct, but the hard dependency should be explicit rather than implied by ordering.
- **Teams is not prior art.** If "Slack/Teams-style" is read as both providers, the estimate roughly
  doubles.
- **Slack app configuration is a customer-side, not code-side, dependency** — every existing customer's
  Slack app must be reconfigured (a migration and a docs task, not just a deploy), and the route must be
  publicly reachable through Caddy in every environment (verify the AWS ingress before committing).
- **Constitution v1.2.0 item 3 status must be stated explicitly** (plan.md's Constitution Check takes the
  position: ride the recorded #320 exemption, do not take on incident triggering).
- **Constitution v1.4.0 item 5 applies to the new inbound path and has no precedent to copy** — there is no
  local Slack simulator in the repo, so a locally-replayable, signature-valid interactivity payload fixture
  has to be built alongside the feature.
- **Body-parser/content-type mechanics unverified**: `rawBody: true` is set globally, but it was **not**
  verified that Nest's default urlencoded parser preserves `req.rawBody` for that content type. Signature
  verification is impossible without the exact bytes, and a re-serialized form body will fail every
  signature. Verify empirically before designing the guard around it.
- **Scenario 3 is already true outbound by construction, but not established inbound**: a Slack outage means
  votes cast there are never delivered, with no local queue and no reconciliation. State whether that is
  acceptable (probably yes — the panel remains authoritative).

### R10 addendum — the fallback, priced (T202), and the two things implementation settled

*Added 2026-08-31 during US8 implementation. T202 asks for the cheaper
signed-link fallback to be **priced so the operator can choose**, not for both to
be built. This records the comparison against the shipped code, the decision, and
the two open risks above that implementation closed by measurement.*

**What was built: the interactivity webhook (the primary).**
`apps/core-api/src/triggers/{slack-interactivity.controller,slack-signature.guard,slack-secrets,slack-identity.service,slack-body-limit,chat-bridge-binding.service}.ts`,
plus `libs/triggers/src/slack.ts`, `libs/oncall/src/chat-bridge.ts`, one Prisma
model and migration, a Caddy route, and the `signingSecret` / `users.info` /
Block Kit additions to the Slack adapter. The genuinely NEW-mechanism parts are
small and identifiable: the v0 signature scheme with its replay window, and the
reverse identity resolution. Everything else is the established webhook-guard
shape or the existing comms gate.

**What the fallback would have cost instead (the feature-055 ack-ticket
pattern).** It removes, exactly: the signature guard, the per-tenant signing
secret and its cache, the form body-parser matcher and its cap, the Slack app
manifest change (the Interactivity Request URL), the public Request URL itself,
and **the reverse identity mapping** — because the ticket names the human. It
adds a `VoteTicketService` with its own audience (a near-copy of
`AckTicketService`), one unguarded redeem route, and a link in the Block Kit
message instead of buttons. Net: **roughly a third of the inbound cost**, and it
removes the single highest-risk item in US8 outright.

**Why the primary was still built.** US8's wording is "a participant votes **from
the chat workspace**", and a link that navigates out of Slack into a browser is a
weaker reading of it. The risk the fallback removes is also the risk most
directly testable, and it is now covered end to end: `slack-bridge-vote.
integration-spec.ts` asserts a panel vote and a Slack vote by the same person
collapse to ONE voter, through the real route, the real guard, the real
`ProposalsService` and the real tally.

**The operator's choice stays cheap, deliberately.** A later fallback would reuse
`ChatBridgeBindingService` and `ProposalsService` unchanged, and the OUTBOUND
half — two thirds of US8 — is unaffected either way. The pieces that would be
deleted are self-contained files, not seams threaded through the codebase.
**Recommendation on the evidence: keep the webhook.** The identity resolution
refuses rather than improvises (`slack-identity.service.ts`'s header), which was
the specific failure mode that made this the risky option, and that refusal is
asserted from five directions in `slack-identity.spec.ts`.

**One thing the fallback would NOT have avoided**, recorded because it reads like
it would: the Principle V tension on the OUTBOUND side (T196's standing approval)
is independent of how a vote comes back, and would have had to be solved
identically either way.

**Open risk CLOSED by measurement — the body-parser mechanics.** The risk above
says `rawBody: true` was *not* verified for `application/x-www-form-urlencoded`.
It is now, from the source and from a real request: Nest's
`getBodyParserOptions(rawBody, …)` installs the `rawBodyParser` `verify` hook on
every parser it registers, INCLUDING the urlencoded one and including parsers
registered through `app.useBodyParser(...)`, so the exact bytes survive. Asserted
end to end rather than read: the integration spec posts the exact signed bytes
and the guard verifies them.

**Open risk RESOLVED as a stated position — inbound loss during a Slack outage.**
Accepted. A vote clicked in Slack while Slack is unavailable is never delivered,
there is no local queue and no reconciliation, and Landfall has no way to learn
it happened. The panel remains authoritative, an open proposal stays visibly open
(FR-030 forces no verdict), and the alternative — a durable inbound queue
reconciled against Slack — would require reading the workspace's message history,
which is the promise the docs page keeps. Stated on the docs page in those terms,
and asserted in `slack-bridge-unavailable.integration-spec.ts`: what must never
happen is a *half-applied* vote, and that is the assertion.
