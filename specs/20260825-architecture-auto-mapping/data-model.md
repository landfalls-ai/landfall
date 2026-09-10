# Data Model: Automatic architecture mapping from connected integrations

This feature owns two new Prisma models (`MappingPass`, `Observation`) and defines, but does
not implement, the write-side contract into the sibling `20260825-architecture-map` feature's
own persistence (research.md R7). Field/index conventions below mirror `IntegrationConfig`
(`libs/persistence/prisma/schema.prisma:1041`) — the closest live example of a per-org,
per-provider-connection row — since no closer precedent exists for a mapping-pass entity.

> **Revision 2026-09-10 (post senior design review)**: this file was revised for M3 (RLS
> enumeration), M5 (per-connection budgets and a collision-safe `subjectKey`), S6
> (`Observation` retention + a nullable `mapSubjectRef`), and S5 (where `markNotObserved`'s
> prior subject set comes from) — see `research.md` R14, R17, R18 for the full reasoning. The
> superseded text is not preserved inline; `research.md` and `plan.md`'s "Corrections applied by
> the mandatory senior design review" table are the record of what changed and why.

## 1. `MappingPass` (new Prisma model)

One row per execution of derivation for one organization (spec Key Entities). Immutable once
`finishedAt` is set — never mutated in place after completion, only appended-to during the run
(`callsUsed` increments, `status` transitions). This is this feature's own append-only record,
analogous in spirit to `TimelineEvent`/`OrgMemoryEvent` (research R7) but scoped to mapping
activity rather than incident or memory activity.

```prisma
model MappingPass {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  /// FR-013/FR-014: what caused this pass to run.
  /// 'scheduled' (daily default, Clarifications 2026-09-10) | 'connection-changed' | 'on-demand'
  trigger String

  /// 'running' | 'completed' | 'partial' | 'failed'
  /// 'partial' covers FR-007/FR-017: budget exhausted or one+ providers unreadable,
  /// but SOME coverage was produced — never silently indistinguishable from 'completed'.
  status String @default("running")

  startedAt  DateTime  @default(now()) @map("started_at") @db.Timestamptz(6)
  finishedAt DateTime? @map("finished_at") @db.Timestamptz(6)

  /// FR-008/SC-005: which (provider, connection) pairs this pass read, and how many calls it
  /// spent on each — e.g. {"aws:conn-a": {"callsUsed": 214, "budget": 500}, "aws:conn-b":
  /// {"callsUsed": 40, "budget": 500}, "github:default": {"callsUsed": 88, "budget": 500}}.
  /// Keyed per CONNECTION, not per provider (revised 2026-09-10, senior design review M5,
  /// research R17): an org may have more than one AWS connection (or AWS member account —
  /// each gets its own key, e.g. "aws:conn-a:111122223333"), and each has its own independent
  /// rate-limit exposure — sharing one 500-call pot across two AWS accounts would let one
  /// account's heavy inventory starve the other's budget for no reason tied to either
  /// account's own actual rate limits. A provider/connection budget hitting its ceiling never
  /// stops a different provider's or a different connection's reads for the same pass.
  providerBudgets Json @map("provider_budgets")

  /// FR-008: what this pass could not cover and why — e.g. permission gaps (naming what
  /// additional access would help, per the spec's Edge Cases), a provider read failure, or an
  /// unmappable resource type. Never silently absent when coverage is incomplete.
  skipped Json @default("[]") @map("skipped")

  /// FR-019: operator observability — a human-readable outcome summary (element/relationship
  /// counts produced, conflicts raised) without needing to join against Observation rows for a
  /// quick status check.
  summary Json? @map("summary")

  organization Organization  @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  observations Observation[]

  @@index([tenantId, startedAt])
}
```

