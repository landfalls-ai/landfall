# Implementation Plan: Beacon Real-Time Chat & Code-Context Investigator

**Branch**: `20260818-202035-beacon-chat-code-context` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260818-202035-beacon-chat-code-context/spec.md`

## Summary

Replace `ChatReactionService`'s template-only chat replies with genuine LLM-backed agent turns, gated narrowly by an explicit directed-at-Beacon address (a leading-token "Beacon" or literal `@agent`, per the senior review's correction — not the pre-existing broad question-shaped trigger); extend that same directed reply path into durable sub-investigations; add a `codeFinding` canvas widget type that renders a finding's `codeRef` as a real code snippet + permalink; and auto-trigger a read-only repo→service mapping pass the moment GitHub connects, writing the authoritative mapping into the GitHub connection's existing config store and a citable summary into Org Memory. All five stories build entirely on already-adopted platform components (the diagnosis-agent engine, NATS event bus, Postgres event-sourced timeline, the GitHub connection's `ConfigStore`, Org Memory, the signal/plugin registry, Redis) — no new infrastructure category is introduced.

## Senior Design Review (constitution v1.3.0)

**Did not pass as originally drafted** — the mandatory review (a more capable model than the one that authored this plan, verifying reuse/mechanism claims against actual source) found **14 must-fix errors**, all resolved and recorded in `research.md`'s and `data-model.md`'s revision notes and in `contracts/*.md`; none deferred:

1. `ChatReactionService.buildReply()` doesn't exist — the real method is `react()`.
2. The reply-linkage field is `inReplyToSeq`, not the invented `respondingTo`.
3. `groundedIn` reinvented an already-existing `provenance` field; the original payload draft was also missing `at`/`synthesized`, the latter load-bearing for an existing eval assertion (`libs/incident-sim/src/assertions/a7-templated-disclosure.ts:16`).
4. The Project Structure omitted `libs/diagnosis-agent` — a separate ESM package where US1's actual single-turn engine entry point must be built; `apps/core-api`'s `DiagnosisService.startRun` only loads it, doesn't contain it.
5. Adding `codeFinding` to `libs/contracts`'s `WidgetTypeSchema` alone is inert — the actually-enforced enum is a hand-duplicated copy in `libs/diagnosis-agent/src/tools.mjs:125`; both must change together. (The `WidgetCard.tsx` frontend claim was independently re-verified as correct.)
6. A sub-investigation tab renders NO chat today (`filterChatEvents` excludes `agent.*`/`chat.message` entirely when `subTab !== 'all'`) — US3 requires changing that filter, not just tagging the reply with a field it doesn't read.
7. The existing manual repo mapping lives in the GitHub connection's `ConfigStore`, not Org Memory — the original data model invented a parallel store.
8. `OrgMemoryEntry`'s real Prisma columns (fixed `confidence: 'established'|'unconfirmed'` enum, no JSON payload) can't hold the structured mapping shape the original draft proposed — resolved by keeping the structured mapping in `ConfigStore` and using Org Memory only for a citable summary, in fields it already has.
9. The GitHub plugin has no repository-enumeration operation — this is genuinely new plugin surface, not pure reuse as originally claimed (though it can be backed by an already-proven internal client).
10. "The organization's known services" referenced a `Service` entity that doesn't exist in the schema — left as an explicit open decision for `/speckit-tasks`, not silently resolved.
11. `opening-context.ts` cannot read a plugin-supplied hint the way originally described — `deriveOpeningNarrative` is pure (timeline rows only); the fix requires widening its signature and its caller in `diagnosis.service.ts`, not a change confined to `opening-context.ts`.
12. Widening `ConnectedPlugin` alone doesn't populate anything — the actual assembly point is `TenantPluginRegistry.listFor()`, not the base `PluginRegistry.list()`; the cited line range was also off by a few lines.
13. US2's spec-level Independent Test used a negative example ("...right?") that ends in `?` and would therefore already trigger a reply today under the very rule the test claims it shouldn't — fixed in `spec.md`.
14. The plan's claim that "ordinary chatter stays free of agent involvement, exactly as today" was false: today's pre-existing chat-reaction gate already fires on most question-shaped messages, not just ones addressed to Beacon. Resolved as a genuine, recorded scope narrowing (`spec.md`'s Clarifications section, second senior-review entry): the REAL-agent-turn path fires only on an explicit direct address (leading "Beacon" or `@agent`), not on a bare question alone.

Several citation-only errors (off-by-a-few-lines on `CodeRefSchema`, `withRunStartLock`, `ConnectedPlugin`, `rateOk`/`markReacted`) were corrected alongside the above and are not separately numbered.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend); the diagnosis-agent engine itself is a separate ESM package (`libs/diagnosis-agent`, `.mjs`) loaded via `esm-loader.ts` — no new language, but a second module system already present in the repo that US1/US4's engine-side work must respect.
**Primary Dependencies**: The diagnosis-agent ESM engine (`libs/diagnosis-agent/src/{index.mjs,tools.mjs}`, loaded by `apps/core-api/src/diagnosis/esm-loader.ts`) — where US1's new single-turn entry point and US4's widget-type enum both actually need to land, corrected from the original draft's `apps/core-api`-only source map; `libs/contracts` (Zod schemas, kept in sync but not runtime-enforced for widget types); `libs/signals` + `apps/core-api/src/signals/tenant-plugin-registry.ts` (plugin registry); existing NATS event bus; the GitHub connection's `ConfigStore` (via `IntegrationsService.patchConfig()`) as the authoritative store for US5's mapping; Org Memory (`apps/core-api/src/org-memory/*`) as a citable mirror only, not the mapping's source of truth; Redis (`ioredis`, already a `core-api` dependency) for the corrected shared rate window.
**Storage**: PostgreSQL event-sourced timeline (existing `agent.message` payload's already-existing `provenance`/`inReplyToSeq`/`synthesized` fields become reachable with new values — no schema change); the GitHub connection's non-secret `ConfigStore` config (US5's authoritative mapping, additive fields on the existing `repoMappings` array, no migration); `OrgMemoryEntry`'s existing columns for a citable mapping summary (no migration — `confidence`'s existing `'established'|'unconfirmed'` enum is reused, not widened); Redis for the shared rate window (new key namespace, no new infra category).
**Testing**: Jest (unit + existing integration/Testcontainers pattern); `libs/incident-sim`'s scenario-eval suite, specifically the A7 assertion (`a7-templated-disclosure.ts:16`) which this feature is the first to make `synthesized:false` reachable in production code for — MUST be re-run and confirmed passing, not assumed.
**Target Platform**: Existing `core-api` (NestJS) + `apps/web` (React SPA) + the `libs/diagnosis-agent` ESM engine they both depend on — no new deployable app.
**Project Type**: Web application (monorepo `apps/core-api` + `apps/web` + supporting `libs/*`, per repo convention).
**Performance Goals**: A directed chat reply should complete in the same order-of-magnitude latency as the existing single-tool diagnosis-agent call path; SC-004 requires latency "indistinguishable" between main-room and sub-investigation replies.
**Constraints**: Real agent turns MUST stay rate/volume-bounded per FR-003/FR-009, and the existing bound's implementation is CONFIRMED process-local (`ChatReactionService.rateOk()`/`markReacted()`, `chat-reaction.service.ts:411-421`, a plain in-process `Map`) — this feature MUST move it to Redis-backed shared state (Principle III), not merely "reuse" it as originally drafted. The mandatory single-active-run lock (`DiagnosisService.withRunStartLock`, defined at `diagnosis.service.ts:684` — corrected citation, `:193` is `startRun` itself) protects full investigations only; a directed chat turn is a lighter-weight, separate operation and MUST NOT contend with or require that lock.
**Scale/Scope**: Backend: `ChatReactionService`'s reply-building internals rewritten; `reaction-policy.ts` widened and narrowed (add explicit "Beacon" address, per finding 14 restrict the real-turn path to explicit address only); a new single-turn entry point inside `libs/diagnosis-agent` (finding 4); dual widget-type enum update across `libs/contracts` and `libs/diagnosis-agent/src/tools.mjs` (finding 5); `filterChatEvents` widened for sub-investigation chat visibility (finding 6); a new GitHub-plugin repository-enumeration operation (finding 9); `ConnectedPlugin`/`TenantPluginRegistry.listFor()`/`opening-context.ts`/`diagnosis.service.ts` widened together for the repo-mapping context hint (findings 11-12). Frontend: one new widget body component, in-room guidance copy, a genuinely new sub-investigation chat compose surface (not an extension of something existing, per finding 6).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infrastructure category. US1/US3's "real LLM-backed chat" reuses the diagnosis-agent's own existing LLM call path. US5's repo-mapping pass reuses the GitHub App's already-proven installation-token client (confirmed live this session) via one new plugin operation, not a new API integration.
- **II. Security & Multi-Tenant Isolation First**: PASS, with an explicit new surface to guard: a directed chat message becoming a genuine tool-calling agent turn widens what an incident participant can trigger. Plan MUST carry: (a) the same tenant/incident scoping the full-run path already enforces; (b) the existing quarantine/shadow-boundary rule applies identically to a directed-turn reply; (c) US5's automatic mapping pass is read-only against source control, and its write path (corrected: `ConfigStore` via `patchConfig()`, plus an `OrgMemoryEntry` mirror) stays scoped to the connecting org's own tenant, matching the isolation both stores already enforce — no cross-tenant reachability introduced.
- **III. Built for Scale & Statelessness From Day One**: PASS, contingent on a real fix, not a re-check: the rate/volume bound's existing implementation is CONFIRMED process-local (an in-process `Map`), a genuine, previously-undocumented Principle III gap this feature MUST close by moving it to Redis-backed shared state — see Technical Context Constraints.
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. A genuine agent-turn reply reuses the EXISTING `agent.message` payload's `provenance`/`inReplyToSeq`/`synthesized`/`disclosedAsTemplated` fields with new values (`synthesized:false` becomes reachable for the first time) — no new event type, no new fields (corrected from the original draft's invented `groundedIn`/`respondingTo`). The `codeFinding` widget and the automatic repo mapping are likewise event-sourced/config-sourced, not out-of-band writes.
- **V. Human-in-the-Loop for State-Changing Actions**: PASS. US1/US3 are read/reply only (FR-018 reaffirms remediations stay propose-only); US5's automatic mapping is read-only against GitHub and, per FR-015, a low-confidence result requires admin confirmation before being treated as authoritative.
- **VI. Monorepo & Framework Discipline (NestJS)**: PASS, with a corrected scope: backend work spans `apps/core-api`'s existing Nest module boundaries (`diagnosis`, `integrations`, `org-memory`, `signals`) AND `libs/diagnosis-agent` (the ESM engine package `core-api` already depends on) — not "all inside `apps/core-api`" as the original draft claimed. Both are already-established parts of this monorepo; no new service, no new package.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS. Contracts affected: `libs/contracts/src/dto/agent.ts`'s `WidgetTypeSchema` AND its actually-enforced twin `libs/diagnosis-agent/src/tools.mjs`'s widget-type enum (both, per finding 5); `reaction-policy.ts`'s matcher. Scenario-as-eval: the existing chat-reaction spec suite, `reaction-policy.spec.ts`, AND `libs/incident-sim`'s A7 assertion (now exercised for real, per finding 3) are the regression baseline.
- **Integration requirements (v1.2.0 gate)**: US5 materially changes the already-shipped GitHub integration's agent-facing wiring (closes research D15/D6). This plan MUST also satisfy the gate's other three items for that changed surface: the docs-site GitHub setup guide gets a short addendum describing the automatic mapping step; the "Integrations Architecture" page is updated (not forked) to mention automatic mapping; incident-triggering is unaffected (already shipped), item 3 needs no change.
- **Mandatory senior design review (v1.3.0 gate)**: COMPLETE for this plan — see the "Senior Design Review" section above. 14 must-fix findings, all resolved and recorded, none deferred.

**Gate status after review and correction**: PASS (no unjustified deviation; the Complexity Tracking table below is empty).

## Project Structure

### Documentation (this feature)

```text
specs/20260818-202035-beacon-chat-code-context/
├── plan.md              # This file (incl. the Senior Design Review record)
├── research.md          # Phase 0 output (revised post-review)
├── data-model.md         # Phase 1 output (revised post-review)
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (revised post-review)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
libs/
├── diagnosis-agent/src/
│   ├── index.mjs                      # NEW export: a bounded, single-tool-loop entry point distinct from runInvestigation (US1/US3)
│   └── tools.mjs                      # WidgetType enum (:125) += 'codeFinding' (US4) — the ACTUALLY-enforced copy
├── contracts/src/dto/agent.ts         # WidgetTypeSchema += 'codeFinding' (kept in sync; not runtime-enforced on its own)
├── signals/src/registry/registry.ts   # ConnectedPlugin (:31-40) += contextHint?: string (US5/D15 follow-up)
└── incident-sim/src/assertions/a7-templated-disclosure.ts  # unchanged, but now exercised against real synthesized:false events — re-run, don't assume green

apps/core-api/src/
├── diagnosis/
│   ├── chat-reaction.service.ts       # react() rewritten: dispatch to the new libs/diagnosis-agent single-turn entry point
│   ├── reaction-policy.ts             # widened (leading-token "Beacon") AND narrowed (real-turn path requires explicit address, not bare question)
│   ├── reaction-events.ts             # unchanged shape — disclosedAsTemplated:false/synthesized:false paths become reachable
│   ├── diagnosis.service.ts           # loadOpeningNarrative/startRun widened to fetch TenantPluginRegistry.listFor() and pass contextHint through
│   ├── opening-context.ts             # deriveOpeningNarrative signature widened: new optional hints parameter, never assigned into ctx.scope
│   ├── shared-rate-window.*           # new: Redis-backed replacement for chat-reaction.service.ts's in-process Map
│   └── github-repo-mapping.service.ts # new: US5's automatic mapping pass, triggered post-install-callback
├── signals/
│   └── tenant-plugin-registry.ts      # listFor() assembles contextHint per connection (US5/D15)
├── integrations/
│   ├── github-installation.controller.ts  # extended: on successful callback, kick off the mapping pass (fire-and-forget, read-only)
│   └── integrations.service.ts        # patchConfig() reused as-is to write automatic repoMappings entries (US5's authoritative store)
├── org-memory/
│   └── org-memory.repository.ts       # extended: a citable mapping-summary entry (US5's mirror, using existing confidence enum — not the primary store)
└── vetting/ (unchanged — agent.message handling already generic)

apps/web/src/
├── widgets/
│   ├── bodies/ (new CodeFindingBody.tsx)
│   └── WidgetCard.tsx                 # add 'codeFinding' case to body() switch (plain-string-typed, genuinely simple)
├── features/warroom/
│   ├── ChatStream.tsx                 # filterChatEvents widened: admit agent.message/chat.message into a non-'all' subTab, keyed by humanActorId
│   ├── messageRenderers.tsx           # in-room guidance copy (US2 FR-005), real-reply attribution styling (FR-006)
│   └── (new) sub-investigation chat compose surface — genuinely new UI, not an extension of an existing compose box (US3)
└── features/integrations/GitHubConnection.tsx  # surfaces automatic-mapping results (confirmed + pending-confirmation) alongside the existing manual mapping UI
```

**Structure Decision**: Spans `apps/core-api` (diagnosis, integrations, org-memory, signals modules), `apps/web` (widgets, warroom features), and `libs/diagnosis-agent` + `libs/contracts` + `libs/signals` + `libs/incident-sim` — corrected from the original draft's `apps/core-api`-only claim. All are already-established parts of this monorepo; no new app or package, matching Constitution Principle VI.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
