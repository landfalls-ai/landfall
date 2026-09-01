# Implementation Plan: Landfall Edge — Multi-Investigator Incident Context Sharing

**Branch**: `20260831-105509-landfall-edge` | **Date**: 2026-08-31 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260831-105509-landfall-edge/spec.md`

## Summary

Add **Landfall Edge**, a macOS desktop companion application that gives every investigator live
shared incident context inside their own AI harness, captures their investigation automatically,
and routes updates by per-participant relevance instead of broadcasting them. It ships as an
**Electron/TypeScript app in this monorepo at `apps/edge`**, structured as **two processes** — a
headless, launchd-supervised daemon that owns the control-plane connection, the local mirror, the
capture pipeline and the Full-tier ACP proxy; and a non-activating always-on panel
(`BrowserWindow({ type: 'panel' })`) that reuses `apps/web`'s already-shipped war-room React
surface. The existing Go `landfall` CLI is **not modified** and remains the Minimum attach tier
(FR-032).

The control-plane half is deliberately small: **no new service, no new namespace, no new token
family.** Landfall Edge redeems the same single-use `/j/<code>` ticket for the same `aud:
landfall-edge` session (`apps/core-api/src/edge/edge-share.service.ts`), subscribes to the same
`/realtime` Socket.IO namespace, and hydrates from the already-shipped
`GET .../edge/context/frame` → `context/delta?sinceVersion=` cursor chain. What is genuinely new
on the server is four things: per-participant addressed delivery, a relevance router, a
Proposal/Agent-Signal/Human-Vote decision path, and a guardrail-decision audit route — each of
them an additive sibling of an existing, tested mechanism rather than a parallel system.

Phase 0 research (see [research.md](./research.md)) plus the mandatory senior design review produced
**seven corrections to the spec's own appendices and clarifications** that this plan carries rather
than inherits silently: Appendix A2's proxy roles are stated backwards; Appendix A3 overstates ACP's
ignore-unknowns guarantee; **A3's nominated channel (`_meta`) does not reach the model at all in the
lead launch adapter, so the Full tier's entire inbound payload moves to a `resource` content
block**; FR-039's cross-machine session handoff has no protocol support and must be narrowed; the
Clarification at spec.md:44 and Appendix A10 both assert the new quorum rule is "consistent with
`libs/vetting`'s existing human-required corroboration pattern" when it is not; `specs/OPEN-WORK.md`
gap #7's "ACP has no network transport" is now factually stale; and two of FR-019's four interrupt
triggers are inert at ship because this codebase has **no event meaning "this was ruled out."**

## Technical Context

**Language/Version**: **TypeScript 5.x on Node 22** throughout — repo `engines.node: ">=22"`,
`packageManager: pnpm@10.28.2`. The Edge daemon runs on Electron's bundled Node via
`ELECTRON_RUN_AS_NODE=1`, so a responder machine needs no Node runtime installed (the same
end-state the constitution's Go carve-out exists to buy, without invoking it). Control-plane
changes are TypeScript/NestJS inside the existing `apps/core-api`. **No Rust, no Swift, no Go** —
every alternative that would have required a new language was evaluated and rejected in
research.md (R1), so this plan invokes no Platform-Constraints carve-out at all.

**Primary Dependencies**:
- **Desktop shell**: `electron`, `electron-vite` (build), `electron-builder` (package). The panel
  is `BrowserWindow({ type: 'panel', frame: false })`, which applies macOS's
  `NSWindowStyleMaskNonactivatingPanel` — floats over full-screen apps, joins all Spaces, does not
  steal focus.
- **Full tier (ACP)**: `@agentclientprotocol/sdk` **pinned at 1.4.0**, stable `"."` entrypoint
  only — `AgentSideConnection` (face the editor) + `ClientSideConnection implements Agent` (face
  the adapter) + `ndJsonStream`. Everything under `./experimental/` (including protocol v2) is out
  of scope for v1. Adapters are installed, never vendored (Appendix A4), from the machine-readable
  registry at `https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json`: Claude Agent
  `0.70.0`, Codex `1.7.0`, Cursor native `agent acp`. Use the `agentclientprotocol` org packages
  only — the docs site still links the **archived** `zed-industries/codex-acp`.
- **Local store**: `node:sqlite` (`DatabaseSync`) with `better-sqlite3` as the named fallback;
  `node:crypto` AES-256-GCM for payload-column encryption; macOS Keychain (`/usr/bin/security`, or
  Electron `safeStorage`) for the key.
- **Redaction**: pure TS `libs/edge-redaction`, seeded by porting the Go CLI's five already-tested
  regex families from `internal/spool/redact.go` and extended from **gitleaks' MIT rule corpus
  adopted as TOML data**, not hand-written regexes.
- **Update / packaging**: `electron-builder` builds and signs the **`.app`** (Developer ID
  Application, hardened runtime, secure timestamp, no `get-task-allow`) plus a signed `zip` for
  Sparkle self-update. The **MDM `.pkg` is rolled by hand** in a checked-in script —
  `pkgbuild --component-plist` → `productbuild --distribution` → `productsign` (Developer ID
  Installer) → `xcrun notarytool submit --wait` → `xcrun stapler staple` — **not** via
  electron-builder's `pkg` target, because MDM distribution needs precise control of the postinstall
  script and the component plist (`BundleIsRelocatable=false`). This is research.md R9's decision;
  an earlier draft of this line said "electron-builder (`pkg` for MDM)" and contradicted it. Sparkle
  2 with an EdDSA-signed appcast for the unmanaged lane only, AutoPkg recipe + a Jamf external patch
  source for the managed lane.
- **Reused monorepo libs**: `@landfall/contracts` (zod DTOs — the same declaration validates on
  both ends), `@landfall/vetting`, `@landfall/context-frame`, `@landfall/scribe`,
  `@landfall/edge-consolidation`, `@landfall/mcp-gateway` (the chokepoint redaction idiom), plus a
  new `libs/warroom-ui` extracted from `apps/web/src/features/warroom/` + `apps/web/src/ds/`.
- **Transport**: `socket.io-client` against core-api's existing `/realtime` namespace. No new
  transport, no SSE, no long-poll.

**Storage**:
- **Control plane — unchanged.** Postgres `timeline_events` with `@@unique([incidentId, seq])`
  (`libs/persistence/prisma/schema.prisma:786-803`) remains the single authoritative ordered log
  (FR-001); every read goes through `withTenant` under RLS; Redis backs `@socket.io/redis-adapter`
  for cross-replica fan-out. **No new event store, no parallel write path** —
  `EDGE_AGENT_INTEGRATION.md` §6.2 forbids it and `PostgresContextDriver.attemptAppend` already
  appends through `IncidentsService.appendEventInTx` inside one transaction. One additive schema
  change: a `guardrailConfig` JSON column on `Organization`, following the
  `workflowConfig`/`ssoConfig`/`edgeAutoAttachEnabled` precedent (tenant configuration, not
  incident-timeline truth).
- **Edge — local, on the investigator's machine.** SQLite (`node:sqlite`), one database per
  workspace under an **Edge-owned** state dir (`XDG_STATE_HOME`/`~/.local/state`, never the CLI's
  directory — the CLI's spool "assumes a single owner per file and takes no cross-process lock"),
  `0700` dirs / `0600` files, WAL, `secure_delete=ON`. (The "never `XDG_RUNTIME_DIR`, it is tmpfs
  and wiped on reboot" reasoning is inherited from the Linux-shaped CLI comment and does not
  literally apply on the FR-047 macOS-only target, where `XDG_RUNTIME_DIR` is simply unset. The
  rule stands anyway: durable state belongs in a state dir, and hard-coding it removes the
  question.) The
  payload column is encrypted AES-256-GCM with a per-row nonce and `(id, created_at)` as AAD, key
  in the macOS Keychain. `id`/`created_at`/`incident_id`/`kind`/`redaction_count` stay plaintext so
  the 7-day reaper and the offline queue work without the key. **`PRAGMA key` is not an option** —
  empirically verified on Node 22.23.1 that `node:sqlite` accepts it, silently ignores it, and
  leaves a readable `SQLite format 3.` file (research.md R6). The outbound queue stays append-only
  JSONL + `fsync` per write (append-and-drain access pattern), porting the Go CLI's spool state
  machine and its refuse-don't-drop rule.

**Testing**: `pnpm test` (Jest) for the new and extended libs and for `apps/core-api` units;
`pnpm nx run-many -t test:integration` (Testcontainers — Postgres, Redis, NATS, OpenFGA, MailHog)
for the control-plane paths, including a **new tenant-isolation test for per-participant addressed
delivery** and an extension of `test/integration/realtime.integration-spec.ts`'s cross-instance and
resync coverage; Playwright `chromium` for the panel renderer (`apps/web/playwright.config.ts:46`
configures exactly one project, `chromium` — Electron ships Chromium, so that coverage transfers,
which was a deciding factor against Tauri's WKWebView); a purpose-built **SC-010 harness**
(snapshot every candidate config path by sha256+mtime → install → run → uninstall → re-hash →
diff); and deterministic **scenario evals** for the relevance router, which is a pure function with
`now` injected and ordering strictly by control-plane `seq`, exactly as every function in
`libs/vetting` and `libs/context-frame` already is (Principle VII). `go test` is out of scope — the
CLI is unmodified.

**Target Platform**: **macOS only for v1** (FR-047) — macOS 14 / 15 / 26 (current + prior two
majors), Apple silicon and Intel, on organization-managed laptops deployed through Jamf, Kandji,
Intune, Mosyle or Munki. All three supported majors are ≥13, so the
`ServiceManagementManagedLoginItems` profile covers the whole matrix. Control plane: the existing
Landfall-hosted SaaS `apps/core-api` on Linux (Clarifications, spec.md:43 — no customer
self-hosting in v1). Windows is an explicit fast-follow, out of scope.

**Project Type**: Three-part, one feature. (a) A **new Electron desktop application** at
`apps/edge`, itself two processes — a headless launchd-supervised daemon and a non-activating
panel. (b) **Additive changes inside the existing NestJS `apps/core-api`** — no new deployable
service (CLAUDE.md: "Do not reintroduce a service without a route", after `apps/gateway` and
`apps/billing` were deleted as routeless scaffolds). (c) **New and extended shared TypeScript
libs** under `libs/`. Plus one distribution surface: a Developer-ID-signed, notarized, stapled
`.pkg`, two `.mobileconfig` profiles, and a new `static_site` Terraform instantiation to host them.

**Performance Goals**:
- **SC-008 — ≤200 ms added perceived latency on any agent interaction.** This budget governs the
  Full-tier ACP proxy path (Node stream piping of JSON-RPC-sized frames, sub-millisecond per
  message) and the local guardrail PDP (a rule-set evaluated from the local mirror, zero network).
  It does **not** govern the panel's UI, which is why Electron's footprint is an accepted cost.
- **SC-001 — ≤5 s to current shared context on join**: one `context/frame` read chained into
  `context/delta`, both already shipped and cursor-chain regression-tested
  (`edge-context-frame-cursor-chaining.integration-spec.ts:36`).
- **SC-003 — ≤3 s for a timeline change to reach every joined participant**: the existing Socket.IO
  + `@socket.io/redis-adapter` path is already integration-tested at **<2 s cross-instance**
  (`test/integration/realtime.integration-spec.ts:110`).
- **SC-004 — ≤4 interrupts per participant per incident**: a structural ceiling clamped inside the
  decision function, not a tuning target.
- **FR-013 — capture never blocks**: if capture cannot keep up, capture is dropped, never the
  investigator's turn.

**Constraints**:
- **A6 local-first, absolutely.** Every agent read hits the local mirror; a partition degrades to
  stale-marked, never a hanging tool call. No per-tool-call network round-trip on the read path or
  the guardrail path.
- **FR-034/035/036**: never hold model credentials, never sit in model API traffic, never modify
  prompts or agent output, never alter the agent's own tools or configuration.
- **FR-040 / SC-012**: the investigator's harness must keep working when Landfall fails. This is
  why the daemon and the panel are separate processes (a quit panel must not tear down a live ACP
  pipe), and why the guardrail PDP **fails closed on its rules but open on its own absence**.
- **`sun_path` ≤ 104 bytes on macOS.** Every Edge socket path must be length-checked at
  construction with an explicit, non-silent failure. This is hit-in-practice, not theoretical:
  `specs/20260822-golang-cli-rewrite/contracts/socket-ipc.md:43` records that the **Node** suite on
  macOS, under the default `$TMPDIR` (`/var/folders/<…>/T/`), produced ~112-byte socket paths and
  **14 of its 358 tests failed** as a result — which is why the Go port had to handle it explicitly
  (`:38-46`). A too-long path must surface as a real error, never degrade to "daemon not running."
- **FR-014**: 7-day local purge keyed on **wall-clock `created_at`**, not elapsed process uptime (a
  laptop closed for 10 days must purge on wake), with an explicit backward-clock-jump guard that
  means "do not purge," never "purge everything."
- **No new credential family**: the same 15-minute single-use `/j/<code>` ticket redeemed for the
  same 8-hour `aud: landfall-edge` session, which already authenticates both the REST surface
  (`SessionAuthGuard:170-176`) and the WS handshake (`RealtimeGateway:112-114`).
- **Ordering is the control plane's** (A7). Local timestamps are advisory; two contradicting
  updates in the same second resolve by `seq`, never by wall clock.
- **Packaging**: Developer-ID-Installer-signed, notarized and stapled `.pkg`, with
  `BundleIsRelocatable=false` in the component plist (without it the installer silently installs
  over a stray copy elsewhere on disk — a classic silent MDM failure).
- Electron's installed footprint (~150–250 MB) and its Chromium CVE cadence are accepted costs,
  recorded in research.md R1 rather than glossed.

**Scale/Scope**: 2–10 concurrent human investigators per incident (spec Assumptions, line 332).
Volume matters more than concurrency: one real incident in this repo produced **2,034 timeline
events with 3 agents**, and FR-008's automatic capture increases that — which is precisely why
`sinceSeq` must be pushed into the resync SQL rather than the current load-everything-and-filter-in-JS
(`realtime.gateway.ts:239-244`). Fleet scale: tens to low hundreds of managed responder laptops per
customer. Build scope: 1 new Electron app (2 processes), 2 new libs + 4 extended libs, ~8 additive
`apps/core-api` surfaces, 2 required fixes to shipped realtime code, 1 new Prisma column, 1 new
Terraform `static_site` instantiation, 2 `.mobileconfig` profiles, 1 tag-triggered macOS CI job,
and 2 docs-site pages.

## Prerequisites — sequence these FIRST in `tasks.md`

Three gates are not code, block whole user stories, and have lead times measured in weeks or in
"we do not know yet." They are listed here rather than only in research.md because `/speckit.tasks`
reads *this* file, and a task list that starts with `apps/edge` scaffolding would put the
longest-lead-time item last.

**P1 — Apple Developer Program enrollment. Task zero, and it is not code (research.md R9).** No
membership, Team ID or signing identity exists today. Verified: **zero** `APPLE_*`/`NOTARY`/
`TEAM_ID` secrets anywhere under `.github/workflows/` or `deploy/`, and **every** `runs-on:` in the
repo is `ubuntu-*` (one `ubuntu-24.04-arm`; no macOS runner exists). Organization enrollment needs a
D-U-N-S number and has multi-week lead time. Without a Team Identifier **nothing** in US5 can be
built or even authored: not the Developer-ID Application signature, not the Developer-ID Installer
signature, not notarization, and neither `.mobileconfig` — the `ServiceManagementManagedLoginItems`
profile is keyed on `RuleType: TeamIdentifier`, and the PPPC profile needs the designated-requirement
string from `codesign -dr -` on a signed bundle. Elsewhere the plan asserts the artifact **is**
"Developer-ID-Installer-signed, notarized and stapled"; that is the target state, not today's. Start
enrollment before the first line of `apps/edge` is written. (Deferred-not-rejected, per R9: signing
and notarizing from Linux with `rcodesign` would avoid the 10x-billed macOS runner against a
hard-capped Actions budget, but its flat-package signing and full notarize+staple support must be
confirmed first. Default to a tag-triggered `macos-latest` job.)

**P2 — verify the Default tier actually has a capture hook (research.md R6's own open risk).** R6
records it plainly: *"FR-008 has no hook to hang on today — no `PostToolUse` in the CLI's registered
set. Whether the target harnesses expose a usable post-execution capture event is unverified."*
Re-confirmed against pin `6d8c3ba`: `internal/hooks/` contains `pretooluse.go`, `stop.go`,
`userpromptsubmit.go` and `filechanged.go`, and `PostToolUse` appears **nowhere in the repository**.
This is not a detail — the Default tier is the middle of three tiers, it is the mechanism behind US2,
and SC-002's 90% target is stated against it. Until a post-execution capture event is verified to
exist in each target harness, the Default tier's capture coverage is an assumption. **Make this a
gating verification task in the same A9 pass as the ACP adapter check**, and if no such hook exists,
that is a scope decision for US2 (narrow FR-008's Default-tier claim to what `Stop`/`PreToolUse` can
actually observe), not something to discover during implementation.

**P3 — the A9 adapter-capability pass, now with three specific fields to check.** Per
`contracts/acp-extension.md` §1, the Full tier branches on `promptCapabilities.embeddedContext`
(the entire inbound context channel), top-level `_meta.steering.supported` (the preferred mid-turn
interrupt) and `loadSession` (same-machine handoff). Claude Agent `0.70.0` was verified to advertise
the first two; **Codex, Cursor, Gemini CLI and Copilot were not.** An adapter that advertises none of
them still attaches, but delivers `available-on-read` only — which is a materially different product
experience and must be known before US6 is estimated, not after.

## Constitution Check

*GATE: evaluated against `.specify/memory/constitution.md` v1.5.0 before Phase 0, re-checked after
Phase 1 below.*

| Principle | Status | Evaluation |
|---|---|---|
| **I. Buy/Adopt Over Build — Core-Only Engineering** | **PASS, with one build stated honestly** | Every infra-shaped capability is adopted, and each rejection is recorded in research.md as the principle requires. **The Full tier's forwarding layer is a build, not an adoption, and this row says so.** ACP v1 defines **no proxy role**: grepping the pinned `@agentclientprotocol/sdk@1.4.0` for `proxy/` returns zero methods across `schema/schema.json`, `schema/v2/schema.unstable.json` and all of `dist/`, and there is no `Conductor` anywhere in the package. The proxy concept is **RFD-stage** with Rust-only conveniences. What the protocol genuinely supplies — and what makes this a *modest* build rather than an invention — is both halves of the pipe on the stable entrypoint (`AgentSideConnection`, `ClientSideConnection implements Agent`, `ndJsonStream`), plus the hooks the design actually hangs off: `session/request_permission` points agent→client, so the proxy is architecturally the right place for a guardrail; `mcpServers` at `session/new` gives zero-config tool wiring; `promptCapabilities.embeddedContext` gives a standard context channel. Landfall hand-writes the ~forwarding code between the two connection classes. Adapters come from the ACP registry and are never forked (A4); the registry endpoint *is* the FR-048 update feed. Deployment adopts MDM + `pkgutil` receipts + AutoPkg/Munki + Sparkle rather than a Landfall fleet-deployment or update system. Secret detection adopts gitleaks' MIT rule corpus as data (trufflehog rejected: AGPL, and it makes live network calls with discovered secrets — disqualifying on a responder's laptop). On the control plane the reuse is intra-repo and total: the edge session, the `/realtime` namespace, the `context/frame`/`context/delta` chain, `libs/vetting`'s identity primitives, `libs/context-frame`'s classifier, `libs/scribe`'s postmortem fold, `AuditService`'s hash chain, `SessionThrottlerGuard`. Deliberately **not** adopted: OPA/Cedar for the guardrail rule language — the surface is a closed classification match, and embedding a general policy engine in a notarized desktop binary is a large adoption for a small decision (recorded in research.md R8, revisit if the rule surface outgrows a closed enum). |
| **II. Security & Multi-Tenant Isolation First** | **PASS, with two mandatory in-scope fixes** | The guardrail PDP is default-deny and fails closed on its rule set. Secrets live in the macOS Keychain, never a plaintext config file. TCC is granted narrowly by PPPC profile rather than by teaching users to click through security dialogs. No new token family, no second handshake-auth path (`realtime.gateway.ts:116-122` argues this itself: "A WebSocket is as much a tenant boundary as a REST route, and it is the boundary an isolation test is most likely to forget"). **Two fixes are required in this feature, not deferred:** (1) the realtime push path applies **no quarantine/admission filter** — `apps/core-api/src/vetting/context-filter.ts:20` states that any new place assembling context for an agent MUST call `admittedOnly(excludeQuarantined(...), viewer, opts)`; exactly four production call sites honour it (`incidents.controller.ts:170`, `edge/room-state.port.ts:251`, `diagnosis/diagnosis.service.ts:181`, `diagnosis/chat-reaction.service.ts:250`) and `realtime/` honours it nowhere; it is benign today only because the sole consumer is a browser that filters client-side. An Edge local mirror fed by push is exactly "a new place that assembles context for an agent," so shipping without this fix would put quarantined and non-admitted content on responder laptops. (2) Per-participant addressed delivery widens a room key that `realtime.publisher.ts:61-73` records as a deliberate invariant ("constructed no other way (GR-004)"), so it needs its own cross-tenant isolation test. **Honest limit, stated in the plan rather than implied:** a local PDP is only as strong as the process running it, and FR-040/SC-012 *require* that an investigator can quit Edge and keep working — so FR-037 is a guardrail against an agent's mistake, not a control against a determined human. The panel must surface guardrail-inactive state rather than let its absence be assumed. |
| **III. Built for Scale & Statelessness From Day One** | **PASS** | No new service. The control-plane work lands in `apps/core-api`, which already runs multi-replica behind `@socket.io/redis-adapter` with cross-instance delivery proven by integration test. The interrupt budget is accounted as **durable timeline events folded per request**, not a Redis counter or a session object — `libs/vetting/src/divergence.ts:24-42`'s stated discipline ("recomputed fresh, on every call, purely from the durable timeline — trivially replica-safe, correct even if a request lands on a brand-new instance mid-session"). The scale escape hatch already exists as configuration (`REALTIME_MODE=remote` + `realtime-gateway.main.ts`), so a second service is not needed even if realtime volume grows. |
| **IV. Event-Sourced Truth & Immutable Auditability** | **DEVIATION — recorded, see Complexity Tracking** | The timeline stays authoritative (FR-001), state stays a projection, provenance is on every entry (FR-005), and the Proposal verdict is materialized as a timeline event carrying its own denominator snapshot so `buildPostmortem` stays a pure replayable fold. **The deviation is narrow and specific:** the Full-tier guardrail decision must be local (A6, SC-008, FR-013 all forbid a per-tool-call network hop), so its audit entry is queued locally and flushed **at-least-once with an idempotency key**. A refusal decided during a partition is not tamper-evident until it lands, and FR-014's 7-day purge bounds how long it can sit. A second, smaller item rides along: `audit.service.ts:71-79` already records that two concurrent same-tenant writes under READ COMMITTED can fork the hash chain, and a burst flush after a partition is exactly that shape at a far higher rate than any current writer. |
| **V. Human-in-the-Loop for State-Changing Actions** | **PASS, with two carried constraints** | The feature *strengthens* this principle: FR-025/FR-026 make agent signals structurally incapable of counting toward quorum, and only human votes change incident state. The guardrail refusal is a **refusal**, additive to the approval gate, never a substitute for it — where a human genuinely must decide (US6 scenario 3), the flow routes to the existing `RemediationService.propose` + war-room approve UI with the proxy holding the tool call pending against ACP's own `session/request_permission`. **Constraint 1**: US8's "entries appear in the connected channel" must ride feature 056's **standing approval** (`libs/oncall/src/escalation-approval.ts`, content-hash-bound so any config edit structurally invalidates it), never bypass `CommsService`'s draft/approve/send gate — auto-posting to a customer workspace without a human decision would be the only such path in the codebase. **Constraint 2**: `remediation approve`'s corroboration-gate override must remain unreachable from any agent-callable surface, including the new ACP proxy. |
| **VI. Monorepo & Framework Discipline (NestJS)** | **PASS — no deviation** | `apps/edge` stays **in this monorepo**, unlike `landfall-cli`. That is not an oversight: feature 050's recorded Principle VI deviation was reasoned on repo **visibility** (a `brew install`-able artifact needs an unauthenticated-readable repo; the monorepo is and must stay private), and Landfall Edge is distributed by MDM from a Landfall-controlled HTTPS URL, so the reason does not transfer. Keeping it here is what makes `libs/contracts`' zod DTOs a single declaration validated by daemon, panel and server alike. The app is Electron/TypeScript, not NestJS — consistent with `apps/web`, `apps/docs` and `apps/marketing`, which are Vite SPAs, and with feature 050's recorded finding that "NestJS framework discipline was never applicable to a plain Node CLI in the first place." The constitution's NestJS requirement is scoped to *deployable services*; every control-plane change here lands inside `apps/core-api`'s existing NestJS app using its Guards, Interceptors and `@nestjs/throttler`. No new language is introduced, so the Platform-Constraints Go carve-out is not invoked and needs no widening. |
| **VII. Spec-Driven, Test-Backed Delivery** | **PASS, with one flagged measurement gap** | Full SDD flow; contracts published under `contracts/`; the relevance router is a **pure rule ladder with `now` injected**, chosen specifically so deterministic scenarios double as evals (a weighted score or an LLM judge would forfeit replay determinism — research.md R7). **Gap, flagged not hidden:** SC-005 (80% report interruptions were worth it) and SC-006 (50% reduction in duplicate investigation vs. a pre-Landfall baseline) are survey/baseline criteria with **no design partners and no baseline today**. The design's obligation is to make them *measurable*: every interrupt must log the named rule that fired, or "which rule caused the interruptions people rated as not worth it" is unanswerable and the ceiling cannot be tuned at all. |
| **Integration requirements (v1.2.0 items 1–4, v1.4.0 item 5)** | **PARTIAL — applies to US8 only** | Landfall Edge is a first-party client of Landfall's *own* edge API, not a third-party telemetry/cloud/comms/auth/source-control integration — the same reading `specs/119-local-investigation-harness` and `specs/20260822-golang-cli-rewrite` used to mark this gate N/A. **US8 is different**: it materially changes a currently outbound-only Slack integration by adding an inbound vote path, so items **1** (docs page with annotated screenshots of the new Interactivity setup), **4** (update the shared Integrations Architecture page, don't fork it) and **5** (a locally-replayable, signature-valid Slack interactivity fixture — none exists today) apply and must be carried as explicit FRs when US8 is planned into tasks. Item **2** (dynamic agent access via the signal/plugin catalog) is N/A for a comms sink. Item **3** (incident triggering) — `TriggerSource` is `datadog|coralogix|grafana|pagerduty`, no Slack. **Position, stated rather than left silent:** US8 rides the recorded going-forward exemption for existing comms providers (constitution v1.2.0's own "Known gap", tracked as story #320) and does **not** take on item 3. US5's managed-deployment guide is a separate docs deliverable regardless of this gate. |

**Result**: **one recorded deviation** (Principle IV — at-least-once local audit flush for the
Full-tier guardrail), justified in Complexity Tracking below. Two Principle-II fixes to shipped
realtime code are pulled **into** this feature's scope rather than deferred. Two Principle-V
constraints and one Principle-VII measurement obligation are carried forward into `tasks.md`. No
gate blocks Phase 0.

**Mandatory senior design review (constitution v1.3.0) — DONE, findings applied.** The review ran
against pin `6d8c3ba66d5b96c0c6f0d0f0866ac94f8c9d6e8c` of `external/landfall-cli` (Go, not Node —
commit `5e698b4` deleted the Node implementation, while `EDGE_AGENT_INTEGRATION.md` and `CLAUDE.md`
still describe the Node CLI; **any plan reading that assumes `.mjs` sources is planning against a
deleted implementation**, a trap research.md R9's reuse list fell into and has been corrected for).
It also unpacked and read the two external ACP packages rather than trusting their documentation,
which is what surfaced the finding that changed the design. Four must-fix findings were applied:

| # | Finding | Where it landed |
|---|---|---|
| M1 | **`_meta` on `session/prompt` never reaches the model** in the lead adapter — the Full tier's entire inbound payload would have been silently dropped | `contracts/acp-extension.md` §0 Correction 3, §1, §2, §3; correction 2b below; quickstart §11 |
| M2 | ACP defines **no `proxy/initialize` and no Proxy role at v1** — the Principle I row promoted an RFD to a shipped protocol role and used it as the buy-over-build justification | Principle I row above; research.md R2; `acp-extension.md` §0 |
| M3 | The cited **loopback** desktop sign-in is the rejected `landfall-mcp` family's rule, and this org **removed** its own loopback listener as categorically broken | `contracts/control-plane.md` §1; research.md R1 reuse list; Project Structure comment |
| M4 | plan.md and research.md R9 **contradicted each other** on how the MDM `.pkg` is built, and R1's Electron/Tauri packaging differentiator was voided by R9's own decision | Primary Dependencies above; Project Structure `build/`; research.md R1 |

Five should-fix items also landed: the Apple Developer Program procurement gate and the unverified
FR-008 capture hook are now **Prerequisites P1/P2** above (they were only in research.md, which
`/speckit.tasks` does not read); R9's four `.mjs` reuse targets were repointed at their Go
successors; the "`_meta` on all 265 defs" claim was corrected to 195 of 265; and
`panel-daemon-ipc.md`'s socket derivation now states its two narrowings instead of claiming to reuse
§6.1.1 unchanged. Citation-precision notes were swept. One review note was **resolved in the plan's
favour and downgraded**: a non-browser desktop client's WS handshake does pass the CORS check
(`cors-allow-list.ts:41`).

## Project Structure

### Documentation (this feature)

```text
specs/20260831-105509-landfall-edge/
├── spec.md                     # Feature spec (/speckit.specify + /speckit.clarify)
├── plan.md                     # This file (/speckit.plan)
├── research.md                 # Phase 0 output — 10 decision blocks, one per research topic
├── data-model.md               # Phase 1 output — 12 entities + what extends vs. what is new
├── contracts/                  # Phase 1 output
│   ├── acp-extension.md        #   Full tier: the _meta / underscore-notification contract
│   ├── control-plane.md        #   Edge session, realtime, REST — reused vs. added
│   ├── minimum-tier-mcp.md     #   UNCHANGED from landfall-cli — a no-change contract, stated
│   └── panel-daemon-ipc.md     #   Local Unix-socket channel between panel and daemon
├── quickstart.md               # Phase 1 output — build/run/verify against the local dev stack
├── checklists/
│   └── requirements.md         # Pre-existing (/speckit.specify)
└── tasks.md                    # Phase 2 output (/speckit.tasks — NOT created by this command)
```

### Source Code (repository root)

```text
apps/edge/                                  # NEW — the Landfall Edge desktop app (Nx app;
│                                           #   covered by pnpm-workspace.yaml's `apps/*` glob)
├── project.json                            # nx:run-commands, mirroring apps/web/project.json's
│                                           #   shape: serve/build/lint/typecheck/test
│                                           #   + package:mac (gated to a macOS runner)
├── electron.vite.config.ts
├── electron-builder.yml                    # mac targets: dir (.app) + zip (Sparkle self-update).
│                                           #   NOT pkg — see build/make-pkg.sh
├── build/
│   ├── make-pkg.sh                         # THE MDM pkg, rolled by hand (research.md R9):
│   │                                       #   pkgbuild → productbuild → productsign →
│   │                                       #   notarytool submit --wait → stapler staple
│   ├── component.plist                     # BundleIsRelocatable=false — non-negotiable
│   ├── distribution.xml                    # productbuild
│   ├── scripts/postinstall                 # idempotent; launchctl bootstrap gui/<console uid>,
│   │                                       #   never `launchctl load`, never writes to $HOME
│   ├── ai.landfalls.edge.plist             # /Library/LaunchAgents — RunAtLoad, Aqua-only,
│   │                                       #   KeepAlive{SuccessfulExit:false}, ThrottleInterval
│   └── profiles/
│       ├── managed-login-items.mobileconfig  # com.apple.servicemanagement — FR-042's real
│       │                                     #   guarantee; a plist alone is user-disableable
│       └── pppc.mobileconfig                 # com.apple.TCC.configuration-profile-policy
├── src/
│   ├── daemon/                             # headless; launchd is the supervisor
│   │   ├── main.ts                         # ELECTRON_RUN_AS_NODE entrypoint
│   │   ├── control-plane/                  # edge-session auth via the SHIPPED browser-handoff +
│   │   │                                   #   outbound poll (POST /auth/cli-handoff →
│   │   │                                   #   /auth/cli-handoff/poll). NOT a loopback listener:
│   │   │                                   #   the CLI removed one because WebKit categorically
│   │   │                                   #   blocks https:→http: fetch. Plus socket.io client
│   │   │                                   #   + resync loop modeled on .../useLiveRoom.ts
│   │   ├── mirror/                         # A6/A7 local mirror + durable cursor (SQLite)
│   │   ├── capture/                        # FR-008/011/013 — classify → redact → spool
│   │   ├── spool/                          # append-only JSONL outbound queue; ports the Go
│   │   │                                   #   CLI's state machine and refuse-don't-drop rule
│   │   ├── retention/                      # FR-014 reaper — bytes first, then row, then record
│   │   ├── guardrails/                     # FR-037/038 local PDP (default-deny, fail-closed)
│   │   ├── acp/                            # Full tier: AgentSideConnection ⇄ ClientSideConnection
│   │   ├── harness/                        # FR-043 discovery + FR-044 change journal
│   │   └── ipc/                            # Unix-socket server (0700 dir / 0600 socket),
│   │                                       #   path length-checked against sun_path ≤104
│   ├── panel/
│   │   ├── main.ts                         # Electron main: BrowserWindow({type:'panel'}), tray,
│   │   │                                   #   supervision; hosts the daemon in dev only
│   │   ├── preload.ts
│   │   └── ui/                             # thin shell over libs/warroom-ui
│   └── uninstall/                          # FR-045 reporter; symlinked to
│                                           #   /usr/local/bin/landfall-edge-uninstall
└── test/

