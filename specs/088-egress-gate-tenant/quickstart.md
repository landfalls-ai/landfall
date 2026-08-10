# Quickstart: Derive the Egress Gate From What the Tenant Configured

## What this feature changes

`GET/PUT /o/:slug/oncall/egress` (`realEgressEnabled` in particular) now arms for **any**
configured chat-capable provider connection, not only Slack. Nothing about the endpoints' shapes,
auth, or audit behavior changes — only the eligibility rule feeding `realEgressEnabled`.

## Verifying locally

1. `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate`
2. `pnpm nx serve core-api`
3. Run the existing regression gate (must stay green, unmodified):
   ```bash
   pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode
   ```
4. Run the new/extended unit coverage:
   ```bash
   pnpm nx test core-api --testPathPattern=integrations.service
   ```

## Manual smoke test (no Teams/Telegram real send path required — #197 is a separate story)

This story can be verified end-to-end without #197 (the real Teams/Telegram send adapters)
because it only changes the *eligibility* check, not any send path:

1. Create/pick a tenant with no Slack connection.
2. Configure the tenant's `teams` provider connection (`POST /o/:slug/integrations/teams/configure`
   with valid config — this already exists via feature 018's Teams adapter, registered but with
   no real outbound send path yet).
3. `PUT /o/:slug/oncall/egress { "enabled": true }`.
4. `GET /o/:slug/oncall/egress` — expect `realEgressEnabled: true`.
5. Confirm a Slack-only tenant's behavior is unchanged by running the existing
   `oncall-egress-mode.integration-spec.ts` suite (step 3 above) — it must still pass without
   modification.

## Files touched by implementation (expected, from plan.md)

- `apps/core-api/src/integrations/integrations.service.ts` — `getEgressStatus()` derivation,
  `:410-411` docstring correction (FR-012)
- `apps/core-api/src/integrations/integrations.service.spec.ts` (new or extended) — unit coverage

No other file is expected to change. `comms.service.ts`, `oncall.service.ts`,
`channel-mirror.service.ts`, and `oncall-egress-mode.integration-spec.ts` are explicitly
regression-gated to stay untouched.
