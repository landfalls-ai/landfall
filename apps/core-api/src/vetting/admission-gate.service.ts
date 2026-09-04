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
  type GateMode,
} from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { resolveAdminAdmitEnabled } from '@landfall/contracts';

/** The tenant's stored settings shape (one nullable JSON column, FR-028). */
export interface StoredAdmissionPolicy {
  enabled?: boolean;
  /** The three-state gate (#253). Absent on every row written before shadow mode
   * existed, which is why `enabled` is still read as the fallback below. */
  mode?: GateMode;
  /** When an admin switched the gate on — drives grandfathering (FR-038). */
  enabledAt?: string;
  kinds?: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>;
}

export interface EffectiveGate {
  policy: AdmissionPolicy;
  /** ENFORCING. False in `off` AND in `shadow` — see `GateMode`. */
  gateEnabled: boolean;
  mode: GateMode;
  gateEnabledAt?: string;
}

/**
 * The stored settings → the three-state mode (#253).
 *
 * `mode` wins when present and valid; otherwise the legacy boolean is read as
 * `on`/`off`, so every row written before shadow mode existed resolves to
 * exactly what it resolved to before. A missing mode and no boolean, or an
 * unrecognized string with no boolean, resolve to `on` (Main-Context Governance
 * FR-027, 2026-09-03): the conservative direction for a setting that decides
 * whether unvetted content reaches every agent is now "hold it".
 */
export function resolveGateMode(stored: StoredAdmissionPolicy | null | undefined): GateMode {
  const mode = stored?.mode;
  if (mode === 'on' || mode === 'shadow' || mode === 'off') return mode;
  // Legacy boolean rows still mean what they meant.
  if (typeof stored?.enabled === 'boolean') return stored.enabled ? 'on' : 'off';
  // Main-Context Governance FR-027 (operator decision 2026-09-03): a row that
  // was never configured is ENFORCING. Migration 0053 wrote `mode:'on'` onto
  // every existing row and org creation seeds it, so this branch is the safety
  // net for a NULL that arrives by any other route — and it must agree with
  // them, or a fresh row would silently be the one organization with no gate.
  // An unrecognized *string* mode above still falls through here, to `on`, for
  // the same reason: the conservative direction for a setting that decides
  // whether unvetted content reaches every agent is now "hold it".
  return 'on';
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
    const off: EffectiveGate = { policy: base, gateEnabled: false, mode: 'off' };
    // The product-level kill switch stays authoritative over all three modes
    // (SC-014): turning it off must turn the whole feature off, and "off except
    // for the shadow logging" would not be off.
    if (!this.config.admissionGateEnabled) return off;

    const org = await this.prisma.organization
      .findUnique({ where: { slug }, select: { admissionPolicy: true } })
      .catch(() => null);
    const stored = (org?.admissionPolicy ?? null) as StoredAdmissionPolicy | null;
    const mode = resolveGateMode(stored);
    if (mode === 'off') return off;

    // A tenant override may only TIGHTEN the shipped default (FR-030), and the
    // result is floor-clamped regardless (FR-029). Shadow evaluates the SAME
    // bars an enabled gate would — measuring friction against a weaker policy
    // than the one that would ship would make the dogfooding data worthless.
    const policy = clampToFloor(tightenOnly(base, stored?.kinds?.[kind] as Partial<AdmissionPolicy> | undefined));
    const enabledAt = stored?.enabledAt ? { gateEnabledAt: stored.enabledAt } : {};
    // `gateEnabled` is ENFORCEMENT, so shadow reports false — every caller that
    // already branches on it then treats shadow as off with no edit at all.
    return { policy, gateEnabled: mode === 'on', mode, ...enabledAt };
  }

  /**
   * Feature 20260904-095747 (D2): may this organization's admins admit a
   * waiting main-context item directly? Read inside the tenant (RLS default-
   * denies a bare slug read of `organizations` under `landfall_app`); a NULL
   * column is the never-configured default, ON.
   */
  async adminAdmitEnabled(slug: string): Promise<boolean> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) return resolveAdminAdmitEnabled(null);
    // FAIL CLOSED (review of PR #2174): a read failure propagates and the
    // admit is refused with it. It must never collapse into "never
    // configured", which resolves to the PERMISSIVE default.
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select: { adminAdmitEnabled: true } }),
    );
    return resolveAdminAdmitEnabled(org?.adminAdmitEnabled ?? null);
  }
}
