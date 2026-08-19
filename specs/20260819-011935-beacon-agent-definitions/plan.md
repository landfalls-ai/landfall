# Implementation Plan: Org-Editable Agent Definitions (Beacon)

**Branch**: `20260819-011935-beacon-agent-definitions` | **Date**: 2026-08-19 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/20260819-011935-beacon-agent-definitions/spec.md`

## Summary

Split the Diagnosis Agent's hardcoded `SYSTEM_PROMPT` at the true boundary between its security
bullets and a trailing style note (corrected during senior review — the naive split at the
"Hard rules (security):" heading alone pulls a non-security line into the security block) into
`BASE_INSTRUCTIONS` and `HARD_RULES`, both derived from the original literal via `indexOf`/`slice`
so byte-exactness is a property of the code, not something a human has to retype correctly. Add a
pure `composeSystemPrompt(orgInstructions?)` that inserts an org's optional custom instructions
between them, with the delimiter escaped against a literal `"""` in org text. Persist the org's
instructions as one nullable text column on `Organization`, following the real, merged
`onCallHandoffWarningMinutes`/`voiceRetentionDays` precedent (corrected — the first draft of this
plan cited an unmerged PR's `workflowConfig` column as precedent instead). Publish the default
read-only (member-readable — corrected from an admin-only first draft that contradicted the spec's
own "any org member" requirement) and let an admin edit/revert through a new Settings screen
placed under the real, merged `apps/web/src/admin/` convention. No new tool access, no new
approval-gate path, and — stated honestly rather than implied by prompt positioning alone — the
actual guarantee of that comes from the existing, unmodified `guards.mjs` trust boundary and
propose-only tool surface, not from this feature's own prompt composition.

## Technical Context

**Language/Version**: JavaScript (`.mjs`, `libs/diagnosis-agent` — no TypeScript in this lib, matches its existing convention) for the prompt composition; TypeScript for the NestJS API surface and React web UI
**Primary Dependencies**: `@strands-agents/sdk` (unchanged usage), Prisma (one new nullable column), a new `libs/contracts` Zod schema (`SetAgentInstructionsSchema`) — no new external dependency
**Storage**: One new nullable `String? @map("agent_instructions")` column on the existing `Organization` table (corrected from an invalid `@db.Text` annotation — see Senior Design Review) — no new table
**Testing**: `node:test` (this lib's existing convention, `libs/diagnosis-agent/test/*.test.mjs`) for the prompt composition; Jest for the NestJS controller/service and the React settings screen (`renderToStaticMarkup`, this session's established web convention)
**Target Platform**: Existing `libs/diagnosis-agent` + `apps/core-api` + `apps/web` — no new service
**Project Type**: Web application (existing monorepo apps/libs)
**Performance Goals**: N/A beyond "no measurable prompt-size regression for an org with no customization" (FR-004's byte-identical guarantee is itself the perf/behavior contract); the new per-run `Organization.agentInstructions` read (corrected — a genuinely new query, not a free field access, see research.md R2a) is accepted as small relative to a diagnosis run's existing DB reads and multi-minute model-call duration
**Constraints**: The composed prompt MUST always contain `HARD_RULES` verbatim and positioned last, regardless of `orgInstructions` content (FR-005); an org with no customization MUST see zero behavior change (FR-004); custom instructions MUST be length-bounded at 2,000 chars, a measured (not guessed) figure (FR-006, research.md R5); the real security boundary (`guards.mjs`, the propose-only tool surface) MUST remain unmodified (FR-008)
**Scale/Scope**: One agent role (Diagnosis Agent — the only one with an editable persona, R1, independently re-verified broadly by senior review), one new tenant-config column, one new dual-permission-level API surface (member read, admin write), one new settings screen, one new contracts schema

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Buy/Adopt Over Build** — PASS. No new infrastructure; reuses the existing `Agent`/prompt
  construction, the existing nullable-scalar tenant-configuration-column precedent, and the
  existing dual-permission-level (`member` read / `admin` write) gate pattern.
- **II. Security & Multi-Tenant Isolation** — PASS, with the load-bearing citation corrected: the
  real boundary is `guards.mjs` (unmodified by this feature) plus the propose-only tool surface,
  not prompt positioning. This feature's own prompt-composition guarantee (FR-005/SC-003) is real
  but narrower — string containment and position, tested — and is now described as such rather
  than standing in for the actual security boundary. The API is tenant-scoped identically to every
  other org-settings surface this session's features have used; read is `member`-level (not
  admin-only — corrected, see M2 below), write is `admin`-level.
- **III. Scale & Statelessness** — PASS / N/A. A pure composition function plus a plain config
  column; no new service, no new shared state.
- **IV. Event-Sourced Truth & Auditability** — N/A for the config itself (tenant configuration, not
  incident-timeline truth, same class as `onCallHandoffWarningMinutes`). Not a security-relevant
  state-changing *action* in the Principle IV sense — an admin changing their own org's agent tone
  is analogous to changing any other org setting, already covered by this platform's general
  settings-change audit posture.
- **V. Human-in-the-Loop for State-Changing Actions** — PASS, reinforced: FR-008 is explicit that
  this feature adds no path for custom instructions to affect tool access or the approval gate —
  `guards.mjs` and the tool list are unmodified, verified directly (not merely asserted) by this
  plan's Senior Design Review.
- **VI. Monorepo & Framework Discipline** — PASS. Changes live inside existing
  `libs/diagnosis-agent`/`apps/core-api`/`apps/web` — no new app.
- **VII. Spec-Driven, Test-Backed Delivery** — PASS, this plan is that process; SC-002/SC-003 are
  explicit automated-test commitments, not just narrative claims.
- **Integration requirements (v1.2.0, four-part gate)** — **NOT triggered.** No externally-facing
  integration is added or materially changed — this is internal agent-instruction configuration.

## Senior Design Review (constitution v1.3.0, 2026-08-19)

Reviewed by a more capable model (Opus) against real source. **First pass: NOT PASS — 5 must-fix
findings**, all now fixed (see the corrected data-model.md/contracts.md/research.md, which carry
the fixes inline):

1. **The split point was wrong** — slicing at the `"Hard rules (security):"` heading alone pulled
   a non-security trailing line (`"Be concise. Prefer calling tools over guessing."`) into
   `HARD_RULES`, contradicting FR-005's own enumeration and Story 1 AC2's "clearly marked as
   fixed" UI claim. **Fixed**: data-model.md's corrected split ends `HARD_RULES` at the last real
   bullet; the style note moves into `BASE_INSTRUCTIONS`. Derived from the original literal via
   `indexOf`/`slice` rather than hand-retyped, so byte-exactness can't drift from a transcription
   error.
2. **FR-001/SC-001 ("any org member") directly contradicted the contract's admin-gated `GET`** —
   and `OrgDashboardPage.tsx` has no client-side role gate, so a non-admin member opening Settings
   would have hit a bare 403. **Fixed**: `GET` is now `member`-gated (mirrors `ScribeController`'s
   own read gate), `PUT` stays `admin`-gated — a real, deliberate read/write split, not a copy-paste
   of one level onto both.
3. **Three unlisted wiring points**, two of them blocking: `diagnosis.module.ts` (new
   controller/service must be registered), `libs/diagnosis-agent/src/index.mjs` (currently
   re-exports only `SYSTEM_PROMPT` — without adding the new exports here, nothing outside the lib
   can reach them), and `esm-loader.ts`'s hand-maintained `DiagnosisEngine` TypeScript interface
   (without extending it, `orgInstructions` can't reach `runInvestigation` and the controller can't
   read the real default text — the exact "re-typed server-side" mistake FR-001 forbids). **Fixed**:
   all three added to the Source Code map below and to data-model.md.
4. **The proposed Prisma column was invalid for this schema** — `@db.Text` appears nowhere in
   `schema.prisma` (a Postgres no-op; Prisma already maps `String` to `text`) and the draft omitted
   the `@map` every other multi-word `Organization` column carries. **Fixed**: plain
   `String? @map("agent_instructions")`, migration SQL matching `0033_oncall_handoff_warning_minutes`'s
   exact format.
5. **`workflowConfig`/`workflows.ts`/`useWorkflowConfig.ts` were cited as established precedent but
   don't exist in this checkout** — they belong to the still-unmerged `incident-lifecycle-workflows`
   PR (#1957). **Fixed**: re-grounded against the real, merged precedents —
   `onCallHandoffWarningMinutes`/`voiceRetentionDays` (schema), `SetGuestJoinSchema`/
   `SetSsoConfigSchema` (contracts validation), `AdmissionPolicyConfig.tsx`/`admin.ts` (web) — and
   the web files moved from `features/beacon/` to `apps/web/src/admin/` to match.

**Should-fix findings, addressed** (not deferred): the central safety claim (Story 3, FR-005/
SC-003) rewritten to cite `guards.mjs` as the real enforcement boundary rather than implying prompt
positioning alone provides it (S1); the `"""` delimiter now escapes a literal occurrence in org
text, and Story 3 AC3's wording narrowed to what escaping actually guarantees rather than
"structurally distinct under any circumstance" (S2); the split decision (which line lives where)
now recorded explicitly rather than left to look purely mechanical (S3); FR-006's length bound
recomputed from real measurements (2,000 chars, not a 4,000-char guess) against the real
`renderScope()` output size and the fact the prompt resends every turn (S4); the new
`Organization.agentInstructions` read acknowledged as a genuinely new query with a `logger.warn` on
failure, not implied to be free (S5); a `libs/contracts` Zod schema added
(`SetAgentInstructionsSchema`, mirroring `SetGuestJoinSchema`) rather than validating ad hoc (S6);
web files moved to `apps/web/src/admin/` (S7); explicit per-method guard/permission-level
annotations recorded in the contract rather than one class-level decorator (S8).

## Project Structure

### Documentation (this feature)

```text
specs/20260819-011935-beacon-agent-definitions/
├── plan.md, research.md, data-model.md, quickstart.md, contracts/, tasks.md
```

### Source Code (repository root)

```text
libs/diagnosis-agent/src/
├── system-prompt.mjs           # MODIFIED — BASE_INSTRUCTIONS/HARD_RULES derived via indexOf/slice
│                                #   from the original literal (corrected split point, senior review M1);
│                                #   composeSystemPrompt() with "" escaping (S2); SYSTEM_PROMPT kept
│                                #   as the untouched original literal, not a re-join (back-compat + FR-004)
libs/diagnosis-agent/src/index.mjs
                                 # MODIFIED — export BASE_INSTRUCTIONS, HARD_RULES, composeSystemPrompt
                                 #   (senior review M3 — currently re-exports only SYSTEM_PROMPT)