**All reads/writes go through `withTenant`, never a bare `prisma.mappingPass.*` call** (Principle
II, research R14): every service in this feature — the scheduled sweep, the connection-changed
listener, the on-demand controller/consumer — re-enters RLS via `withTenant(prisma, tenantId,
tx => ...)` for the actual `MappingPass`/`Observation` read or write, exactly like
`VoiceRetentionService`/`EscalationSweepService`. The `@@index([tenantId, startedAt])` above
also backs the "most recent prior completed/partial pass for this org" query `markNotObserved`'s
prior-subject-set computation needs (§2, S5).

### 1a. Tenant discovery for the scheduled sweep (migration-defined `SECURITY DEFINER` function)

The scheduled sweep needs to enumerate every org with a configured `aws` or `github`
`IntegrationConfig` row *before* it knows any tenant id — under enforced RLS, a bare cross-tenant
query as `landfall_app` returns zero rows, not all rows (Principle II is enforced, not
bypassed). Revised 2026-09-10 (senior design review M3, research R14): this feature's own
migration defines a `SECURITY DEFINER` function, mirroring `landfall_list_open_incident_tenant_ids`
(`0045_oncall_escalation_config_and_approval`) and `landfall_list_expiring_voice_recording_tenant_ids`
(`0027_voice_recordings`) exactly:

```sql
CREATE OR REPLACE FUNCTION "landfall_list_mappable_tenant_ids"()
  RETURNS TABLE(tenant_id uuid)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public
AS $$
  SELECT DISTINCT tenant_id FROM integration_configs
   WHERE integration_id IN ('aws', 'github') AND configured = true;
$$;

COMMENT ON FUNCTION "landfall_list_mappable_tenant_ids"() IS
  'SECURITY DEFINER tenant-id discovery for the architecture-mapping scheduled sweep (feature
   20260825-architecture-auto-mapping). Runs as owner (bypasses FORCE RLS) so the app role can
   enumerate which tenants have a connected aws/github integration before re-entering RLS via
   withTenant for the real per-tenant pass. Exposes only tenant_id, never row data.';

GRANT EXECUTE ON FUNCTION "landfall_list_mappable_tenant_ids"() TO "landfall_app";
```

