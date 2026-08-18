# Feature Specification: Beacon Real-Time Chat & Code-Context Investigator

**Feature Branch**: `20260818-202035-beacon-chat-code-context`
**Created**: 2026-08-18
**Status**: Draft
**Input**: User description: "Beacon becomes a real conversational investigator, with richer code-context tooling, building on the just-shipped GitHub source-control integration (specs/20260818-github-repo-integration) and live-tested against a real incident. Real LLM-backed chat (no templating), address-by-name mention detection, Beacon reachable inside a sub-investigation, a dedicated code-finding widget, and auto-mapping repos to services on GitHub connect with the mapping remembered in Org Memory (Grandbo)."

## Why now

This feature was born from a live investigation, not a design exercise. Connecting the just-shipped GitHub integration (`specs/20260818-github-repo-integration`) to a real Datadog-sourced incident and asking Beacon direct follow-up questions surfaced two things in the same session: Beacon's chat replies are template-only and silently drop any question that isn't phrased as a literal question or the exact string `@agent` — even when addressed by its own product name — and the GitHub integration itself has no way to teach Beacon which repository a service lives in during a live investigation, only when an alert first triggers an incident. Both were found operating the product as a real user would, not by reading the code in the abstract.

## Clarifications

### Session 2026-08-18

- Q: US1 asks for "real LLM-backed chat" while feature 026's original design deliberately bounded cost/rate by keeping most replies templated — should EVERY human chat message in an open incident now trigger a real agent turn, or only ones that pass some directed-at-Beacon gate? → A: Only messages that pass the (fixed, US2) directed-at-Beacon gate trigger a real agent turn — an incident's general chatter between humans still never invokes the agent, exactly as today. This keeps the cost surface bounded by the same mechanism that already exists (the gate), rather than removing it; US1's rate cap is an additional bound on top, for the case where a room addresses Beacon rapidly.
- Q: US5's auto-mapping investigation — should it require human approval before running, or run automatically the instant the GitHub connection completes? → A: Runs automatically, immediately after a successful GitHub connection (no incident, no human approval gate) — it is read-only (code search/browse, no incident/company data touched) and produces a proposal an admin still reviews before it's treated as authoritative, the same "agent proposes, human keeps final say" posture as every other agent output in this product.
- Q: US4's code-finding widget — should it fetch the file content live when rendered, or embed the snippet captured at finding-time? → A: Embed the snippet captured at finding time (matching how every other widget in this product already works — rendered from the event that requested it, not a live re-fetch on every view) with the permalink as the live-truth reference if a viewer wants the current state of that line.
- Q: US2's exact rule for "addressed directly by name" versus a passing mid-sentence mention — what should count as a direct address? → A: "Beacon" as the first word/token of the message (optionally followed by `:` or `,`), mirroring how the existing `@agent` mention is matched today. A mid-sentence mention (e.g., "Beacon already checked that, right?" said to a teammate) does not trigger a reply.
- Q (raised by the mandatory senior design review, 2026-08-18): the existing chat-reaction gate (`reaction-policy.ts`'s `isQuestionOrMention`) is broader than "directed at Beacon" — it already fires on almost any message ending in `?` or starting with a common interrogative word (who/what/when/.../status/update), so "ordinary chatter stays free of agent involvement, exactly as today" (original FR-002) is not an accurate description of today's gate, and reusing it unchanged as the real-LLM trigger would turn a large share of ordinary room questions into real, costed LLM turns — not "directed at Beacon" in the sense US1/US2 mean. Should the real-agent-turn path keep that broad gate, or narrow it? → A: Narrow it. The real-agent-turn path (this feature) fires ONLY on an explicit direct address: "Beacon" as the message's leading token (FR-004's rule), or the literal `@agent` substring. A message that merely ends in `?` or opens with an interrogative word, without one of those two explicit forms, is no longer sufficient on its own to trigger a reply under this feature — closing the actual cost/scope gap the review surfaced, and matching this feature's own "address Beacon directly" framing (US2) more literally than the original broader inheritance did.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A direct question to Beacon gets a real answer (Priority: P1)

As a team member investigating an incident, when I ask Beacon a direct follow-up question mid-investigation — including one that requires it to go look at something it hasn't already reported on — I want a genuine answer grounded in a fresh look at the evidence, not a canned recombination of what it already said.

