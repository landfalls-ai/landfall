// vendor-status-poll.job.ts — specs/20260825-vendor-status-watch (epic #2029).
//
// ScheduledJob (research.md R6), ownedBy: 'sweeps' — the same role architecture-map's own
// recovery sweep uses. Per 5-minute cycle: (1) fetch all 4 v1 providers, each isolated in its
// own try/catch (FR-021) and updating the GLOBAL `vendor_advisories`/`vendor_provider_health`
// cache (no `withTenant` — these tables carry no tenant data); (2) enumerate watching tenants via
// the M1 SECURITY DEFINER function (`landfall_list_vendor_status_watch_tenant_ids`, tolerant of
// it being absent under `prisma db push`, mirroring `ArchitectureIngestRecoverySweep`); (3) for
// each tenant, re-enter RLS via `withTenant` and run the deterministic matcher against that
// tenant's mapped external dependencies, dispatching each match per its configured response
// level through the SAME `TriggersService.ingestVendorStatus` mechanism (M2) that a human's
// "Declare incident" action (T033) also calls.
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { AuditService } from '@landfall/observability';
import { Prisma, PrismaService, withTenant, type VendorAdvisory } from '@landfall/persistence';
import { VENDOR_STATUS_PROVIDERS, type VendorStatusProvider } from '@landfall/contracts';
import type { TriggerOrg } from '../triggers/ingest-token.guard';
import { TriggersService } from '../triggers/triggers.service';
import { ArchitectureMapService } from '../architecture-map/architecture-map.service';
import { VendorStatusEntitlementService } from './vendor-status-entitlement.service';
import { StatuspageIoAdapter, type FetchedVendorAdvisory } from './statuspage-io-adapter';
import { matchAdvisory } from './vendor-status-matcher';
import { buildNormalizedTrigger, toAdvisoryRow } from './vendor-status-trigger-builder';

export const VENDOR_STATUS_POLL_CRON = '*/5 * * * *'; // 5-minute cadence (SC-005)
/** After this many consecutive failures (~15 min at a 5-minute cadence), the watch is
 * "gone blind" (FR-003/SC-007). */
const BLIND_AFTER_CONSECUTIVE_FAILURES = 3;

/** Vendor impact -> a rank so a subscription's `severityThreshold` can be compared ("at least as
 * severe as"). Higher is more severe — mirrors `resolve.ts`'s `sev1..sev4` mapping inverted. */
const IMPACT_RANK: Record<string, number> = { critical: 4, major: 3, minor: 2, none: 1 };

function meetsThreshold(impact: string, threshold: string | null): boolean {
  if (!threshold) return true; // FR-010: no threshold stated means "any severity" for this subscription
  return (IMPACT_RANK[impact] ?? 0) >= (IMPACT_RANK[threshold] ?? 0);
}

@ScheduledJobProvider()
@Injectable()
export class VendorStatusPollJob implements ScheduledJob {
  readonly name = 'vendor-status-poll';
  readonly cron = VENDOR_STATUS_POLL_CRON;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(VendorStatusPollJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly statuspage: StatuspageIoAdapter,
    private readonly triggers: TriggersService,
    private readonly architectureMap: ArchitectureMapService,
    private readonly entitlement: VendorStatusEntitlementService,
  ) {}

