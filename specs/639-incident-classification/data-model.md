# Data Model: Incident classification — security vs. infra/app "color"

**Post-review revision (2026-09-10)**: this file was rewritten after the mandatory senior design
review's 5 must-fix findings, to match the implementation exactly rather than the pre-review plan.
Every section below reflects what actually shipped. Where the original plan's design differed
materially (M1 missing consumers, M3's badge treatment, M4's fold guard, M5's contract type), the
section says so explicitly so a future reader isn't confused by drift between this file and
`research.md`'s Decision entries, which are left as originally written (a design-rationale record,
not re-litigated) with a pointer to the fix where relevant.

## 1. Read-model column additions — `Incident` (Prisma)

File: `libs/persistence/prisma/schema.prisma` (Incident model at line 740, not 739 — N2 citation
fix). New migration `0060_incident_category` (next sequential number after `0059_architecture_map`).

```prisma
model Incident {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  number   Int

  // read-model columns (projected from events, not authoritative)
  status   String?
  severity String?
  title    String?
  category          String?
  categoryConfirmed Boolean @default(false) @map("category_confirmed")

  organization   Organization      @relation(fields: [tenantId], references: [id])
  timelineEvents TimelineEvent[]
  metrics        IncidentMetrics?
  opsgenieAlertLinks OpsgenieAlertLink[]
  chatBridgeBindings ChatBridgeBinding[]
  buzzDeliveries     BuzzDelivery[]

  @@unique([tenantId, number])
  @@index([tenantId])
  @@map("incidents")
}
```

Migration SQL (`libs/persistence/prisma/migrations/0060_incident_category/migration.sql`):

```sql
ALTER TABLE "incidents"
  ADD COLUMN "category" TEXT,
  ADD COLUMN "category_confirmed" BOOLEAN NOT NULL DEFAULT false;
```

Both columns are nullable/defaulted and additive — no backfill, no data migration, satisfies
FR-012 ("MUST NOT retroactively classify"): every pre-existing row gets `category = NULL,
category_confirmed = false` for free.

## 2. Contracts-package additions

### 2.1 `libs/contracts/src/incident-category.ts` (new file)

```ts
import { z } from 'zod';
import type { TriggerSource } from './trigger-events';

export const INCIDENT_CATEGORIES = ['security', 'infra', 'app'] as const;
export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number];
export const IncidentCategorySchema = z.enum(INCIDENT_CATEGORIES);

export const TRIGGER_SOURCE_CATEGORY_MAP: Partial<Record<TriggerSource, IncidentCategory>> = {
  sentry: 'app',
  cloudwatch: 'infra',
  datadog: 'infra',
  coralogix: 'infra',
  grafana: 'infra',
  // pagerduty, opsgenie, github, alertmanager, buzz, remote, manual,
  // edge-investigation: deliberately absent (relay/internal — no inherent
  // signal-origin category; see research.md Decision 3).
};

export function suggestCategoryForSource(source: TriggerSource | string): IncidentCategory | null {
  return (TRIGGER_SOURCE_CATEGORY_MAP as Record<string, IncidentCategory>)[source] ?? null;
}
```

Exported from `libs/contracts/src/index.ts` alongside the other public contract modules.

