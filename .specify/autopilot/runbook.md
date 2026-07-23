# Autopilot runbook — one iteration = one feature, full SDD cycle

Each loop iteration builds the **top uncompleted feature** in `roadmap.md`, end to end, then stages
the next one. This is the procedure the autopilot (Claude, re-invoked per iteration) follows. The
deterministic verify/PR/merge/advance steps are done by `autopilot.sh`; the creative SDD phases are
done by Claude.

## Preconditions (each iteration)
- On `main`, synced. Read `.specify/autopilot/state.json` → `currentFeature`, `mergeGate`,
  `maxFeatures`, `pauseBetween`. If `completed.length >= maxFeatures` or a stop flag is set → **STOP**
  (schedule no further wakeups).

## SPEC ARTIFACTS ARE MANDATORY (do not skip to code)
Every feature MUST have a real spec directory `specs/<id>/` containing at minimum **`spec.md` + `tasks.md`**
(and `plan.md` for anything non-trivial) BEFORE its implementation is shipped. Create them in the
Specify/Plan/Tasks steps below — either via `/speckit-specify → /speckit-plan → /speckit-tasks`, or by
authoring the files directly from the roadmap seed/`BRIEF.md`. If a `BRIEF.md` seed exists (e.g.
`specs/018-*/BRIEF.md`), promote it into a full `spec.md` as the first step. A feature is NOT complete —
and MUST NOT be marked in `state.completed` — until its `specs/<id>/{spec,tasks}.md` exist on `main`.
(Backfilled: 013, 014. Enforced going forward for 015–019.)

## The cycle
1. **Understand** — read `roadmap.md` (the feature's goal + what it builds on + scope boundary),
   `PRODUCT_PLAN.md`, `constitution.md`, and the prior features' specs. Confirm the feature still
   fits the design; if the roadmap seed is stale, refine it first.
2. **Specify** — `/speckit-specify` with the roadmap seed (or `specs/NEXT-SPEC.md` if present). The
   `before_specify` git hook creates the branch.
3. **Clarify** — `/speckit-clarify`. Resolve ambiguities with **informed decisions** recorded in the
   spec (as done for 003/004). Only escalate to a human when a decision is a genuine, high-impact,
   design-level fork with no reasonable default (write it to `state.json.blockedOn` and STOP).
4. **Plan** — `/speckit-plan` (+ research). The **Constitution Check must pass**; buy-vs-build
   evidence recorded. Update the CLAUDE.md SPECKIT marker.
5. **Tasks** — `/speckit-tasks`.
6. **Implement** — `/speckit-implement`, MVP-first (Setup + Foundational + P1 story), tests included.
   Reuse existing libs; match the design (Landfall light theme, event-sourced, credential-proxied,
   propose-only for any shipped agent).
7. **Verify (GATE)** — `autopilot.sh verify`: `nx run-many -t typecheck` + `nx run-many -t test`
   (+ changed-project integration where feasible). MUST be green. On red → **do not merge**; write the
   failure to `state.json.blockedOn` and STOP for human review.
8. **PR + merge** — `autopilot.sh ship "<title>"`: commit (exclude PITCH*/untracked-user files),
   push (gh pickjonathan), `gh pr create`, then per `mergeGate`:
   - `green-required` (default): merge only if verify was green **and** any CI checks pass.
   - `always`: merge regardless (NOT recommended).
   - `manual`: open the PR, do **not** merge; STOP for the human to merge.
9. **Record** — append a block to `.specify/autopilot/decisions.md`: **every decision** made this
   iteration (with rationale + rejected alternatives) and the **architectural pitfalls/risks** the
   decisions carry (impact + mitigation/status). This is what the daily digest narrates.
10. **Stage next** — write the next roadmap entry into `specs/NEXT-SPEC.md`; append the finished
    feature to `state.json.completed`; set `currentFeature` to the next entry.
11. **Continue** — if `pauseBetween` → STOP and report (human triggers the next iteration); else
    schedule the next wakeup and repeat from step 1.

## Hard stops (never override)
- A phase can't complete, verify is red, or the Constitution Check fails → STOP, don't merge.
- Repeated failure on the same feature (2×) → STOP.
- A decision needs a human (design fork, external creds, irreversible infra) → STOP with `blockedOn`.
- Budget/iteration cap reached → STOP.
- **Never** weaken the product's own guardrails to make a feature pass (no removing the approval gate,
  the credential proxy, tenant isolation, or the sandbox).

## Notes
- The loop AUTOMATES the build cadence; it does not replace human judgment on product direction. The
  roadmap + this runbook are the "design & goals" contract — keep them the source of truth.
- Quality varies with feature complexity; the green gate prevents broken merges but not design drift,
  which is why `pauseBetween` (human checkpoint per feature) is the recommended default.
