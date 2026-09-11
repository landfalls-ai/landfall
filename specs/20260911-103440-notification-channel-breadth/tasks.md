# Tasks: Notification Channel Breadth — Teams, Telegram, Email Send Paths

**Input**: Design documents from `specs/20260911-103440-notification-channel-breadth/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md — all
revised 2026-09-11 to incorporate the real senior design review's must-fix findings (M1 body-driven
template, M2 `MailTransport` binding, M3 blast-radius disclosure) before this file was generated.

**Tests**: Included. Constitution Principle VII (test-backed delivery) plus an explicit operator
instruction to add regression coverage for the two must-fix bugs the review found (a false-positive
`comms.message.sent` on a real mail failure, and a double-escaped rendered body) — this is not the
"optional" case the tasks template describes.

**Organization**: Grouped by user story (spec.md). US1 (P1, email paging fallback) is the entire
functional scope of this feature — Teams/Telegram (US2) already shipped and need only verification
+ a shared test-suite read-through; US3 is documentation.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

**Purpose**: Wire the one new cross-lib dependency this feature needs before any code is written.

- [X] T001 Add `"@landfall/email-templates": "workspace:*"` to `libs/comms/package.json`'s
  `dependencies` (alongside the existing `@landfall/buzz-bridge` entry) — `libs/comms` takes its
  first-ever dependency on `@landfall/email-templates` (research.md R4). No tsconfig path change
  needed: `@landfall/email-templates` is already in `tsconfig.base.json`'s `paths`.

**Checkpoint**: `libs/comms` can import from `@landfall/email-templates`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared library primitives every later phase's code depends on — a small, additive
change to two existing `libs/email-templates` files, made once so both the new template (US1) and
its tests can use them.

**⚠️ CRITICAL**: T002 and T003 must land before any task in Phase 3 that touches
`libs/email-templates/src/templates/incident-page.ts`.

- [X] T002 [P] In `libs/email-templates/src/components.ts`, add an optional `whiteSpace` style
  parameter to `paragraph()`'s options object (default unchanged, `'normal'`), so a caller can
  render `white-space: pre-wrap` for content whose newlines must show as visual line breaks
  without any string transform (research.md R7's newline-handling decision). Every existing call
  site keeps compiling and behaving identically (the new parameter is optional and defaults to
  today's behavior).
- [X] T003 [P] In `libs/email-templates/src/rendered-email.ts`, make `renderText()`'s `url` and
  `urlLabel` parameters optional (both together — a caller either supplies both or neither).
  When omitted, the URL/`urlLabel:` block is skipped entirely from the joined output; every other
  line (masthead, heading, `lines`, `validity`, footer) is unchanged. Every existing caller (which
  passes both) must render byte-identical output to before this change.

**Checkpoint**: `libs/email-templates`' shared helpers support the new template's body-driven,
no-discrete-URL, preserve-newlines shape without any template needing to reinvent it.

---

## Phase 3: User Story 1 - On-call responder reachable by email gets paged for real (Priority: P1) 🎯 MVP

**Goal**: A Slack-unreachable responder with a known email is paged by a real
`email:<address>` channel — drafted, human-approved, and (under real egress) actually delivered
through the existing mail transport via a dedicated paging template — instead of the current
dead-end `slack:unmatched:` sentinel. Includes both must-fix design-review corrections (M1
body-driven template, M2 `MailTransport` binding) and the two related bug fixes (S1's
`widenFallbackResponder` honesty fix, the FR-006 channel-selection fix).

**Independent Test**: Configure a tenant with real egress enabled, no Slack connection, and one
fallback responder with only an email address. Trigger `pageResponders`. Verify the draft's channel
is `email:<address>` (not a `slack:unmatched:` sentinel), approve it, and verify a real email send
is attempted through the mail transport with a rendered paging template — and that a simulated
mail-transport failure is recorded as `comms.message.failed`, never a false-positive
`comms.message.sent`.

### Tests for User Story 1 ⚠️

> Write these first; confirm each fails (or does not yet exist) before the corresponding
> implementation task, then confirm it passes after.

- [X] T004 [P] [US1] New template unit tests in `libs/email-templates/test/templates.spec.ts`:
  add a `describe('incidentPageEmail', ...)` block covering (per
  `contracts/email-paging-template.md`'s Test coverage contract): all three `RenderedEmail` parts
  non-empty for a minimal `body`; a **no-double-escaping regression test** — given a `body`
  pre-escaped the way `escapeUntrusted()` actually produces it (containing `&amp;`, `&lt;`,
  `&gt;`), the rendered `html` must NOT contain `&amp;amp;`/`&amp;lt;`/`&amp;gt;` anywhere; a
  `<script>`-shaped raw string (already turned into `&lt;script&gt;` by `escapeUntrusted()`)
  never appears as an unescaped, executable-looking tag in `html`; a multi-line `body` renders
  with `white-space: pre-wrap` in the HTML part and preserves line breaks in the text part; the
  subject is a fixed, non-UUID, non-incident-identifying literal.
- [X] T005 [P] [US1] New adapter unit tests in `libs/comms/test/email-comms-adapter.spec.ts` (new
  file, mirroring `teams-telegram-adapters.spec.ts`'s structure): approval-gate pass-through (an
  unapproved message never reaches the send port, via the same `gatedSend` helper pattern);
  `email:<valid-address>` + a port that resolves `{ ok: true }` → `{ ok: true, simulated: false,
  output: 'sent' }`; `email:` with no address / a malformed address → a recorded failure, port
  never called; `msg.actions` rendered via `renderActionsAsText` and appended to the body passed
  into the template, exactly as Teams/Telegram already do; **the M2 regression test** — a send
  port that REJECTS (simulating a real `MailTransportRejectedError`/transport failure) is caught
  and returned as `{ ok: false, simulated: false, error: 'email: <message>' }`, never an unhandled
  rejection — proving a real delivery failure is recordable, which is exactly the case that would
  have silently been a false `{ ok: true }` had the adapter been bound to `MailerService` instead.
- [X] T006 [P] [US1] Extend `libs/oncall/test/paging.spec.ts`: a responder with
  `slackReachable !== 'reachable'` and a truthy `email` → `buildPagingNotification()`'s `channel`
  is `email:<address>`, not `slack:unmatched:<responderId>`; a responder with neither a resolved
  Slack handle nor an email still gets the `slack:unmatched:` sentinel (FR-007); a
  Slack-reachable responder is unaffected (first branch still wins) even when an email is also
  present (Edge Cases — Slack preferred when both are available).
- [X] T007 [P] [US1] New `apps/core-api/src/oncall/escalation-sweep.service.spec.ts` (new file —
  none exists for this service today): direct unit coverage of the exported
  `widenFallbackResponder()` (Design Review Finding 1/S1) — a fallback responder with an email
  now widens to `slackReachable: 'unmatched'`, `slackHandle: undefined` (never fabricated
  `'reachable'`), with `email` preserved so `buildPagingNotification` can route it; a fallback
  responder with neither Slack nor email also widens to `'unmatched'`; **the S1 sharper edge
  case** — a fallback responder whose email's local part matches Slack's channel-ref shape (e.g.
  `"U2ops@acme.com"`) still widens to `'unmatched'`/`undefined`, never leaving it exploitable as a
  live Slack channel ref by any downstream `selectAdapter` call.

### Implementation for User Story 1

- [X] T008 [US1] Create `libs/email-templates/src/templates/incident-page.ts` per
  `contracts/email-paging-template.md` (revised, body-driven): `IncidentPageInput { body: string }`
  and `incidentPageEmail(input): RenderedEmail` — fixed non-identifying subject; text part via
  `renderText()` with `body`'s lines and no `url`/`urlLabel`; HTML part via `renderEmail()` with
  static `eyebrow()`/`heading()` labels and the body itself rendered through `paragraph(body, {
  whiteSpace: 'pre-wrap' })` — **no `escapeHtml()` call on `body`** (T002/T003 must be done first).
  Depends on: T002, T003.
- [X] T009 [US1] Export `incidentPageEmail` and `IncidentPageInput` from
  `libs/email-templates/src/index.ts`, following the existing per-template export block pattern.
  Depends on: T008.
- [X] T010 [US1] Create `libs/comms/src/email-comms-adapter.ts` per `contracts/email-comms-adapter.md`
  (revised): `EMAIL_CHANNEL_KIND`, a duplicated-not-imported `ADDRESS_SHAPE` regex matching
  `apps/core-api/src/mail/mail-transport.port.ts`'s `ADDRESS_SHAPE`, `parseEmailAddress()`,
  `EmailSendPort` type bound to `MailTransport.send()`'s shape (NOT `MailerService.send()` — M2),
  and `EmailCommsAdapter implements CommsAdapter` (`id: 'email'`, `channelKinds(): ['email']`,
  `supports()` matching `email`/`email:...`, `send()` parsing + validating the address, composing
  `${msg.body}${renderActionsAsText(msg.actions)}`, calling `incidentPageEmail()`, invoking
  `this.sendMail(address, email)`, and catching a genuine rejection into a recorded failure — no
  `updateRef` handling, since the grammar defines none). Depends on: T001, T009.
- [X] T011 [US1] Export `EmailCommsAdapter` and `EmailSendPort` from `libs/comms/src/index.ts`,
  following the existing per-adapter export-comment pattern (alongside the Teams/Telegram exports).
  Depends on: T010.
- [X] T012 [US1] Fix `libs/oncall/src/paging.ts`'s `buildPagingNotification()` channel selection
  per research.md R5: when `responder.slackReachable !== 'reachable'` or there is no
  `responder.slackHandle`, target `` `email:${responder.email}` `` when `responder.email` is
  truthy, before falling back to the `slack:unmatched:<responderId>` sentinel. Depends on: none
  (independent of the comms-side tasks).
- [X] T013 [US1] Fix `apps/core-api/src/oncall/escalation-sweep.service.ts`'s
  `widenFallbackResponder()` (Design Review Finding 1): stop fabricating
  `slackHandle: r.email, slackReachable: r.email ? 'reachable' : 'unmatched'`; report
  `slackReachable: 'unmatched'`, `slackHandle: undefined` unconditionally, keeping `email: r.email`
  so T012's fix can route it. **Export the function** (`export function widenFallbackResponder`)
  so T007's direct unit test can import it. Depends on: none.
- [X] T014 [US1] Register `EmailCommsAdapter` in `apps/core-api/src/comms/comms.service.ts`'s
  `adaptersFor()`, inside the existing `isRealEgress()` block: inject `MailTransport` (imported
  from `'../mail/mail-transport.port'`) as a new constructor dependency — **not**
  `MailerService`, and **no `comms.module.ts` change**, since `MailTransport` is already
  `@Global()`-exported by `MailModule` (M2, research.md R8 revised); build the `EmailSendPort`
  wrapper (`try { await this.mailTransport.send(to, email); return { ok: true }; } catch (e) {
  return { ok: false, error: (e as Error).message }; }`); construct `new EmailCommsAdapter(emailPort)`
  and include it in the returned adapter list alongside slack/buzz/teams/telegram. Depends on:
  T011.

**Checkpoint**: User Story 1 is fully functional and independently testable — a Slack-unreachable
responder with an email now pages by real email under real egress, simulates safely otherwise, and
a genuine mail failure is honestly recorded.

---

## Phase 4: User Story 2 - Teams/Telegram already-shipped send paths (Priority: P2)

**Goal**: Confirm the existing Teams/Telegram send paths (shipped in commit `761f555e`, before this
spec) continue to work as documented — no new code, per spec.md's Verification Findings and
research.md R1.

**Independent Test**: With Teams (or Telegram) configured and real egress enabled for a tenant,
draft a status update against a `teams:`/`telegram:` channel, approve, send, and confirm a real
Adaptive Card / Bot API message is sent; confirm simulation with real egress off.

- [X] T015 [US2] Verification-only: re-run/read `libs/comms/test/teams-telegram-adapters.spec.ts`
  and confirm it still passes unmodified after T001-T014 (no adapter-chain-ordering regression
  from inserting `email` into `adaptersFor()`'s returned array in T014). No code change — this
  task's output is a confirmation, recorded in the PR description, not a diff.

**Checkpoint**: Teams and Telegram remain correct after this feature's changes; sub-issues #219/
#220 can close on the strength of this existing coverage plus this confirmation.

---

## Phase 5: User Story 3 - Docs state which channels are real (Priority: P3)

**Goal**: An admin reading the Integrations Architecture page and the on-call/paging docs can tell,
without reading source, that Teams/Telegram/Email are real send channels gated by real egress —
and, per Design Review Finding M3, that enabling real egress now also enables real outbound email
with no separate opt-in.

**Independent Test**: Read the Integrations Architecture doc page and the on-call/paging doc
section (PagerDuty page, per research.md R6's chosen location); confirm both statements are
present.

- [X] T016 [P] [US3] Edit `apps/docs/src/pages/architecture/Integrations.tsx`: add a short passage
  naming Slack/Teams/Telegram/Email as the comms-channel tier (distinct from the
  `IntegrationAdapter` connector tier the page already describes), each gated by the same
  per-tenant real-egress control — updates the existing description, does not fork a second one
  (constitution Integration DoD item 4).
- [X] T017 [P] [US3] Edit `apps/docs/src/pages/integrations/PagerDuty.tsx` (research.md R6's chosen
  location — the existing entry point for the on-call/paging feature; no dedicated on-call/paging
  doc page exists to edit instead): add a short "how a page is delivered" passage stating that a
  responder without a resolvable Slack handle but with a known email is now paged by email rather
  than left unreachable, **and** the M3 blast-radius disclosure required by FR-002/FR-011/SC-006:
  enabling real egress now also enables real outbound paging email to responder addresses, with no
  separate opt-in required.

**Checkpoint**: All three user stories independently functional and documented; constitution
Integration DoD items 1/4 closed for this feature's scope.

---

## Phase 6: Polish & Verification

**Purpose**: Confirm the whole feature is green under the exact CI commands, not just per-lib test
runs.

- [X] T018 Run `pnpm nx affected -t lint typecheck test --base=origin/dev --head=HEAD` from the repo
  root and confirm every affected project (`comms`, `email-templates`, `oncall`, `core-api`, and
  any docs-app project touched by T016/T017) is green. Fix any failure before proceeding — do not
  declare the feature done on a red or skipped run.
- [X] T019 Re-read `quickstart.md`'s "Verify the guardrails" checklist against the final code and
  confirm each bullet holds (no `comms.message.sent` without a preceding approval; simulation-only
  with real egress off; the honest-unreachable sentinel still fires; no new per-tenant secret).

**Checkpoint**: Feature complete, tested, and verified against the actual CI gate.

**Known, deliberately deferred gap** (`/speckit-analyze` finding F1, 2026-09-11): plan.md and
quickstart.md both describe extending the existing `oncall-paging-slack`/`oncall-escalation`
Testcontainers integration suites to cover the email-fallback path end-to-end (including the
`background-worker` process). No task above does this — it requires Docker, which is not
available in this execution environment, and it is not part of the PR-gating CI tier (CLAUDE.md's
three-tier pipeline: `integration` runs only on `dev` push or manual `workflow_dispatch`, never on
a PR). The unit-level coverage in T004-T007 exercises every new code path in isolation. Extending
the Testcontainers suite is left as operator-owed follow-up, consistent with how this repo already
tracks Docker-dependent verification gaps elsewhere (CLAUDE.md's "Integration tests local
caveats").

---

## Dependencies & Execution Order

- **Phase 1 (T001)** → **Phase 2 (T002, T003, parallel)** → **Phase 3 (US1)**.
- Within Phase 3: T004-T007 (tests) can be written in parallel with each other and with T012/T013
  (independent files); T008 depends on T002+T003; T009 depends on T008; T010 depends on T001+T009;
  T011 depends on T010; T014 depends on T011. T012 and T013 have no dependencies on the
  comms/email-templates chain and can proceed in parallel with T002-T011.
- **Phase 4 (US2, T015)** depends only on T014 (adapter chain must include email before confirming
  Teams/Telegram are unaffected by its insertion).
- **Phase 5 (US3, T016-T017)** is independent of Phases 3-4 and can run in parallel with them.
- **Phase 6 (T018-T019)** depends on everything above.

## Parallel Execution Examples

- Phase 2: `T002` and `T003` together (different files, no shared dependency).
- Phase 3 tests: `T004`, `T005`, `T006`, `T007` together (four different spec files).
- Phase 3 non-chain fixes: `T012` and `T013` together with the T002-T011 chain (all independent
  files).
- Phase 5: `T016` and `T017` together (different doc files), and either can run alongside all of
  Phase 3/4.

## Implementation Strategy

**MVP = Phase 3 (US1) alone**, per spec.md's own priority ordering: it is the entire genuinely new
functional scope (#197's actual ask — a paging fallback for tenants without Slack). Phases 4-5 are
verification and documentation respectively and do not gate US1's correctness. Suggested order for
a single implementer: T001 → T002/T003 → T012/T013 (quick, independent) → T004-T007 (tests, red) →
T008-T011 → T014 (tests go green) → T015 → T016/T017 → T018-T019.
