# Quickstart: 081-cli-connect-aws

## Local verification

```bash
# Monorepo (endpoint):
pnpm exec jest --config apps/core-api/jest.config.ts --runInBand aws-onboarding-info   # unit
pnpm exec jest --config apps/core-api/jest.integration.config.ts --runInBand \
  test/integration/integrations.integration-spec.ts                                    # extended cases

# CLI (in the landfall-cli checkout):
node --test test/connect.test.mjs        # every SC-007 failure mode, spawn/fetch injected
node bin/landfall.mjs connect aws --help
```

## Rollout order (FR-015..FR-017)

1. **Monorepo PR** (endpoint + docs-later note) — mergeable alone; older CLIs unaffected.
2. **landfall-cli PR** — the command; degrades against old platforms (404 ⇒ "not supported yet").
3. **OPERATOR — CLI release** per `RELEASING.md` (bump, tag, tap sha256) — the gate for step 4.
4. **Docs PR** — AWS guide leads with install+login+connect; manual path demoted (FR-016,
   constitution v1.1.0).

## OPERATOR end-to-end (SC-001, after step 3)

On a machine with real AWS credentials: `brew upgrade landfall && landfall login` (to the
landfall org on dev) `&& landfall connect aws` → healthy named connection on the integrations
page, zero values typed. Scratch-account variant proves the customer path.
