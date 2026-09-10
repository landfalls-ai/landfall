# Contract: on-demand rescrape API (FR-014)

Mirrors the existing `IntegrationsController` pattern exactly
(`apps/core-api/src/integrations/integrations.controller.ts`): same guard stack, same
permission model, same controller-scoping convention (`o/:slug/...`). No new authz mechanism.

> **Revision 2026-09-10 (senior design review M6, research R16)**: `trigger()` below is now
> explicitly enqueue-only — it delegates to `MappingPassTriggerService` (the core-api-safe half
> of this feature, `mapping-pass-lifecycle.md`'s process-boundary table), never to
> `MappingPassService.runOne()` directly. The heavy pass itself always executes in
> background-worker, picked up via the transactional outbox + a durable JetStream consumer
> (`MappingPassConsumerService`) — the same pattern already shipped for `DiagnosisLauncher` →
> `DiagnosisConsumerService`. An earlier draft of this contract left `trigger()` calling
> `MappingPassService.trigger()` with no stated implementation, which (absent this correction)
> would most naturally have been implemented as an inline call running inside core-api's own
> process — exactly what M6 flags as wrong.

```ts
@Controller('o/:slug/architecture/mapping-passes')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class MappingPassesController {
  constructor(
    private readonly reader: MappingPassReadService,
    private readonly trigger: MappingPassTriggerService,
  ) {}

  /** FR-014: trigger a re-derivation on demand. 'admin' permission, matching the sibling
   * architecture-map spec's own Assumption that correcting/managing the map is an
   * organization-configuration-level permission, not a per-incident one.
   *
   * Enqueue-only (M6): inside one `withTenant` transaction, creates the `MappingPass` row
   * (status 'running', trigger 'on-demand') and outbox-enqueues an
   * 'architecture.mapping-pass.requested' event referencing its id — atomic, at-least-once
   * delivery (OutboxService's own guarantee). Never calls the heavy MappingPassService.runOne()
   * itself; that only ever runs in background-worker, via MappingPassConsumerService's durable
   * subscription. If a pass is already running for this org, returns THAT pass's id (per the
   * per-org DistributedLock's own "already running" semantics, mapping-pass-lifecycle.md) —
   * still 202, never 409. */
  @Post()
  @HttpCode(202)
  post(@Param('slug') slug: string): Promise<{ mappingPassId: string; status: string }> {
    return this.trigger.enqueue(slug, 'on-demand');
  }

  /** FR-008/FR-019: what a pass covered/skipped/cost, for an admin checking on a running or
   * finished pass without needing database access. Read-only Prisma via withTenant — no
   * SignalsService/SharedRateWindow/DistributedLock dependency in this file at all (the
   * process-boundary split, mapping-pass-lifecycle.md). */
  @Get(':id')
  get(@Param('slug') slug: string, @Param('id') id: string): Promise<MappingPassView> {
    return this.reader.getView(slug, id);
  }

  /** List recent passes for an org — the "when passes ran, what they cost" observability
   * FR-019 asks for, surfaced to an admin, not only to a Landfall operator. */
  @Get()
  list(@Param('slug') slug: string): Promise<MappingPassView[]> {
    return this.reader.listRecent(slug);
  }

  /** Added during `/speckit.analyze` self-review (2026-09-10) to close an SC-003 gap: "an
   * engineer reviewing a derived map can determine, for every element, what it was inferred
   * from, WITHOUT CONTACTING LANDFALL." The write port's `attestations` only carry an
   * `observationId` (contracts/architecture-map-write-port.md) — something has to let a human
   * actually resolve that id to the observation's content (source, operation, params,
   * observedSummary, matchScore), and `Observation` is this feature's own table, so this
   * feature owns exposing it, not the sibling. The sibling's eventual map viewer calls this
   * endpoint per attestation to render "what this was inferred from" (FR-005/SC-003); a support
   * engineer can also call it directly without any UI. 'admin' permission, same as the rest of
   * this controller — an Observation can itself contain sensitive resource names (FR-018). */
  @Get('observations/:id')
  getObservation(
    @Param('slug') slug: string,
    @Param('id') id: string,
  ): Promise<ObservationView> {
    return this.reader.getObservation(slug, id);
  }
}

interface ObservationView {
  id: string;
  mappingPassId: string;
  source: string; // 'cloudwatch' | 'github'
  operation: string;
  params: Record<string, unknown>;
  observedSummary: Record<string, unknown>;
  matchScore: number;
  mapSubjectRef: string | null;
  createdAt: string;
}

interface MappingPassView {
  id: string;
  trigger: 'scheduled' | 'connection-changed' | 'on-demand';
  status: 'running' | 'completed' | 'partial' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  providerBudgets: Record<string, { callsUsed: number; budget: number }>;
  skipped: Array<{ reason: string; detail: string }>;
  summary?: { elementsWritten: number; relationshipsWritten: number; conflictsRaised: number };
}
```

## Response semantics

- `202 Accepted` on trigger, never `200`/`201` — a Mapping Pass is asynchronous work, not a
  synchronously-completed resource creation; the caller polls `GET :id` for completion, the
  same shape the frontend already uses for other long-running org actions.
- If an on-demand trigger arrives while a pass for the same organization is already `running`,
  the response is still `202` with the **existing** running pass's id — never a `409` or a
  silently-dropped second pass. This is checked at two layers, deliberately: `MappingPassTrigger
  Service.enqueue()` first looks for an existing `status: 'running'` `MappingPass` row for this
  tenant (inside its own `withTenant` transaction) and returns it instead of creating a second
  one — avoiding a pointless duplicate enqueue in the common case; the per-org `DistributedLock`
  (`mapping-pass-lifecycle.md`) is the actual correctness backstop against a genuine race (e.g.
  the daily sweep reaching this org at the moment a dequeued on-demand request also starts). FR-
  014 only promises the org *can* trigger a re-derivation on demand, not that every click starts
  a distinct execution; conflating "already running" with "rejected" would make the button feel
  broken under normal, expected double-clicks.

## Independent Test

`POST /o/acme/architecture/mapping-passes` as an org admin returns `202` with a
`mappingPassId`; `GET /o/acme/architecture/mapping-passes/:id` eventually reports
`status: 'completed'` (or `'partial'`/`'failed'` per the reference environment's actual
connection state) with a non-empty `summary`. The same call from a non-admin member returns
`403` (per `PoliciesGuard`'s existing enforcement — no new authz code path to test).
`GET /o/acme/architecture/mapping-passes/observations/:id` for an `Observation` id referenced by
one of that pass's `Observation` rows returns its full detail (SC-003); a non-existent or
cross-tenant id returns `404` (never another org's row — RLS via `withTenant`).
