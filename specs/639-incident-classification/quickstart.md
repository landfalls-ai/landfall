# Quickstart: verifying incident classification

Prerequisites: `pnpm dev:up`, `pnpm nx run persistence:db:generate` (after the `0060` migration
lands), `pnpm nx serve core-api`, `pnpm nx serve web`.

## 1. Auto-suggestion from a mapped source

1. Send a Sentry-shaped webhook payload to the org's `POST /triggers/sentry/:slug` (or however
   the existing Sentry `TriggerProvider` test harness constructs one — see
   `apps/core-api/src/triggers/providers/sentry*.spec.ts` for the existing fixture shape).
2. `GET /orgs/:slug/incidents/:id/state` on the resulting incident — expect
   `state.category === 'app'`, `state.categoryConfirmed === false`.
3. `GET /orgs/:slug/incidents/:id/events` — expect a `category.suggested` event at seq 2 (right
   after `incident.triggered` seq 0 and `severity.proposed` seq 1), `actorType: 'system'`,
   payload `{ category: 'app', source: 'sentry' }`.

Repeat with a CloudWatch-shaped trigger — expect `category: 'infra'`.

## 2. Honest unclassified for an unmapped source

1. Trigger an incident via Opsgenie (or PagerDuty, GitHub, Alertmanager, Buzz, or a generic
   remote trigger) — any currently-unmapped source.
2. `GET .../state` — expect `state.category === null`, `state.categoryConfirmed === false`.
3. `GET .../events` — expect NO `category.suggested` event on the timeline at all (not an event
   with a null payload — its absence IS the signal).

## 3. Hand-declared incident

1. Declare an incident via the app's "Declare incident" button (no trigger).
2. `GET .../state` — expect `state.category === null`, exactly mirroring `state.alertSource ===
   null` for the same incident.

## 4. Human confirms a suggestion as-is

1. Using an incident from step 1 (e.g. the Sentry one, `category: 'app'`, unconfirmed).
2. In the war room, open the category badge's override control and pick "Application" (the same
   value already suggested).
3. Badge visual treatment changes from "suggested" to "confirmed."
4. `GET .../events` — expect a new `category.changed` event, payload `{ category: 'app',
   previousCategory: 'app' }`, `actorType: 'human'`, with the acting member's `actorId`.
5. `GET .../state` — expect `state.categoryConfirmed === true`.

## 5. Human overrides a suggestion

1. Using a fresh incident from an unmapped source (step 2, `category: null`).
2. Open the override control, pick "Security."
3. `GET .../events` — expect `category.changed`, payload `{ category: 'security',
   previousCategory: null }`.
4. `GET .../state` — expect `category: 'security'`, `categoryConfirmed: true`.
5. Both the war-room header badge and the org dashboard's incident-list row for this incident now
   show the confirmed "Security" badge.

## 6. A later suggestion never clobbers a confirmed human decision

1. Using the incident from step 5 (human-confirmed `security`).
2. Simulate a repeat/retriggered signal from the same (or a different mapped) source landing on
   this incident's timeline (however the existing repeat-trigger path
   — `trigger.repeated`/dedup-recovery — attaches to an already-open incident) such that a second
   `category.suggested` would, in principle, fire.
3. `GET .../state` — expect `category` UNCHANGED (`'security'`), `categoryConfirmed` still `true`.
   Confirm via a unit test on `applyEvent` directly (`incident-events.spec.ts`) rather than only
   an end-to-end path, since the real trigger paths may not currently re-suggest on an already-
   classified incident — the fold-level guarantee is what this step is actually verifying.

## 7. Concurrent override race

1. Two browser sessions open the same incident's override control simultaneously.
2. Session A submits first and succeeds.
3. Session B's append (built against a now-stale `expectedSeq`) gets a 409, `useHumanEvent`
   retries once against the refreshed tail, and either succeeds (applying B's choice after A's) or
   — if a third write raced in between — surfaces "changed by someone else, refreshed" exactly as
   `ResolveControl` already does today.

## 8. Regression coverage this feature must add

- `apps/core-api/src/incidents/incident-events.spec.ts`: new `describe` block for
  `category.suggested`/`category.changed`, including the asymmetric-fold case (step 6 above) and
  a "later severity/status events don't disturb category" cross-field independence case (mirrors
  existing patterns like "a later status.changed still wins over the triggered default").
- `apps/core-api/src/incidents/incidents-human-only-events.spec.ts`: `category.changed` is
  automatically covered by the existing `it.each(HUMAN_ONLY_EVENT_TYPES)` parameterized tests —
  no new test needed beyond adding it to that array, but confirm the parameterized suite actually
  picks it up.
- `libs/contracts` unit test for `suggestCategoryForSource`: every `TRIGGER_SOURCES` member is
  exercised, asserting the exact mapped value (or `null`) per Decision 3's table — this is the
  test that would catch an accidental future edit silently changing a mapping.
- A web component/unit test for `incidentCategoryLabel` (unknown-value fallback) and for
  `CategoryBadge`'s three visual states (unclassified / suggested / confirmed), mirroring how
  `alertSourceLabel` and severity badge states are already tested.
- `apps/core-api/src/triggers/triggers.service.spec.ts` (or the relevant provider spec): assert
  `category.suggested` is appended for a mapped source and absent for an unmapped one, at the
  expected seq, from the shared `ingest()` path.
