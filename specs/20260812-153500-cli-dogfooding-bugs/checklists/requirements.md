# Specification Quality Checklist: CLI Dogfooding Bugs — Plugin/Tool-Surface Drift and Status Disambiguation

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-08-12
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs) beyond what's needed to cite the real evidence (file paths/fields cited are the bug's own evidence, not a prescribed implementation)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders (with the same evidence-citation exception noted above, consistent with the parent feature's spec.md precedent)
- [x] All mandatory sections completed

## Requirement Completeness

- [ ] No [NEEDS CLARIFICATION] markers remain — **2 remain, deliberately**: FR-004's mechanism choice (structural test vs. manual checklist) and FR-005's exact disambiguation rule. Both are genuine design forks with real trade-offs, left for `/speckit.clarify` rather than guessed.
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

Both bugs were investigated directly against the real, current `landfall-cli` `v0.5.0` HEAD during specification (not assumed from the live test's symptoms alone) — confirmed at the exact file/field level:
- `.claude-plugin/plugin.json`: `version: "0.2.0"`, description names only 10 of 15 real tools.
- `agents/investigation-dashboard.md`: `tools:` frontmatter names the same 10, missing the 4 vetting tools.
- `src/hooks/socket.mjs`'s `queryHookSockets` fan-out: confirmed first-answer-wins with no session-preference logic.

This means Bug 1 is NOT merely "a stale local cache" — it is a real, currently-shipping gap in the checked-in files, independent of any plugin-cache-refresh question. That distinction is preserved in the spec's Context section rather than collapsed into "just clear your cache."

**Deliberately NOT investigated further at spec time** (left for planning): whether Claude Code's plugin-marketplace cache has any repo-controllable refresh signal at all — this needs research against Claude Code's own plugin system, not something answerable by reading `landfall-cli`'s source.

Spec is ready for `/speckit.clarify` (2 markers pending) once the operator resumes with a fresh context, per their own stated plan.
