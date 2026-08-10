# Quickstart: Per-Capability Egress Consent

## What this feature changes

`GET /o/:slug/oncall/egress` gains a `capabilities` object. A new `PUT /o/:slug/oncall/egress/:capability`
route arms/disarms exactly one of `comms` / `paging` / `channel-mirror`. The existing bulk
`PUT /o/:slug/oncall/egress` keeps arming/disarming all three at once, unchanged in shape.

## Verifying locally

1. `pnpm install && pnpm dev:up && pnpm nx run persistence:db:generate`
2. `pnpm nx serve core-api`
3. Run the existing regression gate (must stay green, unmodified):
   ```bash
   pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-mode
   ```
4. Run the new capability-separation integration spec:
   ```bash
   pnpm nx run core-api:test:integration --testPathPattern=oncall-egress-capabilities
   ```
5. Run unit coverage:
   ```bash
   pnpm nx test core-api --testPathPattern=integrations.service
   ```

## Manual smoke test

1. Configure Slack for a tenant (`POST /o/:slug/integrations/slack/configure`).
2. `PUT /o/:slug/oncall/egress/comms { "enabled": true }`.
3. `GET /o/:slug/oncall/egress` — expect `capabilities.comms === true`, `capabilities.paging === false`,
   `capabilities.channelMirror === false`.
4. `PUT /o/:slug/oncall/egress/paging { "enabled": true }`.
5. `GET /o/:slug/oncall/egress` — expect `capabilities.comms === true` (unchanged) AND
   `capabilities.paging === true` — proving one arm did not disturb the other.
6. `PUT /o/:slug/oncall/egress { "enabled": false }` (bulk) — expect all three back to `false`.

## Files touched by implementation (expected, from plan.md)

- `apps/core-api/src/integrations/integrations.service.ts`
- `apps/core-api/src/integrations/integrations.service.spec.ts` (new/extended)
- `apps/core-api/src/oncall/oncall-egress.controller.ts`
- `apps/core-api/src/oncall/oncall.service.ts`
- `apps/core-api/src/oncall/channel-mirror.service.ts`
- `apps/core-api/src/comms/comms.service.ts`
- `apps/core-api/test/integration/oncall-egress-capabilities.integration-spec.ts` (new)

`apps/core-api/test/integration/oncall-egress-mode.integration-spec.ts` is explicitly
regression-gated to stay untouched.
