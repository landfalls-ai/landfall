# Implementation Plan: Notification Channel Breadth — Teams, Telegram, Email Send Paths

**Branch**: `197-notification-breadth` | **Date**: 2026-09-11 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260911-103440-notification-channel-breadth/spec.md`

## Summary

Epic #197 asked for three notification channels to become real send paths: Teams, Telegram, and
Email. Verification against `origin/dev` (recorded in spec.md's "Verification Findings") found
Teams and Telegram **already shipped** — real `sendMessage()`-backed comms adapters, registered
under the same per-tenant real-egress gate as Slack, commit `761f555e`. The only genuinely
missing piece is **email**: no `EmailCommsAdapter` exists, no paging-shaped email template
exists, and on-call paging is Slack-only end to end even though responders already carry an
optional `email` field. This plan's technical work is therefore almost entirely about email:

1. A new `EmailCommsAdapter` in `libs/comms`, channel kind `email`, delivering through the
   existing process-wide `MailTransport` (injected directly — see Design Review Finding M2 below,
   not the `MailerService` facade) — no new per-tenant credential, no new `@landfall/integrations`
   provider.
2. A new paging/notification email template in `libs/email-templates`, reusing the existing
   layout/components/escaping machinery.
3. A fix to `libs/oncall/src/paging.ts`'s channel selection so a Slack-unreachable responder with
   a known email genuinely pages by email instead of a dead-end `slack:unmatched:` sentinel — and
   a related fix to `escalation-sweep.service.ts`'s fallback-responder widening, which today
   unconditionally fabricates a fake "Slack reachable" state from an email address even under
   real egress (a latent bug this plan closes as a side effect of the correct fix — see Design
   Review below).
4. Documentation-only work closing out Teams/Telegram (#219/#220): the Integrations Architecture
   page and on-call/paging docs get one paragraph each stating all three channels are real,
   gated send paths.

No new adapter code, no new trigger surface, and no new approval mechanism are introduced — every
send, on every channel, continues to flow through the single existing feature-009
draft → approve → send gate.

## Technical Context

**Language/Version**: TypeScript 5.9 (Node, NestJS 11), matching the rest of `apps/core-api` and
`libs/*`.
**Primary Dependencies**: `@landfall/comms` (new `EmailCommsAdapter`), `@landfall/email-templates`
(new template; `libs/comms` will take its first-ever dependency on it, alongside its existing one
on `@landfall/buzz-bridge`), `@landfall/oncall` (`paging.ts` channel-selection fix),
`apps/core-api/src/mail` (`MailTransport`, reused unchanged, injected directly — **not**
`MailerService`; see Design Review Finding M2), `@nestjs/*` (no new Nest modules and no
`CommsModule` change at all — `MailTransport` is already `@Global()`-exported by `MailModule`, so
`CommsService` injects it directly with zero provider-wiring change; see research.md R8, revised).
**Storage**: N/A — no new tables, no new columns. `email:<address>` is a channel string, not a
persisted config value; the only durable data this touches is the `oncall_escalation_approvals`/
`organizations.escalationFallbackResponders` columns that already carry an optional `email`, unchanged.
**Testing**: Jest unit tests (`libs/comms/test`, `libs/email-templates/test`, `libs/oncall`'s
existing spec files), following each lib's existing `jest.config.ts`. No new integration-test
suite needed: the existing `oncall-paging-slack`/`oncall-escalation` Testcontainers coverage is
extended, not duplicated.
**Target Platform**: `core-api` (all four `BACKGROUND_ROLES` containers already load `CommsModule`/
`OnCallModule`; no new deployable and no new environment variable).
**Project Type**: Existing NestJS monorepo (`apps/`, `libs/`) — no new app, no new lib package.
**Performance Goals**: N/A beyond existing comms-gate latency; an email send is one outbound SMTP
call, no different in cost class from an existing invite email.
**Constraints**: A mail failure MUST be recorded as a `comms.message.failed` event, exactly like a
Slack/Teams/Telegram failure, never an unhandled exception in the paging sweep. This is precisely
why `EmailCommsAdapter` binds to `MailTransport` (which throws on failure) rather than
`MailerService` (which never throws — Design Review Finding M2): the never-throw semantics belong
to `MailerService`, not to this feature's adapter, and reusing them here would have been the bug.
**Scale/Scope**: One new file in `libs/comms/src`, one new file in `libs/email-templates/src/templates`,
small diffs to `comms.service.ts`, `paging.ts`, `escalation-sweep.service.ts` (`comms.module.ts`
needs no diff at all — Design Review Finding M2), plus test additions and two documentation edits.
No schema migration.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Evidence |
|---|---|---|
| I. Buy/adopt over build | PASS | The email send path reuses the ALREADY-ADOPTED `MailTransport` (SMTP by default, `apps/core-api/src/mail/`) verbatim, injected directly rather than through the `MailerService` facade (Design Review Finding M2) — no new mail library, no new SDK. The only new code is the thin `CommsAdapter` bridge (`EmailCommsAdapter`) and one template file, both following the existing `libs/comms`/`libs/email-templates` patterns rather than inventing a new plumbing layer. Nothing here is infra plumbing; it is Landfall's own core (a notification-channel bridge + a templated message), which the constitution's buy-over-build principle does not ask to be bought. |
| II. Security & tenant isolation | PASS | The email channel introduces no new credential, secret, or per-tenant config row, so there is no new cross-tenant secret-leak surface. The target address is parsed directly from the channel string of an already-tenant-scoped draft (the draft itself is created under the caller's tenant via existing `CommsService`/`OnCallService` guards) — no lookup that could return another tenant's data. `EmailCommsAdapter.send()` does not read any per-tenant store. |
| III. Stateless & N-up safe | PASS | `EmailCommsAdapter` is stateless (constructed fresh per `adaptersFor()` call, like `SlackCommsAdapter`/`TeamsCommsAdapter`); it holds no in-process state and claims no background work. The paging sweep it feeds (`EscalationSweepService`) is already `@ScheduledJobProvider`-registered and lock-guarded (research.md R1, unchanged by this feature). |
| IV. Event-sourced truth & provenance | PASS | No new event types. Drafting/approving/sending an email-targeted page appends the exact same `comms.message.drafted`/`approved`/`sent`/`failed` events already used for Slack/Teams/Telegram, with `channel: 'email:<address>'` as the only new value in an existing field. |
| V. Suggest only, one approval | PASS | Email sends have exactly one path to delivery: `CommsService.draft()` → `approve()` (human) → `send()`, identical to every other channel. `EmailCommsAdapter.send()` is only ever reachable from `CommsService.send()`'s `selectAdapter()` call — no direct construction or call site anywhere else. This is not a remediation-execution path (Principle V's redefinition is about suggest-vs-apply for infra changes; a comms notification was never in that category, before or after this feature). |
| VI. Monorepo & NestJS | PASS | All new code lands in `libs/comms`, `libs/email-templates`, `libs/oncall`, and `apps/core-api` — no new package, no new deployable, no distribution exception invoked. |
| VII. Spec-driven, test-backed | PASS | `contracts/` below defines the new adapter/port/template shapes. Unit coverage: `libs/comms/test/email-comms-adapter.spec.ts` (new), `libs/email-templates/test/templates.spec.ts` (extended), `libs/oncall`'s paging/escalation spec files (extended). No agentic/LLM behavior is involved, so no new eval fixture is needed. |

**Integration Definition of Done** — fill only if this feature adds or materially changes an
externally-facing integration (telemetry source, cloud account, comms/paging, auth, source
control). All five are required for Done; mark PLANNED at gate time and PASS at implementation.

| Requirement | Status | Evidence |
|---|---|---|
| 1. Docs-site setup guide + annotated screenshots | PARTIAL — narrowed, reasoned in spec.md | Email needs **no new setup guide**: there is nothing to connect (no credential, no account) — it reuses the process-wide mail transport that already backs invite/reset email, which itself has no dedicated "how to connect" doc because there is nothing per-tenant to connect. Teams/Telegram already have full setup guides (`apps/docs/src/pages/integrations/Teams.tsx`, `Telegram.tsx`) from when they were added as chat integrations — unaffected by this feature. What genuinely changes: the shared Integrations Architecture page and the on-call/paging docs gain a paragraph stating all three are real send channels (task in `tasks.md`, not a new page). |
| 2. Dynamic agent access via the signal catalog | N/A, reasoned in spec.md | Comms channels (Slack/Teams/Telegram/Buzz/Email) are outbound notification targets, never a signal the investigator agent queries. This item governs read/query integrations; it does not apply to a send-only channel, exactly as it already does not apply to Slack today (Slack carries no `SourcePlugin` registration either). |
| 3. Can open an incident from its own signal | N/A, reasoned in spec.md | A send-only channel has no inbound signal to trigger from. Not a gap this feature must close, for the same reason Slack's own comms channel has never needed a trigger route despite being a real send path since feature 009/028. |
| 4. Shared "Integrations Architecture" page updated | PLANNED | `apps/docs/src/pages/architecture/Integrations.tsx` gains a short passage naming Teams/Telegram/Email as real send-capable comms channels under the tenant real-egress gate, alongside the existing connector-framework description — updated, not forked. |
| 5. Locally runnable with no real credentials | PASS | Default posture (simulation) requires zero real credentials for any of the three channels, matching every existing comms channel; `EmailCommsAdapter` is exercised in tests with an injected fake send port, no real SMTP server needed. |

**Post-design re-check (after Phase 1, and again after the real senior design review)**:
Unchanged — still PASS on every row. Phase 1 design (data-model.md, contracts/) surfaced the
`widenFallbackResponder` real-egress bug (fixed; makes the fix's security/correctness posture
*stronger*, not weaker). The real senior design review's M1/M2/M3 findings (below) changed *how*
the feature is built (body-driven template input, `MailTransport` over `MailerService`, an
explicit blast-radius disclosure) but did not change any Constitution Check row's PASS status —
M3 in particular was evaluated against Principle II (security & tenant isolation) and found not to
introduce a new credential/secret/tenant-boundary risk, only a disclosure gap, which FR-002/
FR-011/SC-006 now close.

**Mandatory senior design review** (constitution v1.3.0): a same-model self-check ran first
(2026-09-11) and surfaced 4 findings — but per constitution v1.3.0, a same-model self-review does
NOT satisfy the mandatory gate; this plan originally (incorrectly) recorded it as if it did
("self-performed by this plan's own author, no more capable model was available"), which is
exactly the failure mode v1.3.0 exists to prevent (the same failure mode a same-model self-review
missed 7 must-fix errors on, elsewhere, per the constitution's own v1.3.0 Sync Impact Report). That
claim is corrected here.

**The actual mandatory gate**: a real senior design review — a genuinely more capable, different
model (Opus), run adversarially against live source — ran 2026-09-11 and found **3 must-fix (M1,
M2, M3), 3 should-fix (S1, S2, S3), and several nits**, beyond what the self-check had found. Full
findings and resolutions: research.md's "Design Review (constitution v1.3.0 mandatory senior
review — REAL, run 2026-09-11)" section. Summary of the must-fixes and how each was resolved
(all fixed before `/speckit.tasks`; none deferred as `needs-human`):

- **M1 — the plan's own artifacts described two incompatible data flows** (a structured-field
  template contract vs. the real 3-field `OutboundEnvelope` port, which cannot carry
  severity/entity/impact/responderName/role/ackUrl separately). **Fixed with the simpler of the
  review's two offered options (body-driven, per explicit operator instruction)**:
  `incidentPageEmail()` now takes the single already-composed, already-escaped plain-text page
  body as its only input — the exact string `paging.ts` already builds for Slack — never separate
  structured fields. This also closes a gate-integrity risk the review raised: a re-rendered email
  built from re-derived structured fields could diverge from the body a human actually approved;
  taking the same string as-is cannot diverge. FR-004/FR-005 and R7 rewritten; the escaping claim
  ("escape the underlying untrusted value with `escapeHtml()`") is retired since there is no
  separate underlying value left to escape.
- **M2 — binding to `MailerService` would make `comms.message.failed` unreachable for email**
  (`MailerService.send()` never throws; it swallows every delivery error and always resolves,
  contradicting this plan's own stated failure-handling behavior). **Fixed**: `EmailCommsAdapter`'s
  send port binds directly to `MailTransport` (which does throw, including a typed
  `MailTransportRejectedError`) instead of `MailerService`. This also simplifies module wiring:
  `MailTransport` is already `@Global()`-exported by `MailModule`, so `CommsModule` needs **no**
  provider or import change at all — the original R8/Project-Structure question of whether
  `CommsModule` needs `MailerService` added to its `providers` is now moot, not just answered
  differently.
- **M3 — an unstated blast-radius change**: this is the first credential-free real-egress send
  path in the codebase. A tenant that already has real egress on, with zero integrations
  configured, will now send real email (previously, real egress alone was never sufficient to send
  anything real). **Fixed**: spec.md FR-002 states this explicitly, spec.md gained SC-006, and
  FR-011's docs requirement now explicitly requires the on-call/paging docs to say so in words.

Should-fix / nits (S1, S2, S3, and 4 nits) and their resolutions are also recorded in research.md's
Design Review section — in short: S1 corrects the *mechanism* research.md's self-check originally
attributed to the `widenFallbackResponder()` bug (it cannot reach live Slack via that path; the
real consequence is a silent simulated escalation page, and a sharper real risk exists via an
email whose local part matches Slack's channel-ref shape) while leaving the underlying bug and fix
intact; S2 corrects the escaping rationale (the real hazard is double-escaping an already-escaped
body, not "quotes aren't escaped") and specifies per-helper escaping plus newline handling
precisely; S3 is resolved by this review being the real gate. Nits: FR-006 narrowed to name the one
real place (`paging.ts`) rather than an imagined second one; a stale `research.md` citation of
`incident-invite.ts`'s escaping practice corrected; a stale file path for `worker-app.module.ts`
corrected; `checklists/requirements.md`'s incorrectly-checked "no implementation details leak" item
corrected.

## Project Structure

### Documentation (this feature)

```text
specs/20260911-103440-notification-channel-breadth/
├── plan.md              # This file
├── research.md          # Phase 0 output + Design Review
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output
│   ├── email-comms-adapter.md
│   ├── email-paging-template.md
│   └── channel-target-grammar.md
└── tasks.md              # Phase 2 output (/speckit-tasks — NOT created by this command)
```

### Source Code (repository root)

```text
libs/comms/src/
├── email-comms-adapter.ts       # NEW — EmailCommsAdapter (channel kind 'email')
├── index.ts                     # EDIT — export the new adapter + its port type
└── (slack-comms-adapter.ts, teams-comms-adapter.ts, telegram-comms-adapter.ts unchanged — precedent only)

libs/comms/test/
└── email-comms-adapter.spec.ts  # NEW

libs/email-templates/src/templates/
└── incident-page.ts             # NEW — paging/notification RenderedEmail builder

libs/email-templates/src/index.ts # EDIT — export the new template

libs/email-templates/test/templates.spec.ts # EDIT — add coverage for the new template

libs/oncall/src/
└── paging.ts                    # EDIT — buildPagingNotification() email-fallback channel selection

libs/oncall/test/
└── paging.spec.ts                # EDIT — cover the new email-fallback branch in buildPagingNotification()

apps/core-api/src/oncall/
└── escalation-sweep.service.spec.ts # NEW — no spec file exists for this service today; the widenFallbackResponder() fix (Design Review Finding 1) needs its own direct unit coverage, since libs/oncall/test/ cannot reach a function defined in apps/core-api

apps/core-api/src/comms/
└── comms.service.ts             # EDIT — register EmailCommsAdapter in adaptersFor(), inject MailTransport directly (Design Review Finding M2 — NOT MailerService, which never throws and would make comms.message.failed unreachable for email). comms.module.ts needs NO change: MailTransport is already @Global()-exported by MailModule, so it is already reachable in CommsService's DI graph with no provider addition and no import change (research.md R8, revised).

apps/core-api/src/oncall/
└── escalation-sweep.service.ts  # EDIT — widenFallbackResponder() stops fabricating slackReachable:'reachable' from an email (Design Review finding)

apps/docs/src/pages/architecture/
└── Integrations.tsx             # EDIT — one paragraph naming Teams/Telegram/Email as real send channels

apps/docs/src/pages/ (on-call/paging docs location, found in tasks.md's research step if not already identified — none of apps/docs/src/pages currently has a dedicated on-call/paging doc page; nearest existing content is the PagerDuty/Opsgenie/VendorStatusWatch triggering pages, none of which describe the SEND side of paging) # EDIT or NEW-short-section — see research.md open note
```

**Structure Decision**: Single NestJS monorepo, existing structure. This feature is additive
within already-existing `libs/comms`, `libs/email-templates`, `libs/oncall`, and `apps/core-api/src/{comms,oncall}` —
no new `apps/` or `libs/` package, no new deployable, no schema migration.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
