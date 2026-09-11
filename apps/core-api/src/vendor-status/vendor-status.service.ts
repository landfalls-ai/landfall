// vendor-status.service.ts — specs/20260825-vendor-status-watch, contracts/http-api.md.
//
// Subscription CRUD (FR-002/FR-010), the "notified matches" inbox (FR-012), and the "Declare
// incident" action — the ONE HUMAN-DRIVEN caller of `TriggersService.ingestVendorStatus` (T033),
// using the SAME `vendor-status-trigger-builder` the poll job's `auto-incident` path uses, so a
// human's declare and the poller's auto-open cannot disagree about the externalRef/deliveryId
// shape (M2/M3).
import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '@landfall/observability';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  VENDOR_STATUS_PROVIDERS,
  VENDOR_STATUS_PROVIDER_CONFIG,
  isVendorStatusProvider,
  type VendorStatusProvider,
} from '@landfall/contracts';
import { CONFIG_STORE } from '../integrations/config-store.token';
import type { ConfigStore } from '@landfall/integrations';
import { TriggersService } from '../triggers/triggers.service';
import type { TriggerOrg } from '../triggers/ingest-token.guard';
import type { TriggerResult } from '@landfall/contracts';
import { VendorStatusEntitlementService } from './vendor-status-entitlement.service';
import { buildNormalizedTrigger } from './vendor-status-trigger-builder';

export interface VendorStatusProviderView {
  provider: VendorStatusProvider;
  displayName: string;
  entitled: boolean;
  subscription: null | { responseLevel: string; severityThreshold: string | null; enabled: boolean };
  health: { lastSuccessAt: string | null; blindSince: string | null; consecutiveFailures: number };
}

export interface UpsertSubscriptionInput {
  responseLevel: 'notify' | 'auto-incident';
  severityThreshold?: string;
  enabled?: boolean;
}

async function requireTenantId(prisma: PrismaService, slug: string): Promise<string> {
  const id = await resolveTenantIdBySlug(prisma, slug);
  if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
  return id;
}

