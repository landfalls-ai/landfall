# Implementation Plan: Org-Editable Agent Definitions (Beacon)

**Branch**: `20260819-011935-beacon-agent-definitions` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260819-011935-beacon-agent-definitions/spec.md`

## Summary

Split the Diagnosis Agent's hardcoded `SYSTEM_PROMPT` at its own existing "Hard rules (security):"
heading into `BASE_INSTRUCTIONS` (mechanics) and `HARD_RULES` (security, unchanged), add a pure
`composeSystemPrompt(orgInstructions?)` that inserts an org's optional custom instructions between
them — never after — so the security rules are always present, unmodified, and last (the model's
most-authoritative context). Persist the org's instructions as one nullable text column on
`Organization` (same precedent as `workflowConfig`/`admissionPolicy`/`ssoConfig`). Publish the
default read-only and let an admin edit/revert through a new Settings screen. No new tool access,
no new approval-gate path — strictly an instructions/persona layer, additive by default.

## Technical Context

**Language/Version**: JavaScript (`.mjs`, `libs/diagnosis-agent` — no TypeScript in this lib, matches its existing convention) for the prompt composition; TypeScript for the NestJS API surface and React web UI
**Primary Dependencies**: `@strands-agents/sdk` (unchanged usage), Prisma (one new nullable column) — no new external dependency
**Storage**: One new nullable `String @db.Text` column on the existing `Organization` table — no new table
**Testing**: `node:test` (this lib's existing convention, `libs/diagnosis-agent/test/*.test.mjs`) for the prompt composition; Jest for the NestJS controller/service and the React settings screen (`renderToStaticMarkup`, this session's established web convention)
**Target Platform**: Existing `libs/diagnosis-agent` + `apps/core-api` + `apps/web` — no new service
**Project Type**: Web application (existing monorepo apps/libs)
**Performance Goals**: N/A beyond "no measurable prompt-size regression for an org with no customization" (FR-004's byte-identical guarantee is itself the perf/behavior contract)
**Constraints**: The composed prompt MUST always contain `HARD_RULES` verbatim and positioned last, regardless of `orgInstructions` content (FR-005); an org with no customization MUST see zero behavior change (FR-004); custom instructions MUST be length-bounded (FR-006)
**Scale/Scope**: One agent role (Diagnosis Agent — the only one with an editable persona, R1), one new tenant-config column, one new admin-gated API surface, one new settings screen

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure; reuses the existing `Agent`/prompt
  construction, the existing tenant-configuration-column precedent, and the existing admin-gate
  pattern.
- **II. Security & Multi-Tenant Isolation** — PASS, and this feature's central concern: FR-005/
  SC-003 make the security-rules-always-present guarantee structural (string composition, tested),
  not merely a hope that the model complies. The API is admin-gated and tenant-scoped identically
  to every other org-settings surface this session's features have used.
- **III. Scale & Statelessness** — PASS / N/A. A pure composition function plus a plain config
  column; no new service, no new shared state.
- **IV. Event-Sourced Truth & Auditability** — N/A for the config itself (tenant configuration, not
  incident-timeline truth, same class as `workflowConfig`). Not a security-relevant state-changing
  *action* in the Principle IV sense (no incident/tenant data mutation of consequence) — an admin
  changing their own org's agent tone is analogous to changing any other org setting, already
  covered by this platform's general settings-change audit posture, not a new audit surface this
  feature must invent.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, reinforced: FR-008 is explicit that
  this feature adds no path for custom instructions to affect tool access or the approval gate —
  the agent still only ever proposes, never executes, regardless of what an org writes.
- **VI. Monorepo & Framework Discipline** — PASS. Changes live inside existing
  `libs/diagnosis-agent`/`apps/core-api`/`apps/web` — no new app.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, this plan is that process; SC-002/SC-003 are
  explicit automated-test commitments, not just narrative claims.
- **Integration requirements (v1.2.0, four-part gate)** — **NOT triggered.** No externally-facing
  integration is added or materially changed — this is internal agent-instruction configuration,
  the same class of internal-only change the `incident-lifecycle-workflows` feature's own
  Constitution Check already established doesn't engage this gate.

## Project Structure

### Documentation (this feature)

```text
specs/20260819-011935-beacon-agent-definitions/
├── plan.md, research.md, data-model.md, quickstart.md, contracts/, tasks.md
```

### Source Code (repository root)

```text
libs/diagnosis-agent/src/
├── system-prompt.mjs           # MODIFIED — split into BASE_INSTRUCTIONS/HARD_RULES/composeSystemPrompt; SYSTEM_PROMPT kept as a derived, byte-identical export for back-compat
libs/diagnosis-agent/test/
├── system-prompt.test.mjs      # NEW — the split-is-byte-identical lock, composeSystemPrompt's ordering/inclusion guarantees, adversarial-instruction test (SC-003)
├── runner.test.mjs             # MODIFIED — one new case: orgInstructions threads into the Agent's systemPrompt

apps/core-api/src/diagnosis/
├── diagnosis.service.ts        # MODIFIED — read Organization.agentInstructions (tenant-scoped) at the existing tenantId resolution point, pass into runInvestigation
├── agent-definition.controller.ts  # NEW — GET/PUT /o/:slug/agent-definition, admin-gated
├── agent-definition.service.ts     # NEW — read/write Organization.agentInstructions, length validation
├── agent-definition.spec.ts        # NEW

libs/persistence/prisma/schema.prisma
                                     # MODIFIED — Organization.agentInstructions String? @db.Text
libs/persistence/prisma/migrations/<next>_agent_instructions/
                                     # NEW — additive migration, no backfill

apps/web/src/api/
├── agentDefinition.ts           # NEW — GET/PUT wrappers, mirrors workflows.ts's shape
apps/web/src/features/beacon/
├── BeaconSettings.tsx           # NEW — read-only default + hard-rules display, editable org-instructions textarea, save/revert, guardrail copy (User Story 4)
├── useAgentDefinition.ts        # NEW — load/save hook, mirrors useWorkflowConfig.ts
├── BeaconSettings.test.tsx      # NEW
apps/web/src/pages/OrgDashboardPage.tsx
                                     # MODIFIED — SettingsSection gains 'beacon'; SETTINGS_SECTIONS gains the entry (expect a small merge reconciliation with the still-unmerged incident-lifecycle-workflows PR's own 'workflows' addition to this same file — independent one-line additions, not a real conflict)
```

**Structure Decision**: Existing `libs/diagnosis-agent` + `apps/core-api` + `apps/web` — no new
project. Mirrors the file-per-concern pattern the `incident-lifecycle-workflows` feature's own
`apps/core-api/src/workflows/` and `apps/web/src/features/workflows/` directories just established
in this same session.

## Complexity Tracking

No unjustified Constitution Check violations. One additive schema column, one additive optional
function parameter, zero new tables, zero new services, zero new external dependencies.
