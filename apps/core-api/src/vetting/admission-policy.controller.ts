// admission-policy.controller.ts — tenant-level administration of the admission
// gate (feature 034, US4 / T031).
//
// Layer 2 of three (research.md D7): shipped product defaults → THIS tenant
// override → per-engagement tightening. Admin-gated by the same OpenFGA
// `RequirePermission('admin')` the SSO config and guest-join setting already use,
// and audited by the global AuditInterceptor.
//
// A submission that would cross PRODUCT_FLOOR is REJECTED with 422 and a named
// reason per violated rule — and the rejection is audited (SC-011). That is the
// human-facing half of the floor. The machine-facing half is that
// `clampToFloor()` runs again inside `decideAdmission()`, so even if a
// floor-violating value reached this column by some other route it still could
// not permit agent-only admission or disable the staging boundary (FR-029).
import { BadRequestException, Body, Controller, Get, Param, Patch, Req, UnprocessableEntityException, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { CLAIM_CLASSES, floorViolations, KIND_POLICIES, PRODUCT_FLOOR, type AdmissionPolicy, type EngagementKind, type GateMode } from '@landfall/vetting';
import { AppConfigService } from '@landfall/config';
import { AuditService } from '@landfall/observability';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { resolveGateMode } from './admission-gate.service';
import type { StoredAdmissionPolicy } from './admission.service';

const KINDS: EngagementKind[] = ['incident', 'feature', 'security', 'network-op', 'change'];

const MODES: GateMode[] = ['off', 'shadow', 'on'];

interface PatchBody {
  enabled?: boolean;
  /** The three-state gate (#253). Supersedes `enabled` when both are sent. */
  mode?: GateMode;
  kinds?: Partial<Record<EngagementKind, Partial<AdmissionPolicy>>>;
}

@Controller('o/:slug/admission-policy')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class AdmissionPolicyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
  ) {}

  /** The tenant's current settings, the shipped defaults, and the hard floor —
   * so the UI can render the floor as a LIMIT rather than offering a value the
   * server is going to reject (FR-029). */
  @Get()
  async get(@Param('slug') slug: string) {
    // slug -> id pre-tenant, then the policy INSIDE the tenant: `admissionPolicy`
    // is ordinary tenant row data, so a bare read is RLS default-denied under
    // `landfall_app` and rendered as "Organization not found" on Settings.
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`Organization not found: ${slug}`);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select: { admissionPolicy: true } }),
    );
    if (!org) throw new BadRequestException(`Organization not found: ${slug}`);
    const stored = (org.admissionPolicy ?? null) as StoredAdmissionPolicy | null;
    return {
      // `enabled` is kept, and keeps meaning ENFORCING, so a client written
      // before shadow mode existed reads shadow as "not enforcing" — which is
      // exactly what shadow is — rather than as a value it cannot interpret.
      enabled: resolveGateMode(stored) === 'on',
      mode: resolveGateMode(stored),
      enabledAt: stored?.enabledAt,
      kinds: stored?.kinds ?? {},
      defaults: KIND_POLICIES,
      floor: PRODUCT_FLOOR,
      /** The PRODUCT-level kill switch. When false the gate is off for every
       * tenant regardless of the flag above — the effective gate is the AND. */
      productEnabled: this.config.admissionGateEnabled,
    };
  }

  /** Enable/disable the gate for this tenant and tune the per-kind bars. */
  @Patch()
  async patch(@Param('slug') slug: string, @Body() body: PatchBody, @Req() req?: { user?: { sub?: string } }) {
    if (body.mode !== undefined && !MODES.includes(body.mode)) {
      throw new BadRequestException(`unknown gate mode: ${String(body.mode)} (expected one of ${MODES.join(', ')})`);
    }
    const violations: string[] = [];
    for (const [kind, policy] of Object.entries(body.kinds ?? {})) {
      if (!KINDS.includes(kind as EngagementKind)) {
        violations.push(`unknown engagement kind: ${kind}`);
        continue;
      }
      for (const v of floorViolations(policy as Partial<AdmissionPolicy>)) violations.push(`${kind} → ${v}`);
      for (const cls of Object.keys((policy as Partial<AdmissionPolicy>).bars ?? {})) {
        if (!CLAIM_CLASSES.includes(cls as never)) violations.push(`${kind} → unknown claim class: ${cls}`);
      }
    }
    if (violations.length) {
      // 422, not 400: the payload is well-formed, it is the POLICY that is
      // unacceptable. The AuditInterceptor records the attempt either way, so a
      // rejected weakening is visible in the audit trail (SC-011).
      throw new UnprocessableEntityException({
        message: 'the submitted admission policy would cross the non-overridable product floor',
        violations,
      });
    }

    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new BadRequestException(`Organization not found: ${slug}`);
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({
        where: { id: tenantId },
        select: { id: true, admissionPolicy: true },
      }),
    );
    if (!org) throw new BadRequestException(`Organization not found: ${slug}`);
    const current = (org.admissionPolicy ?? {}) as StoredAdmissionPolicy;

    // `mode` wins when sent; otherwise the legacy boolean still works unchanged,
    // and otherwise the stored value is preserved. An admin who sends neither is
    // editing the bars, not the gate.
    const mode: GateMode = body.mode ?? (body.enabled === undefined ? resolveGateMode(current) : body.enabled ? 'on' : 'off');
    const next: StoredAdmissionPolicy = {
      // Written for the benefit of anything still reading the boolean — it must
      // never read `true` in shadow, because shadow excludes nothing.
      enabled: mode === 'on',
      mode,
      // The moment the gate was switched ON is what grandfathers pre-existing
      // claims (FR-038), so enabling it mid-engagement removes nothing. It is
      // stamped once and preserved across later edits.
      //
      // SHADOW STAMPS IT TOO, and that is the point: the stamp is what makes
      // shadow's measurement honest. Grandfathering means the gate would only
      // ever have held claims staged AFTER it was switched on, so a shadow run
      // that ignored the stamp would report a first-day cliff of "would-be
      // exclusions" that enabling the gate for real would never have caused.
      ...(mode === 'off' ? {} : { enabledAt: current.enabledAt ?? new Date().toISOString() }),
      kinds: body.kinds ?? current.kinds ?? {},
    };

    await withTenant(this.prisma, org.id, (tx) => tx.organization.update({ where: { id: org.id }, data: { admissionPolicy: next as never } }));

    // Main-Context Governance FR-027: a change of the gate MODE is a governance
    // decision, recorded under a semantic action name in addition to the
    // interceptor's verb-plus-URL row (the `mcp.tool.call` precedent), so the
    // audit view can answer "who turned the gate off, from what" without
    // decoding a PATCH URL. Best-effort, like every semantic audit write.
    const previousMode = resolveGateMode(current);
    if (previousMode !== mode) {
      try {
        await this.audit.record({
          tenantId: org.id,
          actorType: 'human',
          actorId: req?.user?.sub ?? 'unknown',
          action: 'governance.settings.changed',
          targetType: 'organization',
          targetId: slug,
          outcome: 'allowed',
          metadata: { setting: 'admissionMode', before: previousMode, after: mode },
        });
      } catch {
        // An audit failure never blocks the settings change; the interceptor row exists regardless.
      }
    }
    return { ...next, defaults: KIND_POLICIES, floor: PRODUCT_FLOOR, productEnabled: this.config.admissionGateEnabled };
  }
}
