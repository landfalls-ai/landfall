# Feature Specification: Landfall Edge — Multi-Investigator Incident Context Sharing

**Feature Branch**: `20260831-105509-landfall-edge`
**Created**: 2026-08-31
**Status**: Draft
**Input**: Add a desktop edge application, Landfall Edge, that gives every investigator live shared incident context inside their own AI harness, captures their investigation automatically, and routes updates by relevance rather than broadcasting them — as new higher-fidelity companions to the existing `landfall` CLI, not a replacement for it.

**Revision note (2026-08-31, operator-directed before `/speckit.specify`):** the original draft of
this spec framed itself as a full replacement of the current CLI + MCP + sub-agent mechanism
("this specification replaces that mechanism, it does not extend it"). That framing has been
corrected here after review against `EDGE_AGENT_INTEGRATION.md` and the shipped `landfall-cli`
(features 012/021/024/025/049/050): **the existing `landfall` CLI is kept as-is and continues to
serve its current stdio-MCP role — it becomes this spec's Minimum attach tier, unmodified.**
Landfall Edge is a new, additive companion application that adds the Default and Full tiers on
top of it. Every acceptance scenario, FR, and success criterion below that talks about "the
system" or "Landfall Edge" refers to the new companion application and control-plane changes;
none of them require changing `landfall-cli`'s existing behavior. See Appendix A1 and A10.

---

## Current State and Motivation

Landfall today ships a CLI (`landfall`, public repo `landfalls-ai/landfall-cli`) that runs a local
server, exposes an MCP server that the investigator's AI harness can query, and relies on a
sub-agent spawned by the harness to relay updates back to the main agent. This remains a fully
supported, unmodified path — it is the Minimum tier this spec's tiered model already names in
Appendix A1.

Three problems motivate adding higher-fidelity tiers above it:

1. **Delivery is not guaranteed at the Minimum tier.** A sub-agent is a tool call the main agent chooses to make. Updates arrive only when the model decides to look, which during an incident is unpredictable.
2. **Capture is manual at the Minimum tier.** The remote timeline only fills when someone deliberately reports a finding, so it is always behind the investigation.
3. **There is no deployment story for anything beyond the CLI.** A CLI that edits harness configuration cannot be pushed to a fleet of responder laptops through managed deployment, and nothing today offers protocol-level interrupt or command guardrails.

This specification adds Landfall Edge as a new companion application that closes those three gaps for investigators who opt into a higher-fidelity tier. It does not replace or modify `landfall-cli`; the two coexist, and Landfall Edge's own Minimum tier (FR-032) is realized by continuing to use the existing CLI rather than reimplementing it.

---

## Clarifications

### Session 2026-08-31

- Q: Who hosts the control plane Landfall Edge talks to? → A: Landfall-hosted SaaS — same model the rest of the product already uses; no customer self-hosting in v1.
- Q: What quorum rule decides a Proposal (US4 / FR-030)? → A: Simple majority of currently-joined humans. **Correction (2026-08-31, `/speckit.plan` senior design review):** this is NOT the same rule as `libs/vetting`'s existing corroboration pattern, contrary to what this bullet originally claimed — `quorum.ts`'s `meetsCorroborationQuorum` counts agents toward the raw supporter threshold (it only requires ≥1 human be *among* the supporters), whereas FR-025/026 require agent signals to count toward quorum not at all. Extending `libs/vetting` for this spec is a real behavior change, not a drop-in reuse; see `research.md` and `data-model.md` for what `/speckit.plan` actually decided.
- Q: Target platforms for v1 (FR-047)? → A: macOS only. Windows is an explicit fast-follow, not in this spec's scope.
- Q: Retention period for raw local capture before it's purged (FR-014)? → A: 7 days, local-only, auto-purged. No regulatory driver has been named; revisit if one is identified.
- Q: FR-020's interrupt ceiling is proposed at 4/incident/participant, and SC-004 already states this as a hard success criterion — confirm 4? → A: Confirmed as the validated default; still configurable per-incident per FR-020's own escape hatch, and provisional pending real incident data.
- **Deferred** (exceeds this session's 5-question quota; lower architectural impact than the five above — doesn't change any FR or the data model, only gates when the Full tier can roll out to a specific customer): endpoint security / EDR allowlisting requirements for a command-executing desktop app, in Dependencies. Appendix A9 ("verify before planning") already covers this class of pre-rollout verification — resolve it during Full-tier pilot planning (US6), not before `/speckit.plan`.

### Session 2026-08-31 (follow-up)

*Same day, second round. `/speckit.analyze` found six points that `tasks.md` had deliberately left
open as product judgment rather than mechanical fixes (T010b, T114a, T114b, T174, T188, T190). They
are resolved here, by decision, rather than being discovered by whoever implements the phase they
sit in.*