libs/warroom-ui/                            # NEW — extracted from apps/web/src/features/warroom/
│                                           #   (77 .ts/.tsx) + apps/web/src/ds/. NOT a copy:
│                                           #   narrow-layout pass + injected query client/auth.
│                                           #   Its own task group; do not estimate as free.
libs/edge-redaction/                        # NEW — pure TS. Ported redact.go families + gitleaks
│                                           #   corpus + serializeCapture() chokepoint. Runs
│                                           #   identically on the daemon and server-side (FR-051).
libs/context-frame/src/route.ts             # NEW file, existing lib — routeEvent(): the rule
│                                           #   ladder. Composes classifyEvent, never forks it.
libs/vetting/src/proposals.ts               # NEW file, existing lib — decideProposal(), three-
│                                           #   valued. meetsCorroborationQuorum is NOT modified.
libs/vetting/src/quorum.ts                  # EXTEND — additive opposition-side kind split on
│                                           #   ActorTally. Existing fields byte-identical.
libs/scribe/src/{postmortem,types}.ts       # EXTEND — three conditional section folds + actorKind
libs/contracts/src/dto/edge-capture.ts      # NEW — CapturedActivitySchema, .strict(), closed enum
libs/contracts/src/dto/edge-guardrail.ts    # NEW — ActionDecisionSchema, same discipline

