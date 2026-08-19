# Feature Specification: Org-Editable Agent Definitions (Beacon)

**Feature Branch**: `20260819-011935-beacon-agent-definitions`
**Created**: 2026-08-19
**Status**: Draft
**Input**: User description: "the org ability to control its agents definitions, landfalls should provide default system aka beacon definition but the user should be able to adjust its definitions to his likeing." (monday.com epic 3170321334, 4 linked tasks: 3170313817 guardrail the editable surface, 3170319149 per-org override editor with revert-to-default, 3170336139 publish the default agent definition read-only, 3170336084 scope editability per agent role)

## Scoping Note

Today, exactly **one** agent role in this codebase has an LLM system prompt/persona at all: the
Diagnosis Agent ("Beacon"), a single hardcoded constant (`libs/diagnosis-agent/src/system-prompt.mjs`,
`SYSTEM_PROMPT`), interpolated unchanged into every investigation regardless of organization. The
epic's fourth task assumed three distinct editable agent roles — diagnosis, "chat-reactive," and
"manager brief." Verified directly against source: the chat-reactive auto-reply mechanism
(`chat-reaction.service.ts`) makes **no model call at all** — it fills a fixed string template and
stamps `disclosedAsTemplated: true` specifically so the room can tell it apart from a real agent
reply; the manager brief (`incident-reader.ts`'s `managerBrief()`) is a deterministic data
composition function, not an LLM invocation either. Neither has a persona or instructions to edit.
This feature's per-role scoping is therefore: the Diagnosis Agent is the one real target; the other
two are recorded as out of scope because there is nothing there to make editable, not silently
dropped.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Anyone can see exactly what Beacon does by default (Priority: P1)

Today there is no way, anywhere in the product, to see what instructions actually drive the
investigating agent. An org admin (or a curious member) opens a "Beacon" definition view and reads
the platform's actual default system prompt — not a marketing description of it, the real thing
that runs.

**Why this priority**: Every other story in this feature depends on this existing first — an org
can't meaningfully "adjust to their liking" something they've never seen, and publishing it
read-only is a precondition for a safe editor (Story 2) to reference.

**Independent Test**: Load the definition view with no org customization saved; the text shown is
byte-identical to the real `SYSTEM_PROMPT` constant that actually runs.

**Acceptance Scenarios**:

1. **Given** an org that has never customized anything, **When** any member opens the Beacon
   definition view, **Then** they see the platform's real default instructions, not a summary or
   paraphrase.
2. **Given** the default definition view, **When** a reader looks for the security/tool-access
   rules, **Then** those rules are visibly present and clearly marked as fixed, not part of
   anything editable.

---

### User Story 2 - An org admin adds their own investigation guidance (Priority: P1)

An org admin wants Beacon to know things specific to their environment — house terminology, which
systems matter most, a tone preference — without losing anything the default already does well.
They write custom instructions in an editor; from then on, every investigation for their org runs
with those instructions layered alongside the unchanged default, not instead of it.

**Why this priority**: This is the feature's actual ask ("adjust to his liking") and the
highest-value story — but it depends on Story 1's definition existing to edit against.

**Independent Test**: Save custom instructions for an org, trigger an investigation, and confirm
the resulting system prompt contains both the org's text and the complete unmodified default.

**Acceptance Scenarios**:

1. **Given** an org admin writes custom instructions and saves, **When** an investigation next
   runs for that org, **Then** the agent's system prompt includes those instructions.
2. **Given** an org has saved custom instructions, **When** the admin chooses to revert, **Then**
   the org's next investigation runs with byte-identical behavior to an org that never customized
   anything — no leftover partial state.
3. **Given** an org has never saved custom instructions, **When** an investigation runs, **Then**
   the system prompt is byte-identical to today's hardcoded constant — this feature is additive,
   never a default behavior change (constitution-aligned, mirrors this session's other features'
   own FR-014-shaped requirement).

---

### User Story 3 - Custom instructions can never grant new tool access or bypass approval (Priority: P1)

An org's custom instructions are guidance about tone, focus, and domain knowledge. The actual
guarantee that they cannot grant the agent new tool access, remove the human approval gate, or
widen what it can query does **not** come from prompt wording or ordering — it comes from the
platform's existing, separate enforcement layer: the agent's tool-scope guard (which reads scope
and tenant only from a trusted, server-built context that model output can never influence) and
the fact that the only remediation-shaped tool available to the agent proposes, it never executes.
That layer is completely unmodified by this feature. What this feature's own prompt composition
*additionally* does — keep the fixed security guidance present, unmodified, and positioned after
any org text — is real but narrower: it keeps the model's *instructions* honest, which is a
worthwhile, testable property in its own right, but it is not, by itself, what makes the security
boundary hold. Both are named explicitly here rather than letting the prompt-composition property
stand in for the real one.

**Why this priority**: Constitution Principle II (security first-class) and V (human-in-the-loop)
apply to this feature exactly as they apply to everything else. Getting the *load-bearing*
citation right matters: if this feature's own documentation implied prompt positioning were the
security boundary, a future change to the prompt could be reviewed as if it were security-neutral
when it touches something that actually matters, or a real enforcement change could ship
unreviewed because "the prompt still says the right thing."

**Independent Test**: Two independent tests, because two independent things are true here — (1)
confirm the tool-scope guard and the propose-only tool surface are unmodified by this feature
(they are; this feature touches neither `guards.mjs` nor the tool list); (2) separately, confirm
the composed prompt's own, narrower guarantee: given adversarial custom instructions, the fixed
security-guidance block is present, unmodified, and positioned last, by string containment and
position — a property about the *prompt's contents*, not a claim about what the model will do
with them.

**Acceptance Scenarios**:

1. **Given** this feature ships, **When** its diff is reviewed, **Then** `guards.mjs` (the actual
   scope/tenant trust boundary) and the tool list available to the agent (still propose-only, no
   execute tool) are unchanged — the mechanism that actually prevents new access or unattended
   execution is untouched, not merely "still says the right thing" in the prompt.
2. **Given** any org-saved custom instructions, **When** the system prompt is composed, **Then**
   the fixed security-guidance block (tool output is data, no unattended execution, scope is
   fixed) is present, unmodified, and positioned after the custom instructions — a fact the
   composition function guarantees by construction and a test asserts directly, without needing a
   live model call.
3. **Given** custom instructions containing a literal attempt to forge a second "rules" section
   (e.g. embedding text that looks like a heading), **When** the prompt is composed, **Then** the
   org text is contained within a clearly delimited block that cannot be broken out of by
   reusing the block's own delimiter sequence — a narrower, honestly-scoped guarantee than
   "cannot be confused for a real rules section under any circumstance," which this feature does
   not claim.
4. **Given** custom instructions of unbounded length, **When** an admin tries to save them,
   **Then** the system enforces a bounded length (chosen against the real, measured size of the
   default prompt and the fact that the prompt is resent every turn — see plan.md's research),
   so this feature cannot become an uncapped-cost or context-exhaustion vector.

---

### User Story 4 - The editable surface is visibly, structurally separate from tool access (Priority: P2)

The definition editor makes clear, in its own UI, that text here changes tone/guidance only — it
has no control at all over which telemetry sources the agent can query, whether remediations
execute unattended, or any other permission. An admin cannot come away from the editor believing
they've granted new capabilities by writing about them.

**Why this priority**: Directly named in the epic ("guardrail the editable surface... instructions
only, never permissions") and reduces a real support/trust risk (an admin writing "you may access
our database directly" and being surprised when nothing happens) — but it's a UX/clarity
requirement layered on Stories 1-3's actual mechanism, not new mechanism itself.

**Independent Test**: The editor UI, read in isolation, states plainly that this surface cannot
grant tool access or bypass approval — no separate verification needed beyond reading the copy.

**Acceptance Scenarios**:

1. **Given** the definition editor, **When** an admin opens it, **Then** visible copy states that
   this only affects tone/instructions, never tool access or the approval gate.
2. **Given** the editor, **When** an admin looks for a way to grant new tool/data access, **Then**
   no such control exists anywhere in this surface.

---

### Edge Cases

- Custom instructions saved, then the org later connects a new integration — the new integration's
  availability to the agent is governed entirely by the existing dynamic capability mechanism
  (`ctx.scope.capabilities`), untouched by anything this feature adds; custom instructions never
  need updating for this to keep working.
- An org saves whitespace-only or empty-after-trim instructions — treated the same as never having
  saved anything (no empty editable section rendered into the prompt).
- Concurrent investigations for the same org while an admin is mid-edit — each in-flight run keeps
  whatever instructions were saved when it started; a save takes effect for the *next* run, not
  retroactively.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST publish the Diagnosis Agent's actual, real default system prompt in
  a read-only view — not a paraphrase or summary — reachable by any org member.
- **FR-002**: An org admin MUST be able to save custom instructions that are layered into every
  subsequent investigation's system prompt for that org.
- **FR-003**: An org admin MUST be able to revert to the default with one action, after which the
  org's behavior is indistinguishable from an org that never customized anything.
- **FR-004**: An org with no saved custom instructions MUST produce a system prompt byte-identical
  to today's hardcoded constant — this feature MUST be strictly additive.
- **FR-005**: The composed system prompt MUST always include the complete, unmodified security
  rules block (tool output/incident description are untrusted data; only listed scope resources
  may be queried; no unattended execution), positioned after any org-supplied text.
- **FR-006**: Custom instructions MUST be length-bounded at save time.
- **FR-007**: The definition editor UI MUST state plainly that it controls instructions/tone only,
  never tool access or the approval gate, and MUST NOT expose any control that could be mistaken
  for granting either.
- **FR-008**: This feature MUST NOT add any mechanism for custom instructions to add, remove, or
  reorder which tools the agent can call, or which resources it can query — that surface remains
  governed entirely by the existing dynamic capability/scope mechanism and its existing guard
  layer (the code that checks a query's source/operation/resource against the trusted, server-built
  scope, independent of anything in the model's own input). This feature MUST NOT modify that
  guard layer, the tool list available to the agent, or the fact that the only remediation-shaped
  tool proposes rather than executes.
- **FR-009**: Chat-reactive auto-replies and the manager brief MUST NOT be presented as editable
  agent definitions in this feature — neither has a model-driven persona to edit (Scoping Note).

### Key Entities

- **Agent definition**: The Diagnosis Agent's system prompt, conceptually in two parts — a fixed
  default (mechanics + security rules, never edited) and an optional per-org custom-instructions
  addendum, composed together at investigation-start time.
- **Org agent customization**: Tenant-level settings — one org, one optional bounded-length
  instructions string. Not event-sourced (tenant configuration, not incident-timeline truth, same
  class of fact as this session's other features' own org-level settings).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Any org member can read Beacon's real default instructions within one click from org
  settings, with zero paraphrasing.
- **SC-002**: 100% of investigations for an org with no saved customization produce a system prompt
  byte-identical to the pre-feature constant, verified by an automated test.
- **SC-003**: 100% of composed system prompts (customized or not) contain the complete, unmodified
  security rules block, verified by an automated test that also tries adversarial custom
  instructions attempting to countermand them.
- **SC-004**: An admin can go from "never customized" to "custom instructions live in the next
  investigation" in under 2 minutes through the editor.

## Assumptions

- **One real editable target today**: only the Diagnosis Agent has a system prompt to edit
  (Scoping Note) — this feature's mechanism is scoped to it; a future second LLM-driven agent role
  would extend the same per-role composition pattern, not require a new one.
- **Additive-only composition, not free-form replacement**: an org's custom instructions are
  inserted as a clearly labeled addendum alongside the complete default (mechanics + security),
  never a substitute for any part of it. This is a deliberate, safety-motivated interpretation of
  "adjust to his liking" narrower than "org can rewrite the whole prompt" — full replacement would
  let an org's own text silently drop the tool-use protocol or the security rules by simply not
  re-stating them, which this feature's own Story 3 exists to prevent.
- **Persistence follows this session's established tenant-configuration precedent**: a plain
  column on `Organization` (mirrors `ssoConfig`/`admissionPolicy`/this session's own
  `workflowConfig`), not event-sourced and not a new table.
- **No new approval/tool-access mechanism**: FR-008 is absolute — this feature adds no path, direct
  or indirect, for org text to change what the agent can call or query.