- Q: Local redaction removes so much of a captured entry that it is no longer meaningful (Edge Cases; T010b) — post a stub naming what was removed, or drop the entry? → A: **Drop the entry; do not publish it.** A meaningless redacted entry is worse than a gap: it takes a line on a timeline someone is reading under time pressure, asserts that an investigation step happened whose content nobody can check, and invites a teammate to re-derive what it might have said. The gap is honest and cheap; the stub is neither. This is a *publication* decision only — the raw entry stays in the local capture store for its FR-014 window, and the drop is counted and surfaced to the investigator, the same "tell the responder" discipline the redaction marker already carries, so an over-aggressive redactor is visible rather than silent. Encoded in FR-009.
- Q: FR-030 decides a Proposal by simple majority of currently-joined humans, but nothing forces a verdict — what resolves a Proposal that never reaches majority (T114a)? → A: **Nothing does, deliberately.** No timeout, no auto-escalation, no abstention rule, no participation floor, and no incident-commander override role. The Proposal stays visibly open until either majority is reached or **its author explicitly withdraws it** — withdrawal is already assumed possible by the withdraw-race edge case below. Every forcing function invents a verdict nobody voted for, which is precisely what FR-026 ("only human votes change incident state") exists to prevent; an expiry that flips a Proposal to rejected is an incident-state change with no human behind it. An indefinitely open Proposal is a true and visible fact about the room, and the panel presents it as one. Encoded in FR-030.
- Q: An investigator claims a line, goes offline, and never releases it (Edge Cases; T114b) — what releases the claim? → A: **It auto-releases when the claimant's presence heartbeat lease expires** — the *same* liveness mechanism FR-030's quorum denominator uses, not a second one. `EDGE_AGENT_INTEGRATION.md` §16 already specifies "mark presence offline after the heartbeat lease expires" for exactly this failure class (laptop sleeps, VPN drops, tab closed), and FR-030's denominator now reuses it to exclude an expired-lease human. One expiry, two consequences: out of the majority denominator, and their line claims released. A released line is claimable by anyone through the ordinary FR-029 arbitration path; a resuming investigator reclaims it normally, with **no returning-owner priority and no reservation window** — a second rule protecting a returning claimant would be the divergent second liveness mechanism this reuse exists to avoid. Encoded in FR-029 and FR-030.
- Q: The Default attach tier's guardrails are described only as "weaker" than the Full tier's (Appendix A1; T174) — what does Default actually enforce? → A: **Default enforces hook-based blocking where the harness's lifecycle hooks can return a synchronous deny decision, and degrades to advisory-only where they cannot.** Claude Code's `PreToolUse` hook can block a tool call — a non-zero exit blocks it, recorded in this repo at `specs/20260822-golang-cli-rewrite/inventory.md:279` — so on such a harness Default-tier refusal is real refusal, reusing that mechanism rather than inventing one. On a harness whose hooks are advisory-only, Default can warn, notify and record, but not block, and the session must say so rather than implying enforcement it does not have. Two limits hold on every harness and are the honest difference from Full tier: hook coverage is per-event and typically shell-shaped, so a destructive action taken through a tool the hook never sees is unreachable; and the hook is a removable short-lived process, whereas Full tier refuses from the ACP proxy position the agent's traffic must pass through. Encoded in FR-037 and Appendix A1.
- Q: FR-051 forbids "unredacted secrets or customer data" in the post-incident record, but nothing in this repo detects PII and the class is unbounded (T188) — what is the scope? → A: **The record uses the same ruleset as FR-009's live local capture redaction — one policy, applied at capture time and again at export/view time, never two separately-maintained ones.** FR-009's scope, now enumerated in FR-009 itself: secrets, credentials and tokens; cloud credentials and signed URLs; configured customer identifiers and regulated-data patterns. "Configured" is load-bearing — the customer-identifier and regulated-data classes are tenant-supplied configuration, not an open-ended PII classifier Landfall does not have. SC-007's "zero across a full test corpus" is therefore falsifiable: the corpus is built against that one ruleset, and a class outside it is out of scope by statement rather than by silence. Encoded in FR-009 and FR-051.
- Q: A responder is offline for more than 7 days. FR-010 says "retain until connectivity returns"; FR-014 says "unconditional 7-day purge". Both fire; which wins (T010a — the last of the open scope questions, and the only one `/speckit.analyze` did not raise, because it is a collision *between* two FRs rather than a gap in one)? → A: **FR-014 wins. The purge is unconditional, it takes the outbound spool as well as the local capture store, and the participant MUST be told exactly what was dropped.** Three reasons, in order. (1) A retention promise that any offline stretch can extend indefinitely is not a 7-day retention promise — it is "7 days, unless", and the *unless* is unbounded and invisible. FR-014's whole content is that raw capture does not sit on a laptop forever, and a spool exempt from it is precisely a place raw capture sits forever. (2) Exempting the spool would put the *un-redacted-window* material outside the one mechanism that bounds it, on the machine of someone who is by definition not looking at it. (3) Silently dropping a responder's findings is the quiet failure FR-012 exists to prevent, so the drop is loud: this reuses the discipline already settled twice in this spec — `spool.Abandon`'s rule, and FR-009's counted-and-surfaced over-redaction drop. The participant sees, on reconnect, how many entries were purged unpublished and the window they covered. **What this deliberately does NOT do:** it does not extend the window for a spooled entry, add a "pending publication" exemption, or copy unpublished entries somewhere unbounded — each of those reintroduces the same hole under a different name. Encoded in FR-010 and FR-014; implemented by T072. *Recorded 2026-08-31 per `tasks.md` T010(a)'s stated recommendation; it is the one decision in this feature carried from a task's recommendation rather than from a `/speckit.clarify` answer, and it is flagged as such so the repo owner can overrule it cheaply — the implementation is one purge path and one counter.*
- Q: SC-013 promises a post-incident record "available within 2 minutes of closure" (T190) — an exported artifact, or a live view? → A: **A live view, primarily** — a query/page extending `libs/scribe`'s existing `PostmortemDraft` projection, per `research.md` R4's settled reuse boundary (*"EXTEND `buildPostmortem`/`PostmortemDraft` — it stays the single post-incident record projection"*). **Export to a file is an add-on**, built on the platform's already-shipped artifact-sharing mechanism (`EDGE_AGENT_INTEGRATION.md` §9.2's `upload_artifact`, feature 025 — bytes to core-api, an `artifact.shared` event, object-store storage, sandboxed render), not a new export pipeline. **SC-013's 2-minute bound is measured against the live view being queryable**, not against a file existing: the projection is a pure fold over events that already exist at closure, so the bound is about the record being reachable and complete, not about rendering a document. Encoded in FR-049, FR-051, SC-013 and Key Entities.

---

## User Scenarios & Testing

### User Story 1 - Join an incident and see live shared context (Priority: P1)

An investigator is paged for an active incident. They join it and immediately see what is already known: the symptom, what has been ruled out, who is working on which line of investigation, and what decisions are open. As other investigators work, that view updates without them asking for it.

**Why this priority**: This is the minimum viable product. Without a live shared view of the investigation, nothing else in this specification has a purpose. It is independently valuable even with no harness instrumentation at all.

**Independent Test**: Two investigators join the same incident from separate machines. One posts an entry. The second sees it appear without taking any action.

**Acceptance Scenarios**:

1. **Given** an active incident and an investigator who has not yet joined, **When** they join, **Then** they see the incident summary, all entries currently on the timeline, current ownership claims, and any open decisions.
2. **Given** two investigators joined to the same incident, **When** one produces a timeline entry, **Then** the other's view reflects it without a manual refresh.
3. **Given** an investigator whose connection to the control plane drops, **When** connectivity returns, **Then** their view reconciles to current state with no missing and no duplicated entries.
4. **Given** an investigator with no connectivity, **When** they open their incident view, **Then** they see the last known state clearly marked as stale, rather than an error or an empty view.
5. **Given** an investigator joins an incident that has been running for 40 minutes, **When** the view loads, **Then** ruled-out lines and existing ownership claims are presented before any unconfirmed hypotheses.

---

### User Story 2 - Investigation is captured without being reported (Priority: P1)

An investigator works with their AI harness exactly as they normally would. They do not write status updates and do not copy findings anywhere. What they investigated, what they ruled out, and what they concluded appears on the shared timeline attributed to them.

**Why this priority**: Manual reporting is the reason the current timeline is always stale. Automatic capture is what makes the shared view worth reading, and it is the single largest source of investigator-perceived seamlessness.

**Independent Test**: An investigator runs a five-minute investigation in their harness without touching Landfall. Afterward, the timeline contains an accurate account of what they examined.

**Acceptance Scenarios**:

1. **Given** an investigator attached to an incident, **When** their agent executes commands and reads logs, **Then** those actions appear on the shared timeline as summarized entries attributed to that investigator.
2. **Given** captured activity containing credentials, tokens, or customer data, **When** it is prepared for transmission, **Then** the sensitive values are removed on the investigator's machine before anything is sent.
3. **Given** the control plane is unreachable, **When** the investigator continues working, **Then** captured activity is retained locally and delivered once connectivity returns.
4. **Given** an agent reaches a conclusion, **When** it proposes that conclusion as a finding, **Then** the finding appears on the timeline with its confidence level and the artifacts it examined.
5. **Given** high-volume routine activity, **When** it is written to the timeline, **Then** it is summarized rather than reproduced verbatim, so the timeline remains readable by a human under time pressure.

---