**Why this priority**: This is the single most damaging gap found live: a direct, reasonable follow-up question got silently no answer at all, in the same conversation where an earlier, differently-phrased question DID get a reply — making the product look broken rather than merely limited. Nothing else in this spec matters if the foundational chat interaction doesn't work.

**Independent Test**: In an open incident with an existing investigation, ask Beacon (via the fixed mention gate from US2) a follow-up question that requires new information not already in any existing finding (e.g., "check X specifically"). Verify Beacon's reply reflects genuinely new investigation — citing a source/tool result that did not exist in the timeline before the question was asked — not a rephrasing of prior findings. Verify a second, unrelated human's ordinary chat message in the same incident does NOT trigger this behavior (the directed-at-Beacon gate still applies).

**Acceptance Scenarios**:

1. **Given** an open incident with a concluded initial investigation, **When** a team member asks Beacon a follow-up question requiring new evidence, **Then** Beacon's reply is grounded in freshly-gathered evidence from that question, visibly distinct from a rephrasing of the existing hypothesis/findings.
2. **Given** the same scenario, **When** the reply is posted, **Then** it is clearly attributed as the agent's own live response (not marked as a template), and cites what it looked at.
3. **Given** a human posts an ordinary chat message not directed at Beacon, **When** the message lands, **Then** no agent turn is triggered and no reply is posted — general room chatter stays free.
4. **Given** several people address Beacon in rapid succession, **When** the rate exceeds a bounded per-incident cap, **Then** later requests are visibly deferred or coalesced rather than each spawning its own full investigation turn, and the room is told this is happening rather than left to wonder why nothing arrived.
5. **Given** Beacon's live turn fails or times out, **When** that happens, **Then** the room receives an honest "couldn't complete that" message rather than silence.

---

### User Story 2 - Addressing Beacon by its own name works (Priority: P1)

As a team member, I want to address the investigating agent by the name the product actually calls it — "Beacon" — and have that reliably reach it, the same way an explicit `@agent` mention already does, so I don't have to remember an internal keyword that doesn't match what's on screen.

**Why this priority**: Directly caused the User Story 1 failure mode observed live — a message addressed "Beacon: ..." was silently ignored because only the literal string `@agent` counted as a mention. Small in scope, but blocks trust in the whole conversational surface until fixed. Tied for top priority with US1 because US1's gate depends on this.

