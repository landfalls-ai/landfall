# Quickstart: Handoff Brief

## Unit tests

```bash
pnpm nx test context-frame -- catch-up
pnpm nx test core-api -- catch-up oncall-handoff-sweep
pnpm nx test contracts -- human-only-events
pnpm nx test warroom-ui -- CatchUpCard messageRenderers
```

## Integration test (Testcontainers; run alone, with the heap flag)

```bash
NODE_OPTIONS=--max-old-space-size=6144 pnpm nx run core-api:test:integration -- catch-up.integration-spec
```

It covers:
- the route, and the guard on another org;
- the resolve summary, once per transition, and a re-resolution;
- that `catchup.sent` is refused on the public append route.

## Local walkthrough

1. Run core-api on `PORT=3002` and web on 5174 from this worktree (see the local-canvas-review recipe).
2. Open an incident and record a finding, a ruled-out line (❌ reaction) and a suggestion.
3. Open the room as a second member. The catch-up card shows above the chat. Dismiss it, reload, then reopen it with "Catch up".
4. Resolve the incident. A "Resolved: catch-up" card appears in the chat stream.
5. Shift handoff: seed `oncall.schedule.resolved` with an `endsAt` in the past, as `oncall-schedule-handoff.integration-spec.ts` does, then invoke the sweep. The room shows "Handoff brief for <name> sent in simulation".