### User Story 3 - Updates arrive at the right urgency (Priority: P2)

An investigator receives incident updates at a level of interruption proportional to how much the update should change what they are doing right now. Most updates never interrupt them. A few do.

**Why this priority**: Delivery without relevance filtering makes the product actively harmful — six investigators generating events will flood every session and poison every context window. This story is what separates the product from a shared log.

**Independent Test**: Simulate an incident with six participants and a scripted event stream. Verify each participant receives only events scored relevant to them, at the correct urgency, with interruptions within budget.

**Acceptance Scenarios**:

1. **Given** an event with low relevance to an investigator, **When** it is routed, **Then** it becomes available in their local context but does not interrupt them and does not enter their agent's context until the agent reads it.
2. **Given** an event of moderate relevance, **When** the investigator next sends a prompt to their agent, **Then** the update is presented to the agent alongside that prompt without interrupting the investigator's work.
3. **Given** confirmation that the specific line an investigator is working on has been ruled out, **When** that confirmation is accepted, **Then** that investigator is interrupted directly and their agent is told to stop pursuing that line.
4. **Given** an event that has been ruled out or confirmed for one specific investigator, **When** it is routed, **Then** it is addressed to that investigator and not broadcast as an interruption to everyone.
5. **Given** an investigator authored a finding, **When** that finding is routed, **Then** it is not delivered back to its author.
6. **Given** any delivered update, **When** it reaches an agent, **Then** it carries attribution identifying who produced it, so the agent does not report a teammate's finding as its own discovery.
7. **Given** an agent in the middle of executing a batch of actions, **When** a non-critical update arrives, **Then** delivery waits until the agent's current turn completes.

---

### User Story 4 - Humans decide, agents supply evidence (Priority: P2)

When someone proposes that a resource is implicated in the incident, the team decides. Agents contribute evidence for and against, but only humans cast the votes that change incident state.

**Why this priority**: Agent votes create false consensus — multiple investigators running similar models against the same data produce correlated guesses that read as independent corroboration. This changes an existing behavior and must be specified explicitly.

**Independent Test**: Submit a proposal. Have three agents post supporting signals and two humans vote against. Verify the proposal is rejected and the record names the humans who decided.

**Acceptance Scenarios**:

1. **Given** an agent has examined evidence, **When** it posts a signal, **Then** the signal records its position, confidence, and the artifacts examined, and does not count toward quorum.
2. **Given** an open proposal, **When** a human votes, **Then** their vote counts toward quorum and is recorded against their identity.
3. **Given** a proposal reaches quorum, **When** the verdict is recorded, **Then** it propagates to every participant, and to anyone currently working a contradicted line as an interruption.
4. **Given** a decision, **When** it is displayed or exported, **Then** human votes and agent signals are visually and structurally distinct.
5. **Given** a participant has already voted on a proposal, **When** they attempt to vote again, **Then** their earlier vote is replaced rather than counted twice.
6. **Given** an investigator wants to claim a line of investigation, **When** two investigators claim the same line concurrently, **Then** exactly one claim succeeds and both parties are shown the outcome.

---

### User Story 5 - Deploy to a fleet without touching each laptop (Priority: P2)

An IT or platform administrator distributes the Landfall Edge companion application to responder laptops through their existing managed deployment tooling, with no per-machine manual setup, and can remove it just as cleanly. This story is scoped to the new companion application; `landfall-cli`'s existing `brew install` path is unaffected and out of scope here.

**Why this priority**: This is the commercial unlock. Regulated buyers will not ask forty engineers to run an install script and hand-edit developer tool configuration. Without this, adoption stops at pilot teams.

**Independent Test**: Deploy the application to a clean managed machine through standard tooling with no interactive input. Confirm it runs, connects, and can be fully removed.

**Acceptance Scenarios**:

1. **Given** a managed machine, **When** the application is deployed through the organization's deployment tooling, **Then** it installs without interactive input and starts automatically when the user logs in.
2. **Given** a first launch, **When** the application starts, **Then** it discovers AI harnesses already installed on the machine and reports which ones it can instrument and at what level.
3. **Given** a discovered harness, **When** the investigator chooses how Landfall should attach to it, **Then** the options and their tradeoffs are stated plainly, including any loss of the harness's native interface.
4. **Given** any configuration Landfall wrote to a harness, **When** the application is uninstalled, **Then** every such change is reversed and the user is shown exactly what was removed.
5. **Given** the application has been configured, **When** setup completes, **Then** a verification runs end to end against a synthetic incident and reports any failure before a real incident occurs.
6. **Given** the application fails to start or crashes, **When** the investigator uses their AI harness, **Then** the harness works normally without instrumentation.

---

### User Story 6 - Full-fidelity attach for investigators who opt in (Priority: P3)

An investigator chooses to run their agent through Landfall. In exchange for working in a different interface, they get complete automatic capture, immediate interruption when it matters, and enforcement of guardrails on destructive commands during an active incident.

**Why this priority**: The highest-fidelity mode, but it costs the investigator their harness's native interface, so it must be optional and cannot be the only path. Everything it provides degrades gracefully to Stories 2 and 3.

**Independent Test**: Attach in this mode, run an investigation, and verify capture completeness, a working interrupt, and a blocked destructive command — none of which are achievable in the default mode.

**Acceptance Scenarios**:

1. **Given** an investigator attached in this mode, **When** their agent performs any action, **Then** it is captured without relying on the agent choosing to report it.
2. **Given** an active incident with guardrails configured, **When** the agent attempts a destructive action, **Then** it is refused, the agent is told why, and the refusal is recorded as an audit entry.
3. **Given** the agent requests permission for a sensitive operation, **When** the investigator responds, **Then** the decision is recorded against their identity with a timestamp.
4. **Given** a critical update, **When** it is delivered, **Then** the agent's current turn is cancelled and the update is delivered immediately.
5. **Given** an investigator goes off shift, **When** they hand off, **Then** the incoming investigator resumes the session with its context intact and ownership claims transfer only on explicit confirmation.
6. **Given** attachment in this mode fails for any reason, **When** the investigator starts working, **Then** they fall back to a working lower-fidelity mode rather than being blocked.

---

### User Story 7 - The incident produces its own record (Priority: P3)

After resolution, the team has a defensible account of the investigation without anyone reconstructing it from memory or chat scrollback.

**Why this priority**: Required for regulated environments, but not needed to prove the product works during an incident.

**Independent Test**: Run a complete simulated incident, then generate the record and verify every decision names a human and links to the evidence available at the time.

**Acceptance Scenarios**:

1. **Given** a resolved incident, **When** the record is generated, **Then** it contains the timeline, what each participant investigated, what was ruled out and when, every proposal, and every vote.
2. **Given** any decision in the record, **When** it is examined, **Then** it names the humans who decided and separates their votes from agent-supplied evidence.
3. **Given** a fact that was true only for part of the incident, **When** it appears in the record, **Then** the window during which it held is preserved.
4. **Given** the record, **When** it is viewed live or exported to a file, **Then** it contains no unredacted secrets or customer data — the same redaction ruleset applying to both.

---

### User Story 8 - Bridge into the team's existing chat workspace (Priority: P4)

