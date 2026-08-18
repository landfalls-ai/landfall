# Implementation Plan: Beacon Real-Time Chat & Code-Context Investigator

**Branch**: `20260818-202035-beacon-chat-code-context` | **Date**: 2026-08-18 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260818-202035-beacon-chat-code-context/spec.md`

## Summary

Replace `ChatReactionService`'s template-only chat replies with genuine LLM-backed agent turns, gated by a widened directed-at-Beacon mention rule that recognizes "Beacon" as a leading-token address (not only `@agent`/questions); extend that same directed reply path into durable sub-investigations; add a `codeFinding` canvas widget type that renders a finding's `codeRef` as a real code snippet + permalink; and auto-trigger a read-only repo→service mapping investigation the moment GitHub connects, persisting confident matches into Org Memory. All five stories build entirely on already-adopted platform components (the existing diagnosis-agent engine, NATS event bus, Postgres event-sourced timeline, Org Memory store, signal/plugin registry) — no new infrastructure category is introduced.

## Technical Context

**Language/Version**: TypeScript (NestJS backend, React frontend) — matches the rest of the monorepo, no new language.
**Primary Dependencies**: Existing diagnosis-agent engine (`apps/core-api/src/diagnosis/*`, the same ESM engine `DiagnosisService.startRun` already loads), `libs/contracts` (Zod schemas), `libs/signals` (plugin registry, incl. `github.plugin.ts`), existing NATS event bus, existing Org Memory service (`apps/core-api/src/org-memory/*`).
**Storage**: PostgreSQL event-sourced timeline (no new table category — new event *types* on the existing `incident_events` append-only log; Org Memory's existing `org_memory_entries`/`org_memory_events` tables for US5's persisted mapping).
**Testing**: Jest (unit + existing integration/Testcontainers pattern), matching every other core-api feature.
**Target Platform**: Existing `core-api` (NestJS) + `apps/web` (React SPA) deployables — no new deployable app.
**Project Type**: Web application (monorepo `apps/core-api` + `apps/web`, per repo convention).
**Performance Goals**: A directed chat reply should complete in the same order-of-magnitude latency as the existing single-tool diagnosis-agent call path (no new hard SLA introduced by this spec; SC-004 requires latency "indistinguishable" between main-room and sub-investigation replies, i.e. no incremental overhead from the sub-investigation path itself).
**Constraints**: Real agent turns MUST stay rate/volume-bounded per FR-003/FR-009 (reusing feature 026's `CHAT_REACTION_MAX_PER_MIN`-style config shape, scoped to real calls instead of template renders); the mandatory single-active-run lock (`DiagnosisService.withRunStartLock`, `apps/core-api/src/diagnosis/diagnosis.service.ts:193`) protects full investigations only — a directed chat turn is a lighter-weight, separate operation and MUST NOT contend with or require that lock (a full run stays exclusive per incident; a directed Q&A turn does not need to be).
**Scale/Scope**: Backend: one new/rewritten service (replaces `ChatReactionService`'s reply-building internals), one widened matcher (`reaction-policy.ts`), one new widget-type contract entry, one new automatic-investigation trigger wired to the GitHub install callback, one widened `ConnectedPlugin` type (research D15's follow-up, `libs/signals/src/registry/registry.ts:31-46`). Frontend: one new widget body component, in-room guidance copy, sub-investigation chat compose surface (extending or reusing existing chat UI).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build**: PASS. No new infrastructure category. The "real LLM-backed chat" in US1/US3 reuses the diagnosis-agent's own existing LLM call path (same provider/SDK the full investigation run already uses), not a new model integration. US5's repo-mapping pass reuses the already-adopted GitHub plugin/API client. No buy-vs-build evaluation needed — nothing here is infra plumbing.
- **II. Security & Multi-Tenant Isolation First**: PASS, with an explicit new surface to guard: a directed chat message becoming a genuine tool-calling agent turn widens the actions an incident participant can trigger (previously bounded to template recombination of already-admitted data). Plan MUST carry: (a) the same tenant/incident scoping the full-run path already enforces (verify `DiagnosisService`'s existing RunContext/ShadowBoundary machinery is reused, not reimplemented, for a directed turn); (b) the existing quarantine/shadow-boundary rule (never surface unadmitted/flagged-wrong context) applies identically to a directed-turn reply; (c) US5's automatic mapping pass is read-only against source control and writes only to Org Memory under the connecting org's own tenant — no cross-tenant reachability.
- **III. Built for Scale & Statelessness From Day One**: PASS. The rate/volume bound (FR-003/FR-009) MUST be implemented as shared, cross-instance state (matching feature 026's existing `CHAT_REACTION_MAX_PER_MIN` design, which research must confirm is already cross-instance-safe or note if it is process-local and needs hardening here) — not an in-process counter, per Principle III's "no single-node assumptions."
- **IV. Event-Sourced Truth & Immutable Auditability**: PASS. Every genuine agent-turn reply remains an appended, provenanced `agent.message` event (reusing `AGENT_MESSAGE_EVENT`, `apps/core-api/src/diagnosis/reaction-events.ts:3`), distinguished from a template reply by `disclosedAsTemplated: false` rather than a parallel event type — preserves the existing timeline-is-truth model and the vetting service's existing `agent.message` handling (`apps/core-api/src/vetting/vetting.service.ts:51`). The `codeFinding` widget and the automatic repo mapping are likewise event-sourced (a widget-request/executed pair; a mapping-proposed/confirmed pair), not out-of-band writes.
- **V. Human-in-the-Loop for State-Changing Actions**: PASS. Nothing in this spec executes a state-changing action unattended — US1/US3 are read/reply only (FR-018 explicitly reaffirms remediations stay propose-only); US5's automatic mapping is read-only against GitHub and, per FR-015, requires admin confirmation before a low-confidence result is treated as authoritative.
- **VI. Monorepo & Framework Discipline (NestJS)**: PASS. All backend work stays inside `apps/core-api` using existing Nest module boundaries (`diagnosis`, `org-memory`, `integrations`); no new service.
- **VII. Spec-Driven, Test-Backed Delivery**: PASS (this plan is itself following that flow). Contracts affected: `libs/contracts/src/dto/agent.ts`'s `WidgetTypeSchema` (new `codeFinding` member) and a new codeFinding-widget payload shape; `reaction-policy.ts`'s matcher (behavior contract, covered by its own spec file today). Scenario-as-eval: the existing chat-reaction spec suite and `reaction-policy.spec.ts` are the regression baseline this feature must extend, not replace wholesale.
- **Integration requirements (v1.2.0 gate)**: US5 materially changes the already-shipped GitHub integration's agent-facing wiring (closes research D15 — item 2 of the gate, "dynamic agent access," which the original integration only partially satisfied). This plan MUST therefore also satisfy the gate's other three items for that changed surface: the docs-site GitHub setup guide (already shipped in `specs/20260818-github-repo-integration`) gets a short addendum describing the automatic mapping step; the "Integrations Architecture" page's existing description of the connector/plugin/agent-access model is updated (not forked) to mention that a mapping can now be automatic as well as manual; incident-triggering is unaffected (already shipped) so item 3 needs no change here.
- **Mandatory senior design review (v1.3.0 gate)**: REQUIRED before `/speckit-tasks` proceeds — this plan's reuse claims (`DiagnosisService.startRun`'s lock scope, `AGENT_MESSAGE_EVENT`'s exact shape, `ConnectedPlugin`'s fields, the sub-investigation roster's exact chat-surface state) MUST be verified against source by a model other than the one that authored this plan before task generation begins, per the constitution's binding process (`.specify/memory/constitution.md:241-255`).

**Initial gate status**: PASS (no unjustified deviation; the Complexity Tracking table below is empty).

## Project Structure

### Documentation (this feature)

```text
specs/20260818-202035-beacon-chat-code-context/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md         # Phase 1 output
├── quickstart.md         # Phase 1 output
├── contracts/            # Phase 1 output (new/changed event + widget payload shapes)
└── tasks.md              # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
apps/core-api/src/
├── diagnosis/
│   ├── chat-reaction.service.ts       # rewritten: dispatch to a real agent turn instead of template synthesis
│   ├── reaction-policy.ts             # widened: recognize "Beacon" as a leading-token direct address
│   ├── reaction-events.ts             # unchanged shape; disclosedAsTemplated:false path added
│   ├── diagnosis.service.ts           # new lightweight "directed turn" entry point, distinct from startRun's full-investigation lock
│   ├── sub-investigation-chat.*       # new: wires the same directed-turn path into a sub-investigation's own scope (US3)
│   └── github-repo-mapping.service.ts # new: US5's automatic mapping pass, triggered post-install-callback
├── integrations/
│   └── github-installation.controller.ts  # extended: on successful callback, kick off the mapping pass (fire-and-forget, read-only)
├── org-memory/
│   └── org-memory.repository.ts       # extended: durable service→repository mapping entries (US5), pending/confirmed state
└── vetting/ (unchanged — agent.message handling already generic)

libs/
├── contracts/src/dto/agent.ts         # WidgetTypeSchema += 'codeFinding'; new CodeFindingWidgetPayloadSchema
└── signals/src/registry/registry.ts   # ConnectedPlugin widened (research D15 follow-up) to carry a generic config/mapping hint

apps/web/src/
├── widgets/
│   ├── bodies/ (new CodeFindingBody.tsx)
│   └── WidgetCard.tsx                 # add 'codeFinding' case to body() switch
├── features/warroom/
│   ├── ChatStream.tsx / messageRenderers.tsx  # in-room guidance copy (US2 FR-005), real-reply attribution styling (FR-006)
│   └── investigators.ts / sub-investigation view  # sub-investigation chat compose surface (US3)
└── features/integrations/GitHubConnection.tsx      # surfaces automatic-mapping results (confirmed + needs-confirmation) alongside the existing manual mapping UI
```

**Structure Decision**: No new app or package. This is entirely additive/modifying work inside the existing `apps/core-api` (diagnosis, integrations, org-memory modules) and `apps/web` (widgets, warroom features) — the monorepo's standard structure, matching Constitution Principle VI.

## Complexity Tracking

*No Constitution Check violations — table intentionally empty.*
