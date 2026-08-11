// api-keys.service.ts — feature 103, T016/T025.
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { generateApiKey, hashApiKey, lastFourOf } from './api-key-crypto';

/** FR-013: bounded so the list stays reviewable and an abandoned/compromised
 * account cannot mint unbounded long-lived credentials. */
const MAX_ACTIVE_KEYS_PER_ORG = 10;

export interface ApiKeySummary {
  id: string;
  name: string;
  lastFour: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Resolve `orgSlug` to a tenant id AND confirm the caller is an active
   * member of it — the same discipline every other tenant-scoped write in
   * this codebase already applies before touching data.
   */
  private async resolveActiveMembership(userId: string, orgSlug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, orgSlug);
    if (!tenantId) throw new ForbiddenException({ error: 'not_a_member' });
    const member = await withTenant(this.prisma, tenantId, (tx) =>
      tx.membership.findFirst({ where: { tenantId, userId }, select: { status: true } }),
    );
    if (!member || member.status !== 'active') {
      throw new ForbiddenException({ error: 'not_a_member' });
    }
    return tenantId;
  }

  /** FR-002/FR-003/FR-013. Returns the full key value — the ONLY time it is ever returned. */
  async create(
    userId: string,
    orgSlug: string,
    name: string,
  ): Promise<ApiKeySummary & { key: string }> {
    const tenantId = await this.resolveActiveMembership(userId, orgSlug);

    const activeCount = await withTenant(this.prisma, tenantId, (tx) =>
      tx.apiKey.count({ where: { tenantId, userId, revokedAt: null } }),
    );
    if (activeCount >= MAX_ACTIVE_KEYS_PER_ORG) {
      throw new ConflictException({
        error: 'api_key_limit_reached',
        message: `You already have ${MAX_ACTIVE_KEYS_PER_ORG} active API keys for this organization. Revoke one before creating another.`,
      });
    }

    const raw = generateApiKey();
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.apiKey.create({
        data: {
          tenantId,
          userId,
          name,
          keyHash: hashApiKey(raw),
          lastFour: lastFourOf(raw),
        },
      }),
    );

    await this.audit
      .record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action: 'api_key.created',
        targetType: 'api_key',
        targetId: row.id,
        outcome: 'allowed',
        metadata: { name },
      })
      .catch(() => undefined);

    return { ...this.toSummary(row), key: raw };
  }

  /** FR-004. Never returns anything from which the full key could be reconstructed. */
  async list(userId: string, orgSlug: string): Promise<ApiKeySummary[]> {
    const tenantId = await this.resolveActiveMembership(userId, orgSlug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.apiKey.findMany({
        where: { tenantId, userId },
        orderBy: { createdAt: 'desc' },
      }),
    );
    return rows.map((row) => this.toSummary(row));
  }

  /**
   * FR-006. Idempotent: revoking an already-revoked key still succeeds — the
   * conditional `revokedAt IS NULL` guard makes a concurrent double-revoke a
   * no-op rather than a race (data-model.md state transition).
   */
  async revoke(userId: string, orgSlug: string, id: string): Promise<void> {
    const tenantId = await this.resolveActiveMembership(userId, orgSlug);
    const existing = await withTenant(this.prisma, tenantId, (tx) =>
      tx.apiKey.findFirst({ where: { id, tenantId, userId }, select: { id: true } }),
    );
    // Uniform 404 whether the key never existed or belongs to someone else —
    // no cross-user existence oracle (FR-006 acceptance).
    if (!existing) throw new NotFoundException();

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.apiKey.updateMany({
        where: { id, tenantId, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );

    await this.audit
      .record({
        tenantId,
        actorType: 'human',
        actorId: userId,
        action: 'api_key.revoked',
        targetType: 'api_key',
        targetId: id,
        outcome: 'allowed',
        metadata: {},
      })
      .catch(() => undefined);
  }

  private toSummary(row: {
    id: string;
    name: string;
    lastFour: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
  }): ApiKeySummary {
    return {
      id: row.id,
      name: row.name,
      lastFour: row.lastFour,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    };
  }
}
