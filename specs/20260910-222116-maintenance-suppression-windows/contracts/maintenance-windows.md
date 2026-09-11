# Contract: Maintenance / Suppression Windows

> Revised after the mandatory senior design review (4 must-fix, 8 should-fix, 6 nits). Every
> change below is annotated with which finding it resolves; see `research.md` for the full
> evidence trail.

## 1. HTTP API (`apps/core-api/src/maintenance-windows/`)

All routes are under `/o/:slug/maintenance-windows`, session-authenticated
(`SessionAuthGuard`) + tenant-resolved from `:slug`, exactly like every other per-org route in
this codebase. Two controllers, route ownership split explicitly (nit — an earlier draft assigned
`/active` and `/suppressed` to "one controller" without saying which):

- **`maintenance-windows.controller.ts`** — the four CRUD-shaped routes: `POST`, `PATCH`,
  `DELETE`, and the plain `GET` (list).
- **`suppressed-triggers.controller.ts`** — the two summary/history routes: `GET .../active` and
  `GET .../suppressed`.

Both controllers declare `@UseGuards(SessionAuthGuard, PoliciesGuard)` at the class level with NO
class-level `@RequirePermission` — each route declares its own permission at the method level.
This is deliberate, not an oversight: `PoliciesGuard` (`libs/auth/src/policies.guard.ts`, read
directly) resolves permission metadata via
`reflector.getAllAndOverride(PERMISSION_METADATA_KEY, [handler, class])`, so a method-level
`@RequirePermission` already overrides any class-level one. `GovernanceSettingsController`'s
uniform class-level gate is simply the case where every method wants the same permission; this
contract's read/write split needs per-method declarations, which the same guard already supports.

### Admin-gated — `maintenance-windows.controller.ts` (write) and one route on `suppressed-triggers.controller.ts` (history read)

`@RequirePermission('admin', {objectType: 'organization', param: 'slug'})` — verbatim
`GovernanceSettingsController`'s guard shape, applied per-method.

| Method | Path | Body | Response | Notes |
|---|---|---|---|---|
| `POST` | `/o/:slug/maintenance-windows` | `MaintenanceWindowCreate` (zod, `libs/contracts`) | `201` `MaintenanceWindowView` | Validates FR-003/FR-011 (scope non-empty, recurrence well-formed); audits `maintenance_window.created`. |
| `PATCH` | `/o/:slug/maintenance-windows/:id` | `MaintenanceWindowUpdate` (partial) | `200` `MaintenanceWindowView` | Same validation as create against the merged result; audits `maintenance_window.updated` with a before/after diff in metadata (mirrors `governance.settings.changed`'s "who changed it, from what"). `404` if `:id` doesn't resolve for this tenant. |
| `DELETE` | `/o/:slug/maintenance-windows/:id` | — | `204` | Audits `maintenance_window.deleted`. Does NOT cascade-delete `SuppressedTrigger` rows (`ON DELETE SET NULL` — data-model.md). |
| `GET` | `/o/:slug/maintenance-windows/suppressed` | `limit`, `cursor`, `from`, `to` (same keyset-pagination shape as `IncidentsController.list`) | `{ items: SuppressedTriggerView[], nextCursor: string \| null }` | **S3 fix**: FR-007/SC-003 say, literally, "retrievable by an administrator" — an earlier draft of this contract put this route at `member`, disagreeing with `spec.md`'s own wording. This route is now `admin`-gated to match the spec exactly; the two summary routes below stay `member` (a non-admin responder genuinely needs to see what's currently covered — US3). |

### Member-gated (read) — `maintenance-windows.controller.ts` + `suppressed-triggers.controller.ts`

`@RequirePermission('member', {objectType: 'organization', param: 'slug'})` — verbatim
`MetricsController`'s guard stack.

