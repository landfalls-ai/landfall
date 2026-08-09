# Quickstart: Opsgenie Export Importer Spike

There is no code to run — this is verified by inspecting the produced artifacts against spec.md's
acceptance scenarios.

## Manual verification checklist

1. **US1 (fixtures)**
   - [ ] `specs/070-opsgenie-export-spike/fixtures/users.json` exists, reflects Opsgenie's documented user-resource fields, and states its provenance.
   - [ ] `.../fixtures/schedules.json` exists, includes nested rotation layers and overrides, and states its provenance.
   - [ ] `.../fixtures/routing-rules.json` exists and states its provenance.
   - [ ] `.../fixtures/escalation-policies.json` exists and states its provenance.
   - [ ] Each fixture's shapes are consistent with the already-shipped `NormalizedOpsgenieAction`/`OpsgenieAlertLink` fields (e.g. field-naming conventions) — any inconsistency found is noted in `research.md` or the fixture itself.

2. **US2 (mapping table)**
   - [ ] `mapping-table.md` exists with one row per distinct concept found in the fixtures.
   - [ ] Every row states `existing: <model>`, `planned: <name>`, or `no home yet` — no blank/ambiguous status.
   - [ ] At least one row addresses the "rebuilt-schedules-from-scratch" failure mode explicitly (overrides/rotation fidelity).

3. **US3 (effort estimate)**
   - [ ] `effort-estimate.md` exists with a size per major area.
   - [ ] Every size cites specific mapping-table row(s) — no un-cited number.
   - [ ] "No home yet" areas are visibly distinguished from areas with an existing/planned home.
   - [ ] A closing note checks the estimate against the 2027-04-05 deadline.

4. **Scope guard (FR-009)**
   - [ ] `git diff` for this branch touches only files under `specs/070-opsgenie-export-spike/` — no change under `apps/` or `libs/`.
