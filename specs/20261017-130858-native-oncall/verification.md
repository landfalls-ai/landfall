# Verification: Native On-Call

## What ran

| Check | Result |
|---|---|
| `pnpm nx affected -t lint typecheck test --base=origin/dev` (submodules initialised) | All affected projects passed. The first run failed two web/edge tests: the rail icon count (now 8 with On-call, fixed) and an uninitialised `landfall-buzz-pack` submodule (environment). After the fix, web 172 and edge 1041 passed. |
| libs/oncall | 245 passed. Includes the engine reference table: DST in Europe/London, America/New_York and Asia/Jerusalem; nonexistent and ambiguous handoff times; restrictions wrapping midnight; precedence; newest-wins overrides; caps. Also policy expansion, and PagerDuty/fallback chains proved byte-identical. |
| libs/integrations, libs/contracts | 318 and 285 passed |
| core-api unit suite | 369 suites, 3989 tests passed. Covers the provider conformance battery (configured and unconfigured), the native sweep, native vs PagerDuty `OnCallService`, the approval fingerprint, the self-override rule and the authorization decorators. |
| org-ui, warroom-ui | 588 and 1556 passed |
| `native-oncall.integration-spec.ts` (Testcontainers), run alone | 7 of 7 |
| `nx build core-api` | `dist/apps/core-api/package.json` lists `"luxon": "^3.5.0"`, and `main.js` requires it |
| Live local stack | The On-call tab, with a two-layer Europe/London schedule, an override, a two-step policy, Landfall as the source, and an approved standing approval. Screenshots are in `screenshots/`. Who is on call now and the shift times matched a hand check. |

## Defects found by verification and fixed in this PR

- **The handoff sweep found no organizations in production.** Under the RLS-enforcing `landfall_app` role, the sweep's bare `organization.findMany()` returns `[]`, so no handoff (and therefore no handoff brief, PR #2368) was ever recorded there, for any organization. Fixed by `landfall_list_oncall_handoff_tenant_ids()` (SECURITY DEFINER, migration 0078) and covered by an integration test that runs `sweep()` under the app role. Four other background jobs still use the bare read; issue #2377.
- **Layout.** A flex-basis rule became a 240px height in column containers, leaving large gaps in the layer and policy editors. It is now scoped to rows.
- **Rail test.** It counted seven destinations; there are now eight.

## What could not run, and why

- **A live escalation timer on a real deployment.** The per-step waits, the skip and the repeat are proven by unit tests and the integration spec, not by waiting through a real escalation.
- **Real delivery.** Pages go to Slack DM or email through the existing comms path, which this feature does not change. No real-egress org exists locally.
- **The existing `oncall-escalation` and `oncall-schedule-handoff` integration specs.** Their assertions pass, but each exits 1 from a NATS `CONNECTION_DRAINING` error in its own `afterAll(app.close())`. This is the same teardown issue the newer specs avoid with `stack.stop()`, and it was not caused by this change.

## Deliberate departures from the binding review table

1. **Provider construction.** The native provider is constructed inside `IntegrationsService` over Prisma, not provided by `NativeOnCallModule`. The CRUD module imports `IntegrationsModule` to name the derived provider, so the reverse import would cycle. The provider depends on persistence only.
2. **Narrower discovery.** The handoff discovery fix is a narrower enumerator: only tenants with an open incident that has a recorded schedule resolution.
3. **Skipped-event scope.** `oncall.escalation.skipped` also carries `resolutionSeq` and the chain provenance, so attempts are scoped to the round and chain.
4. **Precedence uniqueness.** Precedence is unique through a deferrable constraint in the migration SQL. The `db push` integration database does not have it, and the service enforces order.
5. **Approval across a source switch.** A PagerDuty organization that switches to Landfall and back finds its earlier PagerDuty-era standing approval valid again, because PagerDuty versions are deliberately unchanged. This is recorded, not changed.
