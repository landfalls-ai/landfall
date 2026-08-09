# Quickstart: A change-source port and a `change` capability

## Verify the seam locally

1. `pnpm install && pnpm dev:up` (standard repo bring-up, per root `README.md`).
2. Run the affected unit suites:
   ```bash
   pnpm nx test integrations
   pnpm nx test signals
   pnpm nx test core-api
   ```
3. Run the canonical eval — this MUST still pass unmodified (SC-004):
   ```bash
   pnpm nx run simulation:evals -- --scenario cloudfront-5xx
   ```
   (or the repo's existing eval-runner invocation — see `libs/simulation/README.md` if the target
   name differs.)

## Prove the hardcoded literal is gone (SC-001)

```bash
grep -rn "/landfall/deployments/" apps/ libs/ --include="*.ts" | grep -v "libs/simulation/"
```
Expected: no output. (A structural Jest test asserts the same thing in CI — see tasks.md.)

## Prove a non-CloudFront entity can get change correlation (SC-002)

In a test, register a `ChangeSourceQuery` for an entity of kind `service` (not
`cloudfront_distribution`) pointing at a stub `ChangeSourceRead` implementation, then call
`WatcherService.evaluate()` for an incident on that entity and confirm `evaluateChange` is
actually invoked (not skipped by an entity-kind gate).

## Prove the not-connected / degraded / answered distinction (FR-007/FR-008)

1. **Not connected**: an organization with no `change`-capable integration configured — the
   discovery port reports `change: 'not-connected'`, and the watcher appends nothing.
2. **Degraded**: a configured change source whose provider call errors/times out — the caller
   receives `{ status: 'degraded', error }`, distinguishable from (3), and the watcher appends
   nothing.
3. **Answered, no changes**: a configured, healthy change source whose window has no matching
   line — `{ status: 'answered', result }` with no match found; the watcher appends nothing (same
   observable effect as (1)/(2) on the timeline, but a different internal outcome — this is the
   edge case the spec calls out explicitly).

## Demo / eval environment

The simulator's `deployLogGroup` is reachable once the demo/eval organization's `aws` integration
points at LocalStack (already true per feature 046) and a `ChangeSourceQuery` is registered for
the scenario's `cloudfront_distribution` entity (`E123ABC`) — no simulator-specific code path in
production source (Decision 6, research.md).