apps/core-api/src/edge/
├── edge-routing.service.ts                 # NEW — sibling of room-state.port.ts. Ranking/policy
│                                           #   stays in core-api; a driver supplies primitives,
│                                           #   not meaning (room-state.port.ts:69-70).
├── proposals.service.ts                    # NEW — mirrors AdmissionService's write pattern
├── guardrail-decisions.controller.ts       # NEW route on the existing EdgeController guard stack
└── edge.service.ts                         # EXTEND — thread a CLIENT-supplied idempotency key
apps/core-api/src/realtime/
├── realtime.publisher.ts                   # EXTEND — publishAddressedDelivery (per-participant)
└── realtime.gateway.ts                     # FIX — apply the vetting filter on resync replay;
│                                           #   push sinceSeq into SQL instead of JS filtering
apps/core-api/src/incidents/incidents.service.ts   # EXTEND — sinceSeq predicate (types precedent)
libs/persistence/prisma/schema.prisma       # +1 Organization.guardrailConfig JSON column

apps/docs/src/pages/
├── deploy/EdgeManagedDeployment.tsx        # NEW — MDM guide + annotated screenshots + profiles
└── integrations/Slack.tsx                  # EXTEND (US8 only) — revise the outbound-only promise
apps/docs/src/nav.ts                        # EXTEND — registry entry (routes/sidebar/head/sitemap
                                            #   are all derived from this one array)

