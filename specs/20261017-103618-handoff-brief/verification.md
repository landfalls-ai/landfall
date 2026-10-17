# Verification: Handoff Brief

## What ran

| Check | Command | Result |
|---|---|---|
| Lint, typecheck, unit tests for every affected project (except `edge`, see below) | `pnpm nx affected -t lint typecheck test --base=origin/dev --exclude=edge` | Passed: "Successfully ran targets lint, typecheck, test for 21 projects" |
| core-api unit suite | `pnpm exec jest --config apps/core-api/jest.config.ts` | 357 suites, 3835 tests passed |
| context-frame / oncall / comms libs | `pnpm nx test context-frame`, `oncall`, `comms` | 212, 193 and 92 tests passed |
| warroom-ui | `pnpm nx test warroom-ui` | 137 suites, 1537 tests passed |
| Integration (Testcontainers, OrbStack) | `NODE_OPTIONS=--max-old-space-size=6144 pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand apps/core-api/test/integration/catch-up.integration-spec.ts` | 5 of 5 passed |

The integration spec covers:
- the route for a member, and the refusal for another org;
- `catchup.sent` refused on the public append route;
- one room post per human resolve, with a second labelled `reResolution` after a reopen;
- seeded handoff delivery: `simulated` once, then a no-op on the second call.

It also caught a real defect that unit tests could not see: the bus event's `seq` is the outbox's own per-stream counter, not the timeline seq. The resolve listener now locates the `status.changed` on the timeline by status and time (`postResolveSummaryForEvent`).

## What could not run, and why

- **`edge` project tests**: `pnpm nx test edge` refuses to start because its global setup requires the `external/landfall-cli` submodule, which is not initialised in this worktree. Run with a no-op global setup, 88 of 95 suites and 1015 of 1041 tests passed. All 7 failing suites fail on the missing `landfall-cli` and `landfall-buzz-pack` submodules, not on frame content. CI on the PR runs them with submodules.
- **Agent rendering in the external `landfall-cli` bridge mode**: not checked. `get_brief` in `apps/edge/src/mcp-serve/main.ts` passes `brief` through verbatim, so `brief.catchUp` reaches Edge-served agents. Whether the CLI's own bridge mode forwards unknown `brief` keys is unverified.
- **Real Slack and email delivery**: not exercised. No real-egress org exists locally. Delivery was verified through the simulation adapter, which records `simulated`. The first real-world check is a handoff in an org with real egress enabled.
- **Handoff latency on production (SC-001)**: bounded by the existing 10-minute sweep. It was not measured live.

## Known limitations (recorded, not fixed)

- A resolve that lands while no `reactors` process is subscribed posts no summary. Bus delivery is at-most-once per consumer, the same as the channel mirror and org memory.
- `comms.message.approved` can still be posted by an edge principal through the generic route (pre-existing, research R6). A follow-up issue was filed.
