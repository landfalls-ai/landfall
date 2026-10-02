// demo-seed.service.ts — feature 036 US1: seeds the ONE first-run guided demo
// incident (022's cloudfront-5xx root-cause chain, tagged synthetic at the
// event level per FR-002) on org creation, and plants the matching CTF flags
// into the hosted LocalStack. Best-effort and idempotent (FR-001): a seed
// failure — or a retried/duplicate call — must never break org creation or
// produce a second demo incident.
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import { plantCtfFlags } from '@landfall/simulation';
import { IncidentsService } from '../incidents/incidents.service';
import { isGuidedDemoMarker } from '../incidents/incident-events';
import { IntegrationsService } from '../integrations/integrations.service';

/** The single scenario the guided demo always seeds (spec's resolved Decision 4). */
const DEMO_SCENARIO = 'cloudfront-5xx';

/** How many of a tenant's `demo.marked` events are read at a time when looking for its guided demo. */
export const MARKER_PAGE = 200;

@Injectable()
export class DemoSeedService {
  private readonly logger = new Logger(DemoSeedService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly integrations: IntegrationsService,
  ) {}

  /**
   * Seeds the tenant's first-run guided demo. Disabled by default (FR-008,
   * `FIRST_RUN_DEMO_ENABLED`); fire-and-forget from the caller's perspective —
   * every failure is caught and logged here, never rethrown.
   */
  async seedFirstRunDemo(slug: string, tenantId: string, actorUserId: string): Promise<void> {
    if (!this.config.firstRunDemoEnabled) return;
    // The Demo sandbox replaces the guided demo for an organization while it is on
    // there (specs/20261002-124029-practice-rooms, FR-032): nothing is seeded.
    if (this.config.practiceEnabledFor(slug)) return;
    try {
      if (await this.hasSyntheticIncident(tenantId)) {
        this.logger.debug(`first-run demo already seeded for ${slug}, skipping`);
        return;
      }
      const incident = await this.seedDemoIncident(slug, actorUserId);
      this.logger.log(`first-run demo seeded for ${slug}: incident ${incident.id}`);
    } catch (err) {
      this.logger.warn(`first-run demo seed skipped for ${slug}: ${(err as Error).message}`);
    }
  }

  /**
   * A member-initiated replay of the guided demo — "let me show a teammate the
   * dual-connection join flow again" — distinct from {@link seedFirstRunDemo}'s
   * once-ever, best-effort org-creation seed. Unlike that path this is a direct
   * user action, so it surfaces failures instead of swallowing them.
   *
   * Reuses rather than duplicates the live demo when one is already in progress
   * (any non-archived demo incident) so a second click from a second member
   * lands in the SAME room instead of forking the timeline `findDemoIncidentId`
   * relies on being singular-per-tenant-in-practice. Only once the prior demo
   * has been finished/archived does this seed a fresh incident — which gets a
   * clean timeline, so the dual-connection gate (FR-009) starts unconfirmed
   * again rather than replaying stale `demo.localstack.confirmed`/presence state.
   */
  async startDemo(slug: string, tenantId: string, actorUserId: string): Promise<{ incidentId: string }> {
    if (!this.config.firstRunDemoEnabled) {
      throw new BadRequestException('The guided demo is not enabled in this environment');
    }
    // FR-032: while the Demo sandbox is on for this organization the guided demo is
    // not seeded, a member-initiated replay included.
    if (this.config.practiceEnabledFor(slug)) {
      throw new BadRequestException('The guided demo is replaced by the Demo sandbox for this organization');
    }
    const existingId = await this.findDemoIncidentId(tenantId);
    if (existingId) {
      const { state } = await this.incidents.getState(slug, existingId);
      if (state?.status !== 'archived') {
        return { incidentId: existingId };
      }
    }
    const incident = await this.seedDemoIncident(slug, actorUserId);
    this.logger.log(`demo manually started for ${slug}: incident ${incident.id}`);
    return { incidentId: incident.id };
  }