A team that already runs an agent-native or conventional chat workspace sees incident activity and decisions in the channel they are already watching, and can vote from there.

**Why this priority**: A distribution channel for a specific customer segment. Valuable, but adopting the product must never require it.

**Independent Test**: Connect a bridge, run an incident, and verify entries appear in the channel and a vote cast there is counted.

**Acceptance Scenarios**:

1. **Given** a configured bridge, **When** an incident produces significant entries, **Then** they appear in the connected channel with attribution.
2. **Given** an open proposal, **When** a participant votes from the chat workspace, **Then** it counts once and does not duplicate a vote they cast elsewhere.
3. **Given** a bridge is unavailable, **When** the incident continues, **Then** all core functionality is unaffected.
4. **Given** an integration that requires its own identity in the workspace, **When** Landfall posts, **Then** its actions are attributable to that identity.

---

### Edge Cases

- An investigator joins with a stale local mirror after being offline for a full incident cycle.
- Two updates that contradict each other arrive within the same second.
- The relevance router scores an event as critical for every participant simultaneously — the interrupt budget must still hold.
- An investigator is attached to two incidents at once.
- The agent proposes a finding that duplicates an existing one.
- Captured content exceeds a reasonable size for a single timeline entry.
- An investigator's harness is upgraded mid-incident and the attachment breaks.
- A vote is cast on a proposal that was withdrawn moments earlier.
- Clock skew between an investigator's machine and the control plane.
- An investigator claims a line, goes offline, and never releases it. **Settled (Clarifications, 2026-08-31 follow-up; FR-029):** the claim auto-releases when their presence heartbeat lease expires — the same liveness mechanism FR-030's denominator uses — and the line is then claimable by anyone, the returning investigator included, with no special priority.
- Redaction removes so much of a captured entry that it is no longer meaningful. **Settled (Clarifications, 2026-08-31 follow-up; FR-009):** the entry is dropped rather than published, and the drop is counted and surfaced to the investigator.
- An incident is closed while an investigator's agent is mid-turn.
- A Proposal never reaches a majority of currently-joined humans. **Settled (Clarifications, 2026-08-31 follow-up; FR-030):** nothing forces it to a verdict — it stays visibly open until majority is reached or its author withdraws it.

---

## Requirements

### Functional Requirements — Shared context

- **FR-001**: System MUST maintain a single authoritative, ordered incident timeline; no participant's local state is ever authoritative.
- **FR-002**: System MUST deliver timeline changes to every joined participant without requiring a manual refresh or a query.
- **FR-003**: System MUST allow a participant to reconcile to current state after disconnection with no missing and no duplicated entries.
- **FR-004**: System MUST serve incident context locally when the control plane is unreachable, marked with its age.
- **FR-005**: System MUST record provenance — who or what produced it — on every timeline entry.
- **FR-006**: System MUST represent facts that were true only during part of the incident with the window in which they held.
- **FR-007**: System MUST present ruled-out lines and existing ownership claims before unconfirmed hypotheses when an investigator joins.

### Functional Requirements — Capture

- **FR-008**: System MUST capture an investigator's agent activity without requiring the investigator to report it.
- **FR-009**: System MUST remove secrets, credentials, and customer data on the investigator's machine before any captured content leaves it. **Scope, enumerated so it is testable rather than open-ended** (Clarifications, 2026-08-31 follow-up; realizing `EDGE_AGENT_INTEGRATION.md` §12.1's local layer): secrets, credentials and tokens — API keys, passwords, private keys, connection strings, secret assignments and environment-variable values; cloud credentials and signed URLs; configured customer identifiers and regulated-data patterns; and paths outside approved roots where policy forbids them. *Configured* is load-bearing: the customer-identifier and regulated-data classes are tenant-supplied configuration, not an open-ended PII classifier. **This is the single redaction ruleset for the whole feature** — FR-051 applies this same one to the post-incident record rather than maintaining a second. **Where redaction removes so much of an entry that the entry is no longer meaningful, the system MUST drop it rather than publish it**; the drop is a publication decision only (the raw entry is retained locally under FR-014), and it MUST be counted and surfaced to the investigator, so an over-aggressive redactor is visible rather than silent.
- **FR-010**: System MUST retain captured content locally and deliver it when connectivity returns. **Bounded by FR-014, which wins on collision** (Clarifications, 2026-08-31 follow-up; T010a): "until connectivity returns" is capped at FR-014's 7-day window, and the outbound spool is purged on the same unconditional schedule as the local capture store. An offline stretch does not extend the retention window — otherwise the 7-day promise is "7 days, unless", with an unbounded and invisible *unless*. When the purge drops entries that were still awaiting publication, the system MUST tell the participant on reconnect **how many** were dropped and **what window** they covered: silently dropping a responder's findings is the quiet failure FR-012 exists to prevent.
- **FR-011**: System MUST summarize captured activity into human-readable entries rather than storing raw output on the timeline.
- **FR-012**: System MUST provide a way for an agent to deliberately propose a finding with a confidence level and the artifacts it examined.
- **FR-013**: Capture MUST NOT delay or block the investigator's interaction with their agent; if capture cannot keep up, capture is dropped, not the investigator's work.
- **FR-014**: System MUST retain raw captured content locally for 7 days, then auto-purge it, and MUST NOT transmit it by default. No regulatory driver is known at this time (Clarifications, 2026-08-31); revisit the period if one is identified. **The purge is unconditional and covers the outbound spool as well as the capture store** (Clarifications, 2026-08-31 follow-up; T010a) — there is no "pending publication" exemption, no extension for an offline participant, and no copy of an unpublished entry kept anywhere outside the window. What the purge removes while it was still awaiting publication MUST be reported to the participant per FR-010. The purge decides on wall-clock `created_at`, and a **backward** clock jump MUST mean "do not purge", never "purge everything".

### Functional Requirements — Relevance and delivery

- **FR-015**: System MUST score every event for relevance per participant rather than broadcasting uniformly.
- **FR-016**: System MUST support three delivery urgencies: available-on-read, delivered-at-next-turn, and immediate interruption.
- **FR-017**: System MUST NOT deliver an event back to its author.
- **FR-018**: System MUST address interruptions to specific participants rather than broadcasting them.
- **FR-019**: System MUST reserve immediate interruption for: confirmed root cause, a participant's own line being ruled out, a newly prohibited destructive action, and severity escalation. **Two of these four triggers are INERT until their prerequisites land, and this is stated rather than left to be discovered** (`/speckit.plan` item 6 of seven — T207): `libs/context-frame/src/brief.ts:20-24` records that this codebase has **no event meaning "this claim was actively disproven"**, so `FrameBrief.disproved` is always `[]`, and there is no representation of "a participant's own line" at all. "Own line ruled out" therefore needs **both** the `LineClaim` entity (**T051**, Phase 3) and the `line.ruled_out` event (**T083**, Phase 5); FR-023's exclusionary-information preference depends on the same disproof event. Both MUST land **before or with** the relevance router — otherwise the router can only approximate "the participant's own line" from read-history inference, which would interrupt people for having read around a topic. Until then, the router ships with those two triggers explicitly disabled rather than silently approximated.
- **FR-020**: System MUST enforce a configurable per-incident ceiling on interruptions per participant, defaulting to 4 per participant per incident (Clarifications, 2026-08-31 — confirmed consistent with SC-004; provisional pending real incident data, still configurable per-incident).
- **FR-021**: System MUST defer non-critical delivery until the agent's current turn completes.
- **FR-022**: System MUST attach attribution to every delivered update so an agent cannot present a teammate's finding as its own.
- **FR-023**: System MUST prefer delivering exclusionary information (ruled out, already owned, resolved) over speculative information (suspicions, directions) when both are eligible.