| Method | Path | Query | Response | Notes |
|---|---|---|---|---|
| `GET` | `/o/:slug/maintenance-windows` | — | `MaintenanceWindowView[]` | All windows for the org (US1 AC3: "each window shows its recurrence, scope, and whether it is currently active" — `active: boolean` computed server-side via `isWindowActiveAt(window, now)` at response time). |
| `GET` | `/o/:slug/maintenance-windows/active` | — | `{ windows: ActiveWindowSummary[] }` | Only currently-active windows, minimal shape (`id`, `name`, `scopeSource`, `scopeServiceId`) — this is what the `incidents`-tab banner renders (research.md R5, S4/S5). Empty array ⇒ no banner. |

### Zod contracts (`libs/contracts/src/maintenance-windows.ts`, new file)

**S1 fix.** The original draft did not compile under this repo's pinned `zod@^3.23.0`:
`.partial().extend()` was called on a `ZodIntersection` (`.and(...)` chain), which has neither
method; a `.refine()`'d object was passed as a `z.discriminatedUnion` member, which Zod 3 requires
to be a plain `ZodObject`; and `MaintenanceWindowView extends MaintenanceWindowCreate` was invalid
TypeScript once `MaintenanceWindowCreate` infers to a union (an `interface` cannot `extend` a
union type). The fix below is ONE flat `z.object`, discriminated internally by `recurrenceKind`,
with every cross-field rule (scope non-empty, recurrence-shape-dependent field requirements, end-
after-start) expressed in a single `.superRefine()` — no `.and()`, no nested `.refine()` inside a
discriminated union member, no `interface extends` on an inferred union.

```ts
import { z } from 'zod';

/** One flat object — S1 fix. Every field that is conditionally required (by `recurrenceKind`) is
 * `.optional()` here and enforced by the `.superRefine()` below instead of by shape-per-branch,
 * which is what let an earlier draft's `.discriminatedUnion()` + `.and()` combination fail to
 * compile under zod@^3.23.0. */
const MaintenanceWindowBaseSchema = z.object({
  name: z.string().min(1).max(255),
  scopeSource: z.string().min(1).optional(),
  scopeServiceId: z.string().min(1).optional(),
  recurrenceKind: z.enum(['one_off', 'recurring']),
  oneOffStartAt: z.string().datetime().optional(),
  oneOffEndAt: z.string().datetime().optional(),
  recurringDaysOfWeekUtc: z.array(z.number().int().min(0).max(6)).optional(),
  recurringStartMinuteUtc: z.number().int().min(0).max(1439).optional(),
  recurringDurationMinutes: z.number().int().min(1).max(1440).optional(),
});

/** The kind-dependent rules FR-003/FR-011 require, all in one place so a create and an (already-
 * merged) update validate identically — see `MaintenanceWindowUpdateSchema` below. */
function superRefineWindow(v: z.infer<typeof MaintenanceWindowBaseSchema>, ctx: z.RefinementCtx): void {
  // FR-003: a window must scope to at least one dimension.
  if (v.scopeSource === undefined && v.scopeServiceId === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A window must scope to at least a source or a service/entity identifier',
      path: ['scopeSource'],
    });
  }

  if (v.recurrenceKind === 'one_off') {
    if (v.oneOffStartAt === undefined || v.oneOffEndAt === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'oneOffStartAt and oneOffEndAt are required for a one-off window', path: ['oneOffStartAt'] });
      return;
    }
    if (new Date(v.oneOffEndAt) <= new Date(v.oneOffStartAt)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'oneOffEndAt must be after oneOffStartAt', path: ['oneOffEndAt'] });
    }
    if (v.recurringDaysOfWeekUtc !== undefined || v.recurringStartMinuteUtc !== undefined || v.recurringDurationMinutes !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'recurring* fields must not be set for a one_off window', path: ['recurrenceKind'] });
    }
  } else {
    if (!v.recurringDaysOfWeekUtc || v.recurringDaysOfWeekUtc.length === 0 || v.recurringStartMinuteUtc === undefined || v.recurringDurationMinutes === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'recurringDaysOfWeekUtc (non-empty), recurringStartMinuteUtc and recurringDurationMinutes are required for a recurring window', path: ['recurringDaysOfWeekUtc'] });
    }
    if (v.oneOffStartAt !== undefined || v.oneOffEndAt !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'oneOff* fields must not be set for a recurring window', path: ['recurrenceKind'] });
    }
  }
}

export const MaintenanceWindowCreateSchema = MaintenanceWindowBaseSchema.superRefine(superRefineWindow);
export type MaintenanceWindowCreate = z.infer<typeof MaintenanceWindowCreateSchema>;

/** Update: every base field optional, PLUS `enabled` — but the kind-dependent rule still has to
 * run against the MERGED (existing ∪ patch) object, not the raw patch alone (a `PATCH` that only
 * changes `name` must not re-validate as if the window had no recurrence at all). The controller
 * validates the raw patch shape with this schema for basic type-safety, then re-runs
 * `superRefineWindow` against the merged result inside `MaintenanceWindowsService.update()` —
 * see §1 below's route notes. Derived via a mapped-type `Partial`, not `interface extends` on an
 * inferred union (S1's second compile error). */
export const MaintenanceWindowUpdateSchema = MaintenanceWindowBaseSchema.partial().extend({
  enabled: z.boolean().optional(),
});
export type MaintenanceWindowUpdate = z.infer<typeof MaintenanceWindowUpdateSchema>;

/** View: base fields + server-computed/audit fields. A plain intersection type (`&`), not
 * `interface extends` — `MaintenanceWindowCreate` is a concrete object shape (the base schema
 * with refinements, which does not change its inferred TYPE, only its runtime validation), so this
 * works, but a mapped/intersection type is used throughout for consistency with `Update` above
 * rather than mixing `extends` and `&` across the three derived types. */
export type MaintenanceWindowView = MaintenanceWindowCreate & {
  id: string;
  enabled: boolean;
  active: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
};

export interface ActiveWindowSummary {
  id: string;
  name: string;
  scopeSource?: string;
  scopeServiceId?: string;
}

export interface SuppressedTriggerView {
  id: string;
  matchedWindowIds: string[];
  source: string;
  entityKind: string;
  entityId: string;
  rawSummary: string;
  occurredAt: string;
  createdAt: string;
}
```