  /**
   * Feature 046 (FR-013): the demo is the ORDINARY AWS integration, pointed at
   * the sandbox. Seeded BEFORE the incident so the demo incident's very first
   * read already resolves — and seeded through the same code path an
   * administrator uses, so there is no demo-specific provider, no demo marker in
   * the read path, and no separate code path anywhere.
   */
  private async seedDemoIncident(slug: string, actorUserId: string): Promise<{ id: string }> {
    await this.seedSandboxConnection(slug);
    const incident = await this.incidents.create(slug, actorUserId, undefined, 'demo');
    await this.incidents.appendEvent(
      slug,
      incident.id,
      {
        type: 'demo.marked',
        expectedSeq: 0,
        payload: { synthetic: true, scenario: DEMO_SCENARIO },
      },
      actorUserId,
    );
    await plantCtfFlags(this.config.demoSandbox, Date.now());
    return incident;
  }

  /**
   * FR-013: give the new organization an ordinary AWS connection pointed at the
   * shared LocalStack sandbox.
   *
   * Nothing about this connection is special. `provenance: 'starter-sandbox'` is
   * a NON-SECRET presentational marker so the administrator can see where it came
   * from and is not misled into thinking they configured it (US3 acceptance 2) —
   * and FR-013 is explicit that such an affordance "MUST NOT be consulted when
   * resolving credentials". Nothing reads it; `resolveConnection` does not know it
   * exists.
   *
   * Skipped when a connection is already present, so a retried organization
   * creation cannot overwrite an administrator's own AWS configuration with the
   * sandbox.
   */
  private async seedSandboxConnection(slug: string): Promise<void> {
    const existing = await this.integrations.listConnections(slug, 'aws');
    if (existing.connections.length > 0) return;

    const sandbox = this.config.demoSandbox;
    await this.integrations.configure(
      slug,
      'aws',
      {
        authMode: 'keys',
        region: sandbox.region,
        endpoint: sandbox.endpoint,
        accessKeyId: sandbox.accessKeyId,
        secretAccessKey: sandbox.secretAccessKey,
        provenance: 'starter-sandbox',
      },
      // `seededByPlatform` (2026-08-17): this is the platform's own write, not
      // a customer connecting telemetry, so it must not fire the
      // `integration.connected` activation event: counting it would credit
      // every signup with activation automatically.
      { label: 'Starter sandbox', seededByPlatform: true },
    );
  }

  /** FR-001 idempotency check: has this tenant already been seeded? */
  private async hasSyntheticIncident(tenantId: string): Promise<boolean> {
    return (await this.findDemoIncidentId(tenantId)) !== null;
  }

  /**
   * The tenant's current demo incident id, if one has been seeded; `null`
   * otherwise. Explicitly filters on `tenantId` rather than relying on RLS
   * alone — RLS is only enforced when the app connects as the non-superuser
   * `landfall_app` role (migration 0006); until every environment's
   * DATABASE_URL is switched over, a superuser connection bypasses it entirely
   * and an unfiltered query here would leak another tenant's demo incident id.
   *
   * Ordered by `occurredAt` descending: {@link startDemo} can seed more than one
   * `demo.marked` event over a tenant's lifetime (one per manual replay), so
   * "the" demo incident means the most recently seeded one, not an arbitrary
   * one.
   */
  async findDemoIncidentId(tenantId: string): Promise<string | null> {
    // The GUIDED demo's marker only (specs/20261002-124029-practice-rooms). A Demo
    // sandbox room is marked with the same event type and names its run in the
    // payload; adopting one here would mount the guided demo's wizard on a room
    // that has no dual-connection gate. The distinction is in the payload, so the
    // markers are read newest first, a page at a time, and told apart in code by
    // the same predicate every other reader uses. However many Demo sandbox runs
    // an organization has played since, its guided demo is still found; the walk
    // stops at the first guided marker, which is on the first page for every
    // organization that has played fewer than a page of demos.
    for (let page = 0; ; page += 1) {
      const events = await withTenant(this.prisma, tenantId, (tx) =>
        tx.timelineEvent.findMany({
          where: { type: 'demo.marked', tenantId },
          // `id` breaks ties, so the pages never overlap or skip.
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          select: { incidentId: true, type: true, payload: true },
          skip: page * MARKER_PAGE,
          take: MARKER_PAGE,
        }),
      );
      const guided = events.find((e) => isGuidedDemoMarker(e));
      if (guided) return guided.incidentId;
      if (events.length < MARKER_PAGE) return null;
    }
  }
}
