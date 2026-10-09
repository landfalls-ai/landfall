# Research: Notification Channel Breadth — Teams, Telegram, Email Send Paths

All decisions below were made by reading `origin/dev` directly (commit `291fb8b5` at spec time),
not by inference from the epic text or from this repo's documentation. Where a decision affects
what `plan.md`'s FR/AC wording says, the FR/AC id is cited.

## R1 — Teams/Telegram: what's actually left to do

**Decision**: Nothing in adapter code. Teams and Telegram already have real `sendMessage()`
implementations (`libs/integrations/src/teams-adapter.ts`, `telegram-adapter.ts`), real
`CommsAdapter` bridges (`libs/comms/src/teams-comms-adapter.ts`, `telegram-comms-adapter.ts`), and
are already registered in `apps/core-api/src/comms/comms.service.ts`'s `adaptersFor()` under the
identical `isRealEgress()` gate Slack uses. Commit `761f555e` (PR #2191, "pluggable-core Phase 2")
shipped all of this before this spec was written.

**Test-coverage check** (against #219/#220's stated acceptance criteria):
`libs/comms/test/teams-telegram-adapters.spec.ts` (146 lines) covers, via a shared
`describe.each([...])` over both adapters:
- `'an unapproved message never reaches the port (the gate is canSend)'` — closes #219/#220's
  implicit "goes through the approval gate" AC.
- `'an approved message goes through the port exactly once, body first'` — send-at-most-once.
- `'declares its kind and supports only its own targets'` — channel-kind scoping.
- `'a tenant without this provider → recorded failure, no send (FR-018)'` — #220's explicit
  "Missing `chatId` → honest not-configured, never a silent drop" AC (the resolver-undefined case
  covers this generically for both providers).
- `'a resolver failure is recorded as itself, not as "not configured" (FR-015)'`.
- A dedicated `describe('Telegram target encoding', ...)` for the edit-in-place channel grammar.
- A dedicated `describe('selectAdapter prefers a channelKinds() match over list order', ...)`.

**Injection-safety AC** ("same discipline as the Slack paging templates", #219's AC2): neither
this spec file nor `teams-comms-adapter.ts`/`telegram-comms-adapter.ts` contain any
adapter-specific escaping code, and that is correct, not a gap — `renderActionsAsText()` in
`chat-send-port.ts` is shared by all three chat adapters, and the untrusted incident-notice text
is escaped exactly once, upstream, in `libs/oncall/src/paging.ts`'s `escapeUntrusted()`, before it
ever becomes an `OutboundEnvelope.body`. Every chat adapter (Slack today; Teams/Telegram since
`761f555e`; Email, added by this feature) receives the identical pre-escaped body. There is
nothing to add here.

**Conclusion**: #219/#220 close with a verification comment (a `tasks.md` item, not code) plus the
one documentation change in R6 below. No new Teams/Telegram code or tests.

**Stale branches**: `origin/063-teams-send-adapter` (5 commits, spec → tasks → plan → analyze, all
pre-`761f555e`) and `origin/064-telegram-send-adapter` are confirmed NOT ancestors of `origin/dev`
(`git merge-base --is-ancestor` returned false for both). They predate the real implementation and
are superseded; this plan does not resume, rebase, or reference them further.

## R2 — Is email already a provider in `@landfall/integrations`?

**Decision**: No, and it should not become one. Every `readonly id = '...'` across
`libs/integrations/src/*-adapter.ts` was enumerated (`aws`, `azure`, `buzz`, `coralogix`,
`datadog`, `fake`, `gcp`, `github`, `grafana`, `loki`, `mcp-server`, `mock`, `opsgenie`,
`pagerduty`, `prometheus`, `remote-source`, `sentry`, `slack`, `teams`, `telegram`,
`vendor-status`) — no `email`. Every one of those providers models a *connectable third-party
account* with credentials a `verify()` call checks. Email has no such thing to connect: it is the
platform's own always-on outbound mail transport, the same one that already sends invite/reset
mail with zero per-tenant configuration. Modeling it as an `IntegrationAdapter` would invent a
"connect email" UI and a `configSchema` for a channel that has nothing to configure — a worse fit
than the direct comms-adapter route Buzz, Teams, and Telegram already established one tier up.
**Encoded as**: spec.md FR-001, Clarifications session 2026-09-11.

## R3 — Trigger surface: does anything new need to "fire" an email send?

**Decision**: No. Every existing call site that drafts an outbound comms message
(`apps/core-api/src/oncall/channel-mirror.service.ts:199/279`, `oncall.service.ts:693`) already
goes through `CommsService.draft()` → `.approve()` → `.send()`, and `.send()`'s adapter selection
(`selectAdapter()` in `libs/comms/src/adapter.ts`) already dispatches purely on the channel
string's `<kind>:` prefix. Once `email:<address>` is a channel a caller can name (paging's new
fallback, R5 below), no new call site, controller route, or event type is needed for it to reach
`EmailCommsAdapter`. This feature is additive at the channel layer only, exactly as adding Teams/
Telegram was.

## R4 — `EmailCommsAdapter`'s DI/resolver shape

**Decision**: One injected send port, no per-tenant resolver. Compared against both existing
resolver shapes:

- `ChatSendPortResolver` (Slack/Teams/Telegram): `(tenantId: string) => Promise<ChatSendPort | undefined>`
  — exists because a chat provider's credentials are per-tenant and may not be configured, so
  "undefined" is a real, must-handle outcome (FR-018: never fall back to another tenant's
  credentials).
- `BuzzConfigResolver` + `BuzzRelayPort` (Buzz): two ports, because Buzz needs both a per-tenant
  config (channel id, secret key, auth tag) AND a way to build a relay client from it.

Email has neither. `MailTransport` is one process-wide instance (already selected once via
`MAIL_TRANSPORT` and injected into `MailerService`), not a per-tenant credential — there is no
"not configured for this tenant" outcome to represent, and the target address is already fully
present in the channel string (`email:<address>`), so there is nothing to resolve by tenant id at
all. `EmailCommsAdapter` therefore takes exactly one constructor argument:

```ts
export type EmailSendPort = (to: string, email: RenderedEmail) => Promise<{ ok: boolean; error?: string }>;
```

bound once, in `comms.service.ts`, to a thin wrapper around the injected `MailTransport.send()`
(revised 2026-09-11 — Design Review finding M2, R8: `MailTransport`, not `MailerService`, since
`MailerService` never throws and would make failures unreachable; see
`contracts/email-comms-adapter.md`). `libs/comms` already depends on one pure `@landfall` lib
that isn't `@landfall/integrations` — `@landfall/buzz-bridge`, for `buzz-comms-adapter.ts`'s
payload building — so a second pure-lib dependency, on `@landfall/email-templates` (used to build
the `RenderedEmail` from the envelope's plain-text body), follows an established precedent rather
than introducing a new kind of coupling.

**Encoded as**: spec.md FR-001/FR-003, Clarifications session 2026-09-11; `contracts/email-comms-adapter.md`.

## R5 — The literal paging.ts diff

**Current code** (`libs/oncall/src/paging.ts`, `buildPagingNotification()`):

```ts
const channel =
  responder.slackReachable === 'reachable' && responder.slackHandle
    ? responder.slackHandle
    : `slack:unmatched:${responder.responderId}`;
```

**Proposed**:

```ts
const channel =
  responder.slackReachable === 'reachable' && responder.slackHandle
    ? responder.slackHandle
    : responder.email
      ? `email:${responder.email}`
      : `slack:unmatched:${responder.responderId}`;
```

Slack-reachable responders are unaffected (first branch unchanged). A responder who is
Slack-unreachable but has a real email now targets `email:<address>` instead of the sentinel. A
responder with neither keeps today's `slack:unmatched:<responderId>` sentinel — still an honest,
loudly-recorded "no reachable channel" outcome (the sentinel is refused by `SlackCommsAdapter`/
recorded as a failure under real egress, and shown plainly in simulation), not silently dropped,
satisfying spec.md FR-007/Edge Case 4.

This one change is sufficient for BOTH call sites that build a page from an `OnCallResponder`
(`oncall.service.ts`'s `pageResponders` for the initial page, and the escalation path that also
calls `buildPagingNotification` per level) because both already funnel through this one function
— there is exactly one place a page's channel is decided. No duplicate logic to fix in two places.

**Encoded as**: spec.md FR-006; `data-model.md`.

## R6 — Docs: what actually needs updating

- **Integrations Architecture** (`apps/docs/src/pages/architecture/Integrations.tsx`): exists,
  live, describes the shared connector framework (`IntegrationAdapter`/`ConfigStore`/etc.) using
  GitHub as the worked example. It does not currently mention Teams, Telegram, Buzz, or the
  real-egress gate concept for comms channels at all — the whole "comms channel" tier (Slack and
  friends) sits one layer below what this page describes (a `CommsAdapter`, not an
  `IntegrationAdapter`). This plan adds one short passage naming Slack/Teams/Telegram/Email as the
  comms-channel tier and stating the real-egress gate, rather than forking a second architecture
  description (satisfies the Integration DoD item 4 in `plan.md`).
- **On-call/paging docs**: searched `apps/docs/src/pages` for any dedicated on-call/paging page —
  none exists. The closest existing content is the *trigger*-side docs
  (`integrations/PagerDuty.tsx`, `integrations/Opsgenie.tsx`, `triggering/VendorStatusWatch.tsx`),
  which describe reading on-call schedules and opening incidents, not the send side of paging.
  **Open item carried to `tasks.md`**: either add a short "how a page is delivered" passage to the
  existing PagerDuty/Opsgenie docs page (which already the entry point for the on-call feature)
  stating the email fallback, or confirm with a `needs-human`-style note if a dedicated page is
  judged necessary — this plan's default (least new surface area, matching how paging itself has
  never had its own docs page across features 028/055/056/058) is to extend the existing
  PagerDuty page, not create a new one.

**Encoded as**: spec.md FR-011, User Story 3.

## R7 — HTML escaping for the new template (REVISED 2026-09-11 — senior design review findings M1/S2)

**Superseded decision, kept for the record**: the original version of this note proposed that
`incidentPageEmail()` would receive severity/entity/impact/responderName as separate fields and
call `escapeHtml()` on each independently for the HTML part, "exactly as `incident-invite.ts`
already does for its own untrusted `title`/`severity` fields." **Both the premise and the citation
were wrong**, caught by the real senior design review (Opus, adversarial, run 2026-09-11 — see
"Design Review" below):

- **The premise (M1)**: there is nowhere for those separate fields to come from. The shared
  `OutboundEnvelope` port (`libs/comms/src/adapter.ts`) every comms adapter's `send()` receives
  carries exactly `channel`/`body`/`actions?` — `CommsService.send()` never derives more than that
  from the timeline for any channel. A template designed to take severity/entity/impact as inputs
  could never actually be handed them without a second, parallel data flow into the send path,
  which nothing in this feature (or the existing gate) provides. See the "Design Review" section's
  Finding M1 for the full analysis and the fix.
- **The citation**: `incident-invite.ts` does not call `escapeHtml()` directly on its `title`/
  `severity` fields either — it flattens them with `singleLine()` (a control-char/whitespace/length
  guard, not an HTML escape) and relies on the `heading()`/`dataLine()`/`transcript()` component
  helpers it passes them into to escape internally. No template in this codebase calls
  `escapeHtml()` at a template's own call site; every one of them delegates escaping to whichever
  `components.ts` helper renders the value. This note's original wording implied a direct call
  that does not exist anywhere in the codebase it was citing.

**Corrected decision (M1 body-driven fix + S2)**: `incidentPageEmail()` takes the single
already-composed plain-text page body as its only content input (FR-004). That body's only
untrusted segment — the incident notice (severity/entity/impact) — was already escaped exactly
once, upstream, by `paging.ts`'s `escapeUntrusted()`, which encodes `&`, `<`, `>`: the only three
characters that matter for safety in an HTML **text node** (a quote character is inert there; it
only matters inside an HTML attribute, and this template never builds one from body content). So
the corrected question is not "how do we escape the underlying values" (there are no longer
separate underlying values reachable here at all) but **"how do we avoid double-escaping an
already-escaped string"** — this is finding S2's real point, correcting an earlier, wrong framing
in this same research note (which claimed the problem was that `escapeUntrusted()` "does NOT touch
quote characters" — irrelevant for a text node, and not the actual hazard).

The template interpolates `body` via `paragraph()`, which the codebase already documents as
accepting "pre-escaped inline HTML" (`components.ts`'s own doc comment on `paragraph()`) — exactly
the state `body` is already in. It does **not** pass `body` through `escapeHtml()`, `heading()`,
`dataLine()`, `transcript()`, or any other helper that escapes internally — doing so would
double-encode the notice (`&amp;` → `&amp;amp;`), which four of the five existing component
helpers (`heading`, `dataLine`, `eyebrow`, `transcript`, `linkFallback`) do internally and one
(`paragraph`) deliberately does not, which is precisely why `paragraph()` is the right helper for
an already-escaped value and the others are not.

**Newline handling** (also specified here, since the prior version of this note did not address
it at all): a mail client does not render a raw `\n` inside an HTML text node as a line break —
without an explicit style, the multi-line page body would collapse onto one line. Rather than
transform the (already-escaped) string by replacing `\n` with `<br>` — a second string operation
on content that must not be touched again — the template's own wrapping `<p>` for the body
carries `white-space: pre-wrap` (a small, additive, optional style parameter on `paragraph()`, not
a new helper), which renders the string's existing newlines as visual line breaks with zero
further transformation of `body` itself.

**No new escaping utility, still true**: nothing above introduces a new escaping function. It
narrows *how* the existing ones are used, given M1's body-driven redesign.

**Encoded as**: spec.md FR-004/FR-005; `contracts/email-paging-template.md`; "Design Review"
Findings M1/S2 below.

## R8 — Module wiring across the four `core-api` processes (REVISED 2026-09-11 — senior design review finding M2)

**Superseded decision, kept for the record**: the original version of this note concluded
`CommsModule` needed `MailerService` added to its own `providers` array (the pattern
`IncidentsModule`/`IntegrationsModule`/`OnboardingModule`/`CxiGrpcServerModule` already use for
that class), because `MailerService` is deliberately not exported by `MailModule` (only
`MailTransport` is, `@Global()`).

**Why this whole discussion is now moot (M2)**: the real senior design review (2026-09-11, see
"Design Review" below) found that binding the adapter to `MailerService` at all was itself wrong
— `MailerService.send()` catches and swallows every delivery error, so it never surfaces a
failure, making `comms.message.failed` unreachable for email (Finding M2). The fix is to bind
`EmailCommsAdapter`'s send port directly to `MailTransport`, not `MailerService` — and
`MailTransport` **is** exported by the already-`@Global()` `MailModule`, so `CommsService` can
simply inject it (`constructor(..., private readonly mailTransport: MailTransport)`) with **zero**
provider or import changes to `CommsModule` at all. Every one of the four `BACKGROUND_ROLES`
processes that imports `CommsModule`/`OnCallModule` already has `MailModule` present in its DI
graph (confirmed below, unchanged from the original check), so `MailTransport` is available
everywhere `CommsService` is.

The verification that remains true and worth keeping:

- `CommsModule` is imported by `AppModule` (the `core-api` process) directly, and by `OnCallModule`
  (which `WorkerAppModule` imports for `BACKGROUND_ROLES=sweeps`) — so `EscalationSweepService`,
  which runs in the `background-worker` process, gets the same `CommsService` (and therefore the
  same `EmailCommsAdapter`) as `core-api` does. `WorkerAppModule` already imports `MailModule`
  directly (for its own reasons, confirmed in `apps/core-api/src/worker/worker-app.module.ts` — the
original citation of this file omitted its directory prefix, corrected here per the review's nit),
so `MailTransport` is
  present in that process's DI graph independent of anything this feature does — no new
  process-wiring gap.
- `IngestAppModule`/`GatewayAppModule` (trigger-ingest, realtime-gateway) import `MailModule` but
  not `CommsModule`/`OnCallModule` — unaffected either way, since neither process ever sends a
  comms message.

**Conclusion**: no `CommsModule` change is needed at all — `CommsService`'s constructor gains
`MailTransport` as a new injected dependency, and `MailTransport` is already reachable everywhere
`CommsService` is instantiated. This also means the earlier plan.md line asking "does
`CommsModule` need `MailerService` added to its providers" no longer has an answer to give: the
question itself doesn't arise under the M2 fix.

## Design Review — preliminary same-model self-check (2026-09-11, SUPERSEDED as the constitutional gate)

A same-model pass was run first, before tasks.md generation, and surfaced 4 findings (1-4 below).
**This pass did NOT satisfy constitution v1.3.0's mandatory senior design review requirement** —
the constitution requires a review by "a model more capable than the plan's own author," precisely
because a same-model self-review has already been shown, on another feature in this repo, to miss
must-fix errors a genuinely different/more capable reviewer catches (the v1.3.0 Sync Impact Report
cited in `CLAUDE.md`). Treating this self-check as if it satisfied the gate was itself the failure
mode the constitution exists to prevent, and `plan.md` originally (incorrectly) recorded it that
way ("self-performed by this plan's own author, no more capable model was available"). It has
since been corrected — see plan.md and the real review below, which superseded it.

The 4 self-check findings, largely still valid as bug reports (their *fixes* held up), but with one
material correction (Finding 1's stated mechanism) made by the real review that follows:

1. `widenFallbackResponder()` fabricates a fake "Slack reachable" state unconditionally, including
   under real egress — a real, pre-existing bug, fix retained (see the real review's confirmation
   and correction below).
2. `comms.module.ts` needs a provider addition (`MailerService`), not a module import — later made
   entirely moot by the real review's Finding M2 (bind to `MailTransport` instead; no module
   change needed at all).
3. Process-wiring check across the four `BACKGROUND_ROLES` processes — cleared, no gap found;
   unaffected by later findings.
4. HTML-escaping double-application risk — real concern, but framed around the wrong mechanism
   (escaping a separate raw value) because it hadn't yet been caught that no separate raw value is
   reachable at all (that is what the real review's Finding M1 caught).

## Design Review (constitution v1.3.0 mandatory senior review — REAL, run 2026-09-11)

Run by a genuinely more capable, different model (Opus) than this plan's own author, as an
explicit adversarial pass against live source — checking every reuse/mechanism claim in this
plan/research, not merely this document's internal consistency. **This is the review that
satisfies the constitution's gate**; the self-check above does not and is retained only as a
record of what was found before the real gate ran. 3 must-fix (M1-M3), 3 should-fix (S1-S2, S3),
several nits — all resolved before `/speckit.tasks`. None deferred as `needs-human`.

**M1 (CRITICAL, must-fix) — the plan's own artifacts described TWO INCOMPATIBLE data flows,
making the adapter literally uncallable as originally contracted.** The original
`contracts/email-paging-template.md` defined `incidentPageEmail(input: IncidentPageInput)` taking
STRUCTURED raw fields (`responderName`, `role`, `severity`, `entity`, `impact`, `dashboardUrl`,
`onboardingSnippet`, `ackUrl`) — but the shared `OutboundEnvelope` port every comms adapter's
`send()` actually receives (`libs/comms/src/adapter.ts`) carries exactly THREE fields: `channel`,
`body`, `actions?`. `CommsService.send()` never derives more than that from the incident timeline
for any channel — the adapter, as originally contracted, could never actually see
severity/entity/impact/responderName/role/ackUrl as separate values. **Fix (option (a), the
simpler of the two the review offered, adopted per operator instruction rather than option (b)
extending the shared port)**: `incidentPageEmail()` now takes the single already-composed,
already-escaped body string as-is — the exact string `paging.ts`'s `buildPagingNotification()`
already builds for Slack — never separate structured fields. This is not only simpler; it also
resolves a **gate-integrity** question the review raised explicitly: option (b) (extending
`OutboundEnvelope` or re-reading structured fields separately) would have let a re-rendered email
diverge from the exact body a human approved, undermining the feature-009 approval gate's whole
point ("what ships is what was approved"). Option (a) cannot diverge, because there is nothing
left to re-derive. FR-004/FR-005/R7 rewritten accordingly (see above) — the escaping claim in the
old R7/FR-005 ("escape the underlying untrusted value with `escapeHtml()`") is retired: there is
no separate underlying value left to escape.

**M2 (must-fix, real bug) — binding to `MailerService` would make `comms.message.failed`
UNREACHABLE for email, contradicting this plan's own stated failure-handling behavior.**
`MailerService.send()` (`apps/core-api/src/onboarding/mailer.service.ts`) catches every delivery
error internally, logs it, and always resolves — it never throws. `MailTransport.send()` (the
layer below it, `apps/core-api/src/mail/mail-transport.port.ts`) is what actually throws on
failure, including a typed `MailTransportRejectedError` for a malformed/refused recipient
(`assertWellFormedAddress`). With `MailerService` injected as originally planned, EVERY email send
would return success and record `comms.message.sent`/`simulated:false` regardless of whether SMTP
actually accepted it — directly contradicting this plan's Summary/Constraints claim that "a mail
failure is recorded as `comms.message.failed`, exactly like Slack/Teams/Telegram." **Fix**: inject
`MailTransport` directly, not `MailerService`. Strictly better on three counts the review named:
(1) it actually throws, so failures are honest; (2) `MailTransport` is already `@Global()`-exported
by `MailModule`, so `CommsModule` needs **zero** provider-wiring change — this makes the entire
"does `CommsModule` need `MailerService` added to its providers" question in the original R8/plan.md
Project Structure moot, not just answered differently (see R8, revised above); (3) address
well-formedness validation (`assertWellFormedAddress`) is already enforced inside every transport,
for free, instead of duplicating a regex in `libs/comms`. FR-003 rewritten to name `MailTransport`
normatively (see above); plan.md's Technical Context/Project Structure updated to match.

**M3 (must-fix, real blast-radius change, previously unstated) — this introduces the FIRST
credential-free real-egress send path in this codebase.** Today, flipping real egress on with zero
integrations configured for a tenant sends NOTHING real on any channel — every existing adapter
resolves an undefined per-tenant credential and records a failure, so real egress alone has never
been *sufficient* to actually deliver anything. After this feature, the SAME toggle, with zero
credentials configured anywhere, starts sending REAL EMAIL to responder addresses, because email
needs no per-tenant credential at all. FR-002/FR-009 are technically satisfied ("gated by real
egress") but the practical MEANING of that toggle silently changes for every tenant that already
has it on. **Fix**: spec.md FR-002 now states this explicitly as a named consequence (not left to
be inferred from "gated the same way"), spec.md gained SC-006, and FR-011's docs requirement now
explicitly requires the on-call/paging docs to say, in words, that enabling real egress now also
enables real outbound email with no separate opt-in.

**S1 (should-fix) — Finding 1's STATED CONSEQUENCE (from the self-check above) was wrong even
though the underlying bug and its fix are both real.** The self-check claimed the
`widenFallbackResponder()` bug would cause "`SlackCommsAdapter.send()` to attempt against the live
Slack API with an email address as the channel ref." **That cannot happen**: `SlackCommsAdapter`'s
`supports()` requires a channel ref matching `/^[UCG][A-Z0-9]/` or a leading `#` — an ordinary
email address matches neither, so `selectAdapter` actually falls through to
`SimulationCommsAdapter` today. **The actual current bug**: under real egress, an escalation page
to an org-fallback responder is silently SIMULATED — the org believes it is paging by "Slack" (the
fabricated handle), but nobody is actually reached by any channel. Still worth fixing exactly as
planned (this new email adapter is precisely what should handle that fallback correctly instead of
a fake Slack preview), but the mechanism claim is corrected here before `tasks.md` generates a test
asserting the wrong thing. **A sharper, genuinely dangerous edge case the self-check missed
entirely**: an email whose LOCAL PART happens to match the Slack channel-ref regex (e.g.
`"U2ops@acme.com"`) IS claimed by `SlackCommsAdapter` today, since `supports()` only inspects the
channel string's shape, not whether it is a well-formed email — that is the one case that really
does risk a wrong-target *live* send, and is the better justification for this fix than the one
originally written. `apps/core-api/src/oncall/escalation-sweep.service.spec.ts`'s test suite
covers this exact edge case directly (see tasks.md).

**S2 (should-fix) — the escaping rationale (self-check Finding 4 / original R7) was wrong about
the mechanism AND missed the real hazard.** It claimed `escapeUntrusted()` was insufficient because
it "does NOT touch quote characters" — but in an HTML **text node** (where these values land),
quotes are inert; only `&`/`<`/`>` matter, and `escapeUntrusted()` already handles those correctly.
**The real hazard is the opposite: double-escaping.** The email-template helper functions are
inconsistent by design — some (`heading`, `dataLine`, `eyebrow`, `transcript`, `linkFallback`)
already call `escapeHtml()` internally on their arguments; `paragraph()` deliberately does not (its
own doc comment: "Accepts pre-escaped inline HTML"). The original contract said BOTH "escape every
untrusted string before interpolation" AND "built via heading/paragraph/linkFallback/transcript,"
which would have double-escaped in four of the five helpers and under-escaped in the fifth
(`paragraph`) had structured fields still been in play. **Resolved by M1's body-driven redesign**:
since the body arrives already escaped and there is no separate raw value left, the template
interpolates it via `paragraph()` specifically (the one helper that expects pre-escaped input) and
never re-escapes it. `libs/email-templates/test/templates.spec.ts` gained an explicit
no-double-escaping assertion (a responder must never see `&amp;amp;` in a rendered page email) and
a newline-handling test (`white-space: pre-wrap` on the body's wrapping paragraph, R7).

**S3 — resolved by the process correction itself**: this review IS now the mandatory gate the
constitution requires, not a self-performed one; see plan.md.

**Nits, all addressed**:
- FR-006 (original) named "equivalent channel-construction logic in `oncall.service.ts` AND
  `escalation-sweep.service.ts`" as if two places needed the same fix — there is only ONE such
  place (`paging.ts`'s `buildPagingNotification()`, called by both). Narrowed in spec.md to avoid
  generating a phantom duplicate task; `widenFallbackResponder()`'s fix is named as the separate,
  distinct bug it actually is.
- The original R7's "`incident-invite.ts` already does [this]" citation was inaccurate —
  `incident-invite.ts` uses `singleLine()` (a flattening guard, not an HTML escape) and relies on
  component helpers to self-escape, not a direct `escapeHtml()` call. Corrected in R7 above.
- plan.md's Project Structure had a stale file path for `worker-app.module.ts` missing the
  `apps/core-api/src/worker/` prefix — its substance (that `WorkerAppModule` already imports
  `MailModule`) was otherwise correct; path corrected in plan.md.
- `checklists/requirements.md` incorrectly checked off "no implementation details leak into
  specification" while several FRs name specific files/functions — corrected: the checkbox is now
  unchecked with a recorded, deliberate-deviation rationale (see that file's Notes).

**Outcome**: 3 must-fix + 3 should-fix + 4 nits, all resolved in this plan/research/spec/contracts
pass before `/speckit.tasks`. Nothing deferred as `needs-human` — every finding had a single
reasonable resolution once checked against live source, and the chosen option (M1's simpler
body-driven approach over the structured-port alternative) was an explicit operator instruction,
not a judgment call left open.