**Independent Test**: In an open incident, send a message that names Beacon as its first word (e.g., "Beacon, check X" or "Beacon: do Y"), not phrased as a question. Verify it reliably triggers a reply. Send a separate message that mentions "Beacon" mid-sentence, is not phrased as a question, and contains no `@agent` (e.g., "I think Beacon already covers this case in its usual sweep" said to a teammate). Verify it does NOT trigger a real agent turn, since it isn't a direct address by the rule below and doesn't independently qualify via the narrowed FR-002/FR-004 gate. (Note: a mid-sentence mention that also happens to end in `?` is excluded from this test on purpose — per FR-002's senior-review clarification, a bare question no longer independently triggers a real turn under this feature, so it would not be a useful negative example either way.)

**Acceptance Scenarios**:

1. **Given** an open incident, **When** a team member sends a message whose first word/token is "Beacon" (optionally followed by `:` or `,`), not phrased as a question and without `@agent`, **Then** it reliably triggers the same reaction path as an explicit `@agent` mention does today.
2. **Given** an open incident, **When** a team member sends a message that mentions "Beacon" mid-sentence rather than as its first word, **Then** no reply is triggered by that mention alone — it is treated as room chatter, not a direct address, unless it independently qualifies via `@agent` or the existing question pattern.
3. **Given** the war room's first-run state or a persistent visible hint, **When** a team member looks for how to talk to the agent, **Then** they find a clear, short explanation of how to address Beacon directly (leading with its name), distinct from how the organization's cross-incident memory (Grandbo) is referenced (Grandbo is not a chat participant in this room).
4. **Given** the existing `@agent` and question-mark/interrogative patterns, **When** either occurs, **Then** they continue to work exactly as before — this story is additive, not a replacement.

---

### User Story 3 - Beacon is reachable inside a sub-investigation (Priority: P2)

As a team member working a durable sub-investigation, I want to ask the same investigating agent direct questions within that sub-investigation's own conversation, scoped to what that sub-investigation is about, so I'm not forced back to the main room to get help.

**Why this priority**: Real value once US1/US2 exist, but a sub-investigation is already a narrower, secondary surface — this extends an interaction pattern rather than establishing one.

**Independent Test**: Open a durable sub-investigation. Address Beacon directly within it using the same US2 mention convention. Verify a real, freshly-grounded reply lands in that sub-investigation's own conversation, and that it is scoped to that sub-investigation's own context (does not silently answer from or leak into the parent room's unrelated findings).

**Acceptance Scenarios**:

1. **Given** an open sub-investigation, **When** a team member addresses Beacon directly within it, **Then** a real, freshly-grounded reply is posted into that sub-investigation's own conversation.
2. **Given** a sub-investigation's own scope (its own subset of the incident), **When** Beacon replies there, **Then** the reply and any evidence it gathers are scoped to that sub-investigation, not silently blended with the parent room's separate findings.
3. **Given** the same rate/cost bounds as US1, **When** applied inside a sub-investigation, **Then** they apply per sub-investigation, not as a separate unbounded surface.

---

### User Story 4 - A dedicated widget for a code-level finding (Priority: P2)

As a team member reviewing the investigation canvas, when Beacon identifies a specific code issue, I want a dedicated widget showing the actual code (the relevant lines, not just a description) with a live link back to the exact commit/file/line on GitHub, so I can see and act on the finding without leaving the room.

**Why this priority**: High value for the core "trace the incident to the code" promise of the GitHub integration, but the existing chat-message badge (shipped with the GitHub integration) already carries the same link — this is a richer presentation of information the product can already produce, not a new capability.

**Independent Test**: Have Beacon (or a joined edge agent) post a code-level finding with a code reference. Verify a distinct widget appears on the canvas (not just a chat-message badge) showing the code snippet, the specific line(s) highlighted, and a working link to the exact commit/file/line on GitHub. Verify a finding with no code reference does not spawn this widget type.

**Acceptance Scenarios**:

1. **Given** Beacon posts a finding that cites a specific file and line range in a connected GitHub repository, **When** the finding lands, **Then** a dedicated code-finding widget appears on the canvas showing that snippet and line range.
2. **Given** the widget is showing, **When** a viewer follows its GitHub reference, **Then** it opens the exact commit/file/line the finding was based on (pinned to that commit, not a moving branch reference).
3. **Given** a finding with no code reference, **When** it's posted, **Then** no code-finding widget is created for it — this widget type is additive, not a replacement for other finding presentations.
4. **Given** multiple code findings during one investigation, **When** they're posted, **Then** each gets its own widget (or a consolidated view groups them legibly) — no finding's code reference is silently dropped.

---

### User Story 5 - GitHub connecting triggers an automatic repo-to-service mapping, remembered going forward (Priority: P3)

As an org admin who just connected GitHub, I want the platform to automatically figure out which repository (or part of a monorepo) each of my known services lives in, instead of me having to hand-enter every mapping, and I want that knowledge to persist so every future investigation benefits from it immediately.

**Why this priority**: Directly closes the exact gap found live (Beacon guessing an incident's service name as if it were the repo name and 404ing against GitHub) — but it's an automation layer on top of the manual mapping capability that already ships with the GitHub integration, which remains available as a fallback/override. Lower priority than US1-US4 because a connected organization is not blocked without it; it's materially better with it.

**Independent Test**: Connect GitHub for an organization with at least one known service and no manual repository mapping configured. Verify an automatic, read-only exploratory pass runs shortly after connection completes, without requiring a human to start it. Verify its resulting service→repository mapping is durably stored and immediately available to the next investigation (a subsequent incident on a mapped service resolves its repository correctly, with no guessing). Verify the mapping is also visible/citable as organizational memory, not only held for the agent's own internal use.

**Acceptance Scenarios**:

1. **Given** a fresh GitHub connection completes for an organization with existing known services, **When** the connection finishes, **Then** an automatic, read-only exploratory pass begins without requiring a human to trigger it.
2. **Given** that pass completes, **When** it finds a confident match between a known service and a repository (or a path within a monorepo), **Then** the mapping is durably stored and immediately usable by the next investigation touching that service.
3. **Given** the automatic mapping produces a LOW-confidence or ambiguous result for a given service, **When** that happens, **Then** it is surfaced to an admin for confirmation rather than silently guessed and stored as fact — an uncertain automatic mapping must never look identical to a human-confirmed one.
4. **Given** an admin has already manually mapped a service (the existing capability), **When** the automatic pass runs, **Then** it does not silently overwrite that manual mapping.
5. **Given** the resulting mapping, **When** a later, unrelated investigation asks "what do we know about this service," **Then** the repository mapping is retrievable as part of the organization's durable memory, not only as an internal detail of the GitHub connection.

### Edge Cases

- What happens when Beacon is addressed directly but the incident has closed since the investigation started? No reply is triggered — the existing "reactions only run while open" lifecycle rule is unchanged by this feature.
- What happens when two people address Beacon with conflicting instructions within the same rate window? Both are honored in order if within the bound; the one that would exceed the bound is deferred/coalesced per US1's scenario 4, never silently dropped without explanation.
- What happens when the automatic repo-mapping pass (US5) finds NO plausible match for a known service at all? It records that honestly (no mapping found) rather than guessing — a service with no match behaves exactly as it does today (falls back to search), and is not treated as a failure requiring admin attention unless the org asks to see mapping status.
- What happens when a code-finding widget's cited commit is later force-pushed away? The widget's link may 404 — this is the same, already-accepted tradeoff the existing code-reference badge has (the permalink documents what the agent actually saw at the time), not a new problem this feature introduces.
- What happens if a user addresses Beacon by name inside a sub-investigation whose own topic has nothing to do with the main incident? The reply is scoped to that sub-investigation's own context per US3 — Beacon does not pull in or leak the parent room's separate findings just because the same underlying agent identity answers both.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: A human chat message that passes the directed-at-Beacon gate (FR-004) in an open incident MUST trigger a genuine agent turn capable of fresh tool use and reasoning, not only a recombination of the timeline's existing findings/hypothesis/proposal.
- **FR-002**: A human chat message that does NOT pass the directed-at-Beacon gate MUST NOT trigger a real agent turn. Per the senior-review clarification above, the directed-at-Beacon gate for a REAL agent turn is narrower than today's pre-existing chat-reaction trigger: only an explicit direct address (FR-004's leading "Beacon" token, or the literal `@agent` substring) qualifies — a message that merely ends in `?` or opens with an interrogative word, with neither explicit form present, does NOT by itself trigger a real agent turn under this feature.
- **FR-003**: The system MUST bound the rate/volume of real agent turns per incident per unit time, so a burst of directed messages cannot produce unbounded cost or flood the room; requests beyond the bound MUST be visibly deferred or coalesced, never silently dropped.
- **FR-004**: The directed-at-Beacon gate for a real agent turn MUST recognize the agent's own product name ("Beacon") as a valid direct address when it is the first word/token of the message (optionally followed by `:` or `,`), in addition to the existing literal `@agent` substring — both forms MUST trigger a real agent turn. A mid-sentence mention of "Beacon" that is not the message's first word/token MUST NOT by itself count as a direct address. The pre-existing bare question-shaped trigger (ends in `?`, or opens with an interrogative word, with neither explicit form present) MUST NOT by itself trigger a real agent turn under this feature (narrowed per the senior-review clarification above) — it MAY continue to receive the prior template-based handling unchanged, or be retired, as an implementation decision for planning/tasks, so long as it never silently becomes a real, costed LLM call.
- **FR-005**: The war room MUST provide a clear, discoverable explanation of how to address Beacon directly, and MUST distinguish this from how the organization's cross-incident memory (Grandbo) is referenced, so a user does not conflate "asking the agent something new" with "looking up what the organization already remembers."
- **FR-006**: A genuine agent reply (FR-001) MUST be clearly, visibly attributed as such — distinguishable from the prior template-based replies this feature replaces — and MUST cite what evidence/tool use it is grounded in.
- **FR-007**: If a genuine agent turn fails or times out, the room MUST receive an honest failure message rather than silence.
- **FR-008**: A durable sub-investigation MUST support the same directed-at-Beacon interaction (FR-001, FR-004) within its own conversation, scoped to that sub-investigation's own context, without leaking into or pulling from the parent room's separate findings.
- **FR-009**: The rate/volume bound (FR-003) MUST apply per sub-investigation independently, not as a shared unbounded pool across every sub-investigation of one incident.
- **FR-010**: When a finding cites a specific file and line range in a connected source-control repository, the system MUST be able to render a dedicated code-finding widget distinct from the existing chat-message code-reference badge, showing the code snippet, the cited line(s), and a link to the exact commit/file/line.
- **FR-011**: The code-finding widget's snippet MUST be captured at finding time (not re-fetched live on every view), while its link MUST always resolve to the exact commit the finding was based on.
- **FR-012**: A finding with no code reference MUST NOT produce a code-finding widget — this widget type is strictly additive.
- **FR-013**: The moment an organization's GitHub connection completes successfully, the system MUST automatically begin a read-only exploratory pass to map the organization's known services to the connected repository/repositories, without requiring a human to trigger it and without touching any incident or company data beyond code/repository structure.
- **FR-014**: A confident automatic service→repository mapping MUST be durably stored and immediately usable by any investigation on that service from that point forward.
- **FR-015**: A low-confidence or ambiguous automatic mapping result MUST be surfaced to an org admin for confirmation, and MUST NOT be stored or treated as an authoritative mapping until confirmed — it must never be visually or functionally indistinguishable from a confirmed mapping.
- **FR-016**: The automatic mapping pass MUST NOT overwrite a mapping an admin has already entered manually.
- **FR-017**: A stored service→repository mapping (automatic or manual) MUST be retrievable as part of the organization's durable cross-incident memory, not solely as an internal detail invisible outside the GitHub connection's own configuration.
- **FR-018**: Every requirement above MUST continue to honor this product's existing guardrails unchanged: remediations remain propose-only, every claim/reply carries provenance, tenant isolation holds under every new read/write path this feature introduces, and quarantined/unadmitted context is never surfaced through any new surface this feature adds.

### Key Entities *(include if feature involves data)*

- **Agent Turn Record**: one genuine, tool-using agent response to a directed chat message — distinct from the retired template-reply record it replaces; carries what it was grounded in (tool results/evidence) and which message it answered.
- **Code Finding Widget**: a canvas widget referencing an existing finding's code reference (owner/repo/ref/path/line range/permalink, from the already-shipped `codeRef` shape) — the widget is a presentation of that data, not a new data model.
- **Service→Repository Mapping (automatic)**: an entry equivalent in shape and effect to the existing manually-entered mapping, distinguished by its provenance (automatic pass vs. admin-entered) and, while unconfirmed, by a distinct pending/needs-confirmation state.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A team member addressing Beacon by name, in any of the three supported forms (name, `@agent`, or a question), receives a reply in 100% of attempts during an open incident, versus the current gap where addressing it by name alone fails silently.
- **SC-002**: A genuine follow-up question that requires new evidence produces a reply grounded in freshly-gathered evidence, verified by the reply citing at least one piece of evidence not present in the timeline before the question was asked, in 100% of sampled cases.
- **SC-003**: Real agent-turn volume per incident stays within the configured bound under a burst of 10+ rapid directed messages, with 100% of over-bound requests visibly deferred/coalesced rather than silently dropped.
- **SC-004**: A durable sub-investigation supports the same direct-address interaction with a reply latency and grounding quality indistinguishable from the main room, in 100% of sampled cases.
- **SC-005**: 100% of findings carrying a code reference produce a code-finding widget showing the correct snippet, line range, and a working link to the exact cited commit.
- **SC-006**: For an organization with at least one known service, an automatic repo-to-service mapping attempt begins within 5 minutes of a successful GitHub connection, with no human action required to start it.
- **SC-007**: Once a confident automatic mapping is stored, the next investigation touching that service resolves its repository correctly on the first attempt — zero guess-and-404 attempts against GitHub for a mapped service.
- **SC-008**: Zero automatic, unconfirmed mappings are ever presented as indistinguishable from an admin-confirmed mapping, verified in a review of the mapping list.

## Assumptions

- "Beacon" is treated as the product's own stable, user-facing name for the investigating agent throughout this feature; if that branding changes later, the mention-detection and in-room guidance (FR-004/FR-005) update together, not independently.
- The rate/cost bound in FR-003/FR-009 reuses the same spirit (a bounded number of reactions per unit time per scope) as the mechanism this feature replaces, applied to genuine agent turns instead of template renders — the exact numeric default is an implementation decision for planning, not a product decision this spec makes.
- Grandbo (the org's cross-incident memory) is assumed to already provide a durable, retrievable store this feature's automatic mapping (US5) and in-room guidance (US2) can write to and reference, per its own separately-shipping specification — this feature does not redesign that store.
- The existing manual service→repository mapping capability (shipped with the GitHub integration) remains the correct path for an admin to override or hand-enter a mapping the automatic pass got wrong or didn't attempt; this feature does not remove it.
- US1/US2 are the smallest, most directly bug-motivated, independently shippable increment of this spec; US3-US5 may ship as later increments of the same feature or be split into a follow-on spec if planning finds them independent enough to warrant it.