## 2. Internal contract: the `TriggersService.ingest()` hook

**M1/M2 fix — corrected against the mandatory senior design review.** The gate no longer keys on
`IngestPath` (research.md R2's M1 finding: `IngestPath` records which CREDENTIAL admitted a
trigger, never who/what initiated it, and `ingestVendorStatus` proves the two are NOT the same
axis — it is called by both a human, `VendorStatusService.declare()`, and the automated poller
with the SAME `ingestPath: 'internal'`). Instead, `ingest()` and its shared private helper
`ingestIdentityBearing()` both gain an explicit `suppressible: boolean` parameter, threaded from
each caller — default `true` at every call site that is unconditionally automated; the two
purely-human callers pass `false` explicitly; `ingestVendorStatus` computes it from a new required
`humanInitiated` parameter its own two callers must state.

```ts
// triggers.service.ts — the private core, exact insertion point (top of the method, unchanged
// otherwise). `suppressible` is a NEW last parameter, default true.
private async ingest(
  normalized: NormalizedTrigger,
  org: TriggerOrg,
  actorId: string,
  ingest: IngestPath,
  startDiagnosis = true,
  externalRef?: ExternalTriggerRef,
  afterCreate?: (incidentId: string, tx: Prisma.TransactionClient) => Promise<unknown>,
  extraTriggeredPayload?: Record<string, unknown>,
  suppressible = true,
): Promise<TriggerResult> {
  const { entity, proposedSeverity, severityBasis } = resolveTrigger(normalized);

  // Maintenance-window suppression (epic #201, story #230). Gated on `suppressible` alone — NOT
  // on `ingestPath` (M1: IngestPath is a credential axis, not a human/automated one). Every
  // caller states this explicitly; see the call-site table below. `this.maintenanceWindows` is
  // `@Optional()` (research.md R4) — absent means every trigger opens exactly as it does today
  // (fail-open on the suppression FEATURE, matching how `configStore`/`installs` already default
  // when absent; the opposite fail direction from `assertRemoteConnection`'s fail-closed
  // credential check elsewhere in this file, because an absent MaintenanceWindowsService means
  // "this feature isn't wired up," not "an unproven credential was presented").
  if (suppressible && this.maintenanceWindows) {
    const matched = await this.maintenanceWindows.isSuppressed(org.id, {
      source: normalized.source,
      entityId: entity.id,
    });
    if (matched.length > 0) {
      await this.maintenanceWindows.recordSuppressed(org.id, matched, {
        source: normalized.source,
        entityKind: entity.kind,
        entityId: entity.id,
        rawSummary: normalized.rawSummary,
        occurredAt: normalized.occurredAt,
      });
      return this.suppressedResult(normalized, org, entity, proposedSeverity);
    }
  }

  // ... existing body, unchanged from here down ...
}
```