### Functional Requirements — Decisions

- **FR-024**: System MUST distinguish agent signals from human votes as separate record types.
- **FR-025**: Agent signals MUST NOT count toward quorum.
- **FR-026**: Only human votes MUST change incident state.
- **FR-027**: System MUST record each vote against an identified human with a timestamp.
- **FR-028**: System MUST replace, not accumulate, repeat votes from the same participant on the same proposal.
- **FR-029**: System MUST arbitrate concurrent ownership claims so exactly one succeeds, and MUST inform both parties. **A claim MUST auto-release when the claimant's presence heartbeat lease expires** (Clarifications, 2026-08-31 follow-up), reusing the *same* heartbeat-lease liveness mechanism FR-030's denominator uses — one mechanism, two consequences, never two rules that can disagree about whether someone is present. A released line is claimable by anyone through this same arbitration path; a resuming investigator reclaims it normally, with no returning-owner priority and no reservation window. Releasing a claim does **not** remove the investigator from the room: their membership, history and prior contributions are untouched.
- **FR-030**: System MUST reach a verdict on a proposal by simple majority of currently-joined humans (Clarifications, 2026-08-31; see the Clarifications section's correction on how this differs from `libs/vetting`'s existing quorum rule, and Appendix A10 / `research.md` for the resulting design). **Denominator liveness** (Clarifications, 2026-08-31 follow-up): "currently-joined" counts humans whose presence heartbeat lease is live, because a human can vanish without ever emitting a leave event; a joined human whose lease has expired is excluded from the denominator until heartbeats resume, and is not force-removed from the room. **No forcing function resolves a proposal that never reaches majority**: no timeout, no auto-escalation, no abstention rule, no participation floor, no override role. It stays visibly open until majority is reached or its author withdraws it. Any automatic resolution would be an incident-state change with no human behind it, which FR-026 forbids.
- **FR-031**: System MUST propagate an accepted verdict to all participants, and as an interruption to any participant working a contradicted line.

### Functional Requirements — Attach tiers

*Terminology note (2026-08-31): this spec uses **attach tier** throughout for the Full / Default /
Minimum choice, matching `data-model.md`'s `attachTier` field, `contracts/panel-daemon-ipc.md`'s
`attach` verb and Appendix A1. Earlier drafts of FR-032/FR-033 and the Key Entities list said
"attachment mode" for the same concept; the two are the same thing and only one term is used now.*

- **FR-032**: System MUST support at least three attach tiers offering decreasing instrumentation fidelity, and MUST function at the lowest. The lowest (Minimum) tier MUST be satisfied by the existing `landfall` CLI's current stdio-MCP tool server, unmodified — not a reimplementation.
- **FR-033**: System MUST let the investigator choose the attach tier per harness, and MUST state the tradeoffs including loss of the harness's native interface.
- **FR-034**: System MUST NOT hold the investigator's model credentials or sit in the path of model API traffic.
- **FR-035**: System MUST NOT modify the investigator's prompts or their agent's output; it may prepend context and it may interrupt.
- **FR-036**: System MUST NOT alter or remove the agent's own **pre-existing** tools and configuration; any entry Landfall Edge itself adds MUST be marked and exactly reversible per FR-044/FR-045. (Qualified 2026-08-31: read absolutely, this FR would forbid the Default tier's own mechanism — registering capture hooks in the harness's configuration file — which is precisely why the change-journal-and-reversal requirement in FR-044/FR-045 exists. The Full tier satisfies the pre-existing-configuration half by construction, since it declares Landfall's tool server on the session rather than editing anything on disk.)
- **FR-037**: In the highest-fidelity mode, system MUST be able to refuse a destructive action during an active incident, tell the agent why, and record the refusal. **In the Default tier** (Clarifications, 2026-08-31 follow-up — this is the concrete content of what Appendix A1's Default row previously left as "weaker guardrails"; A1's table now states the same rule): the system MUST enforce the same refusal **where the harness's lifecycle hooks can return a synchronous deny decision**, reusing that mechanism rather than inventing one — Claude Code's `PreToolUse` hook blocks a tool call on a non-zero exit (`specs/20260822-golang-cli-rewrite/inventory.md:279`) — and MUST **degrade to advisory-only** where the harness's hooks cannot deny: it may warn, notify and record, but not block. The tier a session is actually enforcing at MUST be visible to the investigator, so an advisory-only session is never presented as an enforcing one. Two limits hold on every harness at the Default tier and are the honest difference from the Full tier: hook coverage is per-event and typically shell-shaped, so a destructive action taken through a tool the hook never observes is unreachable; and the hook is a removable short-lived process, whereas the Full tier refuses from the proxy position the agent's traffic must pass through.
- **FR-038**: In the highest-fidelity mode, system MUST record every permission decision as an audit entry.
- **FR-039**: In the highest-fidelity mode, system MUST support handing a session to another investigator with context intact, transferring claims only on explicit confirmation. **Narrowed 2026-08-31 (`/speckit.plan`, item 3 of seven — T207): cross-machine handoff means Landfall RECONSTRUCTS context from its own authoritative timeline into a NEW local session on the incoming investigator's machine — it does not move an ACP session.** ACP exposes `session/load`/`resume`/`fork` and every target adapter advertises `loadSession` (5/5, verified T002), but the Claude adapter's resume path resolves against *that machine's* local transcript store via a locally spawned CLI binary, and there is **no wire format for moving a session to another laptop and no stable network transport to reach the first machine**. Same-desk shift change — one machine, two people — may use `session/load` directly. Anything across machines goes through Landfall's timeline, which is the authoritative record anyway (A7).
- **FR-040**: System MUST fall back to a working lower-fidelity mode if a higher one fails, and MUST NOT prevent the investigator from using their harness.

### Functional Requirements — Deployment

- **FR-041**: System MUST install unattended through standard managed deployment tooling.
- **FR-042**: System MUST start automatically on user login so it is running before an incident begins.
- **FR-043**: System MUST discover AI harnesses already installed and report which can be instrumented and at what fidelity.
- **FR-044**: System MUST mark every change it writes to another tool's configuration so it can be identified and reversed exactly.
- **FR-045**: System MUST fully reverse all such changes on uninstall and report what was removed.
- **FR-046**: System MUST run an end-to-end verification after setup against a synthetic incident.
- **FR-047**: System MUST support macOS only for v1 (current and prior two major releases); Windows is explicitly out of scope for this spec, an intended fast-follow (Clarifications, 2026-08-31).
- **FR-048**: System MUST update itself, or be updatable centrally, without per-machine manual intervention.

