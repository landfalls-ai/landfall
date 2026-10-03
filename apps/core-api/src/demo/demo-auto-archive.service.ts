// demo-auto-archive.service.ts — feature 036 US4: when the user records the
// demo incident's suggested remediation as applied externally (suggest-only
// remediation, 20260903-223324; it used to be "approves and runs" before the
// approve/execute lane was removed), draft the postmortem and archive it
// (FR-012) — "invite your team" then surfaces because it's already gated on
// the incident no longer being active (same pattern as any other archived
// incident). Deliberately lives OUTSIDE the remediation module — it reacts to
// the ordinary `remediation.applied-externally` domain event on the NATS bus
// (same subscription pattern as ChatReactionService, feature 026) rather than
// special-casing the demo incident inside libs/remediation (FR-003/FR-004:
// nothing about remediation itself may know a "demo mode" exists).
import { ConflictException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { orgByTenantId, PrismaService } from '@landfall/persistence';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { IncidentsService } from '../incidents/incidents.service';
import { isGuidedDemoMarker } from '../incidents/incident-events';
import { ScribeService } from '../scribe/scribe.service';

const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';
const AUTO_ARCHIVE_ACTOR = 'demo-auto-archive';
/** The one event that finishes the guided demo besides the wizard's own finish/skip. */
export const DEMO_FINISH_EVENT = 'remediation.applied-externally';

@Injectable()
export class DemoAutoArchiveService implements OnModuleInit {
  private readonly logger = new Logger(DemoAutoArchiveService.name);

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly scribe: ScribeService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`demo auto-archive listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(`demo auto-archive subscribe failed (continuing without it): ${(err as Error).message}`);
    }
  }

  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (event.type !== DEMO_FINISH_EVENT) return;
      const incidentId = event.streamKey.slice('incident:'.length);
      const slug = await this.slugForTenant(event.tenantId);
      if (!slug) return;

      const timeline = await this.incidents.getTimeline(slug, incidentId);
      // The GUIDED demo only (specs/20261002-124029-practice-rooms). A Demo sandbox
      // room is marked with the same type and names its run; recording a fix as
      // applied there is a step in the demo, not its end, so it is never archived
      // from here. Its own run decides when it ends.
      const isDemo = timeline.some(
        (e) => isGuidedDemoMarker(e) && (e.payload as Record<string, unknown> | undefined)?.['synthetic'] === true,
      );
      if (!isDemo) return;
      if (timeline.some((e) => e.type === 'status.changed' && (e.payload as Record<string, unknown> | undefined)?.['status'] === 'archived')) {
        return; // already finished (e.g. via an earlier skip)
      }

      await this.scribe.saveDraft(slug, incidentId, AUTO_ARCHIVE_ACTOR).catch((e) =>
        this.logger.warn(`demo postmortem draft failed for ${incidentId}: ${(e as Error).message}`),
      );
      await this.archive(slug, incidentId);
      this.logger.log(`demo incident ${incidentId} auto-archived after ${DEMO_FINISH_EVENT}`);
    } catch (err) {
      this.logger.warn(`demo auto-archive error: ${(err as Error).message}`);
    }
  }

  private async archive(slug: string, incidentId: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const timeline = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = timeline.length ? Math.max(...timeline.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(
          slug,
          incidentId,
          { type: 'status.changed', expectedSeq, payload: { status: 'archived', reason: 'completed' } },
          AUTO_ARCHIVE_ACTOR,
        );
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
  }

  private async slugForTenant(tenantId: string): Promise<string | null> {
    // #1303 class: bare by-id read matches zero rows under FORCE RLS.
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    return org?.slug ?? null;
  }
}
