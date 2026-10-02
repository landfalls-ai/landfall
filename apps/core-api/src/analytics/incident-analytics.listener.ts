// incident-analytics.listener.ts — the entire war-room analytics story
// (feature 102, research R1).
//
// The original review of the analytics gap proposed adding `track()` calls
// through the war-room UI: message sent, finding posted, widget rendered,
// incident resolved. Reading the code showed that would have been the wrong
// design. Every one of those facts is ALREADY a timeline event on this bus, and
// `DomainEvent` already carries `actorType` — person or agent — which is the
// single most valuable property in the feature.
//
// So there are no UI call sites. There is this file. It is:
//   · immune to ad-blockers, because it never runs in a browser
//   · impossible to forget at a new call site, because there are none
//   · unable to disagree with the timeline, because it IS the timeline
//
// The subscribe-and-tolerate-failure shape is copied from
// `apps/core-api/src/diagnosis/chat-reaction.service.ts` deliberately: a bus
// that is unreachable must degrade to "no analytics", never to "core-api will
// not start".

import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@landfall/events';
import { PrismaService, withTenant } from '@landfall/persistence';
import { mapTimelineEvent } from '@landfall/product-analytics';
import { AnalyticsService } from './analytics.service';
import { syntheticIncidentIds } from '../incidents/incident-events';

/** Wildcard subject for every tenant's incident events (streamKey `incident:{id}`). */
const INCIDENT_SUBJECT = 'landfall.events.*.incident.*';

/** Bounded so a long-lived process cannot grow without limit. A few thousand
 * entries covers far more than the redelivery window or the number of incidents
 * active at once. */
const MAX_TRACKED = 5_000;

interface IncidentFacts {
  openedAt: Date | null;
  isDemo: boolean;
}

@Injectable()
export class IncidentAnalyticsListener implements OnModuleInit {
  private readonly logger = new Logger(IncidentAnalyticsListener.name);

  /**
   * Event ids already counted.
   *
   * NATS delivers at least once, so without this a redelivery double-counts.
   * `DomainEvent.id`'s own documentation invites consumers to dedupe on it.
   *
   * HONEST LIMITATION (research R5): this is per process. It does NOT
   * deduplicate across replicas or across a restart, so a redelivery that lands
   * on a different replica is counted twice. Accepted because analytics is not
   * the system of record (the timeline is), and because the alternative is a
   * shared Redis set — real infrastructure for a metric that tolerates a rare
   * double count. If volume ever makes this wrong, a Redis set is the fix, and
   * this comment is the note that says so.
   */
  private readonly seen = new Set<string>();

  /** incidentId → the two facts every mapped event needs. Saves a database read
   * per message in a busy room. */
  private readonly facts = new Map<string, IncidentFacts>();

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly analytics: AnalyticsService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.analytics.enabled) {
      this.logger.log('incident analytics listener idle (product analytics disabled)');
      return;
    }
    try {
      await this.bus.subscribe(INCIDENT_SUBJECT, (e) => this.onEvent(e));
      this.logger.log(`incident analytics listening on ${INCIDENT_SUBJECT}`);
    } catch (err) {
      this.logger.warn(
        `incident analytics subscribe failed (continuing without it): ${(err as Error).message}`,
      );
    }
  }

  /** Handle one incident event. Best-effort throughout: throwing here would nack
   * and redeliver, turning a mapping bug into an infinite loop. */
  private async onEvent(event: DomainEvent): Promise<void> {
    try {
      if (!event?.streamKey?.startsWith('incident:')) return;
      if (this.seen.has(event.id)) return;

      // Cheap check first: most timeline events map to nothing, and resolving
      // the incident's facts costs a query. Probe with placeholder context to
      // find out whether this event type is interesting at all.
      const probe = mapTimelineEvent(event, { isDemo: false });
      const isResolution = event.type === 'status.changed';
      if (!probe && !isResolution) return;

      const incidentId = event.streamKey.slice('incident:'.length);
      const facts = await this.factsFor(event.tenantId, incidentId);
      if (!facts) return;

      const mapped = mapTimelineEvent(event, {
        isDemo: facts.isDemo,
        incidentOpenedAt: facts.openedAt,
      });
      if (!mapped) return;

      this.remember(event.id);
      this.analytics.capture(mapped.userId, mapped.event, mapped.props as never);
    } catch (err) {
      this.logger.warn(`incident analytics event ignored: ${(err as Error).message}`);
    }
  }

  /** When the incident opened, and whether it is synthetic.
   *
   * Synthetic-ness is read from the timeline's own markers (feature 036's
   * `demo.marked`, or the Demo sandbox's flag on the alert) rather than from a column, because this feature promised to add no
   * durable state. Roughly seven of the ten organizations present today are demo
   * fixtures or created by an automated onboarding check, so a count that
   * ignores this is simply wrong (FR-015). */
  private async factsFor(tenantId: string, incidentId: string): Promise<IncidentFacts | null> {
    const cached = this.facts.get(incidentId);
    if (cached) return cached;

    const found = await withTenant(this.prisma, tenantId, async (tx) => {
      const incident = await tx.incident.findUnique({
        where: { id: incidentId },
        select: { createdAt: true },
      });
      if (!incident) return null;
      // The one shared predicate (`isSyntheticIncident`): the marker of record, or
      // a Demo sandbox room's flag on its seq-0 alert.
      const demo = await syntheticIncidentIds(tx, tenantId, [incidentId]);
      return { openedAt: incident.createdAt, isDemo: demo.has(incidentId) };
    }).catch(() => null);

    if (!found) return null;

    // A demo incident is marked shortly after creation, so a lookup that landed
    // in between would cache `isDemo: false` forever. Only cache once the
    // incident is old enough that the marker would already be there.
    const settled = Date.now() - found.openedAt.getTime() > 60_000;
    if (settled) this.rememberFacts(incidentId, found);
    return found;
  }

  private remember(id: string): void {
    if (this.seen.size >= MAX_TRACKED) this.seen.clear();
    this.seen.add(id);
  }

  private rememberFacts(id: string, f: IncidentFacts): void {
    if (this.facts.size >= MAX_TRACKED) this.facts.clear();
    this.facts.set(id, f);
  }
}
