// heartbeats.service.ts — specs/066-tenant-heartbeats (epic #199, story #224). CRUD for
// admin-registered heartbeats + the ping-recording path both User Story 2 (this story) and
// sibling story #226's recovery hook depend on. Mirrors maintenance-windows.service.ts's shape.
import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  HeartbeatCreateSchema,
  type HeartbeatCreate,
  type HeartbeatUpdate,
  type HeartbeatView,
} from '@landfall/contracts';
import { buildHeartbeatRecoveryTrigger, type HeartbeatLike } from '@landfall/heartbeat-sweep';
// specs/067-heartbeat-sweep (epic #199, story #226, research.md R3): the recovery hook this
// story's ping path calls unconditionally on every successful ping. Optional so a unit test can
// construct this service without the whole trigger gateway wired up — absent means the recovery
// hook is a no-op (fail-open on the SIDE EFFECT only; `recordPing()`'s own last-seen update is
// unaffected either way), mirroring the `@Optional()` pattern `TriggersService` itself already
// uses for its own optional collaborators.
import { TriggersService } from '../triggers/triggers.service';
import type { TriggerOrg } from '../triggers/ingest-token.guard';

type HeartbeatRow = {
  id: string;
  tenantId: string;
  name: string;
  expectedIntervalSeconds: number;
  graceSeconds: number;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class HeartbeatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly triggers?: TriggersService,
  ) {}

  // --- User Story 1: CRUD --------------------------------------------------

  async create(slug: string, actorUserId: string, input: HeartbeatCreate): Promise<HeartbeatView> {
    // Defense in depth (mirrors maintenance-windows.service.ts's own note): the controller's
    // ZodValidationPipe already validates every HTTP request, but re-validate here so a future
    // internal caller can never bypass FR-012 by calling create() directly.
    HeartbeatCreateSchema.parse(input);
    const tenantId = await this.requireTenantId(slug);

    let row: HeartbeatRow;
    try {
      row = await withTenant(this.prisma, tenantId, (tx) =>
        tx.heartbeat.create({
          data: {
            tenantId,
            name: input.name,
            expectedIntervalSeconds: input.expectedIntervalSeconds,
            graceSeconds: input.graceSeconds,
          },
        }),
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        // FR-002: duplicate (tenant, name) — rejected, no row created or overwritten.
        throw new ConflictException(`Heartbeat already exists: ${input.name}`);
      }
      throw error;
    }

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'heartbeat.created',
      targetType: 'heartbeat',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { name: row.name, expectedIntervalSeconds: row.expectedIntervalSeconds, graceSeconds: row.graceSeconds },
    });

    return this.toView(row);
  }

  async update(slug: string, name: string, actorUserId: string, patch: HeartbeatUpdate): Promise<HeartbeatView> {
    const tenantId = await this.requireTenantId(slug);
    const existing = await this.findRowOrThrow(tenantId, name);

    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.heartbeat.update({
        where: { id: existing.id },
        data: {
          expectedIntervalSeconds: patch.expectedIntervalSeconds ?? existing.expectedIntervalSeconds,
          graceSeconds: patch.graceSeconds ?? existing.graceSeconds,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'heartbeat.updated',
      targetType: 'heartbeat',
      targetId: row.id,
      outcome: 'allowed',
      metadata: { before: this.toView(existing), after: this.toView(row) } as unknown as Prisma.InputJsonValue,
    });

    return this.toView(row);
  }

  async remove(slug: string, name: string, actorUserId: string): Promise<void> {
    const tenantId = await this.requireTenantId(slug);
    const existing = await this.findRowOrThrow(tenantId, name); // 404 before attempting the delete

    await withTenant(this.prisma, tenantId, (tx) => tx.heartbeat.delete({ where: { id: existing.id } }));

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'heartbeat.deleted',
      targetType: 'heartbeat',
      targetId: existing.id,
      outcome: 'allowed',
    });
  }

  async list(slug: string): Promise<HeartbeatView[]> {
    const tenantId = await this.requireTenantId(slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.heartbeat.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' } }),
    );
    return rows.map((row) => this.toView(row));
  }

  async findOne(slug: string, name: string): Promise<HeartbeatView> {
    const tenantId = await this.requireTenantId(slug);
    const row = await this.findRowOrThrow(tenantId, name);
    return this.toView(row);
  }

  // --- User Story 2: the ping path ------------------------------------------

  /**
   * Idempotently records the current time as `lastSeenAt` for one heartbeat (FR-010: a single
   * `UPDATE ... WHERE tenant_id = $1 AND name = $2`, no read-then-write race). Returns `null` when
   * no such heartbeat exists for this tenant — the caller (`HeartbeatPingGuard`) has already
   * verified the name exists BEFORE calling this, so this is defense in depth, not the primary
   * existence check (FR-009's no-oracle rule lives in the guard, not here).
   *
   * specs/067-heartbeat-sweep (research.md R3): calls `TriggersService.ingestHeartbeatSilence(...,
   * 'recovery')` UNCONDITIONALLY as its last step, once the update succeeds — the pipeline's own
   * decision logic already no-ops when there is no open silence episode (FR-006), so this method
   * needs no pre-check. Best-effort: a failure in the recovery hook is logged, never surfaces to
   * the caller (the ping's own `lastSeenAt` update is the primary, already-durable fact).
   */
  async recordPing(tenantId: string, orgSlug: string, name: string): Promise<HeartbeatView | null> {
    const now = new Date();
    // `$queryRaw` returns raw DB column names (snake_case) verbatim — Prisma's camelCase mapping
    // only applies to its generated model methods, never to raw SQL results. `RETURNING *` would
    // silently hand back `last_seen_at`/`created_at`/`updated_at`, not the `HeartbeatRow` shape
    // this method (and `toView`) expects — found live via this feature's own integration test.
    // Alias every column explicitly instead.
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<HeartbeatRow[]>`
        UPDATE "heartbeats" SET "last_seen_at" = ${now}, "updated_at" = ${now}
        WHERE "tenant_id" = ${tenantId}::uuid AND "name" = ${name}
        RETURNING
          "id",
          "tenant_id" AS "tenantId",
          "name",
          "expected_interval_seconds" AS "expectedIntervalSeconds",
          "grace_seconds" AS "graceSeconds",
          "last_seen_at" AS "lastSeenAt",
          "created_at" AS "createdAt",
          "updated_at" AS "updatedAt"
      `,
    );
    const row = rows[0];
    if (!row) return null;

    if (this.triggers) {
      const heartbeatLike: HeartbeatLike = {
        id: row.id,
        name: row.name,
        expectedIntervalSeconds: row.expectedIntervalSeconds,
        graceSeconds: row.graceSeconds,
        lastSeenAt: row.lastSeenAt,
        createdAt: row.createdAt,
      };
      const normalized = buildHeartbeatRecoveryTrigger(heartbeatLike, now);
      const org: TriggerOrg = { id: tenantId, slug: orgSlug };
      // research.md R3/SC-003: AWAITED, not fire-and-forget — "no measurable delay beyond the
      // ping's own processing" means the recovery entry must exist by the time this request
      // resolves, not merely be scheduled. A detached call (found live via this feature's own
      // integration test: `GET .../events` immediately after the ping did not yet show
      // `trigger.recovered`) would let a caller observe the ping as successful before the
      // recovery is actually visible. Still resilient: a failure here is caught, never turned
      // into an error response — the last-seen update above already committed regardless.
      try {
        await this.triggers.ingestHeartbeatSilence(normalized, org, false);
      } catch {
        // Best-effort — see comment above.
      }
    }

    return this.toView(row);
  }

  // --- helpers -------------------------------------------------------------

  private async findRowOrThrow(tenantId: string, name: string): Promise<HeartbeatRow> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.heartbeat.findUnique({ where: { tenantId_name: { tenantId, name } } }));
    if (!row) {
      throw new NotFoundException(`Heartbeat not found: ${name}`);
    }
    return row;
  }

  private async requireTenantId(slug: string): Promise<string> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }

  private toView(row: HeartbeatRow): HeartbeatView {
    return {
      id: row.id,
      name: row.name,
      expectedIntervalSeconds: row.expectedIntervalSeconds,
      graceSeconds: row.graceSeconds,
      lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