libs/diagnosis-agent/test/
├── system-prompt.test.mjs      # NEW — split correctness (HARD_RULES contains no non-security line),
│                                #   composeSystemPrompt's ordering/inclusion/escaping guarantees,
│                                #   the FR-004 byte-identical-when-absent case, adversarial-instruction
│                                #   containment test (SC-003)
├── runner.test.mjs             # MODIFIED — one new case: orgInstructions threads into the Agent's systemPrompt

apps/core-api/src/diagnosis/
├── esm-loader.ts                # MODIFIED — DiagnosisEngine gains orgInstructions on runInvestigation's
│                                 #   options, plus BASE_INSTRUCTIONS/HARD_RULES (senior review M3)
├── diagnosis.service.ts         # MODIFIED — read Organization.agentInstructions (a genuinely new
│                                 #   tenant-scoped query, research.md R2a) at the existing tenantId
│                                 #   resolution point, pass into runInvestigation; warn-log on read failure
├── diagnosis.module.ts          # MODIFIED — register the new controller/service (senior review M3)
├── agent-definition.controller.ts  # NEW — GET (member-gated) / PUT (admin-gated) /o/:slug/agent-definition
├── agent-definition.service.ts     # NEW — read/write Organization.agentInstructions via the new Zod schema
├── agent-definition.spec.ts        # NEW

