// admission-gate.service.ts — resolving the EFFECTIVE admission gate for a
// tenant, and nothing else.
//
// This was a method on AdmissionService, and its callers were the two agent
// context-assembly boundaries plus the MCP reader. Adding a third caller — the
// timeline endpoint's edge-scoped filter (#246) — forced the split: that caller
// lives in IncidentsModule, which VettingModule and SignalsModule both import,
// so importing VettingModule back would have made an unresolvable module cycle.
//
// Split by DEPENDENCY, not by concern. What is left here needs only the two
// GLOBAL modules (config + Prisma), so any module can provide it directly
// without importing VettingModule — the same reasoning that already puts
// MailerService in IncidentsModule's own providers. It is stateless, so a
// second instance shares everything that matters. AdmissionService keeps its
// `effectiveGate` method and delegates, so there is still exactly one place the
// gate is computed.
import { Injectable } from '@nestjs/common';
import {
  clampToFloor,
  policyForKind,
  tightenOnly,
  type AdmissionPolicy,
  type EngagementKind,
} from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';

/** The tenant's stored settings shape (one nullable JSON column, FR-028). */
export interface StoredAdmissionPolicy {
  enabled?: boolean;
  /** When an admin switched the gate on — drives grandfathering (FR-038). */
  enabledAt?: string;
  kinds?: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>;
}

export interface EffectiveGate {
  policy: AdmissionPolicy;
  gateEnabled: boolean;
  gateEnabledAt?: string;
}

@Injectable()
export class AdmissionGateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /**
   * The EFFECTIVE gate for a tenant: the product-level kill switch AND the
   * tenant's own flag. Either being false makes the whole feature a
   * pass-through (SC-014). The resulting policy is floor-clamped here AND again
   * inside `decideAdmission` — a stored value can never weaken the gate.
   */
  async effectiveGate(slug: string, kind: EngagementKind = 'incident'): Promise<EffectiveGate> {
    const base = policyForKind(kind);
    if (!this.config.admissionGateEnabled) return { policy: base, gateEnabled: false };

    const org = await this.prisma.organization
      .findUnique({ where: { slug }, select: { admissionPolicy: true } })
      .catch(() => null);
    const stored = (org?.admissionPolicy ?? null) as StoredAdmissionPolicy | null;
    if (!stored?.enabled) return { policy: base, gateEnabled: false };

    // A tenant override may only TIGHTEN the shipped default (FR-030), and the
    // result is floor-clamped regardless (FR-029).
    const policy = clampToFloor(tightenOnly(base, stored.kinds?.[kind] as Partial<AdmissionPolicy> | undefined));
    return { policy, gateEnabled: true, ...(stored.enabledAt ? { gateEnabledAt: stored.enabledAt } : {}) };
  }
}
