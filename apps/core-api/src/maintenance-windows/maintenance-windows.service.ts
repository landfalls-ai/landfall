// maintenance-windows.service.ts — specs/20260910-222116-maintenance-suppression-windows (epic
// #201, story #230). CRUD for admin-authored maintenance windows + the two evaluator-backed
// methods (`isSuppressed`/`recordSuppressed`) that `TriggersService` and `SelfMonService` call
// from their own incident-creation paths (research.md R2/R2b, M1/M3).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  MaintenanceWindowCreateSchema,
  type ActiveWindowSummary,
  type MaintenanceWindowCreate,
  type MaintenanceWindowUpdate,
  type MaintenanceWindowView,
  type SuppressedTriggerView,
  type SuppressedTriggersPage,
} from '@landfall/contracts';
import { isWindowActiveAt, matchesScope } from './window-schedule';

export interface SuppressedTriggersPageOptions {
  limit?: number;
  cursor?: string;
}

export const SUPPRESSED_PAGE_DEFAULT = 100;
export const SUPPRESSED_PAGE_MAX = 500;

/** The Prisma row shape both `toView` and the evaluator need. */
type WindowRow = {
  id: string;
  name: string;
  enabled: boolean;
  recurrenceKind: string;
  oneOffStartAt: Date | null;
  oneOffEndAt: Date | null;
  recurringDaysOfWeekUtc: number[];
  recurringStartMinuteUtc: number | null;
  recurringDurationMinutes: number | null;
  scopeSource: string | null;
  scopeServiceId: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class MaintenanceWindowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // --- US1: CRUD --------------------------------------------------------

  async create(slug: string, actorUserId: string, input: MaintenanceWindowCreate): Promise<MaintenanceWindowView> {
    // Defense in depth: the controller's `ZodValidationPipe` already validates every HTTP
    // request, but the service must not rely on that being the ONLY caller that ever reaches it —
    // re-validating here means a future internal caller (or a test) can never bypass FR-003/FR-011
    // by calling `create()` directly.
    this.assertValidMerged(input);
    const tenantId = await this.requireTenantId(slug);
    const now = new Date();
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.maintenanceWindow.create({
        data: {
          tenantId,
          name: input.name,
          scopeSource: input.scopeSource ?? null,
          scopeServiceId: input.scopeServiceId ?? null,
          recurrenceKind: input.recurrenceKind,
          oneOffStartAt: input.oneOffStartAt ? new Date(input.oneOffStartAt) : null,
          oneOffEndAt: input.oneOffEndAt ? new Date(input.oneOffEndAt) : null,
          recurringDaysOfWeekUtc: input.recurringDaysOfWeekUtc ?? [],
          recurringStartMinuteUtc: input.recurringStartMinuteUtc ?? null,
          recurringDurationMinutes: input.recurringDurationMinutes ?? null,
          createdBy: actorUserId,
          updatedBy: actorUserId,
          updatedAt: now,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'maintenance_window.created',
      targetType: 'maintenance_window',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { name: row.name, scopeSource: row.scopeSource, scopeServiceId: row.scopeServiceId, recurrenceKind: row.recurrenceKind },
    });

    return this.toView(row);
  }

  /**
   * The kind-dependent rule (FR-003/FR-011) is re-run against the MERGED (existing ∪ patch)
   * object, not the raw patch alone — a `PATCH` that only changes `name` must not re-validate as
   * if the window had no recurrence at all (contracts.md §1's S1 note).
   */
  async update(slug: string, id: string, actorUserId: string, patch: MaintenanceWindowUpdate): Promise<MaintenanceWindowView> {
    const tenantId = await this.requireTenantId(slug);
    const existing = await this.findRowOrThrow(tenantId, id);

    const mergedCreateShape: MaintenanceWindowCreate = {
      name: patch.name ?? existing.name,
      scopeSource: patch.scopeSource !== undefined ? patch.scopeSource : (existing.scopeSource ?? undefined),
      scopeServiceId: patch.scopeServiceId !== undefined ? patch.scopeServiceId : (existing.scopeServiceId ?? undefined),
      recurrenceKind: (patch.recurrenceKind ?? existing.recurrenceKind) as MaintenanceWindowCreate['recurrenceKind'],
      oneOffStartAt: patch.oneOffStartAt !== undefined ? patch.oneOffStartAt : existing.oneOffStartAt?.toISOString(),
      oneOffEndAt: patch.oneOffEndAt !== undefined ? patch.oneOffEndAt : existing.oneOffEndAt?.toISOString(),
      // `existing.recurringDaysOfWeekUtc` reads back as `[]` (the column's DB default, not
      // `null`/`undefined`) for a `one_off` window that never had recurring fields set — mapped to
      // `undefined` here so `superRefineWindow`'s "recurring* fields must not be set for a
      // one_off window" check does not misread "never set" as "set to an empty list".
      recurringDaysOfWeekUtc:
        patch.recurringDaysOfWeekUtc !== undefined
          ? patch.recurringDaysOfWeekUtc
          : existing.recurringDaysOfWeekUtc.length > 0
            ? existing.recurringDaysOfWeekUtc
            : undefined,
      recurringStartMinuteUtc:
        patch.recurringStartMinuteUtc !== undefined ? patch.recurringStartMinuteUtc : (existing.recurringStartMinuteUtc ?? undefined),
      recurringDurationMinutes:
        patch.recurringDurationMinutes !== undefined ? patch.recurringDurationMinutes : (existing.recurringDurationMinutes ?? undefined),
    } as MaintenanceWindowCreate;

    this.assertValidMerged(mergedCreateShape);

    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const now = new Date();
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.maintenanceWindow.update({
        where: { id },
        data: {
          name: mergedCreateShape.name,
          enabled: nextEnabled,
          scopeSource: mergedCreateShape.scopeSource ?? null,
          scopeServiceId: mergedCreateShape.scopeServiceId ?? null,
          recurrenceKind: mergedCreateShape.recurrenceKind,
          oneOffStartAt: mergedCreateShape.oneOffStartAt ? new Date(mergedCreateShape.oneOffStartAt) : null,
          oneOffEndAt: mergedCreateShape.oneOffEndAt ? new Date(mergedCreateShape.oneOffEndAt) : null,
          recurringDaysOfWeekUtc: mergedCreateShape.recurringDaysOfWeekUtc ?? [],
          recurringStartMinuteUtc: mergedCreateShape.recurringStartMinuteUtc ?? null,
          recurringDurationMinutes: mergedCreateShape.recurringDurationMinutes ?? null,
          updatedBy: actorUserId,
          updatedAt: now,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'maintenance_window.updated',
      targetType: 'maintenance_window',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { before: this.toView(existing), after: this.toView(row) } as Prisma.InputJsonValue,
    });

    return this.toView(row);
  }

  async remove(slug: string, id: string, actorUserId: string): Promise<void> {
    const tenantId = await this.requireTenantId(slug);
    await this.findRowOrThrow(tenantId, id); // 404 before attempting the delete

    // `ON DELETE SET NULL` on suppressed_triggers.window_id (data-model.md R7) — deleting a
    // window must never delete the historical record that it once suppressed something.
    await withTenant(this.prisma, tenantId, (tx) => tx.maintenanceWindow.delete({ where: { id } }));

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'maintenance_window.deleted',
      targetType: 'maintenance_window',
      targetId: id,
      outcome: 'allowed',
    });
  }

  async list(slug: string): Promise<MaintenanceWindowView[]> {
    const tenantId = await this.requireTenantId(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.maintenanceWindow.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } }),
    );
    return rows.map((row) => this.toView(row));
  }

  // --- US3: the live indicator -------------------------------------------

  /** `GET /maintenance-windows/active` — every window currently active, minimal shape. Every
   * currently-active window is represented, not just one (spec.md US3 AC3). */
  async listActive(slug: string): Promise<ActiveWindowSummary[]> {
    const tenantId = await this.requireTenantId(slug);
    const now = new Date();
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.maintenanceWindow.findMany({ where: { tenantId, enabled: true } }),
    );
    return rows.filter((row) => isWindowActiveAt(row, now)).map((row) => ({
      id: row.id,
      name: row.name,
      ...(row.scopeSource ? { scopeSource: row.scopeSource } : {}),
      ...(row.scopeServiceId ? { scopeServiceId: row.scopeServiceId } : {}),
    }));
  }

  // --- US2: suppression history (FR-007/SC-003 — admin-gated, S3) --------

  async listSuppressed(slug: string, options: SuppressedTriggersPageOptions): Promise<SuppressedTriggersPage> {
    const tenantId = await this.requireTenantId(slug);
    const limit = Math.min(Math.max(options.limit ?? SUPPRESSED_PAGE_DEFAULT, 1), SUPPRESSED_PAGE_MAX);
    const after = options.cursor ? decodeSuppressedCursor(options.cursor) : null;

    return withTenant(this.prisma, tenantId, async (tx) => {
      const rows = await tx.suppressedTrigger.findMany({
        where: after
          ? { tenantId, OR: [{ occurredAt: { lt: after.occurredAt } }, { occurredAt: after.occurredAt, id: { lt: after.id } }] }
          : { tenantId },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const pageRows = rows.slice(0, limit);
      const items: SuppressedTriggerView[] = pageRows.map((row) => ({
        id: row.id,
        matchedWindowIds: row.matchedWindowIds,
        source: row.source,
        entityKind: row.entityKind,
        entityId: row.entityId,
        rawSummary: row.rawSummary,
        occurredAt: row.occurredAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      }));
      const last = pageRows[pageRows.length - 1];
      return { items, nextCursor: rows.length > limit && last ? encodeSuppressedCursor(last.occurredAt, last.id) : null };
    });
  }

  // --- The two evaluator-backed methods every incident-creation path calls -----------------

  /**
   * Loads the tenant's ENABLED windows, filters by `isWindowActiveAt` then `matchesScope`, and
   * returns the matched window ids (empty = not suppressed). Called by `TriggersService.ingest()`
   * and `SelfMonService.createIncident()` — see data-model.md's M3 note for why this method takes
   * a plain `{source, entityId}` shape rather than a `NormalizedTrigger`.
   */
  async isSuppressed(tenantId: string, candidate: { source: string; entityId: string }, at: Date = new Date()): Promise<string[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.maintenanceWindow.findMany({ where: { tenantId, enabled: true } }),
    );
    return rows.filter((row) => isWindowActiveAt(row, at) && matchesScope(row, candidate)).map((row) => row.id);
  }

  /** Writes the durable `SuppressedTrigger` fact row PLUS a `trigger.suppressed` audit entry
   * (R6 — the same action name regardless of which incident-creation path found it). */
  async recordSuppressed(
    tenantId: string,
    matchedWindowIds: string[],
    record: { source: string; entityKind: string; entityId: string; rawSummary: string; occurredAt: string },
  ): Promise<void> {
    const occurredAt = new Date(record.occurredAt);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.suppressedTrigger.create({
        data: {
          tenantId,
          // Snapshotted as the FIRST matched window id for the direct FK; the full set survives
          // any later deletion of that window via `matchedWindowIds` (data-model.md R7).
          windowId: matchedWindowIds[0] ?? null,
          matchedWindowIds,
          source: record.source,
          entityKind: record.entityKind,
          entityId: record.entityId,
          rawSummary: record.rawSummary,
          occurredAt: Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'system',
      actorId: record.source,
      action: 'trigger.suppressed',
      targetType: 'maintenance_window',
      targetId: matchedWindowIds[0] ?? null,
      outcome: 'allowed',
      metadata: { matchedWindowIds, source: record.source, entityKind: record.entityKind, entityId: record.entityId },
    });
  }

  // --- helpers -------------------------------------------------------------

  /** Re-runs the S1 `superRefineWindow` rule (baked into `MaintenanceWindowCreateSchema` via its
   * own `.superRefine(...)`) against the MERGED update object — contracts.md §1's note on why a
   * `PATCH` cannot be validated against `MaintenanceWindowUpdateSchema` alone. */
  private assertValidMerged(merged: MaintenanceWindowCreate): void {
    const result = MaintenanceWindowCreateSchema.safeParse(merged);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((issue) => ({ path: issue.path.join('.') || '(root)', message: issue.message })),
      });
    }
  }

  private async findRowOrThrow(tenantId: string, id: string): Promise<WindowRow> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.maintenanceWindow.findUnique({ where: { id } }));
    if (!row || row.tenantId !== tenantId) {
      throw new NotFoundException(`Maintenance window not found: ${id}`);
    }
    return row;
  }

  private async requireTenantId(slug: string): Promise<string> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }

  private toView(row: WindowRow): MaintenanceWindowView {
    return {
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      active: isWindowActiveAt(row, new Date()),
      scopeSource: row.scopeSource ?? undefined,
      scopeServiceId: row.scopeServiceId ?? undefined,
      recurrenceKind: row.recurrenceKind as MaintenanceWindowCreate['recurrenceKind'],
      oneOffStartAt: row.oneOffStartAt?.toISOString(),
      oneOffEndAt: row.oneOffEndAt?.toISOString(),
      recurringDaysOfWeekUtc: row.recurringDaysOfWeekUtc.length > 0 ? row.recurringDaysOfWeekUtc : undefined,
      recurringStartMinuteUtc: row.recurringStartMinuteUtc ?? undefined,
      recurringDurationMinutes: row.recurringDurationMinutes ?? undefined,
      createdBy: row.createdBy,
      updatedBy: row.updatedBy,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    } as MaintenanceWindowView;
  }
}

function encodeSuppressedCursor(occurredAt: Date, id: string): string {
  return Buffer.from(`${occurredAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeSuppressedCursor(cursor: string): { occurredAt: Date; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const idx = raw.indexOf('|');
  const occurredAt = new Date(raw.slice(0, idx));
  const id = raw.slice(idx + 1);
  if (idx < 0 || Number.isNaN(occurredAt.getTime()) || !id) {
    throw new BadRequestException('Invalid cursor');
  }
  return { occurredAt, id };
}