`ingestIdentityBearing()` gains the same trailing `suppressible = true` parameter and threads it
into its own two `this.ingest(...)` calls (the branches that open a brand-new incident; the
attach/repeat/recovery branches never call `ingest()` at all and so are unaffected regardless of
`suppressible` — this is what already satisfies FR-008's last sentence / Edge Case 6, unchanged
from the original draft).

**Call-site table** (every existing/changed call into `ingest()`/`ingestIdentityBearing()`):

| Caller | `suppressible` | Why |
|---|---|---|
| `ingestAutomated` (token) → `ingestIdentityBearing(..., 'token')` | `true` (default) | Automated. |
| `ingestBuzz` → `ingestIdentityBearing(..., 'buzz', {buzz})` | `true` (default) | Automated. |
| `ingestGrafana` → `ingestIdentityBearing(..., 'grafana')` | `true` (default) | Automated. |
| `ingestPagerDuty` → `ingest(..., 'pagerduty', 'pagerduty', ...)` | `true` (default) | Automated. |
| `ingestGithub` → `ingest(..., 'github', 'github', ...)` | `true` (default) | Automated. |
| `ingestOpsgenie` → `ingest(..., 'opsgenie', 'opsgenie', ...)` | `true` (default) | Automated. |
| `ingestAlertmanager` → `ingest(..., 'alertmanager', 'alertmanager', ...)` | `true` (default) | Automated. |
| `ingestManual` → `ingest(..., 'session', ..., suppressible: false)` | **`false`, explicit** | Human (FR-008/SC-005). |
| `ingestEdgeInvestigation` → `ingest(..., 'session', ..., suppressible: false)` | **`false`, explicit** | Human (FR-008/SC-005). |
| `ingestVendorStatus(normalized, org, humanInitiated)` → `ingestIdentityBearing(..., 'internal', undefined, !humanInitiated)` | **`!humanInitiated`** | Dual-purpose — see below. |