### Functional Requirements — Record

- **FR-049**: System MUST generate a post-incident record from the timeline without manual reconstruction. **The record is primarily a live view** (Clarifications, 2026-08-31 follow-up) — a query/page over the single existing post-incident projection, not a document someone has to produce. It is "generated" in the sense that it is a fold over events that already exist, so it is complete the moment the incident closes. **Exporting it to a file is additive and MUST be built over the platform's existing artifact-sharing mechanism** (`EDGE_AGENT_INTEGRATION.md` §9.2's `upload_artifact`, feature 025), never a separate export pipeline and never a second record: an exported file is a copy of the live view taken at a moment, carrying the same redaction (FR-051), and the live view remains the record of reference.
- **FR-050**: The record MUST name the humans responsible for each decision and separate their votes from agent evidence.
- **FR-051**: The record MUST NOT contain unredacted secrets or customer data, applying **the same ruleset as FR-009's live local capture redaction** — one policy enforced at capture time and again at export/view time, never two separately-maintained ones (Clarifications, 2026-08-31 follow-up). The scope is therefore exactly FR-009's: secrets, credentials and tokens; cloud credentials and signed URLs; configured customer identifiers and regulated-data patterns. A class outside that ruleset is out of scope by statement rather than by silence, which is what makes SC-007 falsifiable rather than aspirational.

### Functional Requirements — Chat bridge

*Added 2026-08-31 after `/speckit.analyze` finding D1: US8 had acceptance scenarios but no
Functional Requirements backing them. These formalize the behavior US8's scenarios already
describe; they introduce no new behavior. FR-056–FR-059 are the integration obligations the
constitution binds on every externally-facing integration.*

- **FR-052**: System MUST provide a bridge that posts significant incident entries into a connected chat channel, each carrying attribution identifying who or what produced it (US8 AS1). "Significant" is a bounded, loop-safe allow-list of entry types, not the whole timeline.
- **FR-053**: A vote cast from the connected chat workspace MUST count exactly once and MUST NOT duplicate a vote the same human cast elsewhere (US8 AS2). This is the same one-live-vote-per-human rule FR-028 states, applied across channels, and it holds only if the chat-workspace identity resolves to the same human identity a panel vote carries.
- **FR-054**: If the bridge is unavailable, all core incident functionality MUST continue unaffected (US8 AS3). No core path may block on, wait for, or fail because of the bridge, in either direction.
- **FR-055**: Where the chat workspace requires its own identity, everything Landfall posts MUST be attributable to a Landfall-owned workspace identity (US8 AS4), never to an individual participant's account.
- **FR-056** *(constitution v1.2.0 item 1)*: The public docs site MUST carry a customer-facing setup guide for the bridge — page, route, navigation/index entry — with a **visual walkthrough (annotated screenshots)** of the connection flow, not text instructions alone.
- **FR-057** *(constitution v1.2.0 item 2)*: The integration's read/query surface MUST reach the investigator agent through the platform's existing dynamic discovery mechanism (the signal/plugin catalog an agent enumerates at runtime), never hardcoded per-provider agent logic. **Recorded as N/A for this bridge, with the reason stated rather than left silent**: the bridge is an output sink plus a vote channel — it exposes no read/query surface an agent could enumerate, and Landfall does not read the workspace's message history. Item 2 becomes live the moment the bridge gains any read surface, at which point it is a requirement and not a note.
- **FR-058** *(constitution v1.2.0 item 4)*: The docs site's single "Integrations Architecture" page MUST be updated to describe this bridge, including its inbound vote path, rather than forking a parallel architecture description.
- **FR-059** *(constitution v1.4.0 item 5)*: The bridge MUST be exercisable locally, offline, without real third-party credentials — a locally replayable, signature-valid inbound payload fixture standing in for the real provider, so the inbound path is testable between releases without credential-bearing testing against a real workspace.

*Recorded position on constitution v1.2.0 item 3 (incident triggering), so its absence is not read
as an oversight: this bridge rides the v1.2.0 "Known gap" going-forward exemption for existing
comms providers (tracked as story #320) and does not take on incident triggering. The trigger
source list carries no chat-workspace provider today.*

### Key Entities

- **Incident**: The unit of investigation. Has a lifecycle, a severity, a set of participants, and an authoritative ordered timeline.
- **Timeline Entry**: An ordered, attributed record of something that happened — an action taken, an observation, a proposal, a vote, a verdict. Carries provenance and an ordering position.
- **Participant**: A human investigator joined to an incident. Holds identity, presence, claims, and delivery preferences.
- **Agent Session**: An investigator's AI harness session bound to an incident, with an attach tier and a capture stream.
- **LineClaim**: An assertion of ownership over a line of investigation. Exclusive; arbitrated centrally. **Named `LineClaim`, not `Claim`** — `libs/vetting` already defines a `Claim` as an evidentiary assertion with its own lifecycle, and both would appear in the same post-incident record and be imported into the same files; the rename avoids that collision and is settled in `data-model.md` and `tasks.md`. "Claim" remains the user-facing word for this entity only.
- **Proposal**: A statement awaiting a decision, typically that a resource is or is not implicated.
- **Agent Signal**: Evidence from an agent supporting or contradicting a proposal. Carries confidence and examined artifacts. Never counts toward quorum.
- **Human Vote**: A decision by an identified person. Counts toward quorum. One live vote per person per proposal.
- **Relevance Score**: The routing decision for a given event and participant, determining delivery urgency.
- **Local Mirror**: A participant's local copy of incident state, with a position marker for reconciliation.
- **Guardrail**: A rule constraining what actions agents may take while an incident is active.
- **Post-Incident Record**: The redacted account of the investigation and its decisions, served **primarily as a live view** over the single existing post-incident projection rather than as a produced document (Clarifications, 2026-08-31 follow-up). Exportable to a file as an add-on over the platform's existing artifact-sharing mechanism; the export is a copy of the record, never a second record.

---

## Success Criteria

- **SC-001**: An investigator joining an active incident sees current shared context within 5 seconds of joining, with no manual query.
- **SC-002**: 90% of an investigator's substantive investigation activity reaches the shared timeline without any deliberate reporting action.
- **SC-003**: A timeline change is visible to all other joined participants within 3 seconds.
- **SC-004**: Investigators receive no more than 4 interrupting updates per incident, measured across a full incident.
- **SC-005**: In post-incident survey, at least 80% of investigators report that interruptions they received were worth the interruption.
- **SC-006**: Duplicate investigation — two or more investigators independently pursuing an already-ruled-out line for more than 5 minutes — is reduced by 50% against the pre-Landfall baseline.

  **Measurement, defined 2026-09-01 (T211).** plan.md flagged rather than hid that this criterion had no baseline and no design partners. Half of that is now closed: the *measure* is defined, in code, as a pure fold over events that already exist (`apps/core-api/src/edge/edge-routing.report.ts`, reached through `EdgeRoutingService.report()`; asserted in `edge-routing.report.spec.ts`).

  A participant is **pursuing a ruled-out line** when all four hold: (1) the room ruled the line out (`line.ruled_out`); (2) they hold a `LineClaim` on it that outlives the rule-out; (3) it is the **only** line they hold, so their activity attributes to it without guessing; (4) they produce `edge.capture.summarized`/`edge.finding` activity after the rule-out, and the span from the rule-out to their last such activity exceeds **5 minutes**, measured on the control plane's own clock (`IncidentEvent.occurredAt`, `@default(now())` — the only clock every participant's events share; Appendix A7 still governs *order*, which is `seq`). **Duplicate investigation on a line** is two or more participants doing that independently on the same line.

  Three parts of that are load-bearing rather than incidental. **Condition 4 needs capture, not just the claim**: an unreleased claim is not evidence of work — claims auto-release only on lease expiry (T220), so until then a claim held by a sleeping laptop and one held by somebody typing are identical, and scoring on the claim alone would make SC-006 improvable by tightening a lease timeout. **Condition 3 refuses rather than improvises**: a capture carries no `lineKey`, so with two lines held the attribution would be a guess, and a guess reported as a measurement would let SC-006 be "improved" by people claiming more lines — those episodes are reported as `ambiguous-attribution` and excluded. **The denominator is published with the numerator**: 2 duplicated lines out of 3 and 2 out of 40 are not the same result.

  **The baseline is still owed, and it is a scheduling obligation rather than a coding one.** `report()` produces only the POST side. The PRE side must be captured from a pilot organisation's own incident history (their ticket/chat record), scored against the definition above, **before their first incident runs on Landfall** — after that there is no un-Landfall'd incident left to measure, and no amount of code recovers a baseline nobody took. Until a pilot exists, SC-006 has a defined measure and no comparison, which is the honest state and is stated here rather than left to be discovered.
