# Quickstart: LaunchDarkly Flag Changes as a Change Source

## For an operator (once shipped and #285 has landed)

1. In Landfall's admin integrations screen, connect **LaunchDarkly**: paste an API access token scoped to audit-log read, and fill in the **Project key** and **Environment key** exactly as they appear in your LaunchDarkly dashboard (Settings → Projects).
2. Landfall verifies the token against LaunchDarkly's audit log (a single, minimal read — no broader access is requested or required).
3. From now on, when an incident is investigated against an entity this connection covers, any flag flip in your configured project+environment during the incident window shows up as a correlated change — same place a deploy would show up.
4. A flag flipped in a *different* environment (e.g. staging) never appears for this connection — environment scoping is exact, not fuzzy.

## For local development / verification

```bash
# No new env var or migration — this is a pure libs/integrations addition.

# Run the adapter's unit tests
pnpm nx test integrations --testPathPattern=launchdarkly

# Exercise verify() against a mocked fetch (see coralogix-adapter.spec.ts for the pattern)
```

## What this quickstart deliberately does not cover

- Live testing against a real LaunchDarkly account — the adapter's tests use an injected `fetch`, matching every other adapter in this codebase (no real credential is required to develop or CI-test this feature).
- The `change` capability's end-to-end wiring (registry → watcher → timeline) — that is story #285's scope; this feature's own quickstart is limited to "the adapter itself verifies and reads correctly," which is independently testable before #285 lands.
- The docs-site guide's exact content — see `apps/docs/src/pages/integrations/launchdarkly.tsx` once written.
