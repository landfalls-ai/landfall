// pagerduty.service.ts — what happens AFTER a delivery has proven it came from
// the tenant's own PagerDuty (task #238, story #206).
//
// Three outcomes and no fourth:
//
//   `incident.triggered` for a PagerDuty incident we have never seen  → OPEN a
//       Landfall incident, through feature 002's ordinary `TriggersService`
//       pipeline, stamped with an `externalRef` that makes it findable again.
//   `incident.triggered` for one we HAVE seen                         → ATTACH:
//       return the existing room, append nothing. Never a second incident.
//   `incident.escalated` / `incident.resolved`                        → append
//       one timeline event to the linked room, or ignore it when there is none.
//
// TWO THINGS THAT LOOK ALIKE AND ARE NOT (the bug this file is shaped around):
//
//   * The PagerDuty INCIDENT id is the ATTACH identity. Follow-up events share
//     it with the event that opened the room, which is how they find it.
//   * The PagerDuty EVENT id is the REPLAY identity. It is stable across
//     PagerDuty's own retries of ONE delivery and different for every genuine
//     new event.
//
//   Dedup on the incident id and every legitimate escalation is silently dropped.
//   Attach on the event id and every retry opens a new war room. They are stored
//   as two separate fields of `externalRef` so no future reader can conflate them.
//
// NEVER 5xx FOR AN AUTHENTIC-BUT-UNPROCESSABLE DELIVERY. A non-2xx makes
// PagerDuty retry with backoff and eventually disable the subscription, so an
// unsupported event type, a replay, and a follow-up with nothing to attach to all
// return 200. Feature 040 drew the same line for SNS, for the same reason.

import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  PAGERDUTY_EVENT_TYPES,
  PD_EVENT_TYPES,
  pdExternalRef,
  type PdWebhookEvent,
} from '@landfall/triggers';
import { IncidentsService } from '../incidents/incidents.service';
import { normalizePagerDutyTrigger } from './normalize';
import { TriggersService } from './triggers.service';
import type { TriggerOrg } from './ingest-token.guard';

/**
 * How far back a replay is recognized.
 *
 * PagerDuty retries a failed delivery with backoff for up to 24 hours before
 * disabling the subscription, so the window has to cover that. UNLIKE feature
 * 040's 2-hour window there is no signed timestamp to lean on — PagerDuty's v3
 * signature covers the body only — so this bound is the whole of the replay
 * defence for a captured delivery.
 *
 * What that costs, stated plainly: a delivery captured and replayed more than 24
 * hours later is not recognized as a duplicate. The damage is bounded by the
 * ATTACH lookup, which has no time bound — a replayed `incident.triggered`
 * finds the room it already opened and appends nothing, so the worst case is a
 * duplicate `pagerduty.escalated`/`pagerduty.resolved` entry on an existing
 * timeline, not a duplicate incident.
 */
export const REPLAY_WINDOW_HOURS = 24;

/** What the controller turns into an HTTP response. */
export type PagerDutyOutcome =
  | { status: 'created'; incidentId: string; workspaceUrl: string; httpStatus: 201 }
  | { status: 'linked'; incidentId: string; httpStatus: 200 }
  | { status: 'appended'; incidentId: string; httpStatus: 200 }
  | { status: 'duplicate'; httpStatus: 200 }
  | { status: 'ignored'; httpStatus: 200 };

interface DecisionInput {
  replay: boolean;
  linkedIncidentId: string | null;
}

