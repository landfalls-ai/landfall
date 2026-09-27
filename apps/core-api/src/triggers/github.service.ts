// github.service.ts — what happens AFTER a GitHub webhook delivery has proven
// it came from Landfall's own App and resolved to a tenant (feature 20260818,
// US6). Simpler than `pagerduty.service.ts`: GitHub's four curated trigger
// event types (research D8) have no escalate/resolve follow-up concept the
// way a PagerDuty incident does — each qualifying delivery either opens a new
// Landfall incident or is recognized as a duplicate of one already opened.
//
// NEVER 5xx FOR AN AUTHENTIC-BUT-UNPROCESSABLE DELIVERY, same header
// `pagerduty.service.ts` carries: a non-2xx makes GitHub retry with backoff
// and eventually disable the webhook, so a duplicate delivery returns 200.

import { Injectable, Logger } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { githubExternalRef } from '@landfall/triggers';
import { normalizeGithubTrigger } from './normalize';
import { TriggersService } from './triggers.service';
import type { GithubTriggerEventType, GithubTriggerOrg } from './github-webhook.types';
import { errorMessage } from '../common/error-message';

/** What the controller turns into an HTTP response. */
export type GithubTriggerOutcome =
  | { status: 'created'; incidentId: string; workspaceUrl: string; httpStatus: 201 }
  | { status: 'duplicate'; httpStatus: 200 }
  // specs/20260910-222116-maintenance-suppression-windows (epic #201, M2): an active
  // maintenance window matched this delivery's scope — no incident opened.
  | { status: 'suppressed'; httpStatus: 200 };

@Injectable()
export class GithubTriggerService {
  private readonly logger = new Logger(GithubTriggerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly triggers: TriggersService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Process one verified, routed delivery. `org` comes from the guard,
   * already resolved. `entityService` comes from the caller's own
   * `repoMappings` lookup (data-model.md §1) — not resolved here, so this
   * method stays about dedup/open decisions only.
   */
  async ingest(
    org: GithubTriggerOrg,
    eventType: GithubTriggerEventType,
    deliveryId: string,
    body: Record<string, unknown>,
    entityService: string | undefined,
  ): Promise<GithubTriggerOutcome> {
    const { id, url } = this.identityFor(eventType, body);
    const alreadyOpened = await this.findExisting(org.id, id);

    if (alreadyOpened !== null) {
      await this.record(org, 'github.delivery.duplicate', 'allowed', {
        eventType,
        githubId: id,
        deliveryId,
        incidentId: alreadyOpened,
      });
      return { status: 'duplicate', httpStatus: 200 };
    }

    const normalized = normalizeGithubTrigger(eventType, body, entityService);
    const externalRef = githubExternalRef({ id, deliveryId, ...(url ? { url } : {}) });
    const result = await this.triggers.ingestGithub(normalized, org, externalRef);

    // M2 (senior design review): an earlier draft wrote the `github.incident.created` audit row
    // and returned `status: 'created'` unconditionally, regardless of `result.outcome` — a
    // suppressed delivery would have reported `status: 'created', incidentId: ''`. Branch first.
    // `TriggersService.ingest()`'s own suppression gate already wrote the `trigger.suppressed`
    // audit row (MaintenanceWindowsService.recordSuppressed) — nothing further to audit here.
    if (result.outcome === 'suppressed') {
      this.logger.debug(`GitHub ${eventType} ${id} suppressed by an active maintenance window`);
      return { status: 'suppressed', httpStatus: 200 };
    }

    await this.record(org, 'github.incident.created', 'allowed', {
      eventType,
      githubId: id,
      deliveryId,
      incidentId: result.incidentId,
      proposedSeverity: result.proposedSeverity,
    });
    this.logger.debug(`GitHub ${eventType} ${id} opened Landfall incident ${result.incidentId}`);

    return {
      status: 'created',
      incidentId: result.incidentId,
      workspaceUrl: result.workspaceUrl,
      httpStatus: 201,
    };
  }

  /**
   * The event's own stable identity — the ATTACH/dedup key (research D8(c)).
   * Alert-shaped events use their GitHub `number` (stable per alert across
   * every action GitHub sends for it — `created`, `reopened`, …, all the same
   * alert); `workflow_run` uses the run's own numeric id.
   */
  private identityFor(
    eventType: GithubTriggerEventType,
    body: Record<string, unknown>,
  ): { id: string; url?: string } {
    if (eventType === 'workflow_run_failed') {
      const run = (body.workflow_run ?? {}) as Record<string, unknown>;
      return {
        id: `workflow_run:${String(run.id ?? '')}`,
        url: typeof run.html_url === 'string' ? run.html_url : undefined,
      };
    }
    const alert = (body.alert ?? {}) as Record<string, unknown>;
    const repository = (body.repository ?? {}) as Record<string, unknown>;
    return {
      id: `${eventType}:${String(repository.full_name ?? '')}#${String(alert.number ?? '')}`,
      url: typeof alert.html_url === 'string' ? alert.html_url : undefined,
    };
  }

  /**
   * Whether this GitHub id already opened a Landfall incident for this
   * tenant. Deliberately NOT time-bounded — the same "the underlying alert
   * can stay open for days" reasoning `pagerduty.service.ts`'s own
   * (unbounded) attach lookup documents. The explicit `tenant_id` predicate
   * is not redundant with RLS for the same reason noted there: on the only
   * environment this runs verified against today (a Postgres superuser
   * connection), it IS the isolation boundary.
   */
  private async findExisting(tenantId: string, githubId: string): Promise<string | null> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ incident_id: string }>>(
        Prisma.sql`
          SELECT incident_id
          FROM timeline_events
          WHERE tenant_id = ${tenantId}::uuid
            AND type = 'incident.triggered'
            AND payload->'externalRef'->>'system' = 'github'
            AND payload->'externalRef'->>'id' = ${githubId}
          ORDER BY occurred_at DESC
          LIMIT 1
        `,
      );
      return rows.length > 0 ? rows[0].incident_id : null;
    });
  }

  private async record(
    org: GithubTriggerOrg,
    action: string,
    outcome: 'allowed' | 'denied',
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: org.id,
        actorType: 'system',
        actorId: 'github',
        action,
        targetType: 'incident',
        targetId: (metadata.incidentId as string | undefined) ?? null,
        outcome,
        metadata,
      });
    } catch (error) {
      // An audit failure must never turn a processed delivery into a 500 that
      // makes GitHub retry a delivery we already acted on.
      this.logger.warn(
        `failed to audit ${action}: ${errorMessage(error)}`,
      );
    }
  }
}
