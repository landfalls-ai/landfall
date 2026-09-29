// escalation-approval.service.ts — the standing escalation-policy approval
// (feature 056/story #211, epic #191 "P0-2"). Implements the "explicitly-
// governed exception" Constitution Principle V's own parenthetical anticipates
// ("tiered auto-execute for well-worn, low-risk runbooks") — see
// specs/056-escalation-timer/plan.md's Constitution Check.
//
// APPEND-ONLY (Principle IV): one row per grant, one row per revoke, never an
// UPDATE. Current status is a pure fold over the latest row for a tenant vs.
// the org's CURRENTLY stored escalation config's content hash
// (escalationPolicyVersionOf, libs/oncall/src/escalation-approval.ts) — so an
// edit to the config auto-invalidates a standing approval with no separate
// invalidation step to forget (FR-002/FR-016).
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { escalationPolicyVersionOf, type StandingApprovalStatus } from '@landfall/oncall';
import { EscalationConfigService } from './escalation-config.service';

export interface EscalationApprovalHistoryEntry {
  action: 'granted' | 'revoked';
  policyVersion: string;
  actorName: string;
  at: string;
}

@Injectable()
export class EscalationApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EscalationConfigService,
  ) {}

  /** Current validity + history, keyed by slug (admin/member-facing reads). */
  async getStatus(slug: string): Promise<StandingApprovalStatus & { history: EscalationApprovalHistoryEntry[] }> {
    const tenantId = await this.requireTenantId(slug);
    return this.getStatusByTenantId(tenantId);
  }

  /** Same read, keyed by tenant id — the sweep holds tenant ids, not slugs. */
  async getStatusByTenantId(tenantId: string): Promise<StandingApprovalStatus & { history: EscalationApprovalHistoryEntry[] }> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationApproval.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } }),
    );
    const history: EscalationApprovalHistoryEntry[] = rows.map((r) => ({
      action: r.action as 'granted' | 'revoked',
      policyVersion: r.policyVersion,
      actorName: r.actorName,
      at: r.createdAt.toISOString(),
    }));

    const latest = rows[rows.length - 1];
    const status = await this.foldStatus(tenantId, latest);
    return { ...status, history };
  }

  /** Grant a standing approval for the org's CURRENT escalation config, as read
   * server-side at request time (never a client-supplied version — prevents a
   * stale-body TOCTOU, contracts/escalation-timer.md). */
  async grant(slug: string, actorUserId: string): Promise<StandingApprovalStatus> {
    const tenantId = await this.requireTenantId(slug);
    const actorName = await this.resolveActorName(actorUserId);
    const config = await this.config.getByTenantId(tenantId);
    const version = escalationPolicyVersionOf(config);
    const createdAt = new Date();
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationApproval.create({
        data: { tenantId, action: 'granted', policyVersion: version, actorUserId, actorName, createdAt },
      }),
    );
    // Bug found by escalation-approval.spec.ts: the fold-through object here
    // originally omitted actorUserId/actorName/createdAt, so a freshly-granted
    // approval's OWN return value reported an empty approvedByUserId/
    // approvedByName rather than what was just written. Pass everything that
    // was actually inserted, not a partial echo of it.
    return this.foldStatus(tenantId, { action: 'granted', policyVersion: version, actorUserId, actorName, createdAt });
  }

  /** Revoke the standing approval. Idempotent: a no-op when already
   * revoked/absent, not an error (matches oncall-egress's toggle-idempotency
   * posture) — but a genuinely-valid or version-mismatched approval always
   * gets an explicit 'revoked' row, so the history stays a complete record. */
  async revoke(slug: string, actorUserId: string): Promise<StandingApprovalStatus> {
    const tenantId = await this.requireTenantId(slug);
    const latest = await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationApproval.findFirst({ where: { tenantId }, orderBy: { createdAt: 'desc' } }),
    );
    if (!latest || latest.action === 'revoked') {
      // Already effectively revoked/never granted — idempotent no-op.
      return this.foldStatus(tenantId, latest ?? undefined);
    }
    const actorName = await this.resolveActorName(actorUserId);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.onCallEscalationApproval.create({
        data: { tenantId, action: 'revoked', policyVersion: latest.policyVersion, actorUserId, actorName },
      }),
    );
    return { valid: false, reason: 'approval-revoked' };
  }

  /** The pure validity fold: latest row must be a 'granted' action AND its
   * version must match the org's CURRENTLY stored config (FR-002/FR-016). */
  private async foldStatus(
    tenantId: string,
    latest: { action: string; policyVersion: string; actorUserId?: string; actorName?: string; createdAt?: Date } | undefined,
  ): Promise<StandingApprovalStatus> {
    if (!latest) return { valid: false, reason: 'no-approval' };
    if (latest.action !== 'granted') return { valid: false, reason: 'approval-revoked' };
    const currentConfig = await this.config.getByTenantId(tenantId);
    const currentVersion = escalationPolicyVersionOf(currentConfig);
    if (latest.policyVersion !== currentVersion) {
      return { valid: false, reason: 'approval-version-mismatch' };
    }
    return {
      valid: true,
      version: latest.policyVersion,
      approvedByUserId: latest.actorUserId ?? '',
      approvedByName: latest.actorName ?? '',
      approvedAt: latest.createdAt ? latest.createdAt.toISOString() : new Date().toISOString(),
    };
  }

  /** Resolved server-side against `User.displayName ?? User.email` — never a
   * raw email fallback silently assumed correct, and never trusted from the
   * client. Mirrors IncidentsService.appendEvent's existing resolution
   * (research.md R10). Falls back to the raw userId only if the user record
   * itself cannot be found (should not happen for an authenticated session,
   * but never throws attribution away silently). */
  private async resolveActorName(actorUserId: string): Promise<string> {
    const user = await this.prisma.user
      .findUnique({ where: { id: actorUserId }, select: { displayName: true, email: true } })
      .catch(() => null);
    return user?.displayName?.trim() || user?.email?.split('@')[0] || actorUserId;
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }
}
