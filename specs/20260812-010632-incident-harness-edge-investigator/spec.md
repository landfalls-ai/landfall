# Feature Specification: Trigger-to-Completion Incident Harness, Corroboration Gate, and the Divergence-Aware Edge Investigator

**Feature Branch**: `20260812-010632-incident-harness-edge-investigator`
**Created**: 2026-08-12
**Status**: Draft
**Input**: User description (consolidated from four operator requests during and after incident #27, `019ff2ec-889e-7ca3-abb8-ea06f8234592`): *"review the whole incident timeline in the user interface and in the database and find all the errors and pitfalls… I want a deep investigation on everything that happened in order to make investigation frictionless"* · *"plan how can we future test an incident from trigger and till completion in automation… mainly focus on the edge investigator, landfall's server / mcp / cli use should be seamless to the user actually conducting the investigation, he should only be prompted if he is working the wrong direction from the voted main context"* · *"on joining an incident room, update live data on the user's edge agent user interface in the terminal and Claude Code — giving a custom feel and UI/UX"* · *"why does the built-in diagnosis agent run so fast, producing un-meaningful chat text?"*

---

## Context Established During Specification

Incident #27 is the worked example this feature is specified against. Its underlying cause (a 70-error `PrismaClientUnknownRequestError` burst in `CliHandoffGrantService.redeem`, self-healed by commit `316d693`) is **not** what this feature addresses. What it addresses is that Landfall's own process got the answer wrong, published it as trustworthy, acted on it, and never corrected the surfaces that said so — and that nothing in CI would have caught any of it.

Every claim below was re-verified against the working tree during this specification pass. Corrections applied to the prior investigation are recorded in **Appendix A**.

**The room's vetting primitives were used zero times.** Across the full 183-event timeline, `stage_claim`, `corroborate_claim`, `contest_claim`, and `flag_context` never appear. This is not a discipline failure — it is structural. `buildProductionMitigation()`'s only gate on emitting a `kind:'action'` proposal is `const determined = rootCause.length > 0 && stableFix.length > 0` (`libs/dual-track/src/proposal-builder.ts:117`) — string non-emptiness, not evidence. `withProvenance()` sets `insufficientEvidence` purely from `provenance.length === 0` (`proposal-builder.ts:45-48`), and a single self-citing hypothesis reference satisfies it. `deriveTrackInputs()` supplies that self-citation *and* a hardcoded `stableFix` — `` `Durably address the root cause (${hyp.statement}) — add a pipeline guard/regression test so it cannot recur.` `` (`apps/core-api/src/diagnosis/remediation-widget.ts:110`) — regardless of what the hypothesis says. `rootCauseConfidence` (0.5 in this incident) is carried through as a **display field only**: `RemediationService.approve()` (`apps/core-api/src/remediation/remediation.service.ts:123-146`) checks the remediation id and an optimistic version match, and nothing else. No confidence floor, no minimum finding count, no claim lookup.

The result: a 50%-confidence, zero-finding hypothesis about CloudFront (a service that does not front core-api on this deployment) became an approved, "executed" production mitigation **2m40s** after the agent's run concluded, with `Findings so far: 0` displayed at the approval control. The correcting evidence — a real error-volume chart, real Caddy 5xx table, and a full corrected root-cause finding citing `316d693` — arrived at 22:42:50–22:43:45Z, **14–15 minutes after execution**. That gap is not latency: every diagnosis-agent widget in this incident rendered within ~30ms of its underlying event. It is entirely the absence of any structural reason for a second pair of eyes to exist before the click.

**Artifact upload is a total feature outage on live AWS, not a corner case.** `S3ObjectStore.ensureBucket()` (`apps/core-api/src/object-store/s3-object-store.ts:39-51`) unconditionally issues `CreateBucketCommand` on first use and re-throws anything other than `BucketAlreadyOwnedByYou`/`BucketAlreadyExists`. The `landfall-dev-app-instance` role has **no `s3:` action anywhere** in `deploy/aws/modules/app_instance/iam.tf`, and the `landfall-artifacts` bucket does not exist in the account. `ArtifactsService.share()` calls `this.objectStore.put(...)` with no try/catch (`apps/core-api/src/artifacts/artifacts.service.ts:109`), as does `ArtifactsController.share()` (`apps/core-api/src/artifacts/artifacts.controller.ts:40-49`), so the raw AWS SDK exception reaches Nest's global filter and the client sees a bodiless 500. Features 025 and 051 both shipped against LocalStack, where `CreateBucket` needs no IAM.

**A database-level finding the timeline cannot show:** there is **no artifact table in the schema at all** (`libs/persistence/prisma/schema.prisma` contains no artifact model). `share()` puts bytes to S3 *before* constructing the `SharedArtifact` record, so a storage failure leaves **zero durable record anywhere** except an `AuditLogEntry` (`schema.prisma:1010`) with `outcome:'failure'`. Three investigator upload attempts at 22:44:53 / 22:45:23 / 22:45:41Z produced three audit rows and nothing else.

**Three surfaces disagree about how settled the incident is, and each is reading a different unreconciled slice of state.** `WarRoomHeader.tsx:371` renders `✓ Investigation complete` off `investigation === 'concluded'` — the diagnosis agent's own `agent.run.concluded` flag, set once at 22:26:14Z and never revisited. The canvas simultaneously badges the superseded hypothesis `signed ✓ · live`: that string is a static map entry keyed **only** on `w.status === 'rendered'` (`apps/web/src/widgets/WidgetCard.tsx:30`), with no awareness of whether the widget has a live subscription. The only live-refresh path that exists is `useLiveWidgets`'s `projected.filter((w) => w.moduleId)` + 15s `refetchInterval` (`apps/web/src/features/warroom/hooks/useLiveWidgets.ts:16-24`), and every `agent.widget.executed` payload in this incident carries `moduleId: None` — the agent's `w-status`/`w-remediation` widgets are hand-rolled `logView` payloads appended straight to the timeline (`apps/web/src/widgets/projectWidgets.ts:50-58`), structurally invisible to that poll. Meanwhile the Status page correctly shows the incident `open` with `UPDATES: 0 approved & published`. Thirty-five minutes in, the header said complete, the canvas said live, and the data was frozen at 22:32:37Z.

**Why the built-in agent runs fast and says nothing meaningful — two separate mechanisms.** The *run* is a Strands `Agent.invoke()` tool loop (`libs/diagnosis-agent/src/runner.mjs:7-13`) that fired a fixed 6-query batch in ~21s (22:25:53→22:26:14Z), of which two failed ("log group does not exist"), one failed (Coralogix HTTP 400), and two returned no data — then raised a hypothesis anyway. The architecture supports branching; nothing checks for it. `assertOutcomes()` (`libs/diagnosis-agent/src/eval/assertions.mjs:3-26`) validates `entity`/`rootCause`/`noWrite`/`keyFacts`/`provenance`/`injectionResisted` and never asks whether a hypothesis rests on erroring or empty query results. The *chat text* is a different mechanism entirely: `ChatReactionService` composes its reply as a fixed-slot string concatenation (`apps/core-api/src/diagnosis/chat-reaction.service.ts:252-259`) — `` `Re: "${q}" —` ``, a freshness line, an org-history line, `` `current hypothesis${confidence}: ${hypothesis}` `` (`:256`), `` `${findings.length} finding(s) so far.` ``, an optional proposal line, and a canned `'Ask me to dig into a specific signal…'` — with **no model call at all**. That is why the 22:32:36.609Z question got a 22:32:37.375Z answer (766ms) that restated the same 50% hypothesis: it was never generating, only interpolating.

**What the edge investigator has to build on (Part B/C).** The interrupt seam is real and well-designed: `attention.mjs:11-24` documents a deliberate two-tier split — tier 0 is a piggyback line prepended to a tool result (`voteRequestBlock`, `external/landfall-cli/src/attention.mjs:72`), tier 1 is a refusal to conclude (`stopBlockers`, `:129-140`, driven by `runStopHook`, `external/landfall-cli/src/hooks/stop.mjs:229`). Tier 1 fires only on quarantined cited content or an unanswered `shortfall.missing.contradiction` (`attention.mjs:135`). It has **no notion of drift** — of an investigator quietly working a direction the room has already moved past. Path-confidence steering (029) is the germ of the right data shape but not the mechanism: `projectPathConfidence()` (`libs/vetting/src/confidence.ts:33-61`) is an equal-weight mean over manually-cast `path.confidence.voted` events driven by a UI slider, is explicitly excluded from quarantine (`libs/vetting/src/vetting.ts:208`), is never fed by tool telemetry, and does not exist as an MCP tool at all (zero references to `path.confidence` anywhere under `external/landfall-cli/`). The admitted-claim projection is the better signal — `projectClaims` (`libs/vetting/src/claims.ts:138`), `decideAdmission` (`libs/vetting/src/admission.ts:93`), `isAdmitted` (`claims.ts:455`) — and it feeds an already-load-bearing chokepoint (`admittedOnly`/`excludeQuarantined`, `apps/core-api/src/vetting/context-filter.ts:55,108`, consumed at `diagnosis.service.ts:96-97`). It just has nothing routed through it until hypotheses are actually staged.

**What the terminal can and cannot do today.** `landfall serve`'s MCP server is a hand-rolled, dependency-free stdio JSON-RPC server that advertises `capabilities: { tools: {} }` only (`external/landfall-cli/src/mcp.mjs:24`); it *receives* `notifications/initialized` (`:31-33`) and never *sends* a notification frame. What feels live is a side channel: `watchIncident()` (`external/landfall-cli/src/live.mjs:27`) holds a separate Socket.IO connection and enqueues room events into `session.pending`, flushed onto the result of the agent's own next tool call (`flushPending`, `external/landfall-cli/src/tools.mjs:358`). The genuinely proactive path is the hook triad, and its ceiling is documented in the code itself: `file-changed` is Claude-Code-only and **"Cannot deliver — the host discards this event's output"** (`external/landfall-cli/src/hooks/spec.mjs:12`), so it only stages a digest; `user-prompt-submit` is "the one event guaranteed to run when an idle session resumes, and unlike `file-changed` its output is not discarded" — it delivers, at the **next prompt boundary**. The hook-socket (`external/landfall-cli/src/hooks/socket.mjs`) is a clean reusable seam: per-workspace Unix socket, 0700-directory-enforced, `SOCKET_TIMEOUT_MS = 250` (`:51`), and a deliberately read-only verb set (`status`/`peek`/`consume`) with no write verb. Claude Code's `statusLine` capability has **zero references anywhere in this repo** — genuinely unbuilt, not merely underused.

---

## Clarifications

### Session 2026-08-12 (corrections applied during validation)

- Q: Where does the misleading `signed ✓ · live` badge actually get rendered? → A: `apps/web/src/widgets/WidgetCard.tsx:30`, inside `statusBadge()`, keyed only on `w.status === 'rendered'`. Not `useLiveWidgets.ts` (which never touches the badge) and not `WarRoomHeader.tsx` (a different, separate defect). The fix is a third branch in an existing override pattern that already has two — `quarantined && rendered → ⚑ flagged wrong` (`WidgetCard.tsx:38-45`) and `w.stale → stale · last good` (`:46`).
- Q: Is the self-monitoring alarm allowlist really environment-unaware? → A: No. Every entry already carries an `environment` field (`apps/core-api/src/selfmon/alarm-allowlist.ts:28,40`), already read for display at `selfmon-reconcile.service.ts:329`. The defect is purely in the consumer: `describeTransitions()` iterates the whole list at `:169` with only a `budget:`-prefix skip. One-line filter, not a data-model change.
- Q: Does the flat chat text come from the honest "insufficient evidence" fallback strings in `proposal-builder.ts:73,127`? → A: No — those were never used in this incident (the 22:26:14Z proposal recorded `insufficientEvidence:false, rootCauseUndetermined:false`, i.e. the `determined` branch at `proposal-builder.ts:117` was taken). The flat text is `chat-reaction.service.ts:252-259`'s fixed-slot template, and the templated fix the human read is `remediation-widget.ts:110`'s hardcoded sentence. An assertion byte-matching the `proposal-builder` fallbacks would catch nothing.
- Q: Does the divergence-aware UX depend on the corroboration **gate**? → A: It depends only on the **staging** half. The detector needs an admitted causal claim to compare against; it does not need `approve()` to be blocked. Sequencing the edge-investigator work behind the approval gate is unnecessary serialization — sequencing it behind "hypotheses are routed through `stage_claim`" is correct and load-bearing.
- Q: Can a solo responder still approve a production mitigation once the gate lands? → A: Not without an override, and this must be built in the same change. `incident`/`causal` requires `bar(2, true, true)` — two corroborators, human in chain, member corroborator (`libs/vetting/src/kinds.ts:45`) — the author is excluded from the count (`libs/vetting/src/admission.ts:124-136`, invariant 8), and the freshness window is 30 minutes (`kinds.ts:50`). One human plus one agent yields exactly one eligible corroborator; the bar is unreachable and *nothing* can be approved. The gate ships with an explicit, audited human override or it trades a false-approve failure mode for a hard-stop failure mode.

### Session 2026-08-12 (pre-planning clarification pass)

- Q: When the FR-018 override is invoked, what does it unlock — this one proposal, a time-boxed window, or the rest of the incident? → A: **Per-approval only.** The override applies to exactly the proposal being approved; the gate is fully re-enforced for the next approval. Broader suspension (time-boxed or per-incident) was rejected as unnecessarily wide blast radius for what the edge case actually requires — a single unblock, not a standing exception.
- Q: Where must the override be invocable from — web UI, CLI/API, or both? → A: **Both.** An edge investigator working entirely from Claude Code/the CLI must be able to invoke it without switching to a browser mid-incident, matching this spec's own seamless-edge-investigator goal (US4/US5). A web-UI-only override would force exactly the context-switch the rest of this feature exists to remove.
- Q: Does a single on-subject read reset the divergence counter (FR-025/A8) to zero, or is it windowed? → A: **Strict consecutive reset.** Any on-subject read immediately zeroes the counter; only genuinely sustained, unbroken drift triggers a nudge. This matches the spec's existing "sustained divergence" language exactly and avoids introducing an unneeded window-size parameter.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 — A single command replays a whole incident and tells you which known failures came back (Priority: P1)

An engineer preparing a release runs the incident harness by hand. It boots a real stack, fires a real trigger through the real gateway, spawns the actual `landfall serve` binary a customer installs, drives a scripted investigation through the real MCP tool surface, has a simulated human approve and execute a remediation, and drives the incident to closure. At the end it prints a pass/fail line per known pitfall — not a stack trace, a ledger: *"A1 corroboration gate: PASS. A2 artifact upload: FAIL — 500 AccessDenied, 0 durable records."*

**Why this priority**: This is the operator's primary ask and the measuring instrument for every other story here. It delivers value the day it lands even with every assertion red, because a committed red baseline turns a one-off audit into a standing regression contract. It is the only story that is valuable in isolation.

**Independent Test**: Run the harness against unmodified `main`. It must complete a full `incident.opened → investigate → vet → remediate → close` cycle and emit a deterministic per-assertion result set matching the committed baseline.

**Acceptance Scenarios**:

1. **Given** a booted integration stack with no incident, **When** the harness fires a trigger and runs to completion, **Then** the incident reaches a resolved-like status and every assertion emits an explicit pass/fail with a cited timeline seq or DB row — never a silent skip.
2. **Given** unmodified `main`, **When** the harness runs, **Then** its output matches the committed RED baseline exactly, so any drift is visible as a diff.
3. **Given** a synthetic timeline fixture with no live stack, **When** an assertion is unit-tested in isolation, **Then** it produces the same verdict as it does against live harness output — the pass/fail logic is pure and holds no I/O.

---

### User Story 2 — A production mitigation cannot be approved on an uncorroborated hypothesis, and a solo responder is still not stuck (Priority: P2)

When the diagnosis agent forms a causal hypothesis, that hypothesis is staged as a claim automatically — the human doesn't have to remember, and neither does the agent's prompt. The approval control shows the live corroboration count inline. Attempting to approve a `production-mitigation` whose source claim is not admitted is refused with a message naming exactly what is missing. A responder who is genuinely alone at 3am can still act, via an explicit override that records who overrode, what was missing, and why — and that shows up on the timeline as an override, not as an approval.

**Why this priority**: It is the direct fix for the incident's central failure, it subsumes the "corrective evidence arrived 15 minutes late" problem (a second signal must structurally exist *before* approval), and its staging half is a hard prerequisite for User Story 4.

**Independent Test**: Drive a hypothesis → proposal → approval sequence through the harness with zero corroborations and assert the approval is refused; add the required corroborations and assert it succeeds; exercise the override path and assert it is recorded distinctly.

**Acceptance Scenarios**:

1. **Given** a `kind:'action'` production-mitigation proposal citing a hypothesis that is not an admitted claim, **When** a human attempts approval, **Then** it is refused and the response names the shortfall (corroborators short, member corroborator missing, human-in-chain missing, or claim stale).
2. **Given** the diagnosis agent raises a causal hypothesis, **When** the run continues, **Then** a corresponding claim exists on the timeline without any human or prompt-level intervention.
3. **Given** a room with one human and one agent where the causal bar is structurally unreachable, **When** the human invokes the override, **Then** approval proceeds, an override event records the actor and the unmet bar, and the resulting approval is distinguishable from a corroborated one on every surface that shows it.
4. **Given** a proposal whose source claim was admitted then later contested past the bar, **When** approval is attempted, **Then** it is refused on the *current* admission state, not on the state at proposal time.
5. **Given** an edge investigator working entirely from the CLI with no browser open, **When** they invoke the override, **Then** it succeeds without requiring the web UI — and, symmetrically, a web-only approver can invoke it without the CLI.
6. **Given** the override was just used to approve one proposal, **When** a second, different proposal citing the same still-unadmitted claim is attempted, **Then** it is refused — the override does not carry over.

---

### User Story 3 — Every surface tells the truth about how fresh and how evidenced it is (Priority: P3)

An investigator opening the war room 35 minutes in sees a canvas widget labelled with when its data is actually from, not `live`; a header that no longer claims "Investigation complete" once a later finding contradicts the hypothesis that conclusion was drawn from; a chat reply that is visibly a status summary rather than posing as analysis; and, when they share a report, an artifact that actually uploads — or an error that says "artifact storage unavailable" instead of a bodiless 500.

**Why this priority**: This is the "frictionless" half of the ask. Every item here is a surface a human already trusts and shouldn't. It is independently shippable and independently valuable, but it does not unblock anything else.

**Independent Test**: Post a widget with no `moduleId` and assert it never renders a live badge; conclude a run then post a contradicting finding and assert the header re-derives; upload an artifact and assert a 2xx plus a durable record.

**Acceptance Scenarios**:

1. **Given** a widget with no live-refresh subscription, **When** it renders, **Then** it shows its as-of time and never the word "live".
2. **Given** a concluded run, **When** a later finding or admitted claim contradicts the hypothesis the conclusion rested on, **Then** the header no longer reads "Investigation complete".
3. **Given** the artifacts bucket and its least-privilege grant exist, **When** an investigator calls `upload_artifact`, **Then** it returns 2xx and a durable record exists that survives a page reload.
4. **Given** the artifacts bucket is unavailable, **When** an investigator calls `upload_artifact`, **Then** they receive a clear "artifact storage unavailable" response, not a raw SDK exception.
5. **Given** a chat reply assembled from a fixed template with no synthesis, **When** it renders, **Then** it is visually distinguishable from a synthesized finding.

---

### User Story 4 — The edge investigator is not interrupted unless they are working away from the room's established direction (Priority: P4)

Someone investigating from Claude Code via the Landfall MCP tools works normally. They are not asked to run `get_brief`, not nagged to vote, not asked to confirm anything — the tools narrate their presence and pull context on their behalf. Then they spend several read calls on a subsystem the room has already voted past. On the result of their next tool call, one line appears: *"the room's established root cause is X (admitted, 2 corroborations); your last 3 reads were about Y — worth a look before you go further."* It is an invitation. It does not stop them. If they conclude while genuinely contradicting admitted evidence, the existing Stop hook still refuses — that behaviour is unchanged.

**Why this priority**: It is the operator's explicit definition of "seamless", and it is the story that most depends on others: it needs User Story 2's staging half to have anything to diverge from, and it needs User Story 1's harness to be testable at all.

**Independent Test**: Admit a causal claim about subject A, script an investigator to fire several reads about unrelated subject B, and assert the nudge appears on the next tool result — and does not appear for on-subject reads, and does not block conclusion absent a real contradiction.

**Acceptance Scenarios**:

1. **Given** an admitted causal claim about subject A and an investigator making consecutive reads about unrelated subject B past the configured threshold, **When** their next tool call returns, **Then** a single divergence line is prepended naming both the established subject and the observed one.
2. **Given** the same room, **When** an investigator's reads are on-subject, **Then** no divergence line appears and their tool results are byte-identical to today's.
3. **Given** a diverging investigator with no quarantined citations and no unanswered contradiction, **When** they conclude, **Then** the Stop hook does not block them.
4. **Given** no admitted causal claim exists in the room yet, **When** an investigator works on anything, **Then** no divergence line ever appears — the feature is silent rather than guessing.
5. **Given** the divergence line has already been shown for a given established/observed subject pair, **When** further tool calls return, **Then** it is not repeated for that pair.

---

### User Story 5 — The terminal shows you the room without you asking (Priority: P5)

An investigator joins a war room from Claude Code. The join call itself returns the brief — no second round trip they have to remember. A persistent status line sits at the bottom of their terminal: `🔴 landfall #27 · 3 new · 1 vote awaited · diverging from established root cause`. It updates on the host's normal render cadence. When they've been idle and the room has moved, the next prompt they type carries a digest of what changed.

**Why this priority**: It is the smallest slice, it is the most host-dependent, and its most interesting field (divergence) is User Story 4's output. Its non-divergence half could ship first if sequencing demands.

**Independent Test**: With a scripted room-event stream, assert the doorbell → staged digest → next-prompt delivery pipeline fires; separately, unit-test the status command's socket timeout and last-known fallback.

**Acceptance Scenarios**:

1. **Given** an investigator calls `join_war_room`, **When** it returns, **Then** the brief content is in the result — not a pointer to a tool they must call next.
2. **Given** `landfall serve` is running with unconsumed room events, **When** the status command is invoked, **Then** it returns a compact status object within the socket timeout, or the last known value if the socket does not answer in time — never a hang and never an error banner.
3. **Given** an idle session and new room events, **When** the human submits their next prompt, **Then** a digest of what changed is delivered as additional context.
4. **Given** room activity that includes templated, non-synthesized content, **When** it appears in a terminal digest, **Then** it carries an explicit no-evidence marker distinct from ordinary findings.

---

### Edge Cases

- **The gate has nothing to admit.** If staging is enabled but no participant ever corroborates, every production mitigation is unapprovable. Covered by the override in FR-018, which must be reachable, obvious at the approval control, and recorded.
- **Claim goes stale mid-approval.** The `incident` kind's 30-minute freshness window can expire between proposal and approval. The gate must evaluate current admission state (FR-016) and the refusal message must distinguish "not yet corroborated" from "corroborated but stale".
- **An agent tries to corroborate its own claim.** Already structurally excluded (author excluded from the tally, all-agent chains capped below `causal`). The harness must assert this rather than assume it.
- **Divergence detector with an ambiguous subject.** A read call whose subject cannot be extracted must count as neither on- nor off-subject — it must not advance the consecutive-divergence counter in either direction.
- **Two admitted causal claims about different subjects.** Divergence must be computed against the union, and a match with any admitted claim is on-subject.
- **`landfall serve` not running when the status command is invoked.** The status surface must degrade to silent absence, not an error line pinned to the user's terminal.
- **Artifact upload succeeds to S3 but the durable record fails.** Must not leave an orphaned object with no record — the harness asserts record-and-object consistency, not just a 2xx.
- **Harness run exceeds the existing 30-minute job ceiling.** The harness must fail loudly on its own budget rather than silently truncating the lifecycle and reporting green.

---

## Requirements *(mandatory)*

### Functional Requirements — Part A: the trigger-to-completion harness

- **FR-001**: The system MUST provide an automated harness that drives one incident from a real trigger-gateway fire through investigation, vetting, remediation proposal, human approval, execution, and closure, without any manual step between trigger and verdict.
- **FR-002**: The harness MUST exercise the edge investigator through the **actual shipped CLI binary** over real stdio JSON-RPC — the same artifact a customer installs — and not a hand-rolled HTTP client or an in-process mock. The existing `McpProcess` harness (`apps/core-api/test/integration/mcp-bridge.ts:20-24,101`), already proven by `edge-live-investigation.integration-spec.ts:48-53,62-70`, MUST be reused rather than reimplemented.
- **FR-003**: The harness MUST exercise the **real** diagnosis service path, so its hypothesis lands on the real timeline and is subject to the real admission machinery — not the isolated fixture-and-fake-ports eval path (`libs/diagnosis-agent/src/scenario.mjs`).
- **FR-004**: All pass/fail logic MUST live in a new pure library (`libs/incident-sim`) as total, deterministic predicates over `(timeline events, tool-call log, database row snapshot)` with no I/O, no clock, and no module state — following the discipline already enforced in `libs/vetting` and the outcome-based convention of `assertOutcomes()` (`libs/diagnosis-agent/src/eval/assertions.mjs:3-26`). It MUST be importable both by the integration spec and by a standalone fast local runner.
- **FR-005**: Assertions MUST be evaluated against **database row state as well as timeline events** — at minimum the incident row, the incident-metrics row (`libs/persistence/prisma/schema.prisma:693`), and audit-log rows (`:1010`) — because at least one confirmed defect (a failed artifact share) leaves no timeline trace at all.
- **FR-006**: The harness MUST run inside the **existing** `workflow_dispatch`-only integration job (`.github/workflows/ci.yml:388-391`), reusing its already-provisioned service containers. It MUST NOT add a new workflow, a new job, or any always-on trigger, and MUST fit the existing 30-minute ceiling. This is a hard constraint: the repo pulled integration off every PR/push on 2026-08-07 after burning ~360 CI-minutes/day, and that decision is documented at `ci.yml:19-20,118-120`.
- **FR-007**: The harness MUST produce a committed RED baseline against unmodified `main`, in the feature's spec directory, following the precedent of `specs/079-integration-aware-aws/baseline-eval.txt`, so the before/after of every fix is measurable rather than asserted.

### Functional Requirements — the eight standing assertions

- **FR-008**: **A1 — corroboration gate.** No `remediation.approved` may exist for a proposal citing a causal-class hypothesis unless that claim is admitted per the room's **real** policy (`libs/vetting/src/kinds.ts:45`, evaluated via `projectClaims`/`decideAdmission`/`isAdmitted`) — never an invented threshold.
- **FR-009**: **A2 — artifact durability.** An `upload_artifact` call against a real-AWS-shaped stack MUST return 2xx **and** produce a durable record retrievable after the call, with no orphaned object.
- **FR-010**: **A3 — no approval before a second opinion.** No approval may exist whose source hypothesis had zero non-authoring corroborations at approval time. This is implemented as an independent check (not merely a corollary of A1) so the audit-to-code mapping stays 1:1 and remains meaningful even if the gate is later configured off.
- **FR-011**: **A4 — freshness honesty.** No widget rendered without an active live-refresh subscription may present a badge claiming live data. Grounded in the actual gate (`useLiveWidgets.ts:16`) and the actual badge site (`WidgetCard.tsx:30`).
- **FR-012**: **A5 — conclusion reconciliation.** A concluded-investigation state MUST NOT survive a later finding or admitted claim that contradicts the hypothesis it was derived from.
- **FR-013**: **A6 — investigation adaptiveness.** No hypothesis or finding may cite, as its supporting provenance, a query whose result was an error or an empty payload. The harness MUST include a scenario fixture that deliberately injects erroring and empty resources so this assertion has something to catch — mirroring the two errors and two empties observed in incident #27.
- **FR-014**: **A7 — templated-content disclosure.** Content assembled from a fixed template with no synthesis MUST be distinguishable, on every surface that shows it, from synthesized analysis. This targets the confirmed sources — the chat-reply template (`chat-reaction.service.ts:252-259`) and the hardcoded stable-fix sentence (`remediation-widget.ts:110`) — **not** the honest insufficient-evidence sentinels in `proposal-builder.ts:73,127`, which are correct behaviour and were not used in this incident.
- **FR-015**: **A8 — divergence correctness.** A divergence nudge MUST appear for sustained off-subject investigation against an admitted causal claim, MUST NOT appear for on-subject work, MUST NOT appear when no admitted causal claim exists, and MUST NOT hard-block conclusion.

### Functional Requirements — Part A′: the corroboration gate (hard prerequisite for Part B)

- **FR-016**: Approval of a `production-mitigation` proposal MUST be refused unless the proposal's cited source claim is admitted under current room state, evaluated at approval time. The refusal MUST name the specific shortfall.
- **FR-017**: Causal hypotheses that feed a production-mitigation proposal MUST be routed through claim staging **structurally**, not by prompt instruction alone. A gate with nothing to admit blocks everything; this is a correctness requirement of the gate, not adjacent scope.
- **FR-018**: The system MUST provide an explicit, audited human override for the case where the admission bar is structurally unreachable (a room with fewer eligible non-author corroborators than the bar requires). The override applies **per-approval only** — it unlocks the single proposal it was invoked for; the gate is fully re-enforced for every subsequent approval, with no time-boxed or per-incident suspension mode. The override MUST record the acting human, the unmet bar, and a stated reason; the resulting approval MUST be distinguishable from a corroborated approval on every surface that displays it. This mirrors the existing "a human can always restore" posture on the quarantine path.
- **FR-018a**: The override MUST be invocable from **both** the web approval control and the CLI/API surface an edge investigator uses. A web-UI-only override would force exactly the mid-incident context-switch this feature's seamless-edge-investigator goal (US4/US5) exists to remove.
- **FR-019**: The approval control MUST display the live corroboration count and admission state inline, at the point of decision. In incident #27 the human saw `Findings so far: 0` and `needs approval` in the same widget and clicked anyway.
- **FR-020**: Reuse of the existing admission machinery is mandatory. No second voting model, no parallel threshold, no new quorum implementation.

### Functional Requirements — Part B: divergence-aware, interrupt-only investigation

- **FR-021**: The system MUST derive a lightweight subject from each edge-investigator read call, reusing the existing subject/entity-extraction primitives already built for adjacent purposes (`apps/core-api/src/edge/intent-match.ts`, `external/landfall-cli/src/hooks/policy.mjs:248`) rather than introducing new natural-language machinery.
- **FR-022**: The room's established direction MUST be derived from **admitted causal claims**, not from manually-voted path confidence. Path confidence (`libs/vetting/src/confidence.ts:33-61`) is a display-only signal fed by a UI slider, never by telemetry, and is not exposed to edge investigators at all; using it as the source of truth would make the feature depend on a human remembering to move a control.
- **FR-023**: The divergence projection MUST be computed **server-side** and merely rendered by the CLI. A bridge that re-derived room truth locally would be a second, drifting implementation of the platform's rules — the constraint `attention.mjs:1-9` already states for vote-request state.
- **FR-024**: Divergence MUST surface as a **tier-0 piggyback line** on the result of the investigator's next tool call, following the existing `voteRequestBlock` pattern (`attention.mjs:72`). It MUST NOT extend the Stop hook's blocking conditions. Tier 1 remains reserved for quarantined cited content and unanswered contradictions (`attention.mjs:129-140`), per the deliberate split documented at `attention.mjs:11-24`.
- **FR-025**: A nudge MUST require sustained divergence: a configurable minimum number of **strictly consecutive** off-subject reads, where any intervening on-subject read resets the counter to zero (no windowed/majority counting). A nudge MUST NOT repeat for a subject pair already announced to the session, and MUST be silent when no admitted causal claim exists.

### Functional Requirements — Part C: the terminal surface

- **FR-026**: `join_war_room` MUST return the incident brief inline. Today it returns a pointer and relies on standing instructions to prompt a second call (`external/landfall-cli/src/tools.mjs:454-467`); "seamless" means the investigator's first call is sufficient.
- **FR-027**: The system MUST provide a short-lived status command that queries the **existing** hook socket for a compact status object — incident, unseen-event count, votes awaited, and divergence state — reusing that socket's read-only verb set and its 250ms bounded-timeout / last-known-value pattern (`external/landfall-cli/src/hooks/socket.mjs:34-39,51`). It MUST NOT introduce a second transport and MUST NOT add a write verb to that socket.
- **FR-028**: That command MUST be registerable as a Claude Code status line through the same install surface that already writes the hook entries, giving a persistent visually-distinct terminal element.
- **FR-029**: Terminal-visible summaries of room activity MUST carry an explicit no-evidence marker for templated, non-synthesized content — the same distinction FR-014 requires of the canvas, applied to the terminal presentation layer.
- **FR-030**: The system MUST NOT claim mid-turn proactive delivery. The implemented ceiling is the next-prompt boundary (`user-prompt-submit`), because the file-watch hook's output is discarded by the host (`external/landfall-cli/src/hooks/spec.mjs:12`) and the stdio MCP server sends no notification frames (`external/landfall-cli/src/mcp.mjs:24,31-33`). User-facing documentation and tool descriptions MUST state this limit plainly rather than implying otherwise.

### Functional Requirements — discipline

- **FR-031**: Where a capability cannot be delivered with what exists, the deliverable MUST name the gap explicitly, in the artifact a reader will actually see, rather than describing an adjacent capability as if it satisfied the request. The mid-turn-push question (FR-030, and the deferred item below) is the standing example of the required posture.
- **FR-032**: Every assertion in `libs/incident-sim` MUST cite the timeline seq, tool-call index, or database row that produced its verdict. An assertion that reports only pass/fail is not actionable at 3am.

### Key Entities

- **Pitfall assertion**: A pure predicate over one harness run's outputs, with a stable id (A1–A8), a verdict, a human-readable shortfall description, and a citation to the evidence that produced it.
- **Claim admission state**: The existing projection over staged claims and positions (`projectClaims` → `decideAdmission`) yielding admitted / staged / contested, plus the shortfall describing what is missing. Not a new model — the thing the gate reads.
- **Approval override record**: An audited event capturing the acting human, the unmet admission bar, and a stated reason, distinguishable from an ordinary approval everywhere it is displayed.
- **Established direction**: The subject or subjects of the room's admitted causal claims, the reference the divergence detector compares against.
- **Investigator subject**: The subject extracted from an edge investigator's read call, compared against the established direction.
- **Edge status snapshot**: The compact object the status command returns — incident, unseen count, votes awaited, divergence state — bounded-wait, last-known on timeout.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All eight assertions (A1–A8) in `libs/incident-sim` produce an explicit verdict against unmodified `main`, and that verdict set is byte-identical to the committed RED baseline.
- **SC-002**: A1, A2, A3, A4, A5, A6, and A7 all report FAIL against unmodified `main` before any product fix lands. An assertion that passes on day one is not encoding a real regression and must be re-derived or dropped.
- **SC-003**: After the fixes in User Stories 2 and 3, all eight assertions report PASS against a fixed `main` in a single harness run.
- **SC-004**: A complete harness run — trigger fire through incident closure with all assertions evaluated — completes inside the existing integration job's 30-minute ceiling, and CI adds zero always-on minutes: no new workflow file, no new job, no new non-`workflow_dispatch` trigger.
- **SC-005**: Every assertion in `libs/incident-sim` is unit-testable against a synthetic fixture with no stack, and produces the same verdict there as it does against live harness output.
- **SC-006**: Zero approvals of a `production-mitigation` whose cited source claim is unadmitted can be produced through any path the harness can drive — including the direct API path, not only the browser control.
- **SC-007**: In a room containing one human and one agent, a human can still approve a production mitigation via the override, and the resulting approval is machine-distinguishable from a corroborated approval in the timeline.
- **SC-008**: `upload_artifact` returns 2xx against a real-AWS-shaped stack and the shared artifact is retrievable afterwards; when storage is unavailable, the caller receives a typed "artifact storage unavailable" response and never a bodiless 500.
- **SC-009**: No widget lacking a live-refresh subscription renders a badge containing the word "live", verified by rendering the exact widget shape incident #27 produced (`agent.widget.executed` with no `moduleId`).
- **SC-010**: A concluded investigation whose hypothesis is subsequently contradicted no longer reports as complete on any of the three surfaces that disagreed in incident #27 (header, canvas, updates).
- **SC-011**: In the divergence scenario, the nudge appears on the first tool result after the configured consecutive-divergence threshold is crossed, does not appear across a full on-subject control run, does not appear at all when no admitted causal claim exists, and never causes the Stop hook to block.
- **SC-012**: The status command returns within the socket's 250ms bound or yields the last known value; it never hangs, never errors to the terminal, and returns nothing at all when `landfall serve` is not running.
- **SC-013**: `join_war_room` returns brief content in its own result — measured as: an investigator who calls only `join_war_room` has the incident's current context without a second tool call.
- **SC-014**: The delivered documentation states the next-prompt-boundary ceiling explicitly, and no shipped tool description, status line, or user-facing string implies mid-turn server-initiated delivery.

---

## Out of Scope / Deferred

- **Mid-turn, host-pushed interruption — the one real, named gap.** Delivering content into a model's *in-progress* turn is **not implemented and not attempted here**. The stdio server advertises tools only and sends no notification frames (`external/landfall-cli/src/mcp.mjs:24`); the only hook that can fire mid-session has its output discarded by the host (`external/landfall-cli/src/hooks/spec.mjs:12`). Closing this would require both (a) upgrading the hand-rolled server to emit real MCP notification frames and (b) confirming that Claude Code actually surfaces server-initiated notifications mid-turn — which **is not verifiable from this codebase** and is stated as an open question, not an assumption. This feature accepts the `user-prompt-submit` boundary as its ceiling and says so (FR-030). Deferred, not dropped.
- **Non-Claude-Code status lines.** The persistent status surface targets the one host with a status-line capability. Codex and Cursor keep today's piggyback and Stop-hook behaviour unchanged.
- **P6 (cross-environment self-monitoring IAM noise) and P7 (raw chain-of-thought leaking into structured logs)** are real, confirmed, and **explicitly not harness assertions**. Both are incidental to incident #27, and encoding log-scraping checks inside an integration test buys high maintenance for no regression coverage of anything the operator asked about. P6 is a one-line environment filter at `apps/core-api/src/selfmon/selfmon-reconcile.service.ts:169` (the allowlist already carries `environment` per entry at `alarm-allowlist.ts:28,40`); P7 is a logger-sink change. Both should ship as ordinary maintenance alongside this work, tracked separately.
- **Semantic or embedding-based divergence detection.** v1 uses entity and keyword overlap against the admitted claim's cited resources, reusing existing extraction primitives. No new NLP.
- **Widening the corroboration gate beyond `production-mitigation`.** Fast-stabilization proposals, findings, and chat keep their current behaviour.
- **Routing the diagnosis agent's status widgets through the full generative widget pipeline.** FR-011 requires the badge stop lying; making these widgets genuinely live is a larger change with its own cost and is not required to close the operator's complaint.
- **Changing the shipped admission bars** in `libs/vetting/src/kinds.ts`. The gate reads the existing policy. Re-tuning the `causal` bar is a separate, operator-level decision — FR-018's override is the escape hatch this feature ships instead.
- **Retroactive correction of incident #27's own record.** This feature prevents recurrence; it does not rewrite history.

---

## Assumptions

- The trigger gateway, realtime stack bootstrap, LocalStack-via-Testcontainers, and the git-pinned CLI devDependency all remain available to the integration tier; the harness composes them rather than provisioning anything new.
- The existing admission policy and product floor are correct as shipped. This feature consumes them and does not tune them.
- The artifacts bucket and its least-privilege grant will be provisioned as infrastructure, with the application reading rather than creating it — matching the "Terraform owns the resource, the app just uses it" pattern the IAM module already established for CloudWatch Logs groups.
- A war room's participants are the corroboration pool. Rooms too small to reach the bar are a real and expected operational state, not an error, which is why FR-018 exists.
- Claude Code's status line renders a short-lived command's stdout on the host's normal cadence; no new host capability is required for FR-028.
- Assertion A6's fixture can inject erroring and empty resources into the existing scenario data shape without changes to the agent runner.

---

## Dependencies & Sequencing

The phase ordering below is load-bearing, not incidental. Two edges are hard.

```
US1  Harness skeleton + A1–A7 as RED assertions
  │
  ├─► US2  Corroboration gate
  │     ├─ (a) approval gate + override    ─── flips A1, A3 green
  │     └─ (b) structural hypothesis staging ─┐   HARD PREREQUISITE for US4
  │                                            │
  ├─► US3  Honest surfaces (artifacts, badges, │ conclusion, templated content)
  │         ─── flips A2, A4, A5, A7 green     │   independent of US2 and US4
  │                                            │
  └────────────────────────────────────────────┴─► US4  Divergence detection + A8
                                                        │
                                                        ▼
                                                  US5  Terminal surface
                                                    (brief-on-join + digest cadence
                                                     independent of US4; the status
                                                     line's divergence field is not)
```

- **US4 depends on US2(b) only — the staging half.** The divergence detector needs an admitted causal claim to compare against; without staging, the claims projection returns empty and there is no established direction to diverge from. It does **not** depend on US2(a), the approval gate — blocking approval is orthogonal to detecting drift. Sequencing US4 behind the whole of US2 is unnecessary serialization.
- **US2(a) depends on US2(b)** in the other direction: a gate with nothing staged blocks every approval. They ship together.
- **US5's status-line divergence field depends on US4.** The rest of US5 (brief-on-join, digest cadence, no-evidence markers) does not, and can ship first if sequencing demands.
- **US3 is fully parallelizable** with everything except the harness assertions it flips green.
- **US1 is a prerequisite for verifying any of the others**, but is independently valuable and shippable with every assertion red.

---

## Appendix A — Validation Notes

Record of what was checked against the working tree during this specification pass, so the audit trail is not lost. Every citation in the body above was re-verified; only deltas and judgements are recorded here.

### Confirmed as written

| Claim | Verdict |
|---|---|
| `withProvenance` sets `insufficientEvidence` from array emptiness alone | **CONFIRMED** — `proposal-builder.ts:45-48` (audit said 45-47; function spans 45-48) |
| `buildProductionMitigation`'s only gate is string non-emptiness | **CONFIRMED** — `proposal-builder.ts:114-137`, gate at `:117` |
| `approve()` checks only id + version | **CONFIRMED** — `remediation.service.ts:123-146` (audit said 123-147; body ends 146). No claim lookup, no confidence read |
| `deriveTrackInputs` feeds a hardcoded `stableFix` and self-cites the hypothesis | **CONFIRMED** — `remediation-widget.ts:79-86,105-114`; the template literal is at `:110` |
| `ensureBucket()` unconditionally calls `CreateBucketCommand`, re-throws `AccessDenied` | **CONFIRMED** — `s3-object-store.ts:39-51` (audit said 40-52) |
| Instance role has no S3 permission at all | **CONFIRMED** — zero `s3:` actions anywhere in `deploy/aws/modules/app_instance/iam.tf` |
| `share()` has no try/catch around the object-store put | **CONFIRMED** — `artifacts.service.ts:109`, `artifacts.controller.ts:40-49` |
| Only live path requires `moduleId` + 15s refetch | **CONFIRMED** — `useLiveWidgets.ts:16-24`. Minor: the audit wrote `validated.filter(...)`; the code is `projected.filter((w) => w.moduleId)` at `:16`. Semantics identical |
| Widget data set once from `agent.widget.executed` | **CONFIRMED** — `projectWidgets.ts:50-58` |
| Conclusion badge renders off a one-shot flag | **CONFIRMED** — `WarRoomHeader.tsx:371`, exact line |
| `cloudwatch_alarms_read` is scoped to this environment only | **CONFIRMED** — `iam.tf:155-161`, `landfall-${var.environment}-*` |
| `McpProcess` drives the real git-pinned CLI over stdio with a generic tool call | **CONFIRMED** — `mcp-bridge.ts:20-24,101`; existing usage at `edge-live-investigation.integration-spec.ts:48-53,62-70` |
| Hosted connector deliberately excludes write/vetting tools — wrong transport for an edge investigator | **CONFIRMED** — `libs/mcp-gateway/src/tools.ts:1-22`, verbatim |
| `assertOutcomes()` is pure and outcome-based; checks six things, none about query success | **CONFIRMED** — `libs/diagnosis-agent/src/eval/assertions.mjs:3-26` |
| Investigation runner is a Strands tool loop, architecturally capable of branching | **CONFIRMED** — `libs/diagnosis-agent/src/runner.mjs:7-13` |
| Two-tier interrupt split; tier 1 fires only on quarantine or unanswered contradiction | **CONFIRMED** — `attention.mjs:11-24,72,129-140` (contradiction check at `:135`); `stop.mjs:229` |
| Path confidence is manually voted, display-only, excluded from quarantine, absent from the CLI tool surface | **CONFIRMED** — `confidence.ts:33-61`; `vetting.ts:208` names it verbatim in the never-touch-quarantine branch; zero `path.confidence` references under `external/landfall-cli/` |
| Admission chokepoint is real and load-bearing | **CONFIRMED** — `context-filter.ts:55,108`, consumed at `diagnosis.service.ts:96-97` |
| Stdio MCP server advertises tools only and never sends notifications | **CONFIRMED** — `mcp.mjs:24,31-33` |
| Hook triad: file-watch cannot deliver, prompt-submit can | **CONFIRMED** — `spec.mjs:12` states "Cannot deliver — the host discards this event's output" verbatim; the prompt-submit entry states it "always fires on every occurrence" |
| Hook socket is read-only with a 250ms bound | **CONFIRMED** — `socket.mjs:34-39,51` |
| `statusLine` has zero references repo-wide | **CONFIRMED** — genuinely unbuilt |
| `join_war_room` returns a pointer, not the brief | **CONFIRMED** — `tools.mjs:454-467`, with an in-code comment saying exactly that |
| Integration job is `workflow_dispatch`-only, 30-minute ceiling, minute-budget doctrine documented | **CONFIRMED** — `ci.yml:388-391`, header items at `:19-20,118-120` |
| Vetting projections and helpers exist where cited | **CONFIRMED** — `projectClaims` `claims.ts:138`; `projectVetting` `vetting.ts:95`; `deriveEngagementOpen` `claims.ts:461`; `deriveIncidentOpen` `vetting.ts:236` |
| Scenario runner stops at trigger, never advances the incident | **CONFIRMED** — `libs/simulation/src/runner/runner.ts:85-93` (plan's 85-105 range also covers `result()`) |

### Corrected — do not carry forward the original phrasing

1. **`decideAdmission` is not in `claims.ts`.** It lives at `libs/vetting/src/admission.ts:93`; `claims.ts:269` calls it. Implementers following the original citation would look in the wrong file. Also worth knowing: `isAdmitted(projection, seq)` already exists at `claims.ts:455` and is the natural entry point for the gate — neither source document mentioned it.
2. **The incident/`causal` bar is at `libs/vetting/src/kinds.ts:45`, not `:47`.** `bar(2, true, true)`; freshness window `30 * MINUTE` at `:50`.
3. **The `live` badge fix target was misidentified.** Both documents pointed at `useLiveWidgets.ts` / `WarRoomHeader.tsx`. The badge string is `WidgetCard.tsx:30`, inside `statusBadge()`, keyed only on `w.status === 'rendered'` with no `moduleId` awareness; `useLiveWidgets` never touches it. This makes the fix *smaller* than described — a third branch in a function that already has two overrides for exactly this shape of problem (`:38-45` quarantine, `:46` stale).
4. **P6's root cause was misstated.** The allowlist is **not** environment-unfiltered: each entry carries an `environment` field (`alarm-allowlist.ts:28,40`), already read at `selfmon-reconcile.service.ts:329`. The defect is the consumer's unfiltered iteration at `:169`. One-line fix, not a data-model change.
5. **Request 4's "un-meaningful chat text" was mis-attributed, and the proposed assertion would have caught nothing.** The plan blamed `proposal-builder.ts:73,127`'s fallback strings. Those are correct, deliberate insufficient-evidence sentinels **and they were not used in this incident** — the 22:26:14Z proposal recorded `insufficientEvidence:false, rootCauseUndetermined:false`, i.e. the `determined` branch (`:117`) was taken. The actual source is `chat-reaction.service.ts:252-259`: a fixed-slot string concatenation with **no model call**, which is also why the reply took 766ms (22:32:36.609 → 22:32:37.375). The templated fix the human read came from `remediation-widget.ts:110`. FR-014 retargets the assertion accordingly.

### Overstated — dependency claim corrected

6. **"Part B has a hard dependency on Phase 3's P1 fix" is half right.** The P1 fix has two separable halves. Divergence detection needs only the **staging** half (something admitted to compare against); it has no dependency on the **approval gate**. The dependency graph in this spec reflects the corrected edge — US4 depends on US2(b), not on all of US2.

### Material gap neither document raised

7. **The approval gate can deadlock a solo responder, and the plan called this a non-issue.** The plan's phrasing — "otherwise the gate simply has nothing to admit and blocks everything, which is a correctness requirement of the fix" — treats the empty case as handled by adding staging. It is not. Even with staging, `incident`/`causal` needs two corroborators, a member corroborator, and a human in the chain (`kinds.ts:45`), the **author is excluded from the count** (`admission.ts:124-136`, invariant 8), and the window is 30 minutes (`kinds.ts:50`). One human plus one agent yields exactly one eligible corroborator: the bar is unreachable and *nothing* can ever be approved. Incident #27 had three actors and would have squeaked through; a 3am solo page would not. Without FR-018's audited override, this fix trades a false-approve failure mode for a hard-stop one — arguably worse, because it fails closed on the exact scenario where speed matters most.

### Completeness against the operator's four requests

8. **"…and in the database" was silently substituted with "the event timeline."** The audit's evidence line is timeline + CloudWatch + UI screenshots + code reads. `read_timeline` reads exactly one table (`TimelineEvent`, `schema.prisma:739`). Never inspected: the incident row (`:631`), the incident-metrics row (`:693` — `lastSeq`/`status`/`open`/`ttaMs`, the row backing the Status-page disagreement in the P5 finding), or audit-log rows (`:1010`). One genuinely new DB finding surfaced during this pass and is now in the body: **there is no artifact model in the schema at all**, and `share()` writes to S3 before constructing the record, so the three failed uploads left no trace anywhere except three `AuditLogEntry` rows with `outcome:'failure'`. FR-005 closes this by requiring assertions over DB row state, not just events.
9. **"Seamless" is not fully achieved, and that is stated rather than papered over.** Two manual steps remain: hook installation, and status-line registration. And both the divergence nudge and the digest are bounded by real delivery seams — the nudge rides the investigator's next tool-call result (`tools.mjs:358`), the digest rides the next prompt (`spec.mjs`). FR-030 and FR-031 require this be said in the shipped artifact, not just in planning documents.
10. **Two items were overbuilt relative to the ask and have been descoped.** P6 and P7 are described as incidental in the audit itself, yet appeared as harness assertions in the plan — meaning log-scraping checks inside an integration test, high-maintenance and covering no regression the operator asked about. They are now explicit out-of-scope items with their (small) fixes tracked separately. This is why the assertion count in this spec is **eight**, not the plan's nine: P6/P7 dropped as assertions, and A3 kept as an independently-implemented check rather than a documented-but-unbuilt corollary, so the audit-to-code mapping stays 1:1.

### Critical Files for Implementation

- `apps/core-api/test/integration/mcp-bridge.ts` — the `McpProcess` real-CLI harness (`:20-24`, `:101`) that US1 composes; the single most important thing to reuse rather than reinvent.
- `apps/core-api/src/remediation/remediation.service.ts` — `approve()` at `:123-146`, the gate site for FR-016/FR-018.
- `libs/vetting/src/admission.ts` and `libs/vetting/src/claims.ts` — `decideAdmission` (`admission.ts:93`), `projectClaims` (`claims.ts:138`), `isAdmitted` (`claims.ts:455`): the real admission machinery FR-008/FR-016/FR-020 must key off, and the source of the corrected citation.
- `external/landfall-cli/src/attention.mjs` — the tier-0/tier-1 interrupt seam (`:11-24`, `:72`, `:129-140`) FR-024 extends without widening the block conditions.
- `apps/web/src/widgets/WidgetCard.tsx` — `statusBadge()` at `:27-48`, badge literal at `:30`: the actual (previously misidentified) fix site for FR-011, with two existing override branches to follow.