libs/contracts/src/dto/organizations.ts
                                     # MODIFIED — SetAgentInstructionsSchema, mirrors SetGuestJoinSchema (senior review S6)

libs/persistence/prisma/schema.prisma
                                     # MODIFIED — Organization.agentInstructions String? @map("agent_instructions")
                                     #   (corrected from invalid @db.Text, senior review M4)
libs/persistence/prisma/migrations/<next>_agent_instructions/
                                     # NEW — additive migration matching 0033's format, no backfill

apps/web/src/api/
├── agentDefinition.ts           # NEW — GET/PUT wrappers, mirrors the real, merged admission.ts's shape
apps/web/src/admin/
├── BeaconSettings.tsx           # NEW — moved here from features/beacon/ (senior review S7, real precedent
│                                 #   is AdmissionPolicyConfig.tsx) — read-only default + hard-rules display,
│                                 #   editable org-instructions textarea, save/revert, guardrail copy (US4)
├── useAgentDefinition.ts        # NEW — load/save hook, mirrors the real, merged admission API's shape
├── BeaconSettings.test.tsx      # NEW
apps/web/src/pages/OrgDashboardPage.tsx
                                     # MODIFIED — SettingsSection gains 'beacon'; SETTINGS_SECTIONS gains
                                     #   the entry; imports BeaconSettings from '../admin/BeaconSettings'
                                     #   (mirrors '../admin/AdmissionPolicyConfig''s existing import shape)
```

**Structure Decision**: Existing `libs/diagnosis-agent` + `apps/core-api` + `apps/web` — no new
project. Mirrors the real, merged `apps/web/src/admin/` config-screen convention
(`AdmissionPolicyConfig.tsx`) and the real, merged nullable-scalar `Organization` column convention
(`onCallHandoffWarningMinutes`), corrected away from citing an unmerged sibling feature's own
not-yet-real conventions.

## Complexity Tracking

No unjustified Constitution Check violations. One additive schema column, one additive optional
function parameter, zero new tables, zero new services, zero new external dependencies.
