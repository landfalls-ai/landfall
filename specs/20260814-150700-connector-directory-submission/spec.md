# Feature Specification: Official connector directory submission (Claude, then ChatGPT)

**Feature Branch**: `20260814-150700-connector-directory-submission`
**Created**: 2026-08-14
**Status**: Draft — documentation/planning only, no implementation started
**Input**: Operator request: research whether an executive can join a running Landfall
incident from Claude mobile / ChatGPT and ask by native voice what its status is, then
(having found the manager connector already does this) document the process of getting
Landfall listed as an official connector in Claude's and ChatGPT's public directories.

**Timestamp-numbered per established precedent** (see `specs/20260812-010632-.../plan.md`
and this repo's own numbering-collision history): sequential numbers in the 110s were not
re-checked against every in-flight, not-yet-pushed autopilot branch before this was
written, and this feature carries no urgency that would justify racing on one.

## Relationship to existing work

This spec does not rebuild anything. It exists because two operator-gated gaps were
found, both already named in prior plans but never given their own tracked completion
path:

- `specs/042-manager-incident-companion/tasks.md` **T059–T067** — a live round trip
  through the manager connector's OAuth handshake and tools from a real Claude
  mobile/desktop and ChatGPT client, against a real deployed environment. Deliberately
  left unchecked ("not marked done on the strength of code that compiles").
- `specs/086-global-connector-entry/tasks.md` **T020–T022** — running that same live
  round trip against the org-agnostic address, deciding production hosting, and the
  directory submission itself. Also unchecked, and marked `[OPS]`.
- `specs/086-global-connector-entry/directory-submission.md` — an existing companion
  document that already worked out the Claude Connectors Directory portal's steps and a
  readiness checklist (written 2026-08-10). This spec turns that document into a tracked
  feature with user stories, requirements, and success criteria, and updates two of its
  findings with what changed since (see `research.md`).

**Nothing in `libs/mcp-gateway`, `libs/voice`, or any deployed OAuth/consent code needs to
change for this feature.** The gap is entirely: nobody has yet clicked "add connector" on
a real phone, and nobody has yet done the (mostly non-engineering) work of assembling a
directory submission. See `research.md` for the full grounding.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Prove the connector works on real clients, including voice (Priority: P1)

An operator (or a delegate) adds the Landfall manager connector to Claude (desktop
browser, then mobile) and to ChatGPT, signs in as a real member of a real organization,
and asks about a real or guided-demo incident — first typed, then by voice — and gets a
correct, forwardable answer read back.

**Why this priority**: This is the original ask this spec grew out of, it is the load-
bearing prerequisite for User Story 3 (a directory submission's own "Test & launch" step
requires every tool to have been personally run against the exact URL being submitted),
and it costs nothing to defer — the code has been live and unexercised since 2026-08-10.

**Independent Test**: Can be fully completed today, with zero new code, using the runbook
in `quickstart.md`. Delivers value on its own even if User Stories 2–4 never happen: it
is what makes "ask an exec to try it" a real, verified sentence instead of a hopeful one.

**Acceptance Scenarios**:

1. **Given** a Landfall organization member with Claude installed on desktop and iOS,
   **When** they add the connector via claude.ai in a desktop browser and sign in,
   **Then** the connection appears in Claude's account-level connector list and is
   usable from the desktop client with a real `get_manager_brief` call returning
   correct data.
2. **Given** the same account signed in on the Claude iOS app, **When** they open the
   synced connector, **Then** it is usable there too — this is the specific behavior
   feature 042's research found unverified (iOS has no add-by-URL flow of its own; it is
   supposed to sync from the desktop-added connection, but nobody has confirmed it
   actually does).
3. **Given** the connector is usable on a phone, **When** the member starts a voice
   conversation in that app and asks a question a tool can answer, **Then** the tool is
   invoked and the spoken answer matches what the same question would return in text —
   observed and recorded, not assumed, since this is entirely the client's behavior, not
   Landfall's.
4. **Given** the same setup in ChatGPT, **When** the member repeats scenarios 1–3,
   **Then** the outcome is recorded including whether `MCP_CHATGPT_COMPAT`'s `search`/
   `fetch` aliases turned out to be needed.

---

### User Story 2 - Assemble submission readiness (Priority: P2)

The operator resolves the handful of decisions and assets that block any directory
submission: which URL to stand behind publicly, a privacy policy, branding/copy, and
access to a Claude.ai Team or Enterprise organization.

**Why this priority**: Every item here is operator/business work, not engineering — it
cannot be done by an autonomous pipeline or inferred from the code, and User Story 3
cannot start without it. It is P2 rather than P1 because it does not block proving the
connector works (User Story 1), only listing it publicly.