**`ingestVendorStatus`'s new signature**: `ingestVendorStatus(normalized: NormalizedTrigger, org:
TriggerOrg, humanInitiated: boolean): Promise<TriggerResult>` — no default, so both of its callers
must state their own intent:

- `VendorStatusService.declare()` (`vendor-status.service.ts`, the FR-012 "Declare incident"
  button) → `this.triggers.ingestVendorStatus(normalized, triggerOrg, true)`.
- `VendorStatusPollJob` (`vendor-status-poll.job.ts`, both the auto-incident-open call and the
  recovery call) → `this.triggers.ingestVendorStatus(normalized, triggerOrg, false)`.

`TriggerResult`'s `outcome` union gains one member: `'suppressed'` (alongside the existing
`'opened' | 'attached' | 'recorded' | 'ignored'`, `libs/contracts/src/trigger-events.ts` — that
file's own header comment cites `specs/002-trigger-telemetry-sim/contracts/trigger-api.yaml` as
the OpenAPI source of truth for `TriggerResult`; that citation is a point-in-time reference to
spec 002's own artifact and needs no update here, per the senior design review nit) — the ingest
response states this outcome explicitly, matching FR-007's caller-visible half and the existing
precedent that every outcome is nameable in the response (`TriggersService`'s own
`ignoredResult`/`followUpResult` pattern; a new `suppressedResult` helper follows the identical
shape, `incidentId: ''` like `ignoredResult`'s).

### 2a. M2 fix — the four callers that must branch on the new outcome

Widening `TriggerOutcome` is not, by itself, sufficient — four existing call sites treated "the
call returned" as "an incident opened" unconditionally (research.md R2c has the full evidence for
each):

| File | Change |
|---|---|
| `triggers.service.ts` — `ingestAlertmanager()` | Return type widens to `{ outcome: 'opened' \| 'attached' \| 'suppressed'; incidentId: string; workspaceUrl: string }`; branches on `result.outcome` instead of hardcoding `'opened'`. `AlertmanagerIngestResponse.outcome` (`alertmanager-webhook.controller.ts`) widens to match — the controller already passes `result.outcome` through verbatim, so no other change there. |
| `github.service.ts` — `GithubTriggerService.ingest()` | Branches on `result.outcome === 'suppressed'` BEFORE writing the `github.incident.created` audit row; returns a new `{ status: 'suppressed'; httpStatus: 200 }` member of `GithubTriggerOutcome`. `github-webhook.controller.ts`'s two-way ternary becomes three-way (`created` / `suppressed` / `duplicate`). |
| `pagerduty.service.ts` — `PagerDutyWebhookService.open()` | Same branch before writing `pagerduty.incident.created`; `PagerDutyOutcome` gains `{ status: 'suppressed'; httpStatus: 200 }`. `pagerduty.controller.ts`'s `switch`'s `default` arm already handles any unlisted `status` correctly — verified, no change needed there. |
| `opsgenie-webhook.controller.ts` — `openOrAttach()` | Same branch before returning `{ outcome: 'opened', ... }`; `OpsgenieIngestResponse.outcome` gains `'suppressed'`. |

Already correct, no change (research.md R2c): `triggers.controller.ts`, `triggers-provider.controller.ts`,
`buzz-webhook.controller.ts`, `vendor-status-poll.job.ts`.

## 2b. Internal contract: the `SelfMonService` hook (M3 fix)

`SelfMonService` (`apps/core-api/src/selfmon/selfmon.service.ts`) creates incidents via
`IncidentsService.create()` DIRECTLY — it never calls `TriggersService.ingest()` at all
(research.md R2b), so the hook above does not cover it. This is a real, previously-uncounted
FOURTH incident-creation path and, since self-monitoring is an automated source, an actual
operator-facing gap if left unwired (M3). Fix:

```ts
// selfmon.service.ts — SelfMonService constructor gains:
//   @Optional() private readonly maintenanceWindows?: MaintenanceWindowsService,
// (same optionality pattern as TriggersService's configStore/installs — a spec file constructing
// this class positionally keeps compiling, and an unwired instance simply never suppresses.)