(`integration_configs`/`integration_id`/`configured` are the illustrative snake_case names; the
implementing task must match whatever `@@map`/`@map` directives `IntegrationConfig` actually
uses at the time this migration is written.) `MappingPassSweepJob.listMappableTenantIds()`
copies `VoiceRetentionService.listExpiringTenantIds`'s `isUndefinedFunction` fallback verbatim
(a plain cross-tenant `distinct` query, used only in `db push`-only test/dev environments where
the raw-SQL migration was never applied — never assumed safe against a real deployment's RLS).
The `connection-changed` and `on-demand` triggers need no enumeration — they already know their
one tenant id — but their own `MappingPass`/`Observation` access still goes through `withTenant`
per the note above.

## 2. `Observation` (new Prisma model)

The unit of evidence a human inspects when judging one inference (FR-005, SC-003). One row per
provider read that contributed to a derived element or relationship — never per element, since
R3/FR-006 requires one real element to be able to carry multiple attestations, and each
attestation is itself one `Observation`.

```prisma
model Observation {
  id            String   @id @default(uuid(7)) @db.Uuid
  tenantId      String   @map("tenant_id") @db.Uuid
  mappingPassId String   @map("mapping_pass_id") @db.Uuid
  createdAt     DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  /// The signals-catalog source id this observation came from ('cloudwatch' | 'github') —
  /// deliberately the SAME `source` string SourcePlugin.invoke() uses (research R4), so an
  /// Observation's provenance is traceable back to a real, re-runnable catalog entry, not a
  /// free-text label that can drift from the actual plugin id.
  source    String
  operation String

  /// The exact params the read used (e.g. {"cluster": "prod", "services": ["checkout"]}) —
  /// FR-005's "enough detail for a human to judge the inference." Never includes secret
  /// values (the plugin layer never receives them as params; credentials are resolved
  /// separately per research R4).
  params Json

  /// A bounded summary of what the read returned — NOT the full raw provider payload
  /// (which can be arbitrarily large and is not what FR-005 asks for: a human judging an
  /// inference needs "what was seen," not a full API dump). Structured, e.g.
  /// {"matched": "ecs-service:checkout-service", "detail": "ACTIVE, 1 running task"}.
  observedSummary Json @map("observed_summary")

  /// The 0–1 match/inference quality score this observation contributed to (research R9,
  /// distinct from the map's own 'unconfirmed'/'established' confidence STATE, which lives on
  /// the Architecture Map element/relationship this observation attests to, not here).
  matchScore Float @map("match_score")

  /// FR-018: resource identifiers read from a customer's account may themselves be sensitive
  /// (e.g. a customer name embedded in a bucket name) — this row is tenant-scoped exactly like
  /// every other tenant-data row (RLS via tenantId, never exposed cross-tenant), not
  /// additionally redacted, matching the spec's "same sensitivity as any other tenant data."

  /// Loose reference into the Architecture Map's element/relationship id space (owned by the
  /// sibling `20260825-architecture-map` feature, research R7), carrying the provider/
  /// connection/account dimension so two AWS accounts' identically-named resources never
  /// collide (revised 2026-09-10, senior design review M5, research R17) — e.g.
  /// "service:aws:conn-a:111122223333:ecs:prod/checkout". Deliberately a plain string, not a
  /// Prisma relation/FK — that table does not exist in this migration and this feature must not
  /// take a hard dependency on the sibling's exact schema shape, only on the write port's
  /// contract (contracts/architecture-map-write-port.md). Tightened to a real FK once that
  /// feature ships and this feature's own follow-up migration can reference it.
  ///
  /// NULLABLE (revised 2026-09-10, senior design review S6, research R18): a below-threshold
  /// observation (matchScore < 0.9) is still recorded per FR-008's "report what was skipped as
  /// a low-confidence coverage gap," but nothing was written to the sibling's map for it — there
  /// is no real subject to reference. A query computing markNotObserved's "prior subject set"
  /// (S5) MUST filter `mapSubjectRef IS NOT NULL`.
  mapSubjectRef String? @map("map_subject_ref")

  /// Retention (added 2026-09-10, senior design review S6, research R18): a 90-day default
  /// window, modeled directly on VoiceRecording's expiresAt/deletedAt pattern
  /// (schema.prisma:1134). Computed at write time (createdAt + 90 days); swept by
  /// ObservationRetentionService (a ScheduledJob, ownedBy 'sweeps', daily), which hard-deletes
  /// rows past expiresAt rather than tombstoning them — an Observation has no independent
  /// value once expired (unlike a VoiceRecording, nothing references its bytes directly; a
  /// live attestation may reference an expired observationId, an accepted, documented
  /// trade-off owned by the sibling feature's display logic, not by this table — research R18).
  expiresAt DateTime @map("expires_at")

  organization Organization @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  mappingPass  MappingPass  @relation(fields: [mappingPassId], references: [id], onDelete: Cascade)

  @@index([tenantId, mappingPassId])
  @@index([tenantId, mapSubjectRef])
  @@index([expiresAt])
}
```

**Migration numbering**: the next unused migration as of this revision (2026-09-10) is `0058`
(`libs/persistence/prisma/migrations/0057_source_installs` is the latest on `dev`). Unlike an
earlier draft's assumption, this is not blocked on `20260825-architecture-map`'s own migration
landing first — that sibling feature has not itself been planned yet (still specify-only, per
`spec.md`'s updated banner) and this feature's tables have no FK dependency on its schema, only
a loose string reference (`Observation.mapSubjectRef`) and a TypeScript interface
(`ArchitectureMapWritePort`). This feature's migration can therefore claim `0058` directly,
pending whatever else merges to `dev` first in the ordinary course of parallel development —
confirmed at implementation time via `pnpm nx run persistence:db:generate`, not asserted as a
permanently fixed number here.

**Tenant isolation**: both models follow the `IntegrationConfig` convention exactly —
`tenantId String @db.Uuid` FK to `Organization`, RLS policy added in the same migration
(matching every other tenant-scoped table's migration pattern), always the leading index
column (Principle II).

## 3. `ArchitectureMapWritePort` — the interface this feature depends on (not implemented here)

This feature's Mapping Pass calls this port once per derived element/relationship; the sibling
`20260825-architecture-map` feature owns its implementation, against its own
`ArchitectureElement`/`ArchitectureRelationship`/`ArchitectureSource`/`Conflict` models (none of
which exist yet — research R7). See `contracts/architecture-map-write-port.md` for the full
contract this data model assumes. Summary of the shape:

```ts
interface ArchitectureMapWritePort {
  /** Upsert one element or relationship derived from a Mapping Pass. Idempotent per
   * (tenantId, subjectKey): re-deriving the same subject on a later pass revises the existing
   * row (FR-015), never duplicates it. Must apply architecture-map's own FR-014
   * (human-correction-wins): if `subjectKey` carries a human correction, this call MUST NOT
   * overwrite it and MUST instead surface a Conflict (FR-012). */
  upsertDerived(input: {
    tenantId: string;
    // Stable identity, carrying the connection/account dimension so two AWS accounts' or two
    // connections' identically-named resources never collide (revised 2026-09-10, senior design
    // review M5, research R17), e.g. "service:aws:conn-a:111122223333:ecs:prod/checkout" or
    // "ext:aws:conn-a:111122223333:rds:prod-orders" or "service:github:conn-a:repo:checkout-service".
    subjectKey: string;
    kind: 'element' | 'relationship';
    attrs: Record<string, unknown>;
    confidenceState: 'unconfirmed'; // this feature only ever writes 'unconfirmed' (FR-009/R9)
    attestations: Array<{ observationId: string; mappingPassId: string }>; // FR-006
  }): Promise<{ written: boolean; conflict?: true }>;

  /** FR-016: record a previously-observed subject as no longer observed as of this pass,
   * WITHOUT deleting it. Never called on a subject this pass simply didn't attempt to read
   * (e.g. a provider that failed entirely this run) — only on one it looked for and did not
   * find, per the spec's edge case distinguishing a read failure from a real disappearance. */
  markNotObserved(input: { tenantId: string; subjectKey: string; asOfPassId: string }): Promise<void>;
}
```

### 2a. Cross-provider attestation merging — the FR-006/Edge Case "one element, two attestations" case (found during `/speckit.analyze` self-review, 2026-09-10)

FR-006 and the spec's own Edge Case ("The same real dependency is observable from two different
integrations. It is one element with two attestations, not two elements.") require the SAME
logical service, independently observed via AWS (a running ECS service) and via GitHub (a repo
that looks like that service), to land on one `upsertDerived` call, not two. The corrected
per-connection `subjectKey` shapes (§3, R17) are deliberately provider-namespaced
(`service:aws:...` vs `service:github:...`) specifically so two *different* real resources never
collide — but that same namespacing means two calls for the *same* real service would never
naturally produce equal `subjectKey`s either, silently defeating FR-006 for exactly the case it
names. `ArchitectureMapWritePort` is write-only (R7) and cannot be consulted mid-pass to ask "is
there already an element named `checkout`?", so this has to be resolved inside one pass, in
memory, before either inference service finishes:

1. `AwsInferenceService` runs first within `MappingPassService.runOne()` and returns, alongside
   its own `Observation`s and `upsertDerived` calls, an in-memory index
   `Map<string /* bare resource name, lowercased */, string /* the subjectKey already used for
   it */>` of every service element it derived this pass.
2. `GithubInferenceService` receives that index. For its own repo↔service name correlation (the
   exact/substring matching rules `GithubRepoMappingService` already ships, research R3) — when
   a repository's (or its nearest-service-root directory's) name matches a bare name in the
   index at ≥0.9, `GithubInferenceService` calls `upsertDerived` using the **same, already-used
   `subjectKey`** from the index (attaching a second `attestations` entry, per the write port's
   append-not-replace contract) instead of minting a new `service:github:...` key. This is the
   one case in this feature where a GitHub-side inference deliberately reuses an AWS-side key.
3. When no AWS-derived match exists for a repo that still looks like a service (the Edge Case's
   own "checked-in but abandoned" scenario — infrastructure defined in a repo the org no longer
   actually runs), `GithubInferenceService` still records it as its own, GitHub-only element
   under a `service:github:...` key — never discarded, never silently merged into something it
   didn't actually match, consistent with the Edge Case's "observed-from-code and
   observed-from-running are different strengths of evidence."
4. External-SaaS-dependency elements (Stripe, Datadog, …) never go through this merge step in
   v1 — they are inherently GitHub-only observations (no independent AWS-side signal exists for
   a third-party SaaS dependency, per FR-004's v1 scope), so their `ext:github:...`-style keys
   are used directly.

### 3a. Where `markNotObserved`'s "prior subject set" comes from (revised 2026-09-10, senior design review S5, research R18)

Neither the write port nor the sibling's schema is queried for this — that would require a read
method on a port this plan deliberately keeps write-only (§3, R7). Instead, at the start of
`MappingPassService.runOne(tenantId, ...)`, before any provider read:

```ts
const priorPass = await withTenant(prisma, tenantId, (tx) =>
  tx.mappingPass.findFirst({
    where: { tenantId, status: { in: ['completed', 'partial'] }, id: { not: currentPassId } },
    orderBy: { startedAt: 'desc' },
  }),
);
const priorSubjects = priorPass
  ? await withTenant(prisma, tenantId, (tx) =>
      tx.observation.findMany({
        where: { tenantId, mappingPassId: priorPass.id, mapSubjectRef: { not: null } },
        distinct: ['mapSubjectRef'],
        select: { mapSubjectRef: true },
      }),
    )
  : [];
```

After this pass's reads finish, for every `connectionId`/provider this pass **successfully**
read (never one it couldn't reach at all — the Edge Cases' own read-failure-vs-disappearance
distinction), any `priorSubjects` entry not re-derived this pass gets `markNotObserved` called
on it. A subject belonging to a connection this pass never got to (budget exhausted, provider
unauthorized) is left untouched — it was not "not observed," it was "not attempted," and FR-016
only covers the former.

## 4. Confidence and score mapping (research R9, consolidated)

| Concept | Owner | Values | Written by this feature? |
|---|---|---|---|
| Match/inference quality score | This feature (`Observation.matchScore`) | 0.0–1.0 | Yes — computed per observation |
| SC-002 write gate | This feature's Mapping Pass logic | `matchScore >= 0.9` → write; else skip (record as low-confidence coverage gap, FR-008) | Yes |
| Map confidence state | Sibling `architecture-map` (`ArchitectureElement`/`Relationship.confidence`) | `'unconfirmed'` \| `'established'` | This feature writes `'unconfirmed'` only, via the write port; `'established'` is set exclusively by a human confirming (FR-010), never by this feature |

**On the 0.9 write-gate value (revised 2026-09-10, senior design review S4, research R9's
correction)**: 0.9 is a *decision threshold* on the match/inference quality score, reused from
`github-repo-mapping.service.ts`'s `CONFIDENT_MATCH_THRESHOLD` because it is the same class of
heuristic operating in production without a reported false-positive pattern. It is **not**
evidence that gating writes at this threshold produces 90% real-world precision (SC-002) — those
are two different kinds of number, and no production telemetry exists for either on this
feature's own evidence types. SC-002 is validated empirically, against the hand-verified
reference-environment fixture named in every contract's Independent Test, not by appeal to this
threshold's reuse.

## 5. Relationships

```
Organization 1───N MappingPass 1───N Observation ──(mapSubjectRef, loose)──> [sibling: ArchitectureElement/Relationship]
```

`MappingPass`/`Observation` are entirely this feature's own tables; the loose reference is the
only coupling to the sibling's schema, and it is a string, not a foreign key, precisely so this
feature's migration does not have to be sequenced against the exact internal shape of a schema
owned by a different, separately-planned feature — only against its write port's *interface*
(section 3), which is this plan's actual dependency surface.