**Independent Test**: Each sub-item is independently checkable (a URL either resolves, a
policy page either exists, an icon either exists) and independently useful even if the
submission is later abandoned — e.g., a real privacy policy is worth having regardless.

**Acceptance Scenarios**:

1. **Given** `envs/prod` has never been applied (feature 035) and `api.landfalls.ai` is a
   DNS alias onto the same interim `dev` box (feature 092), **When** the operator decides
   what URL the submission will present, **Then** that decision is written down here
   (`plan.md`'s Order of Operations) before User Story 1's live round trip is treated as
   final for submission purposes — the round trip must exercise the URL actually
   submitted.
2. **Given** no privacy policy exists on the public site today, **When** one is written
   and published, **Then** it is linked from `apps/docs` and from the directory
   submission form.
3. **Given** no icon, tagline, description, or category selection exists yet, **When**
   the operator approves a draft (a starting draft is in `plan.md`), **Then** it is ready
   to paste into the portal's Listing step.

---

### User Story 3 - Submit to the Claude Connectors Directory (Priority: P3)

The operator files the actual submission through
`claude.ai/admin-settings/directory/submissions/new` and it reaches a review outcome.

**Why this priority**: This is the actual deliverable the operator asked to start, but it
is sequenced last because it is a one-way door (a slug, once published, is permanent) and
every earlier story exists specifically to make sure this step is done once, correctly,
against a final URL — not to gate progress unnecessarily.

**Independent Test**: The submission portal itself reports a state (submitted, approved,
changes-requested, rejected); that state is the test.

**Acceptance Scenarios**:

1. **Given** User Stories 1 and 2 are both complete, **When** the operator submits,
   **Then** the portal accepts the submission (no client-side validation failure) and a
   review begins.
2. **Given** a review outcome arrives, **When** it is anything other than approval,
   **Then** the specific feedback is recorded and routed back into this spec or a
   follow-up rather than resubmitted blind.

---

### User Story 4 - Submit to the ChatGPT App directory (Priority: P4)

The operator separately submits through OpenAI's developer portal, reusing the same
hosted server and the `MCP_CHATGPT_COMPAT` aliases already built for exactly this.

**Why this priority**: Explicitly independent of User Story 3 — different reviewer,
different timeline, different portal — and the codebase's own connector was "built
primarily against Claude's MCP semantics" (`directory-submission.md`), so it is
reasonable for the operator to sequence or defer this separately without blocking
anything above it.

**Independent Test**: Same shape as User Story 3 — a portal-reported review state.

**Acceptance Scenarios**:

1. **Given** `MCP_CHATGPT_COMPAT` may need to be `true` (found during User Story 1's
   ChatGPT round trip), **When** the ChatGPT submission is prepared, **Then** the flag's
   state at submission time is recorded, since it changes what the reviewer sees.

---

### Edge Cases

- What happens if Claude iOS's sync-from-desktop does not actually surface the connector
  on the phone? (Found as an open, unverified risk in feature 042's own research, not
  hypothetical.) — Record it in `quickstart.md`'s client matrix exactly as found; do not
  paper over a partial result as a pass.
- What happens if a client's current voice mode does not invoke MCP connector tools at
  all, regardless of Landfall's server? — Isolate with a same-session typed message first;
  if typed works and voice doesn't, the gap is client-side and outside this feature's
  power to close, and should be recorded as such rather than treated as a Landfall defect.
- What happens if the Claude Connectors Directory review requests changes? — There is no
  code change expected on Landfall's side for a first submission (every technical
  requirement in the readiness checklist is already done); a changes-requested outcome is
  more likely to be a copy/asset/policy revision, handled as an ordinary edit and
  resubmission.
- What happens if the operator decides `api.landfalls.ai` (the DNS alias, still the
  interim `dev` box underneath) is good enough to submit against, rather than waiting for
  a real `envs/prod` apply? — That is a legitimate operator call this spec does not make
  for them; `plan.md` names it as the first open decision rather than assuming an answer.
- What happens if the permanent URL slug is claimed by someone else at submission time?
  — Have a second-choice slug ready before submitting; not discoverable until the portal
  is actually reached.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The operator MUST complete a real (not simulated) OAuth sign-in → consent →
  tool-call round trip against the live manager connector from Claude (desktop browser),
  Claude (mobile), and ChatGPT, and record what actually happened — including any
  surprise — in `quickstart.md`'s client matrix. (Completes feature 042's T059/T062–T064
  and feature 086's T020.)
- **FR-002**: Voice-mode behavior on each client capable of it MUST be spot-checked as
  part of FR-001 by asking the same question both typed and spoken and comparing the
  answers, since whether a client's voice mode invokes connector tools at all is a fact
  about that client, not about Landfall, and must be observed rather than assumed.