@Injectable()
export class PagerDutyWebhookService {
  private readonly logger = new Logger(PagerDutyWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly triggers: TriggersService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  /** Process one verified delivery. `org` comes from the guard, already resolved. */
  async ingest(org: TriggerOrg, event: PdWebhookEvent): Promise<PagerDutyOutcome> {
    const decision = await this.decide(org.id, event);

    if (decision.replay) {
      await this.record(org, 'pagerduty.delivery.duplicate', 'allowed', {
        pdEventId: event.id,
        pdIncidentId: event.data.id,
      });
      return { status: 'duplicate', httpStatus: 200 };
    }

    if (event.eventType === PD_EVENT_TYPES.TRIGGERED) {
      if (decision.linkedIncidentId !== null) {
        // Already open. Appending a second `incident.triggered` would put two
        // seq-0-shaped events on one timeline and give the projection two titles
        // to fold; returning the room we already have is the whole point.
        await this.record(org, 'pagerduty.incident.linked', 'allowed', {
          incidentId: decision.linkedIncidentId,
          pdIncidentId: event.data.id,
        });
        return { status: 'linked', incidentId: decision.linkedIncidentId, httpStatus: 200 };
      }
      return this.open(org, event);
    }

    if (decision.linkedIncidentId === null) {
      // An escalation or a resolution for a PagerDuty incident that never opened
      // a Landfall room — most often because the webhook subscription was
      // configured mid-incident. Recorded, not acted on: opening a room from a
      // `resolved` event would create an incident that is already over.
      await this.record(org, 'pagerduty.event.ignored', 'allowed', {
        reason: 'no_linked_incident',
        pdEventType: event.eventType,
        pdIncidentId: event.data.id,
      });
      return { status: 'ignored', httpStatus: 200 };
    }

    return this.appendFollowUp(org, decision.linkedIncidentId, event);
  }

  /**
   * Replay check + attach lookup, taken together against a consistent snapshot
   * while holding an advisory lock on the PagerDuty incident id.
   *
   * The lock serializes only deliveries about the SAME PagerDuty incident, which
   * is exactly the set that could otherwise race into two Landfall rooms. It is
   * transaction-scoped, so it releases on commit or rollback with no cleanup
   * path, needs no table and no Redis — the same choice feature 040 made.
   *
   * Known residual window, recorded rather than papered over: the lock covers
   * the DECISION, not the subsequent incident creation, so two `incident.triggered`
   * deliveries for one PagerDuty incident arriving within milliseconds of each
   * other on two replicas can still both decide "not linked". PagerDuty delivers
   * a subscription's events in sequence, so this needs a retry to overlap its own
   * original, and the replay check catches exactly that case.
   */
  private async decide(tenantId: string, event: PdWebhookEvent): Promise<DecisionInput> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pd:${event.data.id}`}))`;

      const replayRows = await tx.$queryRaw<Array<{ one: number }>>(
        Prisma.sql`
          SELECT 1 AS one
          FROM timeline_events
          WHERE payload->'externalRef'->>'system' = 'pagerduty'
            AND payload->'externalRef'->>'deliveryId' = ${event.id}
            AND occurred_at > now() - make_interval(hours => ${REPLAY_WINDOW_HOURS})
          LIMIT 1
        `,
      );
      if (replayRows.length > 0) {
        return { replay: true, linkedIncidentId: null };
      }

      // Deliberately NOT time-bounded: a PagerDuty incident can stay open for
      // days, and a follow-up must still find its room.
      const linkRows = await tx.$queryRaw<Array<{ incident_id: string }>>(
        Prisma.sql`
          SELECT e.incident_id
          FROM timeline_events e
          WHERE e.type = 'incident.triggered'
            AND e.payload->'externalRef'->>'system' = 'pagerduty'
            AND e.payload->'externalRef'->>'id' = ${event.data.id}
          ORDER BY e.occurred_at DESC
          LIMIT 1
        `,
      );
      return {
        replay: false,
        linkedIncidentId: linkRows.length > 0 ? linkRows[0].incident_id : null,
      };
    });
  }

  /** Open a Landfall incident through feature 002's ordinary trigger pipeline. */
  private async open(org: TriggerOrg, event: PdWebhookEvent): Promise<PagerDutyOutcome> {
    const normalized = normalizePagerDutyTrigger(event);
    const result = await this.triggers.ingestPagerDuty(normalized, org, pdExternalRef(event));

    await this.record(org, 'pagerduty.incident.created', 'allowed', {
      incidentId: result.incidentId,
      pdIncidentId: event.data.id,
      pdEventId: event.id,
      proposedSeverity: result.proposedSeverity,
    });
    this.logger.debug(
      `PagerDuty incident ${event.data.id} opened Landfall incident ${result.incidentId}`,
    );

    return {
      status: 'created',
      incidentId: result.incidentId,
      workspaceUrl: result.workspaceUrl,
      httpStatus: 201,
    };
  }

  /** Append `pagerduty.escalated` / `pagerduty.resolved` to the linked room. */
  private async appendFollowUp(
    org: TriggerOrg,
    incidentId: string,
    event: PdWebhookEvent,
  ): Promise<PagerDutyOutcome> {
    const type =
      event.eventType === PD_EVENT_TYPES.ESCALATED
        ? PAGERDUTY_EVENT_TYPES.ESCALATED
        : PAGERDUTY_EVENT_TYPES.RESOLVED;

    await this.incidents.appendSystemEvent(
      org.slug,
      incidentId,
      {
        type,
        expectedSeq: await this.nextSeq(org.id, incidentId),
        payload: {
          externalRef: { ...pdExternalRef(event) },
          occurredAt: event.occurredAt,
          pdStatus: event.data.status ?? null,
          pdUrgency: event.data.urgency ?? null,
          escalationPolicy: event.data.escalationPolicySummary ?? null,
        },
      },
      'pagerduty',
    );

    await this.record(org, 'pagerduty.incident.appended', 'allowed', {
      incidentId,
      pdEventType: event.eventType,
      pdIncidentId: event.data.id,
      pdEventId: event.id,
    });

    // NOTE what is deliberately absent: a `pagerduty.resolved` delivery does NOT
    // append `status.changed`. PagerDuty resolving its own incident is a fact
    // about PagerDuty; closing the war room is a human's decision (Principle V).
    return { status: 'appended', incidentId, httpStatus: 200 };
  }

  /** The next timeline sequence number for an incident (optimistic concurrency). */
  private async nextSeq(tenantId: string, incidentId: string): Promise<number> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.aggregate({
        where: { incidentId, tenantId },
        _max: { seq: true },
      }),
    );
    const max = rows._max.seq;
    return max === null || max === undefined ? 0 : Number(max) + 1;
  }

  private async record(
    org: TriggerOrg,
    action: string,
    outcome: 'allowed' | 'denied',
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: org.id,
        actorType: 'system',
        actorId: 'pagerduty',
        action,
        targetType: 'incident',
        targetId: (metadata.incidentId as string | undefined) ?? null,
        outcome,
        metadata,
      });
    } catch (error) {
      // An audit failure must never turn a processed delivery into a 500 that
      // makes PagerDuty retry a delivery we already acted on.
      this.logger.warn(
        `failed to audit ${action}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** The workspace URL for a linked incident (used by the controller's body). */
  workspaceUrl(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl}/o/${slug}/incidents/${incidentId}`;
  }
}
