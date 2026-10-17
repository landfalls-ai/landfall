// follow-up-jira-sync.job.ts: the Jira status read-back (specs/20261017-120818-jira-follow-ups,
// research R6, senior design review finding 13). A ScheduledJob, ownedBy 'sweeps',
// every 10 minutes, under the registry's DistributedLock.
//
//  1. Tenants come from the SECURITY DEFINER `landfall_list_follow_up_sync_tenant_ids()`
//     (migration 0077, the 0012/0061 shape): this process has no tenant set, so a
//     bare read of the RLS-forced projection would see nothing. A missing function
//     (an integration harness that `db push`es the schema) is tolerated, as
//     `VendorStatusPollJob` does.
//  2. Per tenant, inside `withTenant` with an explicit tenant filter: up to 200
//     projection rows, the least recently checked first.
//  3. Pushes that never settled are reconciled (link what a real send created, or
//     record a stale draft as interrupted). Nothing is ever created here.
//  4. Linked, not-done follow-ups are read from Jira with the tenant's connection
//     (a READ: it does not need the write flag, FR-007). A status is compared with
//     the projection's columns, and the timeline is read only to append: a
//     `followup.external_status` on a change, a `followup.external_unavailable`
//     once per transition into 404/403/401. A 429 stops that tenant for this tick.
//     Each tenant and each issue is isolated in its own try/catch.
import { Injectable, Logger } from '@nestjs/common';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, withTenant } from '@landfall/persistence';
import type { ExternalUnavailableReason } from '@landfall/follow-ups';
import { IntegrationsService } from '../integrations/integrations.service';
import { FollowUpsService } from './follow-ups.service';

export const FOLLOW_UP_JIRA_SYNC_CRON = '*/10 * * * *';
/** Per-tenant cap on issues read in one tick. */
export const FOLLOW_UP_SYNC_MAX_ROWS = 200;

const UNAVAILABLE_BY_STATUS: Record<number, ExternalUnavailableReason> = { 404: 'not-found', 403: 'forbidden', 401: 'unauthorized' };

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

@ScheduledJobProvider()
@Injectable()
export class FollowUpJiraSyncJob implements ScheduledJob {
  readonly name = 'follow-up-jira-sync';
  readonly cron = FOLLOW_UP_JIRA_SYNC_CRON;
  readonly ownedBy = 'sweeps' as const;

  private readonly logger = new Logger(FollowUpJiraSyncJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly followUps: FollowUpsService,
  ) {}

  async run(): Promise<void> {
    let tenants: Array<{ tenant_id: string }> = [];
    try {
      tenants = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`SELECT * FROM landfall_list_follow_up_sync_tenant_ids()`;
    } catch (error) {
      this.logger.debug(`follow-up sync: tenant discovery unavailable (${errorMessage(error)})`);
      return;
    }
    for (const { tenant_id: tenantId } of tenants) {
      try {
        await this.processTenant(tenantId);
      } catch (error) {
        this.logger.warn(`follow-up sync: tenant ${tenantId} failed: ${errorMessage(error)}`);
      }
    }
  }

  /** Public for tests (the `VendorStatusPollJob.processTenant` rationale). */
  async processTenant(tenantId: string, now: Date = new Date()): Promise<void> {
    const { org, rows } = await withTenant(this.prisma, tenantId, async (tx) => ({
      org: await tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
      rows: await tx.incidentFollowUp.findMany({
        where: {
          tenantId,
          OR: [{ issueKey: { not: null }, status: { in: ['open', 'in-progress'] } }, { pushPendingSince: { not: null } }],
        },
        orderBy: [{ externalCheckedAt: { sort: 'asc', nulls: 'first' } }],
        take: FOLLOW_UP_SYNC_MAX_ROWS,
      }),
    }));
    if (!org || rows.length === 0) return;

    for (const row of rows.filter((r) => r.pushPendingSince && !r.issueKey)) {
      try {
        await this.followUps.reconcilePendingPush(org.slug, row.incidentId, row.followUpId, now);
      } catch (error) {
        this.logger.warn(`follow-up sync: reconcile ${row.followUpId} failed: ${errorMessage(error)}`);
      }
    }

    const linked = rows.filter((r) => r.issueKey && (r.status === 'open' || r.status === 'in-progress'));
    if (!linked.length) return;
    const conn = await this.integrations.jiraConnectionFor(tenantId);
    if (!conn.ok) return;

    for (const row of linked) {
      const issueKey = row.issueKey!;
      let res;
      try {
        res = await conn.client.getIssueStatus(issueKey);
      } catch (error) {
        this.logger.warn(`follow-up sync: ${issueKey} read failed: ${errorMessage(error)}`);
        continue;
      }
      const checkedAt = now.toISOString();
      try {
        if (res.ok) {
          if (row.externalCategory === res.statusCategory && row.externalStatusName === res.statusName && !row.externalUnavailable) {
            await this.followUps.touchCheckedAt(tenantId, row.followUpId, now);
            continue;
          }
          await this.followUps.recordExternalStatus(org.slug, row.incidentId, row.followUpId, {
            issueKey,
            statusName: res.statusName,
            statusCategory: res.statusCategory,
            checkedAt,
          });
          continue;
        }
        if (res.httpStatus === 429) {
          this.logger.warn(`follow-up sync: Jira rate-limited tenant ${tenantId}; stopping it for this tick`);
          return;
        }
        const reason = res.httpStatus !== undefined ? UNAVAILABLE_BY_STATUS[res.httpStatus] : undefined;
        if (reason && row.externalUnavailable !== reason) {
          await this.followUps.recordExternalUnavailable(org.slug, row.incidentId, row.followUpId, { issueKey, reason, checkedAt });
        }
        // Anything else (5xx, a network error): skip, keep the last known status.
      } catch (error) {
        this.logger.warn(`follow-up sync: ${issueKey} record failed: ${errorMessage(error)}`);
      }
    }
  }
}