- **FR-003**: The submission presents **`https://api.landfalls.ai`**. *Decided
  2026-09-04, operator, recorded here rather than left implicit.* There is no separate
  production deployment and none is planned for this submission: the environment
  Terraform still calls `dev` is the one this project runs live and treats as
  production, which is what `deploy/aws/envs/dev/main.tf` already records ("this
  environment IS production", the reason `module "budget_action"` uses a `MANUAL`
  approval model, settled as Q2 of feature 092). The branch named `main` is a release
  branch nothing deploys from. FR-001's round trip therefore counts as the final
  pre-submission verification when it is run against `api.landfalls.ai`, satisfying the
  portal's "every tool personally run against the submitted URL" step. Revisit only if a
  genuine `envs/prod` apply is created before filing.
- **FR-004**: A publicly hosted Privacy Policy page MUST exist, linked from `apps/docs`,
  before either directory submission is filed.
- **FR-005**: Branding assets — icon, tagline (≤55 characters), description (≤2000
  characters), 1–5 categories, and a deliberately chosen permanent URL slug — MUST be
  drafted and operator-approved before submission. A starting draft is in `plan.md`.
- **FR-006**: The operator MUST hold submission access to a Claude.ai Team or Enterprise
  organization before the Claude Connectors Directory submission can be filed. This is an
  external account-level prerequisite; no engineering work can create it.
- **FR-007**: Each of Anthropic's 7 required compliance acknowledgments MUST be checked
  against Landfall's actual current behavior immediately before submission — not assumed
  from `directory-submission.md`'s 2026-08-10 working notes, since the underlying policy
  text is Anthropic's to change.
- **FR-008**: The reviewer-facing test account presented in the "Test & launch" step MUST
  be a real organization that has completed the feature-036 first-run guided demo, so a
  reviewer can exercise every tool against populated (synthetic) incident data without
  operator hand-holding.
- **FR-009**: A ChatGPT App directory submission, if and when pursued, MUST be prepared
  and filed as fully independent of the Claude submission — its own assets, its own
  review, its own timeline — and MUST NOT be assumed to inherit Claude's review outcome.
- **FR-010**: This feature MUST NOT modify `libs/mcp-gateway`, `libs/voice`, or any
  deployed OAuth/consent behavior. Everything it touches is documentation, operator
  decisions, and (for FR-004) one small, ordinary, separately-scoped docs-site page —
  named here as a future implementation item, not built by this spec.

### Key Entities

None. This feature adds no new data model, event type, table, or migration — it is
process and documentation over infrastructure that already exists in full (features 042,
086, 036, 092).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: All three client scenarios in User Story 1 (Claude desktop, Claude mobile,
  ChatGPT) show a completed row — not blank checkboxes — in `quickstart.md`'s client
  matrix, with voice explicitly recorded as working, not working, or not applicable per
  client. Currently: 0 of 3.
- **SC-002**: A production-URL decision (FR-003) is written down as a specific, dated
  choice, not left implicit. Currently: **met** — `api.landfalls.ai`, decided 2026-09-04.
- **SC-003**: A Claude Connectors Directory submission is filed and reaches a recorded
  review outcome (approved / changes-requested / rejected) — filing alone does not
  satisfy this criterion, an outcome does. Currently: not filed.
- **SC-004**: If approved, "Landfall" is discoverable by directory search from an
  Anthropic account that never had the connector manually added.
- **SC-005**: A ChatGPT App directory submission decision is recorded — pursued-and-filed,
  or explicitly deferred by the operator with a reason. Silence does not satisfy this
  criterion; a decision does.

## Assumptions

- No changes to `libs/mcp-gateway` or `libs/voice` are required for anything in this
  spec; both are structurally complete for a directory submission per `research.md`.
- `MCP_GATEWAY_ENABLED` stays `true` wherever the submission points; this feature does
  not turn the gateway on anywhere for the first time (feature 042 already did that on
  `dev`).
- "Production" for submission purposes may reasonably mean either a genuine `envs/prod`
  apply or an explicit operator decision to submit against the current
  `api.landfalls.ai` alias. This spec does not resolve that choice — it is the first
  open decision named in `plan.md`.
- Anthropic's and OpenAI's directory requirements are each vendor's to change at any
  time; the checklist here is a snapshot (carried from `directory-submission.md`,
  2026-08-10, with updates found 2026-08-14) and MUST be re-verified against the live
  portals immediately before acting on it, per that document's own stated discipline.
- The operator, not an autonomous pipeline, performs User Stories 2–4: they require a
  human with legal/business authority and account access the pipeline does not have and
  should not be given.
