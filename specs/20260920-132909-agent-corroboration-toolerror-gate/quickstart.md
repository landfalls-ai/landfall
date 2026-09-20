# Quickstart: Agent corroboration and tool-error admission screening

This feature is verified primarily by unit tests on a pure decision function
(`libs/vetting/src/admission.ts`), plus the full existing `libs/vetting` suite to confirm nothing
regressed.

## Run the vetting suite

```bash
pnpm nx run vetting:test
```

Expect: every existing test still passes (the new paths are additive — `isHumanFreeRoom` defaults
to `false` and `taintedByToolError` defaults to `false` for any caller that doesn't set them, so
every pre-existing test scenario is byte-identical), plus new tests for:
- a claim citing a `toolError: true` finding never gets admitted, by any path, regardless of
  corroboration count
- an all-agent room (zero `member`/`guest` positions) corroborating an `observation`/`correlation`
  claim gets it admitted once `isHumanFreeRoom` is true
- the identical scenario with one human position present falls back to requiring a human, exactly
  as today
- a `causal`/`directive` claim is never admitted by the new path regardless of `isHumanFreeRoom`

## Exercise it live (optional, mirrors the prior features' verification style)

```bash
pnpm nx run diagnosis-agent:collab-harness -- --scenario=credential-compromise-after-bruteforce --users=2 --skip=admin,corroborate,artifact-content,voice
```

With the admission gate enforcing (`ADMISSION_GATE_ENABLED=true` on core-api), have both agents
`corroborate_claim` the same staged observation with no human participant present, and confirm it
reaches shared context on its own.
