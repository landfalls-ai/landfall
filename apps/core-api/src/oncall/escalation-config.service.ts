// escalation-config.service.ts — per-org escalation-timer configuration
// (feature 056, epic #191 "P0-2"): timeout minutes + ordered fallback
// responder list. Read/write `Organization.escalationTimeoutMinutes` /
// `escalationFallbackResponders` — tenant CONFIGURATION, not incident-timeline
// truth, same precedent as `workflowConfig`/`onCallHandoffWarningMinutes`
// (data-model.md, research.md R2).
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService, orgByTenantId, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import type { EscalationConfig, FallbackResponder } from '@landfall/oncall';
import { nativePolicyFingerprint } from '../native-oncall/native-oncall-data';

/** Documented default when an org has never configured a timeout (FR-001). */
export const DEFAULT_ESCALATION_TIMEOUT_MINUTES = 5;

@Injectable()
export class EscalationConfigService {
  constructor(private readonly prisma: PrismaService) {}

  /** Never 404s — an org with no saved config gets the documented defaults, so
   * the sweep and the settings surface always have something to read (FR-001). */
  async get(slug: string): Promise<EscalationConfig> {
    const tenantId = await this.requireTenantId(slug);
    return this.getByTenantId(tenantId);
  }

  /** Same read, keyed by tenant id — the sweep holds tenant ids, not slugs
   * (research.md R11). */
  async getByTenantId(tenantId: string): Promise<EscalationConfig> {
    const org = await orgByTenantId(this.prisma, tenantId, {
      escalationTimeoutMinutes: true,
      escalationFallbackResponders: true,
    });
    // specs/20261017-130858-native-oncall (review #5): when the org's on-call
    // source is Landfall, the default native policy decides who is paged
    // automatically, so its fingerprint joins the standing approval's version.
    // Absent for every other org, whose version is therefore unchanged.
    const fingerprint = await nativePolicyFingerprint(this.prisma, tenantId);
    return {
      timeoutMinutes: org?.escalationTimeoutMinutes ?? DEFAULT_ESCALATION_TIMEOUT_MINUTES,
      fallbackResponders: (org?.escalationFallbackResponders as FallbackResponder[] | null) ?? [],
      ...(fingerprint ? { nativePolicyFingerprint: fingerprint } : {}),
    };
  }

  /** Full-replace save. Validates before persisting (FR-001/data-model.md's
   * validation rules) — a config an admin can never actually escalate against
   * is worse than a rejected write. */
  async set(slug: string, config: EscalationConfig): Promise<EscalationConfig> {
    const tenantId = await this.requireTenantId(slug);
    this.validate(config);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.update({
        where: { id: tenantId },
        data: {
          escalationTimeoutMinutes: config.timeoutMinutes,
          escalationFallbackResponders: config.fallbackResponders as never,
        },
      }),
    );
    return config;
  }

  private validate(config: EscalationConfig): void {
    if (!Number.isInteger(config.timeoutMinutes) || config.timeoutMinutes <= 0) {
      throw new BadRequestException('timeoutMinutes must be a positive integer');
    }
    for (const r of config.fallbackResponders ?? []) {
      if (!r.responderId || !r.responderId.trim()) {
        throw new BadRequestException('every fallbackResponders entry requires a non-empty responderId');
      }
      if (!r.displayName || !r.displayName.trim()) {
        throw new BadRequestException('every fallbackResponders entry requires a non-empty displayName');
      }
    }
  }

  private async requireTenantId(slug: string): Promise<string> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`unknown organization "${slug}"`);
    return tenantId;
  }
}