**Import direction (N5, resolved by construction, not by relying on `import type` erasure alone)**:
this file imports `TriggerSource` from `./trigger-events` as a type only. Unlike the original plan,
`./trigger-events.ts`'s own `CategorySuggestedPayloadSchema` does **not** import anything from this
file (see §2.2 below) — so this is a one-direction import, not a two-file cycle at all. The
original plan's design would have created a cycle (trigger-events.ts importing
`IncidentCategorySchema` from here); typing the payload schemas as `z.string()` instead (matching
`SeverityProposedPayloadSchema`'s own precedent) sidesteps it entirely rather than merely making it
"safe."

### 2.2 `libs/contracts/src/trigger-events.ts` — new event type + payload

```ts
export const TRIGGER_EVENT_TYPES = {
  INCIDENT_TRIGGERED: 'incident.triggered',
  SEVERITY_PROPOSED: 'severity.proposed',
  // ...unchanged members...
  CATEGORY_SUGGESTED: 'category.suggested',
} as const;

/**
 * `category.suggested` payload. `category` is `z.string()`, NOT
 * `IncidentCategorySchema` (M5 / this file's fix) — mirrors
 * `SeverityProposedPayloadSchema.severity` exactly: the wire shape stays
 * open so a future wider vocabulary never needs a schema migration here,
 * and the fold (§3) is what handles an unrecognized value gracefully.
 */
export const CategorySuggestedPayloadSchema = z.object({
  category: z.string(),
  source: TriggerSourceSchema,
});
export type CategorySuggestedPayload = z.infer<typeof CategorySuggestedPayloadSchema>;
```

### 2.3 `libs/contracts/src/dto/incidents.ts` — human-only event + change payload

```ts
export const HUMAN_ONLY_EVENT_TYPES = [
  'status.changed',
  'widget.pinned',
  'widget.unpinned',
  'remediation.applied-externally',
  'stage.changed',
  'category.changed',
] as const;

/**
 * `category.changed` payload. Also `z.string()`/`z.string().nullable()`, not
 * the closed enum (same M5 fix as §2.2) — and see M4's note below: this
 * schema is NOT actually invoked as a runtime validator at the append
 * boundary today (no human-only event type's payload is — `AppendEventSchema.
 * payload` stays `z.record(z.string(), z.unknown())`). It documents intended
 * shape for a caller constructing a payload; the fold is what's actually
 * defensive.
 */
export const CategoryChangedPayloadSchema = z.object({
  category: z.string(),
  previousCategory: z.string().nullable(),
});
export type CategoryChangedPayload = z.infer<typeof CategoryChangedPayloadSchema>;
```

**IMPORTANT — the M2 edit the review flagged**: `libs/contracts/test/human-only-events.spec.ts`
hardcodes the exhaustive, sorted membership of `HUMAN_ONLY_EVENT_TYPES` in a separate assertion
from the payload-agnostic parameterized suite
(`apps/core-api/src/incidents/incidents-human-only-events.spec.ts`, which picks up a new member
automatically via `it.each`). Both were updated; only the first needed a manual edit.

## 3. Projection (fold) additions — `apps/core-api/src/incidents/incident-events.ts`

```ts
export const INCIDENT_EVENT_TYPES = [
  // ...unchanged...
  'category.suggested',
  'category.changed',
] as const;

export interface IncidentState {
  // ...unchanged fields...
  /** `string | null`, NOT `IncidentCategory | null` — same open shape as
   * status/severity/alertSource (M5). */
  category: string | null;
  categoryConfirmed: boolean;
}

export function emptyState(): IncidentState {
  return { /* ...unchanged... */ category: null, categoryConfirmed: false };
}

/**
 * M4 fix: reads `category` as a non-empty string, or `null` on
 * absent/malformed/EMPTY. Stricter than the file's existing `readString` —
 * an empty string is a distinct failure mode worth catching here (see §4's
 * note on why the append boundary can produce one), and folding it in would
 * satisfy `category !== null` while still being useless to render.
 */
function readCategory(payload: Record<string, unknown>, key: string): string | null {
  const value = readString(payload, key);
  return value && value.length > 0 ? value : null;
}

export function applyEvent(state: IncidentState, event: ProjectableEvent): IncidentState {
  switch (event.type) {
    // ...unchanged cases...

    // Asymmetric fold (research.md Decision 2, unchanged by the review): a
    // suggestion NEVER overwrites a human's prior decision.
    case 'category.suggested':
      return state.categoryConfirmed
        ? state
        : { ...state, category: readCategory(event.payload, 'category') ?? state.category };

    // M4 fix (must-fix): the ORIGINAL plan set `categoryConfirmed: true`
    // unconditionally here, with `category: readString(...) ?? state.category`.
    // That is reachable and wrong: `AppendEventSchema.payload` is
    // `z.record(z.string(), z.unknown())` with no per-type validation (see
    // `incidents.controller.ts`'s `appendEvent` — it only checks
    // `isHumanOnlyEventType` for the 403 gate, nothing validates payload
    // SHAPE for any event type). A member session appending
    // `{category: ''}` or omitting `category` entirely would have produced
    // `category: null, categoryConfirmed: true` — directly violating the
    // published contract's "categoryConfirmed is always false when category
    // is null" invariant. Fixed: a malformed/missing/empty payload is a
    // no-op, exactly like every other malformed-payload case in this switch
    // (see `stage.changed`'s own "leaves the prior value" comment) —
    // `categoryConfirmed` only ever becomes `true` alongside a real value.
    case 'category.changed': {
      const next = readCategory(event.payload, 'category');
      if (next === null) return state;
      return { ...state, category: next, categoryConfirmed: true };
    }
    default:
      return state;
  }
}
```

The fold never validates `category` against `INCIDENT_CATEGORIES` — an unrecognized future value
still folds through and renders (as its own raw string), exactly like `severity`/`stage` today.

## 4. Read-model refresh — `apps/core-api/src/incidents/incidents.service.ts`

**M1 (must-fix) — this is the section the review found had NO actual data path to any consumer.**
The original plan touched `refreshProjections` and `listIncidents`'s `select`, but never
`toIncidentView` (the function that actually SHAPES the response both of those feed into) — so
`category`/`categoryConfirmed` would have been read from the DB and then silently dropped before
ever reaching a client. Fixed at every point in the chain:

```ts
private async refreshProjections(tx: DbClient, incidentId: string, tenantId: string) {
  const rows = await this.loadTimeline(tx, incidentId);
  const state = projectState(rows.map(toProjectable));
  await tx.incident.update({
    where: { id: incidentId },
    data: {
      title: state.title,
      status: state.status,
      severity: state.severity,
      category: state.category,               // NEW
      categoryConfirmed: state.categoryConfirmed, // NEW
    },
  });
  await writeRollup(tx, this.computeRollup(incidentId, tenantId, rows));
  return { state, rows };
}
```

```ts
export interface IncidentView {
  // ...unchanged...
  /** S5: present EVERYWHERE this view is (including create()), same as
   * title/status/severity — NOT gated the way the tile-only fields are. */
  category: string | null;
  categoryConfirmed: boolean;
}

private toIncidentView(
  incident: {
    id: string; createdAt: Date; number: number;
    title: string | null; status: string | null; severity: string | null;
    category: string | null; categoryConfirmed: boolean; // NEW — the actual M1 fix
  },
  orgName: string,
): IncidentView {
  return {
    // ...unchanged...
    category: incident.category,
    categoryConfirmed: incident.categoryConfirmed,
  };
}

// inside listIncidents()'s select:
select: {
  id: true, createdAt: true, number: true, title: true, status: true, severity: true,
  category: true, categoryConfirmed: true, // NEW
},
```

`create()`'s `tx.incident.create({ data: {...} })` call uses no `select`, so it already returns
every scalar column (including the two new ones) once the migration lands — no change needed there
beyond `toIncidentView`'s param type actually requiring them, which is what makes a future regression
(dropping them again) a compile error instead of a silent runtime gap.

**M1's full consumer chain (every file the review named, now covered)**:

- `apps/core-api/src/incidents/incidents.service.ts` — `toIncidentView`, `IncidentView`,
  `listIncidents`'s select, `refreshProjections` (above).
- `apps/core-api/src/incidents/incident-events.ts` / `incident-events.spec.ts` — the fold (§3) and
  its tests.
- `libs/warroom-ui/src/warroom/hooks/useIncidentMeta.ts` — `IncidentMeta` gains `category`/
  `categoryConfirmed`, read off `getIncidentState`'s `state` object. **This is the file the review
  called out as the actual missing link**: `WarRoomHeader` reads its severity/status/stage entirely
  from `IncidentMeta`, never from a raw `IncidentState`, so without this edit the new `category`
  prop passed to `WarRoomHeader` would have been `undefined` forever regardless of every backend fix
  above.
- `apps/web/src/pages/WarRoomPage.tsx` — composes `category`/`categoryConfirmed` from `meta` into
  `WarRoomHeader`, and wires `categorySlot`/`useCategoryOverride` (§6.3).
- `libs/warroom-ui/src/api/incidents.ts` — the `Incident`/`IncidentState.state` TS interfaces gain
  the two fields (non-optional on `Incident`, optional on the loosely-typed `IncidentState.state`
  record, matching every other field there).
- `apps/web/src/pages/OrgDashboardPage.tsx` — `IncidentRow` renders `CategoryBadge` off the now-
  extended `Incident` type (§6.4).

## 5. Trigger-ingest seeding — `apps/core-api/src/triggers/triggers.service.ts`

Inside the shared private `ingest()` method, immediately after the existing `severity.proposed`
append (seq 1), before the audit-log call:

```ts
const suggestedCategory = suggestCategoryForSource(normalized.source);
if (suggestedCategory) {
  const categoryPayload: CategorySuggestedPayload = { category: suggestedCategory, source: normalized.source };
  // S3 fix (should-fix): wrapped non-fatally. This classification carries no
  // information the incident actually needs to EXIST — a 409/failure here
  // must never abort ingest of a real alert (whose row and
  // incident.triggered/severity.proposed already committed above) or 500 the
  // provider's webhook over a badge.
  try {
    await this.incidents.appendSystemEvent(
      org.slug, incident.id,
      { type: TRIGGER_EVENT_TYPES.CATEGORY_SUGGESTED, expectedSeq: 2, payload: { ...categoryPayload } },
      actorId,
    );
  } catch (e) {
    this.logger.warn(`category.suggested append failed for incident ${incident.id} (non-fatal): ${(e as Error).message}`);
  }
}
```

When `suggestedCategory` is `null`, seq 2 is simply never used for this incident (FR-004: absence
of an event, not a null-payload event) — the next event this incident ever receives is free to land
at seq 2, because `expectedSeq` is enforced per-append against the incident's actual current tail,
not against a hardcoded seq.

## 6. Web read/write surface

### 6.1 `libs/warroom-ui/src/lib/incidentCategoryLabel.ts` (new file — NOT `apps/web/src/lib/`)

**Correction from the original plan**: this file lives in `libs/warroom-ui`, not `apps/web`.
`CategoryBadge` (§6.2) is the one component that renders a category, and it lives in
`libs/warroom-ui` — a label map under `apps/web/src/lib/` would be unreachable from there (the
dependency graph runs the other way: `apps/web` depends on `libs/warroom-ui`, never the reverse).
Mirrors `alertSourceLabel.ts`'s shape (private const map + fallback-to-raw-value function) but is
its own file in its own package, exported from `libs/warroom-ui`'s index so `OrgDashboardPage.tsx`
can import `CategoryBadge` from `@landfall/warroom-ui` directly rather than duplicating a map.

```ts
const INCIDENT_CATEGORY_LABELS: Record<string, string> = {
  security: 'Security', infra: 'Infrastructure', app: 'Application',
};
export function incidentCategoryLabel(category: string): string {
  return INCIDENT_CATEGORY_LABELS[category] ?? category;
}
export const UNCLASSIFIED_LABEL = 'Unclassified';
export const INCIDENT_CATEGORY_OPTIONS = ['security', 'infra', 'app'] as const;
```

### 6.2 `libs/warroom-ui/src/warroom/CategoryBadge.tsx` (new file) — the M3 fix

**M3 (must-fix)**: the original plan asked `Badge` (`libs/warroom-ui/src/ds/Badge.tsx`) for an
"outlined/dashed suggested treatment" that does not exist in `ds.css` — `Badge` only takes
`{tone, small, title, children}`, and `Tone` has no such variant. Meanwhile the plan's OWN §7 state
diagram already rendered the suggested state as literal text `"Suggested: <label>"`. Per the
operator's direction, resolved by taking the text-prefix approach (no design-system change) and
making every artifact — this file, the state diagram below, `CategoryBadge.tsx` itself, and its
test — agree on it:

```tsx
export function CategoryBadge({ category, confirmed = false, small }: CategoryBadgeProps) {
  if (category === null) {
    return <Badge small={small} tone="neutral" title="...">{UNCLASSIFIED_LABEL}</Badge>;
  }
  const label = incidentCategoryLabel(category);
  if (!confirmed) {
    return <Badge small={small} tone="neutral" title="...">{`Suggested: ${label}`}</Badge>;
  }
  return <Badge small={small} tone={categoryTone(category)} title="...">{label}</Badge>;
}
```

`categoryTone(category)`: `security` → `'danger'` (an attention tone, mirroring `severityTone`'s
"the dangerous one stands out"); everything else (including an unrecognized future value) →
`'neutral'`.

### 6.3 `WarRoomHeader.tsx` — badge + slot, and the N3 export fix

**N3**: `WarRoomHeaderProps` was not exported (a bare `interface`, not `export interface`) despite
being the one prop type a consumer (`WarRoomPage.tsx`) actually needs to name. Fixed —
`export interface WarRoomHeaderProps`.

```tsx
export interface WarRoomHeaderProps {
  // ...unchanged...
  category?: string | null;
  categoryConfirmed?: boolean;
  categorySlot?: React.ReactNode; // mirrors stageSlot/resolveSlot
}

// in render, alongside the existing severity Badge / status pill / stageSlot:
{stageSlot}
<CategoryBadge category={category} confirmed={categoryConfirmed} small />
{categorySlot}
{selfMonitoring && ...}
```

`WarRoomPage.tsx` composes `meta.category`/`meta.categoryConfirmed` into these props and renders
`CategoryOverrideControl` into `categorySlot`, driven by `useCategoryOverride(slug, incident,
meta.category)`.

### 6.4 Override control — mirrors `ResolveControl`/`useResolveIncident`/`useHumanEvent`, AND `StageControl` (S4)

**S4**: `research.md`'s Decision 7 originally cited only `ResolveControl` as precedent. `StageControl`
(`libs/warroom-ui/src/warroom/StageControl.tsx`) is a closer structural template for a compact,
always-rendered header-slot control (vs. `ResolveControl`'s conditional resolve/reopen toggle) —
both are cited now. `CategoryOverrideControl` (new file) is a compact button that opens a small
popover listing `INCIDENT_CATEGORY_OPTIONS`; picking ANY option (including the one already shown)
fires the same `onSetCategory` — confirming-as-is and overriding are the same action (spec.md
Clarifications).

`libs/warroom-ui/src/api/incidents.ts` — `setIncidentCategory(slug, id, expectedSeq, category,
previousCategory)`, appends `category.changed`. `libs/warroom-ui/src/warroom/hooks/
useCategoryOverride.ts` — thin wrapper over `useHumanEvent`, identical shape to
`useResolveIncident.ts`.

### 6.5 `apps/web/src/pages/OrgDashboardPage.tsx` — `IncidentRow`

```tsx
<CategoryBadge small category={incident.category ?? null} confirmed={incident.categoryConfirmed === true} />
```

Imported straight from `@landfall/warroom-ui` (alongside `Badge`/`severityTone`, already imported
there) — no local label map needed in `apps/web` at all (see §6.1's correction). The badge always
renders, including the unclassified state — it must never be conditionally hidden the way the
optional `alertSource` badge is, per spec.md Acceptance Scenario 2.3.

## 7. State transitions summary

```
(no category.suggested ever appended)
        │
        ▼
  category = null, categoryConfirmed = false   ── "Unclassified" ──────────────┐
        │                                                                       │
        │ category.suggested (system, at trigger-ingest)                       │ category.changed
        ▼                                                                       │ (human, any time,
  category = <mapped>, categoryConfirmed = false  ── "Suggested: <label>" ──────┤  including from
        │                                                                       │  Unclassified)
        │ category.suggested (repeat/retrigger — NO-OP, see Decision 2)         │
        │                                                                       │
        │ category.changed (human confirms as-is OR overrides)                 │
        ▼                                                                       ▼
  category = <human-set>, categoryConfirmed = true  ── "<label>" (confirmed) ◄──┘
        │
        │ category.changed (human changes again — any number of times)
        │ category.changed with a malformed/empty/missing payload — NO-OP (M4)
        ▼
  category = <new value>, categoryConfirmed = true  (still confirmed; full history on timeline)
```

There is deliberately no transition back to `category = null` once set (S2 — see the published
read contract §5). Every transition is a distinct `TimelineEvent` row; the diagram shows the
current-state projection only. Full history remains queryable via the existing
`GET .../:id/events` timeline endpoint — no new history endpoint is introduced.

## 8. Explicitly out of scope for this feature's own read surface (S1)

The Edge/MCP agent brief (`FrameIncidentSummary`, `libs/context-frame/src/types.ts`; assembled by
`room-state.port.ts`'s `readFrame`) does NOT gain a `category` field in this feature. See the
published read contract §5 for the full reasoning (this is a scope call, not the same class of
oversight §4/M1 was) — recorded here so the Integration DoD's "dynamic agent access" item has a
real, reasoned entry rather than a blanket N/A.