@Injectable()
export class VendorStatusService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG_STORE) private readonly configStore: ConfigStore,
    private readonly triggers: TriggersService,
    private readonly audit: AuditService,
    private readonly entitlement: VendorStatusEntitlementService,
  ) {}

  /** US5 scenario 1: reachable WITHOUT the entitlement — `entitled` lets the UI show "upgrade to
   * enable" rather than hiding the capability. */
  async listProviders(slug: string): Promise<VendorStatusProviderView[]> {
    const tenantId = await requireTenantId(this.prisma, slug);
    const [entitled, subscriptions, health] = await Promise.all([
      this.entitlement.isEntitled(tenantId),
      withTenant(this.prisma, tenantId, (tx) => tx.vendorWatchSubscription.findMany({ where: { tenantId } })),
      this.prisma.vendorProviderHealth.findMany(),
    ]);
    return VENDOR_STATUS_PROVIDERS.map((provider) => {
      const sub = subscriptions.find((s) => s.provider === provider);
      const h = health.find((row) => row.provider === provider);
      return {
        provider,
        displayName: VENDOR_STATUS_PROVIDER_CONFIG[provider].displayName,
        entitled,
        subscription: sub ? { responseLevel: sub.responseLevel, severityThreshold: sub.severityThreshold, enabled: sub.enabled } : null,
        health: {
          lastSuccessAt: h?.lastSuccessAt ? h.lastSuccessAt.toISOString() : null,
          blindSince: h?.blindSince ? h.blindSince.toISOString() : null,
          consecutiveFailures: h?.consecutiveFailures ?? 0,
        },
      };
    });
  }

  /** PUT /providers/:provider — admin + entitlement gated (contracts/http-api.md). Provisions the
   * `integration_configs` connection on the tenant's FIRST subscription row (S2/data-model.md §3),
   * `configured: true` so the source appears in `get_signal_catalog` immediately. */
  async upsertSubscription(slug: string, provider: string, input: UpsertSubscriptionInput, actorUserId: string): Promise<void> {
    if (!isVendorStatusProvider(provider)) throw new BadRequestException(`unknown vendor-status provider "${provider}"`);
    const tenantId = await requireTenantId(this.prisma, slug);
    await this.assertEntitled(tenantId, provider);

    const before = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorWatchSubscription.findUnique({ where: { tenantId_provider: { tenantId, provider } } }),
    );
    const isFirstForTenant = (await withTenant(this.prisma, tenantId, (tx) => tx.vendorWatchSubscription.count({ where: { tenantId } }))) === 0;

    const now = new Date();
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorWatchSubscription.upsert({
        where: { tenantId_provider: { tenantId, provider } },
        create: {
          tenantId,
          provider,
          responseLevel: input.responseLevel,
          severityThreshold: input.severityThreshold ?? null,
          enabled: input.enabled ?? true,
          changedBy: actorUserId,
          changedAt: now,
        },
        update: {
          responseLevel: input.responseLevel,
          severityThreshold: input.severityThreshold ?? null,
          enabled: input.enabled ?? true,
          changedBy: actorUserId,
          changedAt: now,
        },
      }),
    );

    if (isFirstForTenant) {
      // research.md R3/data-model.md §3: makes the `vendor-status` source plugin resolvable
      // for this tenant (get_signal_catalog) — `configured: true` is the field the whole
      // catalog path keys on (S2).
      await this.configStore.save(tenantId, {
        integrationId: 'vendor-status',
        connectionId: 'default',
        configured: true,
        nonSecrets: {},
        secrets: {},
        secretKeys: [],
        configuredAt: now.toISOString(),
      });
    }

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: before ? 'vendor_status.watch.updated' : 'vendor_status.watch.subscribed',
      targetType: 'vendor_watch_subscription',
      targetId: provider,
      outcome: 'allowed',
      metadata: {
        provider,
        responseLevel: input.responseLevel,
        severityThreshold: input.severityThreshold ?? null,
        before,
        after: { ...input },
      } as Prisma.InputJsonValue,
    });
  }

  /** DELETE /providers/:provider — sets `enabled: false` (audit trail parity with
   * `source_installs`); never retracts the `integration_configs` connection. */
  async unsubscribe(slug: string, provider: string, actorUserId: string): Promise<void> {
    if (!isVendorStatusProvider(provider)) throw new BadRequestException(`unknown vendor-status provider "${provider}"`);
    const tenantId = await requireTenantId(this.prisma, slug);
    await this.assertEntitled(tenantId, provider);
    const now = new Date();
    const updated = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorWatchSubscription.updateMany({ where: { tenantId, provider }, data: { enabled: false, changedBy: actorUserId, changedAt: now } }),
    );
    if (updated.count === 0) return; // no row existed — nothing to unsubscribe from
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'vendor_status.watch.unsubscribed',
      targetType: 'vendor_watch_subscription',
      targetId: provider,
      outcome: 'allowed',
      metadata: { provider },
    });
  }

  /** GET /matches?outcome=notified — member + entitlement gated. */
  async listMatches(slug: string, outcome = 'notified') {
    const tenantId = await requireTenantId(this.prisma, slug);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorStatusMatch.findMany({
        where: { tenantId, outcome },
        include: { advisory: true, architectureElement: true },
        orderBy: { createdAt: 'desc' },
      }),
    );
    return rows.map((row) => ({
      id: row.id,
      provider: row.advisory.provider,
      advisoryTitle: row.advisory.title,
      advisoryUrl: row.advisory.url,
      impact: row.advisory.impact,
      matchedElementTitle: row.architectureElement.title,
      elementConfidence: row.elementConfidence,
      matchReasoning: row.matchReasoning,
      outcome: row.outcome,
      incidentId: row.incidentId,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** POST /matches/:id/declare — the FR-012 "single action to declare the incident." */
  async declare(slug: string, matchId: string, actorUserId: string): Promise<TriggerResult> {
    const tenantId = await requireTenantId(this.prisma, slug);
    await this.assertEntitled(tenantId, undefined);
    const org = await withTenant(this.prisma, tenantId, (tx) => tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }));
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);

    const match = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorStatusMatch.findUnique({ where: { id: matchId }, include: { advisory: true, architectureElement: true } }),
    );
    if (!match || match.tenantId !== tenantId) throw new NotFoundException(`match not found: ${matchId}`);
    if (match.outcome !== 'notified') {
      throw new ConflictException(`match ${matchId} is not in a declarable state (outcome: ${match.outcome})`);
    }

    const triggerOrg: TriggerOrg = { id: tenantId, slug: org.slug };
    const normalized = buildNormalizedTrigger(match.advisory, match.architectureElementId, match.architectureElement.title, 'trigger');
    // M1 (senior design review, specs/20260910-222116-maintenance-suppression-windows): this is a
    // genuinely HUMAN action (session-authenticated, audited actorType: 'human' below) — pass
    // `humanInitiated: true` so it is NEVER suppressed by a maintenance window, regardless of
    // `ingestPath` (which this call shares with the automated poller's own call).
    const result = await this.triggers.ingestVendorStatus(normalized, triggerOrg, true);

    await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorStatusMatch.update({
        where: { id: matchId },
        data: {
          outcome: result.outcome === 'opened' ? 'incident-opened' : 'incident-attached',
          incidentId: result.incidentId || null,
          notifiedDeclaredByUserId: actorUserId,
        },
      }),
    );

    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actorUserId,
      action: 'vendor_status.match.declared',
      targetType: 'vendor_status_match',
      targetId: matchId,
      outcome: 'allowed',
      metadata: { incidentId: result.incidentId },
    });
    return result;
  }

  /** 402 Payment Required — the same refusal shape `EntitlementsGuard` uses
   * (`billing/entitlements.guard.ts`), without reusing its route-`:slug`-bound `EntitlementKey`
   * union (research.md R5). */
  private async assertEntitled(tenantId: string, provider: string | undefined): Promise<void> {
    if (await this.entitlement.isEntitled(tenantId)) return;
    throw new HttpException(
      { error: 'plan_upgrade_required', feature: 'vendor-status-watch', ...(provider ? { provider } : {}) },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}
