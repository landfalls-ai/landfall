// org-memory-backfill.service.ts — feature 20260904-095747 (D6, FR-019;
// research R5, contracts/memory-and-pulls.md "Backfill").
//
// WHY: before this feature, extraction stored EVERY non-quarantined claim of a
// closed incident, including claims that never entered the main context, as
// `unconfirmed` Grandbo entries under a tag-derived subject (verification D6:
// Landfall 150's never-admitted agent hypothesis was on record as a lead for
// the next incident). Those rows already exist in every environment. This
// pass finds them and marks them DOWNGRADED with the reason "never entered
// the main context" — retained and visible on the Grandbo page (a corrected
// mistake is worth keeping), excluded from every read that offers established
// facts to a new incident (`org-memory.repository.ts` filters `status:
// 'active'` on `listActive`, `findRelevantByEmbedding`; the read service and
// the connector tools sit on those). Nothing is deleted.
//
// HOW IT DECIDES: per entry, the source incident's claims are projected with
// the organization's REAL gate — the same `AdmissionService.effectiveGate` →
// `projectClaims` composition the extraction reactor uses — and an entry is
// downgraded only when NONE of the claims it rests on is in `admittedSeqs`. A
// claim the platform verified (`claim.verified` succeeded) is treated as in
// context too, the conservative reading the downgrade detector already takes.
// ⚠️ Deliberately NOT `isSourceClaimStillAdmitted`: that helper returns true
// whenever `admittedSeqs` is EMPTY, which is precisely the "nothing was ever
// admitted" case this pass exists to catch.
//
// IDEMPOTENT BY STATE, NO MARKER: `listActiveSourceClaimRefs` returns only
// `active` entries, and `repo.downgrade` no-ops on anything that has already
// moved, so the pass can run at every reactor start (research R5: the audit
// service only writes, and this module does not import it, so a marker would
// have had no reader). Bounded by the number of entries with a source claim.
// One log line per tenant. Role-gated like the reactors it runs beside
// (`BACKGROUND_ROLES`), and run fire-and-forget from `onModuleInit` so a large
// organization's sweep never delays the process's readiness.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { projectClaims, type VettingEvent } from '@landfall/vetting';
import type { SourceClaimRef } from '@landfall/org-memory';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionService } from '../vetting/admission.service';
import { OrgMemoryRepository } from './org-memory.repository';
import { verifiedSeqsOf } from './claim-mapping';

export const BACKFILL_ACTOR = 'system:backfill';
export const BACKFILL_REASON = 'never entered the main context';

@Injectable()
export class OrgMemoryBackfillService implements OnModuleInit {
  private readonly logger = new Logger(OrgMemoryBackfillService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly admission: AdmissionService,
    private readonly repo: OrgMemoryRepository,
  ) {}

  onModuleInit(): void {
    if (!this.config.runsBackgroundRole('reactors')) {
      this.logger.log('org-memory backfill left to the background-worker (BACKGROUND_ROLES)');
      return;
    }
    void this.run().catch((err: unknown) => {
      this.logger.warn(`org-memory backfill failed: ${(err as Error).message}`);
    });
  }

  /** The whole pass, every tenant. Returns per-tenant counts (for the spec
   * and the log line); the return value is not otherwise consumed. */
  async run(): Promise<Array<{ slug: string; checked: number; downgraded: number }>> {
    // Organization-first discovery, as every cross-tenant sweep in this
    // service does (`provisional-sweep.service.ts`): the org table is not
    // tenant data, and every memory/timeline read below then runs inside its
    // own tenant's `withTenant` boundary.
    const orgs = await this.prisma.organization.findMany({ select: { id: true, slug: true } });
    const results: Array<{ slug: string; checked: number; downgraded: number }> = [];
    for (const org of orgs) {
      try {
        const r = await this.runForTenant(org.id, org.slug);
        results.push(r);
        this.logger.log(`org-memory backfill ${org.slug}: checked=${r.checked} downgraded=${r.downgraded}`);
      } catch (err) {
        // One organization's failure must not stop the others'.
        this.logger.warn(`org-memory backfill failed for ${org.slug}: ${(err as Error).message}`);
      }
    }
    return results;
  }

  async runForTenant(tenantId: string, slug: string): Promise<{ slug: string; checked: number; downgraded: number }> {
    const entries = await this.repo.listActiveSourceClaimRefs(tenantId);
    if (entries.length === 0) return { slug, checked: 0, downgraded: 0 };

    // One gate read and one projection per source incident, however many
    // entries rest on it.
    const gate = await this.admission
      .effectiveGate(slug)
      .catch(() => ({ gateEnabled: false }) as { gateEnabled: boolean; policy?: unknown; gateEnabledAt?: string });
    const inContextByIncident = new Map<string, Set<number> | null>();
    const inContextFor = async (incidentId: string): Promise<Set<number> | null> => {
      if (inContextByIncident.has(incidentId)) return inContextByIncident.get(incidentId) ?? null;
      let result: Set<number> | null = null;
      try {
        const events = await this.incidents.getTimeline(slug, incidentId);
        const projection = projectClaims(events as unknown as VettingEvent[], {
          ...('policy' in gate && gate.policy ? { policy: gate.policy as never } : {}),
          gateEnabled: gate.gateEnabled,
          ...('gateEnabledAt' in gate && gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
          now: new Date().toISOString(),
        });
        result = new Set<number>([...projection.admittedSeqs, ...verifiedSeqsOf(events)]);
      } catch (err) {
        // An unreadable source incident is a reason to leave its entries
        // alone, not to downgrade them: this pass demotes only on affirmative
        // evidence that nothing was admitted.
        this.logger.warn(`org-memory backfill: could not project incident ${incidentId} for ${slug}: ${(err as Error).message}`);
      }
      inContextByIncident.set(incidentId, result);
      return result;
    };

    let downgraded = 0;
    for (const entry of entries) {
      if (await this.everAdmitted(entry.refs, inContextFor)) continue;
      await this.repo.downgrade(tenantId, entry.entryId, { reason: BACKFILL_REASON, actor: BACKFILL_ACTOR });
      downgraded += 1;
    }
    return { slug, checked: entries.length, downgraded };
  }

  /** True when any claim the entry rests on is in its incident's main context,
   * or when any of those incidents could not be read (see `inContextFor`). */
  private async everAdmitted(refs: SourceClaimRef[], inContextFor: (incidentId: string) => Promise<Set<number> | null>): Promise<boolean> {
    for (const ref of refs) {
      const inContext = await inContextFor(ref.incidentId);
      if (inContext === null || inContext.has(ref.seq)) return true;
    }
    return false;
  }
}