private async createIncident(
  org: OrgRef,
  envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
  normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
  entry: AllowedAlarm,
): Promise<IngestOutcome> {
  const source = 'cloudwatch';
  const entityId = `landfall-${entry.environment}`;

  if (this.maintenanceWindows) {
    const matched = await this.maintenanceWindows.isSuppressed(org.id, { source, entityId });
    if (matched.length > 0) {
      await this.maintenanceWindows.recordSuppressed(org.id, matched, {
        source,
        entityKind: 'service',
        entityId,
        rawSummary: normalized.reason ?? normalized.alarmName,
        occurredAt: new Date().toISOString(),
      });
      await this.auditAlert(org, 'trigger.suppressed', 'allowed', {
        alarmKey: normalized.alarmKey,
        matchedWindowIds: matched,
      });
      return { status: 'suppressed', httpStatus: 200 };
    }
  }

  // ... existing body, unchanged from here down ...
}
```

`IngestOutcome`'s union (`selfmon.service.ts`) gains `{ status: 'suppressed'; httpStatus: 200 }`.
`SelfMonController.ingest()` already spreads any `IngestOutcome` generically
(`const { httpStatus: _ignored, ...body } = outcome; return body;`) — no controller change needed.

**Only the `case 'create':` branch of `processAlert`'s dispatch is in scope.** `append_raise` /
`append_recover` / `circuit_breaker` all append to an incident that is ALREADY open — exactly the
case FR-008's last sentence exempts (a window governs whether a NEW incident opens, never an
update to one already open), so none of those three branches gets a suppression check, matching
`ingestIdentityBearing`'s own attach/repeat/recovery branches never reaching `ingest()` either.

`MaintenanceWindowsModule` is imported by `SelfMonitoringModule.register()`'s `enabled` branch
(alongside `IncidentsModule`/`AuditModule`) so `MaintenanceWindowsService` is available for
injection there (research.md R4).

## 3. Frontend contract additions (corrected per S2/S4/S5/S7)

- `apps/web/src/api/maintenance-windows.ts` — thin `fetchJson` wrappers for the six HTTP routes
  above, mirroring `apps/web/src/api/governanceSettings.ts`'s style exactly (one function per
  route, typed against the shared `libs/contracts` types) — **S2 correction**: the earlier draft
  cited `apps/web/src/api/metrics.ts` as the style precedent; `governanceSettings.ts` is the closer
  match since this feature, like governance settings, has an admin-write / member-read split baked
  into the client, not a single read-only endpoint.
- **S4/S5 correction**: a new `MaintenanceWindowBanner` component, added to `OrgDashboardPage.tsx`
  inside the `tab === 'incidents'` block (NOT alongside `metricsQuery`/the `overview` tab),
  directly above `incidentRows.map(...)` — the exact position `<CoverageBanner slug={slug} />`
  already occupies one line above it, which this component follows precedent-for-precedent: a
  `useQuery` fetching `GET /o/:slug/maintenance-windows/active`, `enabled: tab === 'incidents'`,
  **`refetchInterval: 30_000`** (an earlier draft specified no refetch behavior at all, which FR-010
  requires — see research.md R5), rendering `null` when the response's `windows` array is empty.
  Non-empty ⇒ a banner naming each active window (name + scope). **S7 addition**: when
  `role.isAdmin` is true (already computed on this page via `useMyRole`), the banner adds a link to
  the admin suppression-history section (`?tab=settings&section=maintenance-windows`) — zero new
  backend surface, since the role is already known client-side.
- `apps/web/src/admin/MaintenanceWindowsConfig.tsx` (**S2 correction** — an earlier draft named a
  nonexistent `apps/web/src/pages/settings/MaintenanceWindowsPage.tsx`; there is no
  `pages/settings/` directory in this codebase) — a table of existing windows (name, recurrence,
  scope, active badge, edit/delete) plus a create form and the suppression-history list, following
  `apps/web/src/admin/AdminAdmitConfig.tsx`'s load/optimistic-update/error shape. Wired into
  `OrgDashboardPage.tsx` as a new `SETTINGS_SECTIONS` entry (`{ id: 'maintenance-windows', label:
  'Maintenance windows' }`) rendered in the `settings` tab's content block — the same mechanism
  `AdminAdmitConfig`/`RetractionDeliveryConfig` already use under `governance`. No new page file,
  no new client-side route; the server-side `RequirePermission('admin', …)` on the write routes and
  the admin-only `/suppressed` route (S3) are the actual enforcement, matching every other admin
  settings section on this page.
