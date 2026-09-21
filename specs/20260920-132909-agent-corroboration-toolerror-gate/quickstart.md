# Quickstart: Agent corroboration and tool-error admission screening

This feature is verified primarily by unit tests on a pure decision function
(`libs/vetting/src/admission.ts`), plus the full existing `libs/vetting` suite to confirm nothing
regressed, plus a live multi-agent run through the collab-harness for the disjoint-scope fix
specifically (the part that can't be exercised by a unit test alone, since it depends on the
edge contribution wire format).

## Run the vetting suite

```bash
pnpm nx run vetting:test
```

Expect: every existing test still passes (the new paths are additive — `isAutonomousModeOn` and
`taintedByToolError` both default to `false` for any caller that doesn't set them, so every
pre-existing test scenario is byte-identical), plus new tests for:
- a claim staged with provenance citing a `toolError: true` event (either
  `agent.hypothesis.raised` or an `edge.finding`/`edge.hypothesis` carrying a self-reported
  `sourceQueryFailed: true`) never gets admitted, by any path, regardless of corroboration count
- an autonomous-mode-on room with zero human positions admits an `observation` claim once
  `bar.corroborators + 1` DISTINCT AGENTS corroborate, and `outcome.trigger === 'autonomous-mode'`
  (not `'bar-met'`) — and that trigger persists into the durable `claim.admitted` event once
  `reconcile()` runs
- the identical scenario with autonomous mode off, a human position present, or a per-engagement
  `requireMemberCorroborator` tighten in effect, falls back to requiring a human exactly as today
- a `causal`/`directive` claim is never admitted by the new path regardless of
  `isAutonomousModeOn`
- `enableAutonomousMode` is refused for an agent-attributed actor and for a non-admin member;
  `disableAutonomousMode` succeeds for any human/member regardless of admin status
- calling `enableAutonomousMode` durably admits an already-qualifying staged claim in the same
  call (a `claim.admitted` event appears on the timeline, not just a live projection read)

## Exercise the disjoint-scope fix live (this is the part a unit test can't fully cover)

```bash
pnpm nx run diagnosis-agent:collab-harness -- --scenario=<a scenario that hits a LocalStack Pro-gate error> --users=2 --skip=admin,corroborate,artifact-content,voice --keep
```

1. Have one collab-harness agent publish a finding whose contribution body sets
   `sourceQueryFailed: true` (simulating the harness having just hit an `ecs`/`elbv2` Pro-gate
   error) — confirm the resulting `edge.finding` event carries `toolError: true` and the claim
   staged against it is tainted.
2. Turn autonomous mode on for the room (`POST .../claims/autonomous-mode/enable` as the human
   operator, or via whatever `libs/warroom-ui` UI affordance ships for it).
3. Have both agents `corroborate_claim` the tainted observation — confirm it is STILL not
   admitted, and that its explanation surfaces the taint (FR-004), not a generic shortfall.
4. Have both agents corroborate a SEPARATE, untainted observation from the same run — confirm
   THAT one reaches shared context on its own, with `trigger: 'autonomous-mode'` visible in its
   history.

This is the concrete, end-to-end version of the operator's original request: LocalStack errors
during an autonomous multi-agent investigation must not become approved shared context, while
genuine agreement among the agents still can.

Note: the real `landfall-cli` (Go) does not populate `sourceQueryFailed` yet (a follow-up PR in
`landfalls-ai/landfall-cli`) — step 1 above requires the collab-harness's own scripted play to
set the field directly, which it can since it's TypeScript in this monorepo.
