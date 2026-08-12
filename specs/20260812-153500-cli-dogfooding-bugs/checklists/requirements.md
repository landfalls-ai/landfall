# Specification Quality Checklist: CLI Dogfooding Bugs — Plugin/Tool-Surface Drift and Status Disambiguation

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-12 (revised same day — see Notes)
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) beyond what's needed to cite the real evidence (file paths/fields cited are the bug's own evidence, not a prescribed implementation)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders (with the same evidence-citation exception noted above, consistent with the parent feature's spec.md precedent)
- [x] All mandatory sections completed

## Requirement Completeness

- [ ] No [NEEDS CLARIFICATION] markers remain — **2 remain, deliberately**: FR-003's mechanism choice (structural test vs. manual checklist) and FR-005's exact disambiguation rule. Both are genuine design forks with real trade-offs, left for `/speckit.clarify` rather than guessed.
- [x] Requirements are testable and unambiguous (the 2 open markers are themselves precisely scoped questions, not vague requirements)
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded (Out of Scope section)
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

**Revised same day, correcting a real error in the first draft.** The first draft of this spec asserted `.claude-plugin/plugin.json`'s stale `version` field ("0.2.0") as part of "Bug 1," implying the npm-version → tag → Homebrew release pipeline was unreliable. That was wrong, and was caught by direct operator pushback, then re-verified fresh rather than argued from memory: `landfalls-ai/homebrew-landfall`'s commit history shows a clean, correct formula bump for **every one of the CLI's 10 releases**, from `v0.1.0` through today's `v0.5.0` — the release pipeline has never been the problem. `plugin.json`'s `version` field is a separate, narrower thing (a Claude-Code-plugin-manifest field `RELEASING.md`'s process was never designed to touch), and whether it needs to move at all is now correctly recorded as an open research question (FR-004) rather than an asserted defect folded into "Bug 1." The lesson generalized into how the rest of the spec is written: distinguish confirmed-working infrastructure from the actual, narrower, live-reproduced bug, and don't let a plausible-sounding hypothesis about a related field get stated as fact without checking it against both repos' real history first.

What IS confirmed, independent of the above correction, by direct inspection of `landfall-cli` at its current `v0.5.0` HEAD (not assumed from symptoms):
- `.claude-plugin/plugin.json`: description names only 10 of 15 real tools.
- `agents/investigation-dashboard.md`: `tools:` frontmatter names the same 10, missing the 4 vetting tools — live-reproduced consequence: `stage_claim`/`corroborate_claim` unavailable to that agent type.
- `src/hooks/socket.mjs`'s `queryHookSockets` fan-out: confirmed first-answer-wins with no session-preference logic — live-reproduced twice against a genuinely running, confirmed-joined session shadowed by 4 unrelated idle sessions.

**Deliberately NOT investigated further at spec time** (left for planning): whether Claude Code's plugin-marketplace cache has any repo-controllable refresh signal at all, and specifically whether `plugin.json`'s `version` field is that signal — this needs research against Claude Code's own plugin system, not something answerable by reading `landfall-cli`'s source alone, and is exactly the kind of claim this revision is being careful not to assert without that research.

Spec is ready for `/speckit.clarify` (2 markers pending) once the operator resumes with a fresh context, per their own stated plan.