  async run(): Promise<void> {
    for (const provider of VENDOR_STATUS_PROVIDERS) {
      // FR-021: one provider's failure is isolated from the others.
      try {
        await this.pollProvider(provider);
      } catch (error) {
        this.logger.warn(`vendor-status poll: ${provider} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await this.processTenants();
  }

  // ── Global cache (no RLS — vendor_advisories/vendor_provider_health carry no tenant data) ──

  private async pollProvider(provider: VendorStatusProvider): Promise<void> {
    const now = new Date();
    try {
      const advisories = await this.statuspage.fetchIncidents(provider);
      for (const advisory of advisories) {
        await this.upsertAdvisory(advisory, now);
      }
      await this.recordHealthSuccess(provider, now);
    } catch (error) {
      await this.recordHealthFailure(provider, now, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  private async upsertAdvisory(advisory: FetchedVendorAdvisory, fetchedAt: Date): Promise<void> {
    await this.prisma.vendorAdvisory.upsert({
      where: { provider_providerAdvisoryId: { provider: advisory.provider, providerAdvisoryId: advisory.providerAdvisoryId } },
      create: {
        provider: advisory.provider,
        providerAdvisoryId: advisory.providerAdvisoryId,
        title: advisory.title,
        impact: advisory.impact,
        providerStatus: advisory.providerStatus,
        affectedComponents: advisory.affectedComponents as unknown as Prisma.InputJsonValue,
        url: advisory.url,
        publishedAt: new Date(advisory.publishedAt),
        providerUpdatedAt: new Date(advisory.providerUpdatedAt),
        resolvedAt: advisory.resolvedAt ? new Date(advisory.resolvedAt) : null,
        rawPayload: advisory.rawPayload as unknown as Prisma.InputJsonValue,
        fetchedAt,
      },
      update: {
        title: advisory.title,
        impact: advisory.impact,
        providerStatus: advisory.providerStatus,
        affectedComponents: advisory.affectedComponents as unknown as Prisma.InputJsonValue,
        url: advisory.url,
        providerUpdatedAt: new Date(advisory.providerUpdatedAt),
        resolvedAt: advisory.resolvedAt ? new Date(advisory.resolvedAt) : null,
        rawPayload: advisory.rawPayload as unknown as Prisma.InputJsonValue,
        fetchedAt,
      },
    });
  }

  private async recordHealthSuccess(provider: VendorStatusProvider, now: Date): Promise<void> {
    await this.prisma.vendorProviderHealth.upsert({
      where: { provider },
      create: { provider, lastSuccessAt: now, lastAttemptAt: now, consecutiveFailures: 0 },
      update: { lastSuccessAt: now, lastAttemptAt: now, consecutiveFailures: 0, lastError: null, blindSince: null },
    });
  }

  private async recordHealthFailure(provider: VendorStatusProvider, now: Date, message: string): Promise<void> {
    const existing = await this.prisma.vendorProviderHealth.findUnique({ where: { provider } });
    const consecutiveFailures = (existing?.consecutiveFailures ?? 0) + 1;
    const blindSince =
      existing?.blindSince ?? (consecutiveFailures >= BLIND_AFTER_CONSECUTIVE_FAILURES ? now : null);
    await this.prisma.vendorProviderHealth.upsert({
      where: { provider },
      create: { provider, lastAttemptAt: now, consecutiveFailures, lastError: message, blindSince },
      update: { lastAttemptAt: now, consecutiveFailures, lastError: message, blindSince },
    });
    if (consecutiveFailures === BLIND_AFTER_CONSECUTIVE_FAILURES) {
      // FR-003/SC-007: a platform-level operational signal, not a customer-facing incident — a
      // blind watch is Landfall's own fact, never the customer's (research.md R6).
      await this.audit.record({
        tenantId: null,
        actorType: 'system',
        actorId: 'vendor-status-poll',
        action: 'vendor_status.watch.blind',
        targetType: 'vendor_provider',
        targetId: provider,
        outcome: 'denied',
        metadata: { provider, consecutiveFailures, lastError: message },
      });
    }
  }

  // ── Per-tenant match/response (M1: SECURITY DEFINER tenant discovery, then withTenant) ──

  private async processTenants(): Promise<void> {
    let tenantIds: Array<{ tenant_id: string }> = [];
    try {
      tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
        SELECT * FROM landfall_list_vendor_status_watch_tenant_ids()`;
    } catch (error) {
      // M1: the integration-test harness applies schema via `prisma db push`, which never runs
      // migration SQL — mirrors ArchitectureIngestRecoverySweep's own tolerance exactly.
      this.logger.debug(`vendor-status poll: tenant discovery unavailable (${error instanceof Error ? error.message : String(error)})`);
      return;
    }
    for (const { tenant_id: tenantId } of tenantIds) {
      try {
        await this.processTenant(tenantId);
      } catch (error) {
        this.logger.warn(`vendor-status poll: tenant ${tenantId} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** Public for tests (mirrors `ArchitectureIngestRecoverySweep.sweepTenant`'s own rationale). */
  async processTenant(tenantId: string): Promise<void> {
    // Checked before any RLS-scoped work — a lapsed entitlement stops new alerts within one
    // cycle without touching incidents already open (US5 scenario 3, research.md R5).
    if (!(await this.entitlement.isEntitled(tenantId))) return;

    const { org, subscriptions } = await withTenant(this.prisma, tenantId, async (tx) => ({
      org: await tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
      subscriptions: await tx.vendorWatchSubscription.findMany({ where: { tenantId, enabled: true } }),
    }));
    if (!org || subscriptions.length === 0) return;

    // FR-004/SC-006: an org with no map content receives no alerts, under any advisory volume —
    // skip the per-provider work entirely rather than matching against an empty candidate set.
    const dependencies = await this.architectureMap.listExternalDependencies(tenantId);
    if (dependencies.length === 0) return;

    const triggerOrg: TriggerOrg = { id: tenantId, slug: org.slug };

    for (const subscription of subscriptions) {
      const provider = subscription.provider as VendorStatusProvider;
      const openAdvisories = await this.prisma.vendorAdvisory.findMany({ where: { provider, resolvedAt: null } });
      for (const advisory of openAdvisories) {
        await this.processOpenAdvisory(tenantId, triggerOrg, subscription, advisory, dependencies);
      }
      await this.processRecoveries(tenantId, triggerOrg, provider);
    }
  }

  private async processOpenAdvisory(
    tenantId: string,
    triggerOrg: TriggerOrg,
    subscription: { id: string; provider: string; responseLevel: string; severityThreshold: string | null },
    advisory: VendorAdvisory,
    dependencies: Awaited<ReturnType<ArchitectureMapService['listExternalDependencies']>>,
  ): Promise<void> {
    const advisoryRow = toAdvisoryRow(advisory);
    const matches = matchAdvisory(advisoryRow, dependencies);
    for (const match of matches) {
      const existing = await withTenant(this.prisma, tenantId, (tx) =>
        tx.vendorStatusMatch.findUnique({
          where: { tenantId_advisoryId_architectureElementId: { tenantId, advisoryId: advisory.id, architectureElementId: match.element.id } },
        }),
      );
      const autoIncident = subscription.responseLevel === 'auto-incident' && meetsThreshold(advisory.impact, subscription.severityThreshold);

      if (!autoIncident) {
        // FR-011/US3 scenario 2/3: notify-only (the default, and what a below-threshold
        // auto-incident subscription falls back to) never opens anything by itself.
        await this.upsertMatch(tenantId, advisory.id, match.element.id, {
          elementConfidence: match.element.confidence,
          matchReasoning: match.matchReasoning,
          responseLevel: subscription.responseLevel,
          outcome: existing?.outcome === 'incident-opened' || existing?.outcome === 'incident-attached' ? existing.outcome : 'notified',
          incidentId: existing?.incidentId ?? null,
        });
        continue;
      }

      const normalized = buildNormalizedTrigger(advisory, match.element.id, match.element.title, 'trigger');
      // M1 (senior design review): the automated poller — pass `humanInitiated: false` so a
      // scope-matching active maintenance window suppresses this exactly like any other automated
      // source. A suppressed result falls through to the `notified` branch below, unchanged.
      const result = await this.triggers.ingestVendorStatus(normalized, triggerOrg, false);
      const outcome = result.outcome === 'opened' ? 'incident-opened' : result.outcome === 'attached' ? 'incident-attached' : (existing?.outcome ?? 'notified');
      await this.upsertMatch(tenantId, advisory.id, match.element.id, {
        elementConfidence: match.element.confidence,
        matchReasoning: match.matchReasoning,
        responseLevel: subscription.responseLevel,
        outcome,
        incidentId: result.incidentId || existing?.incidentId || null,
      });
    }
  }

  /** FR-015: a vendor's own resolution is reflected (`trigger.recovered`) but never
   * auto-resolves the incident — recovery of the org's own systems is a human decision. */
  private async processRecoveries(tenantId: string, triggerOrg: TriggerOrg, provider: VendorStatusProvider): Promise<void> {
    const openIncidentMatches = await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorStatusMatch.findMany({
        where: { tenantId, outcome: { in: ['incident-opened', 'incident-attached'] } },
        include: { advisory: true, architectureElement: true },
      }),
    );
    for (const match of openIncidentMatches) {
      if (match.advisory.provider !== provider || !match.advisory.resolvedAt) continue;
      const normalized = buildNormalizedTrigger(match.advisory, match.architectureElementId, match.architectureElement.title, 'recovery');
      // decideForExternalRef's own replay check makes a second cycle's identical call a true
      // no-op (M2/M3) — safe to call every cycle while the advisory stays resolved.
      // M1 (senior design review, maintenance windows): the automated poller — `humanInitiated:
      // false`. A recovery never opens a NEW incident (it only appends a follow-up to an
      // already-open one via `ingestIdentityBearing`'s attach branch), so `suppressible` is never
      // actually consulted on this path — passed for consistency with the call above, not because
      // it changes behavior here.
      await this.triggers.ingestVendorStatus(normalized, triggerOrg, false);
    }
  }

  private async upsertMatch(
    tenantId: string,
    advisoryId: string,
    architectureElementId: string,
    fields: { elementConfidence: string; matchReasoning: string; responseLevel: string; outcome: string; incidentId: string | null },
  ): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.vendorStatusMatch.upsert({
        where: { tenantId_advisoryId_architectureElementId: { tenantId, advisoryId, architectureElementId } },
        create: { tenantId, advisoryId, architectureElementId, ...fields },
        update: fields,
      }),
    );
  }
}