- **SC-007**: Zero secrets or customer data appear in transmitted or exported content across a full test corpus.
- **SC-008**: Instrumentation adds no more than 200ms of perceived latency to any agent interaction.
- **SC-009**: A managed deployment to a clean machine completes with zero interactive input and zero per-machine manual configuration.
- **SC-010**: Uninstall leaves no residual configuration in any third-party tool, verified byte-for-byte against a pre-install snapshot.
- **SC-011**: With the control plane unreachable, an investigator can continue working and loses no captured activity to a transient partition, within a locally-retained spool sized for at least one full incident's capture volume (informed by observed real-incident event counts, see `research.md`). The bound is stated rather than implied: a spool is finite, and a partition long enough to exhaust it refuses new entries and tells the investigator what was refused rather than silently discarding findings.
- **SC-012**: If Landfall fails entirely, 100% of investigators can continue using their AI harness normally.
- **SC-013**: A post-incident record is available within 2 minutes of incident closure and requires no manual reconstruction. **"Available" is measured against the live view being queryable and complete** (Clarifications, 2026-08-31 follow-up), not against a file existing; the add-on export path is not what this bound governs.
- **SC-014**: Every decision in every post-incident record names an accountable human.
- **SC-015**: An investigator can complete their first incident having read no documentation.

---

## Assumptions

- Investigators are experienced engineers who already use an AI coding harness daily and have strong preferences about it.
- Incidents involve between 2 and 10 concurrent human investigators.
- Incident response is already a mode switch; investigators are willing to have an additional window open during an incident, but not to abandon their agent.
- The organization already has a paging system. Landfall consumes pages; it does not replace paging.
- Responder machines are organization-managed and support standard software deployment tooling.
- Investigators have network access to the control plane most of the time, and partitions are transient rather than sustained.
- Agent harnesses will change frequently; attachment must tolerate harness upgrades without a Landfall release.

---

## Dependencies

- The existing `landfall` CLI (`landfalls-ai/landfall-cli`), kept as-is, which continues to satisfy the Minimum attach tier standalone.
- `libs/vetting` (features 029/034), whose human-required quorum primitive (`tallyPositions`/`meetsCorroborationQuorum`) the Proposal/Agent-Signal/Human-Vote model (US4) is expected to extend rather than duplicate — confirm scope during `/speckit.plan` research.
- An existing incident source that opens incidents and pages responders.
- An identity system that can attribute votes and decisions to named humans.
- Third-party AI harnesses whose interfaces are outside Landfall's control and may change without notice.
- Managed deployment tooling operated by the customer.
- The control plane is Landfall-hosted SaaS, matching the rest of the product (Clarifications, 2026-08-31); customer self-hosting is not in scope for v1.
- **Deferred, not blocking `/speckit.plan`** (Clarifications, 2026-08-31): whether endpoint security tooling in target environments requires allowlisting for a command-executing desktop app. Lower architectural impact than the resolved items above — it doesn't change any FR or the data model, only gates when the Full tier (US6) can roll out to a specific customer. Resolve during Full-tier pilot planning, per Appendix A9.

---

## Out of Scope

- Replacing the paging or alerting system.
- Building or hosting an AI agent. Investigators bring their own.
- Sitting in the path of model API traffic or holding model credentials.
- Automated remediation. Landfall observes, shares, and constrains; it does not act on infrastructure.
- Mobile clients.
- Voting inside the AI harness's own terminal interface. Decisions happen in the Landfall panel or a bridged chat workspace.
- Migration of historical incidents from the previous mechanism.
- Support for harnesses that expose no instrumentation surface beyond the minimum tier.

---

## Appendix A — Technical Constraints

*Not user requirements. These are settled architectural decisions that constrain the implementation plan, recorded here so `/speckit.plan` inherits them rather than re-deciding them.*

**A1. Three attach tiers, chosen by the investigator, ordered by fidelity and not by quality of experience.**

| Tier | Mechanism | Gains | Costs |
|---|---|---|---|
| Full | Landfall Edge proxies the Agent Client Protocol (ACP) between an ACP client and the harness's ACP adapter | Complete capture, protocol-level interrupt, command guardrails, session handoff, zero-config tool wiring | Investigator loses their harness's native interface |
| Default | Harness lifecycle hooks plus Landfall Edge's own tool server | Automatic capture, turn-boundary delivery, hook-based refusal where the harness's hooks can deny | No interrupt; guardrails reach only what the hooks observe, and degrade to advisory-only on a harness whose hooks cannot deny (FR-037) |
| Minimum | The existing `landfall` CLI's tool server, unmodified — no new component | Works everywhere, already shipped | Pull-only; depends on the agent choosing to read |

Only the Full and Default tiers are new build for this spec. Minimum is satisfied by the CLI as it exists today.

**A2. Position.** In the full tier Landfall is a transparent proxy: it **presents itself as an agent toward the investigator's editor, and functions as a client toward the harness adapter**. It is never the agent itself.

> **Corrected 2026-08-31 (`/speckit.plan`, item 1 of seven — T207).** This appendix originally had the two roles the other way round ("speaks the client role toward the investigator's editor and the agent role toward the harness adapter"). ACP's own normative Proxy RFD says the opposite: *"Toward the client: The proxy presents itself as an agent… Toward the agent: The proxy functions as a client."* Every data-flow decision built on the original wording would have been inverted, which is why this is corrected in the spec rather than only in the plan. Related, and recorded so the buy/build claim is honest: **ACP v1 defines no proxy role.** Grepping `@agentclientprotocol/sdk@1.4.0` for `proxy/` returns zero methods across `schema/schema.json`, `schema/v2/schema.unstable.json` and all of `dist/`, and `Conductor` appears zero times. The forwarding layer between `AgentSideConnection` and `ClientSideConnection` is **ours to write and to test**, not a standard role being filled.

