# Quickstart — 095 One Trigger-Source Vocabulary

## 1. Build and check

```bash
pnpm install
pnpm nx run-many -t typecheck
pnpm exec jest --config libs/contracts/jest.config.ts --runInBand
pnpm exec jest --config libs/triggers/jest.config.ts --runInBand
pnpm nx run-many -t test:integration --projects=core-api
```

No migration — this feature changes no persisted schema (research.md Decision 3).

## 2. Confirm the single-declaration invariant (SC-001)

```bash
grep -rn "TriggerSource\b" libs apps --include="*.ts"
```

Expect exactly one declaration line (`export type TriggerSource = z.infer<...>` in
`libs/contracts/src/trigger-events.ts`) and every other match to be an `import`.

## 3. Confirm every normalizable source round-trips through the persisted schema (SC-002)

```ts
import { TRIGGER_SOURCES } from '@landfall/triggers'; // or wherever the shared list resolves to
import { TriggerSourceSchema } from '@landfall/contracts';

for (const source of TRIGGER_SOURCES) {
  TriggerSourceSchema.parse(source); // must not throw, for every member
}
```

Before this feature: throws for `coralogix` and `grafana`. After: does not throw for any member.

## 4. Confirm backward compatibility (SC-003)

```ts
import { IncidentTriggeredPayloadSchema } from '@landfall/contracts';

for (const source of ['datadog', 'cloudwatch', 'manual', 'edge-investigation', 'pagerduty', 'opsgenie']) {
  IncidentTriggeredPayloadSchema.parse({
    source,
    title: 'x',
    entity: { kind: 'service', id: 'x' },
    rawSummary: 'x',
    ingest: 'token',
  });
}
```

Every one of these validated before this feature and MUST still validate after it.

## 5. What changed vs. what didn't

| Changed | Unchanged |
|---|---|
| `libs/triggers/src/types.ts` no longer declares its own `TriggerSource`/`TRIGGER_SOURCES` | `IncidentTriggeredPayloadSchema.ingest` and everything else in the payload schema |
| `TriggerSourceSchema` in `libs/contracts` now accepts `coralogix` and `grafana` in addition to its prior 6 members | `normalizeTrigger()`'s per-provider mapping functions (`normalizeDatadog`, `normalizeCoralogix`, `normalizeGrafana`, `normalizePagerDuty`) |
| `libs/contracts/test/trigger-events.spec.ts`'s `'is still a closed vocabulary'` case flips from asserting rejection to asserting acceptance for `coralogix`/`grafana` | `POST /triggers`, `POST /o/:slug/triggers/:source/normalize`, and every other route — no HTTP surface changes (FR-011) |

## 6. Out of scope (see epic #319's remaining stories)

- Routing the multi-source normalizers to the real ingest door (`POST /triggers`) — story #321.
- Alert-storm dedup — story #322.
- Surfacing the ingest webhook URL/token in the admin UI — story #323.

This story only makes it possible for a `coralogix`/`grafana`-normalized trigger to be persisted;
nothing yet calls `IncidentsService.create()` with one.