deploy/aws/envs/dev/main.tf                 # +1 static_site instantiation: edge-dl.landfalls.ai
                                            #   (pkg, MDM ManifestURL plist, appcast, profiles)
.github/workflows/release-edge.yml          # NEW — macos-latest, TAG-TRIGGERED ONLY. Never joins
                                            #   the per-PR verify path: every current runs-on is
                                            #   ubuntu-*, and macOS bills 10x against a hard-capped
                                            #   Actions budget.
```

**Structure Decision — the desktop app lives in this monorepo at `apps/edge`, not in its own
repo.** This is the one structural question the task brief flagged, and it turns on why
`landfall-cli` is outside the monorepo in the first place. Feature 050's Constitution Check records
that deviation as reasoned on **repo visibility**: a `brew install`-able artifact needs an
unauthenticated-readable repo, and the monorepo is and must remain private. Landfall Edge is
distributed as a signed `.pkg` pushed by the customer's MDM from a Landfall-controlled HTTPS URL —
nothing about it requires public repo read, so the 050 rationale does not transfer and Principle VI
applies unmodified. Keeping it here buys three concrete things: `libs/contracts`' zod DTOs stay a
**single declaration** validated by the daemon, the panel and core-api alike (the Principle-VII
benefit a Rust or Swift app would forfeit); the panel reuses `apps/web`'s shipped war-room React
surface and design system through `libs/warroom-ui` rather than reimplementing a Socket.IO client
and its resync/dedupe protocol; and a change that spans the wire contract, the server and the
client is one atomic commit.

**CLI coexistence is a boundary, not an aspiration.** `external/landfall-cli` stays untouched and
separately installed (FR-032, spec.md:13). Two consequences the plan holds to: (1) Edge gets **its
own** local state directory — the CLI's spool "assumes a single owner per file and takes no
cross-process lock", so two writers to one directory is a bug, and the separation gets its own
test; (2) both tools may register with the same harness, so the "is this registration ours?" marker
and entry shape need a **shared, versioned, written contract** even though the code is duplicated
across a Go repo and a TS repo — otherwise one tool's uninstall can strand or clobber the other's
entry. Any change to the CLI's own behaviour remains a separate PR in `landfalls-ai/landfall-cli`,
sequenced after the monorepo side lands, per the two-PR rhythm every CLI-touching feature since 050
has used.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| **Principle IV** — the Full-tier guardrail's audit entry is written **asynchronously, at-least-once**, rather than synchronously into the tamper-evident hash chain at decision time. A refusal decided during a partition is not tamper-evident until it flushes, and a laptop wiped before reconnect loses it entirely (bounded by FR-014's 7-day local retention). | The decision must be local and must not block: Appendix A6 forbids a network read on the agent's path, SC-008 caps added latency at 200 ms, and FR-013 forbids capture delaying the investigator. A synchronous remote audit write would put a network round-trip in front of every destructive tool call — converting a partition into a hung tool call, the exact failure A6 exists to prevent. Mitigations, all in scope: an idempotency key per `EDGE_AGENT_INTEGRATION.md` §8.3; a best-effort SYSTEM-actor `edge.action.refused` timeline event so the room sees it immediately (the shipped `SignalsService.appendDeniedTimelineEvent` pattern, where the audit record is "the durable copy of record" and the timeline event is the room-visible mirror); and the guardrail-inactive state surfaced in the panel rather than assumed. | **Remote PDP** (decide in core-api per tool call): rejected — violates A6 outright and blows SC-008 on any real network. **Skip the audit log, use the timeline only**: rejected — the timeline is not hash-chained the way `audit_log_entries` is (`prevHash`/`entryHash` via `computeEntryHash`), and `SignalsService` already settled this exact question in the opposite direction. **Block the tool call until the audit write confirms**: rejected — it makes a Landfall outage stop the investigator's work, contradicting FR-040 and SC-012. |
| **Rider on the same deviation** — a burst audit flush after a partition widens the already-recorded hash-chain fork exposure (`libs/observability/src/audit/audit.service.ts:71-79`: two concurrent same-tenant writes under READ COMMITTED can both read the same tail). | A per-tool-call decision stream is a far higher-rate writer than anything currently on that chain, and flushes arrive bunched. | Inheriting the existing note unexamined was rejected — it was written for sparse writers. Resolution is a task, not a deferral: serialize per-chain with an advisory lock, or explicitly re-record the widened exposure with the new traffic pattern named. |
| **`EDGE_AGENT_INTEGRATION.md`:383-384 is reversed**: "No separate daemon process is introduced… nothing to supervise, no PID file, and no start/stop command." FR-042 requires exactly that daemon, and `specs/20260822-092836-warroom-background-bridge/research.md:76-96` re-affirmed the no-daemon position independently. | Landfall Edge must run *before* any incident and *independently* of any agent session — a capability §6.1.1's in-`serve` design structurally cannot provide. Listed here so the reversal is a recorded decision rather than an unremarked consequence of "the app starts at login." | Not a true constitution violation, so it carries no principle row — but it is a documented architecture decision being overturned and belongs on the record. It is also **cheap**, which is why it is acceptable now and was not before: **launchd is the supervisor**, so the PID files, start/stop commands and hand-rolled supervision that the earlier decision was avoiding are exactly what a `LaunchAgent` removes. `EDGE_AGENT_INTEGRATION.md` must be updated in the same change rather than left contradicting the shipped system. |

## Corrections this plan makes to the spec (carry into `/speckit.tasks`)

Phase 0 verified the spec's appendices against live source and the live ACP schema; the mandatory
senior design review then verified them against the shipped **adapter**, which is where item 2b came
from. Seven items are wrong or stale in ways that would mislead implementation, and are corrected
here rather than inherited:

1. **A2's proxy roles are backwards.** The spec says Edge "speaks the client role toward the
   investigator's editor and the agent role toward the harness adapter." ACP's own normative Proxy
   RFD says the opposite: *"Toward the client: The proxy presents itself as an agent… Toward the
   agent: The proxy functions as a client."* Invert A2 before any data flow is built on it.
2. **A3 is too strong.** "Clients that do not understand these must continue to work" holds for
   custom **notifications** only. An unrecognized custom **request** MUST be answered with JSON-RPC
   `-32601` (`sdk/dist/jsonrpc.js:1007`). Never send a custom request toward a peer whose capability
   is unconfirmed. (`_meta` is a direct property on **195 of the schema's 265 `$defs`**, not all 265
   — every type this design touches carries it, but the blanket claim is false.)
2b. **A3's nominated channel does not reach the model. This is the correction that changes the
   design, not just the wording.** A3 says incident state "travels in ACP's extension mechanism
   (underscore-prefixed methods and `_meta`)". In `@agentclientprotocol/claude-agent-acp@0.70.0` —
   the lead launch adapter — `promptToClaude()` (`dist/acp-agent.js:6101`) is the function that
   converts an ACP prompt into what the model sees, and it **iterates `prompt.prompt` only and never
   reads `_meta`**. The `prompt()` handler (`:973`) reads `params._meta` at exactly two points
   (`agentFileChangeReportRequestId` `:997`, `steering.idleBehavior` `:1147`) with no generic
   passthrough, so an unknown key is **silently discarded** — US1/US3's entire shared-context payload
   would have been dropped with no error anywhere. The carrier is now a **`ContentBlock::Resource` on
   `prompt[]`**, which the ACP schema itself nominates for this exact purpose ("the client MAY
   include referenced pieces of context as … `ContentBlock::Resource`… preferred"), which is gated on
   `promptCapabilities.embeddedContext` (Claude Agent advertises `true`, `:697-700`), and which the
   adapter renders to the model as a fenced `<context ref="…">…</context>` block (`:6125-6136`).
   `_meta` is retained as a machine-readable duplicate and is never the only copy. Two further
   adapter-read mechanisms the first pass missed, both now in the contract: `_session/steering`
   (`:61`, registered `:6924`, advertised at `:734-737`) injects into a **running** turn at
   `priority: "now"` — so `session/cancel` is *not* the only hard stop, as `acp-extension.md` §3
   previously claimed — and `_meta.systemPrompt` at `session/new` (`:4747-4748`) carries standing
   session framing. See `contracts/acp-extension.md` §0 Correction 3, §1, §2 and §3.
3. **FR-039 must be narrowed.** ACP exposes `session/load`/`resume`/`fork`, but the Claude adapter's
   resume path resolves against *that machine's* local transcript store via a locally-spawned CLI
   binary, and there is no wire format for moving a session to another laptop. Cross-machine handoff
   means: **Landfall reconstructs context from its own authoritative timeline into a new local
   session** on the incoming investigator's machine. Same-desk shift change may use `session/load`.
4. **The Clarification at spec.md:44 and A10 at spec.md:438 are both wrong on one point.**
   Simple-majority-of-joined-humans is *not* "consistent with `libs/vetting`'s existing
   human-required corroboration pattern." The existing rule counts agents toward the supporter total
   and merely requires ≥1 human among them (`quorum.ts:113-115`, asserted as *desired* at
   `quorum.spec.ts:131-133`). FR-025 excludes agents entirely. Correct the wording, or a plan reader
   will reuse the wrong function on the assumption the rules match.
5. **`specs/OPEN-WORK.md` gap #7 is stale.** "ACP is stdio/subprocess with no network transport"
   should read "no *stable* network transport" — a Transports Working Group was announced
   2026-04-22 and `@agentclientprotocol/sdk` 1.4.0 ships experimental HTTP/WS clients and an
   `AcpServer`. The operative conclusion (nothing stable to build on) survives; the wording reads as
   a permanent architectural fact and is not one. Also record that the blocker was **directional** —
   it killed a *hosted Landfall invoked through ACP*, and does not reach a locally-proxied design.
6. **Two of FR-019's four interrupt triggers are inert at ship.** `libs/context-frame/src/brief.ts:20-24`
   records honestly that this codebase has no event meaning "this claim was actively disproven," so
   `FrameBrief.disproved` is always `[]`. Both FR-019's "own line ruled out" and FR-023's
   "exclusionary information" depend on it. The disproof/ruled-out event and the `LineClaim` entity
   must land **before or with** the router, not after — otherwise "the participant's own line" has no
   representation and the router can only approximate it from read-history inference, which would
   interrupt people for reading around a topic.

## Post-Design Constitution Re-Check

*Re-evaluated after Phase 1 (`data-model.md`, `contracts/`, `quickstart.md`).*

No new violation surfaced. Four things the detailed design confirms explicitly:

- **Principle II** — `contracts/control-plane.md` adds no second authentication path: the addressed
  delivery channel and the guardrail-decision route both sit behind the *same* edge-session
  credential and the *same* `EdgeController` guard stack, and the per-participant room is derived
  from `voterKey`, not from anything client-supplied. `contracts/panel-daemon-ipc.md` inherits
  `EDGE_AGENT_INTEGRATION.md` §6.1.1's directory-mode enforcement verbatim and adds write verbs
  (votes, claims) only where the panel genuinely needs them, with that boundary re-derived rather
  than widened by default.
- **Principle IV** — `data-model.md` materializes the Proposal verdict as a timeline event carrying
  its **denominator snapshot**, following feature 034's `outcomeSnapshot` precedent, so
  `buildPostmortem` stays a pure fold and `libs/scribe/test/postmortem.spec.ts:327`'s whole-draft
  determinism assertion keeps holding. Without that snapshot a record generated after the incident
  could not reproduce a verdict whose denominator moved.
- **Principle V** — `contracts/acp-extension.md` routes `session/request_permission` to a *refusal
  or a human decision*, never to an automated approval, and `contracts/minimum-tier-mcp.md` records
  that no write verb is added to the Minimum tier at all.
- **Principle VII** — the relevance router's contract states its evaluation **order** as the safety
  property (author suppression first and unconditionally, then a closed interrupt allow-list, then
  the budget clamp, then the exclusionary-first sort), with the numeric `rank` documented as
  explanation-only — the role `deriveLevel()` already plays at `libs/vetting/src/admission.ts:224`.

**Re-checked once more after the senior design review's findings were applied.** Two rows moved and
neither moved to a violation:

- **Principle I** is now *PASS, with one build stated honestly*. The Full tier's forwarding layer is
  a build, not the filling of a standard protocol role — ACP v1 has no proxy role. The row no longer
  claims otherwise. Nothing else in the Principle-I evaluation depended on that claim: the adapter,
  registry, MDM, Sparkle, AutoPkg and gitleaks adoptions are unaffected, and the deliberate
  non-adoption of OPA/Cedar still stands on its own reasoning.
- **Principle VII** gains a second measurement obligation alongside SC-005/SC-006: **delivery itself
  must be asserted, not assumed.** M1 was a case of a mechanism that type-checks, serializes, sends
  and is received — and then discarded, with no error anywhere. The same shape recurs in
  `settingSources` shadowing `canUseTool` (§5) and in the unverified FR-008 hook (P2). Every
  externally-negotiated capability this design depends on gets a real round-trip assertion at attach
  time, not a schema read. That is a testing requirement, and it belongs in `tasks.md`.

Constitution Check gate: **PASS with one recorded Principle-IV deviation** — the mandatory senior
design review is complete and its findings are applied, so this plan is ready for
`/speckit.tasks`. Carry into task generation: Prerequisites P1–P3 sequence first; the seven spec
corrections in the preceding section; the two Principle-II realtime fixes; the two Principle-V
constraints; and the Principle-VII measurement obligations.
