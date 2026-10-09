// postmortem-backfill.service.ts — specs/20260911-153730-org-signin-dashboard
// (research.md R5a's blast-radius finding, tasks.md T035).
//
// WHY: `IncidentsService.computeRollup` now folds `postmortemStatus`/
// `postmortemUpdatedAt` from each incident's own timeline (see its own doc
// comment), but that fold only runs when a rollup is (re)computed — a fresh
// timeline append, or an explicit rebuild. Without this pass, every incident
// that already had a drafted postmortem BEFORE this feature shipped would
// stay invisible on `GET /o/:slug/postmortems` until its timeline next
// changes for an unrelated reason.
//
// HOW: reuses `IncidentsService.rebuildIncidentMetrics(slug)` AS-IS — the
// existing, already-shipped, already-tested repair path (feature 047 US3) —
// rather than duplicating its fold-and-write logic here. Re-folding an
// unchanged timeline is idempotent (same `lastSeq`, same derived values), so
// this is safe to run on every boot with no marker, matching
// `OrgMemoryBackfillService`'s exact "idempotent by state, no marker" shape
// and its OnModuleInit + BACKGROUND_ROLES gating.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { IncidentsService } from '../incidents/incidents.service';

@Injectable()
export class PostmortemBackfillService implements OnModuleInit {
  private readonly logger = new Logger(PostmortemBackfillService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
  ) {}

  onModuleInit(): void {
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('postmortem-status backfill left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    void this.run().catch((err: unknown) => {
      this.logger.warn(`postmortem-status backfill failed: ${(err as Error).message}`);
    });
  }

  /** The whole pass, every tenant. Returns per-tenant rebuild counts (for the
   * spec and the log line); the return value is not otherwise consumed. */
  async run(): Promise<Array<{ slug: string; rebuilt: number }>> {
    const orgs = await this.prisma.organization.findMany({ select: { slug: true } });
    const results: Array<{ slug: string; rebuilt: number }> = [];
    for (const org of orgs) {
      try {
        const rebuilt = await this.incidents.rebuildIncidentMetrics(org.slug);
        results.push({ slug: org.slug, rebuilt });
        this.logger.log(`postmortem-status backfill ${org.slug}: rebuilt=${rebuilt}`);
      } catch (err) {
        // One organization's failure must not stop the others'.
        this.logger.warn(`postmortem-status backfill failed for ${org.slug}: ${(err as Error).message}`);
      }
    }
    return results;
  }
}