**A3. Extension channel.** Incident state travels in ACP's extension mechanism, not smuggled into prompt text.

> **Corrected 2026-08-31 (`/speckit.plan`, items 2 and 2b of seven — T207). Two corrections, one of which changes the design rather than the wording.**
>
> **(2) "Clients that do not understand these must continue to work" holds for custom NOTIFICATIONS only.** An unrecognized custom **request** MUST be answered with JSON-RPC `-32601` (`sdk/dist/jsonrpc.js:1007`). Never send a custom request toward a peer whose capability is unconfirmed. Relatedly, `_meta` is a direct property on **195 of the schema's 265 `$defs`**, not on all of them — every type this design touches carries it, but the blanket claim is false.
>
> **(2b) `_meta` does not reach the model, so it cannot be the carrier.** In `@agentclientprotocol/claude-agent-acp@0.70.0` — the lead launch adapter — `promptToClaude()` (`dist/acp-agent.js:6101`), the function that turns an ACP prompt into what the model sees, **iterates `prompt.prompt` only and never reads `_meta`**. The `prompt()` handler (`:973`) reads `params._meta` at exactly two points (`agentFileChangeReportRequestId` `:997`, `steering.idleBehavior` `:1147`) with no generic passthrough, so an unknown key is **silently discarded** — US1/US3's entire shared-context payload would have been dropped with no error anywhere. **The carrier is a `ContentBlock::Resource` on `prompt[]`**, which the ACP schema itself nominates for this purpose, gated on `promptCapabilities.embeddedContext`, and rendered by the adapter to the model as a fenced `<context ref="…">…</context>` block (`:6125-6136`). `_meta` is retained as a machine-readable duplicate and is **never the only copy**. Two further adapter-read mechanisms are in scope and were missed by the first pass: **`_session/steering`** (advertised at `InitializeResponse._meta.steering.supported`) injects into a **running** turn at `priority: "now"` — so `session/cancel` is *not* the only hard stop — and **`_meta.systemPrompt` at `session/new`** carries standing session framing. See `contracts/acp-extension.md` §0 Correction 3, §1, §2 and §3.
>
> **Capability coverage is now measured, not assumed (T002, 2026-08-31).** Against running adapters: `embeddedContext` is **true** on Claude Agent 0.70.0, Codex 1.7.0, Gemini CLI 0.57.0 and GitHub Copilot 1.0.82, and **false on Cursor 2026.08.11**; `_meta.steering.supported` is **true on Claude Agent and Codex only**. A harness advertising neither still attaches, but delivers **`available-on-read` only** — a materially different experience, and the reason FR-019's interrupt triggers must be capability-branched per session rather than written once against steering. Full matrix: `research.md` R2.

**A4. Adapters are external.** The per-harness ACP adapters are third-party packages the application installs and keeps current. Landfall does not fork or vendor them.

**A5. Panel before room.** The desktop application ships first as an always-on companion panel — timeline, claims, presence, votes, notifications — alongside the investigator's existing tools. An embedded agent session is a later mode, not the entry point.

**A6. Local-first read path.** Every read an agent performs hits the local mirror, never the network directly, so a partition degrades to stale rather than hanging a tool call.

**A7. Ordering.** The control plane assigns the authoritative sequence. Local timestamps are advisory. Reconnection replays from the participant's last seen position.

**A8. Chat bridges are integrations, not hosts.** Bridging into a team chat workspace is an output sink and vote channel. Landfall's state lives in Landfall.

**A9. Verify before planning.** *(Discharged 2026-08-31 by T002 and T003 — see `research.md` R2's adapter-capability matrix and R6's Default-tier capture-hook verification. Both were run against **running** adapters and shipped harness binaries, not documentation. The one product-affecting finding: Cursor does not advertise `embeddedContext`, so it attaches at `available-on-read` only.)* Confirm current ACP adapter coverage and behavior for each target harness, and whether the harnesses investigators actually use support the full tier at all. Adapter fidelity varies — some wrap a vendor SDK rather than the tool's own interface, which changes what the investigator experiences. Also re-verify `specs/OPEN-WORK.md`'s recorded gap that ACP has no network transport (the reason feature 033 was killed) against this spec's design, where the ACP proxy runs locally and network transport is Landfall Edge's own control-plane connection, not ACP itself — confirm this distinction actually holds before committing to Appendix A1's Full tier.

**A10. Quorum reuse, not reinvention (operator-directed 2026-08-31).** `libs/vetting/src/quorum.ts` (features 029 quarantine + 034 admission-gate, currently default-OFF via `ADMISSION_GATE_ENABLED`) already implements the distinct-actor, human-required corroboration primitive — `tallyPositions` and `meetsCorroborationQuorum` — that US4's Proposal/Agent-Signal/Human-Vote model needs. `/speckit.plan`'s research phase MUST evaluate extending this primitive for FR-024–031 before proposing a new implementation, per the constitution's buy/reuse-over-build principle. Record what would have to change (it currently tallies positions on flagged context items, not on implicated-resource proposals) and why extending it is or is not viable, rather than silently building a parallel quorum system.

> **Corrected 2026-08-31 (`/speckit.plan`, item 4 of seven — T207; the matching correction on the Clarification above is already applied there).** This appendix, as written, overstates the fit: `libs/vetting`'s primitive is **not** the rule FR-025/FR-030 need. `meetsCorroborationQuorum` (`quorum.ts:113-115`, asserted as *desired* behaviour at `quorum.spec.ts:131-133`) counts **agents toward the raw supporter total** and merely requires that **≥1 human be among** the supporters. FR-025 excludes agent signals from quorum **entirely**, and FR-030's denominator is *currently-joined humans*. A plan reader taking A10 at face value would reuse the wrong function on the assumption the rules match. The directive itself stands — evaluate reuse before building — and `/speckit.plan` did: `quorum.ts` is extended **additively** (an opposition-side kind split on `ActorTally`), and `meetsCorroborationQuorum` is deliberately **NOT** parameterized, because two callers with genuinely different rules sharing one predicate is how the drift starts. See `research.md` R3 and `data-model.md` §6.

---

## Appendix B — Suggested build order

Derived from priority and dependency, offered as input to `/speckit.tasks`.

1. Control plane: incident, timeline, ordering, reconnection (US1)
2. Edge daemon and local mirror (US1)
3. Desktop panel: timeline, presence, claims (US1)
4. Default-tier attach: hooks and tool server (US2)
5. Capture pipeline with local redaction (US2)
6. Relevance router and three-tier delivery (US3)
7. Proposals, agent signals, human votes, claims arbitration (US4)
8. Packaging, discovery, managed deployment, verification, uninstall (US5)
9. Full-tier ACP proxy and guardrails (US6)
10. Post-incident record (US7)
11. Chat bridges (US8)

Stories 1 through 3 constitute a shippable product. Everything after 8 is additive.
