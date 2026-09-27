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

import { Injectable, Logger, Optional } from '@nestjs/common';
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
import { IntegrationsService } from '../integrations/integrations.service';
import { PagingLinkService } from '../comms/paging-link.service';
import { errorMessage } from '../common/error-message';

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
  | { status: 'ignored'; httpStatus: 200 }
  // specs/20260910-222116-maintenance-suppression-windows (epic #201, M2): an active
  // maintenance window matched this delivery's scope — no incident opened.
  | { status: 'suppressed'; httpStatus: 200 }
  // 195-paging-sync (M7): a `resolved` delivery caused by Landfall's own write —
  // recognized, no new timeline event, still a 200 (PagerDuty did nothing wrong).
  | { status: 'self-authored-echo'; incidentId: string; httpStatus: 200 };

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
    // 195-paging-sync: self-authored-echo suppression (M7) reads the tenant's
    // stored `writeAsUserId`; the room-link-note hook (FR-006) drafts through
    // the comms gate. Both optional so any existing spec that constructs this
    // service positionally (without these two) keeps compiling — a missing
    // dependency degrades to "no suppression check"/"no room-link note drafted
    // this delivery" rather than a hard failure of the webhook itself.
    @Optional() private readonly integrations?: IntegrationsService,
    @Optional() private readonly pagingLinks?: PagingLinkService,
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
        // 195-paging-sync (FR-006): a re-delivered `Create`/re-attach is exactly
        // the "re-triggering the link event" case the at-most-once check exists
        // for — `draftRoomLinkNoteIfEligible` is itself idempotent (S5), so this
        // is safe to call on every attach, not just the first.
        await this.draftRoomLinkNoteIfEligible(org, decision.linkedIncidentId, event.data.id);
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
      // The lock key carries the tenant id for two reasons: two unrelated
      // tenants whose PagerDuty incident ids collide must not serialize against
      // each other, and the set this lock is meant to order is per-tenant by
      // construction — nothing about tenant A's deliveries should ever be
      // ordered against tenant B's.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pd:${tenantId}:${event.data.id}`}))`;

      // The explicit `tenant_id` predicate on both queries below is NOT
      // redundant with RLS: dev's DATABASE_URL is a Postgres superuser, exempt
      // from RLS, so on the only environment this is verified against, this
      // filter IS the isolation boundary (same posture as
      // `IncidentsService.listIncidents` and feature 042's `incident-reader.ts`).
      // Without it, a tenant holding a valid webhook secret for their OWN
      // connection could send a correctly-signed follow-up naming ANOTHER
      // tenant's PagerDuty incident id — ids that are not secret, being visible
      // in PagerDuty incident URLs — and both attach to that tenant's room and
      // read its raw incident UUID back out of the response body.
      const replayRows = await tx.$queryRaw<Array<{ one: number }>>(
        Prisma.sql`
          SELECT 1 AS one
          FROM timeline_events
          WHERE tenant_id = ${tenantId}::uuid
            AND payload->'externalRef'->>'system' = 'pagerduty'
            AND payload->'externalRef'->>'deliveryId' = ${event.id}
            AND occurred_at > now() - make_interval(hours => ${REPLAY_WINDOW_HOURS}::int)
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
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.type = 'incident.triggered'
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

    // M2 (senior design review): an earlier draft wrote `pagerduty.incident.created` and returned
    // `status: 'created'` unconditionally, regardless of `result.outcome` — a suppressed delivery
    // would have reported `status: 'created', incidentId: ''`. Branch first. `TriggersService.
    // ingest()`'s own suppression gate already wrote the `trigger.suppressed` audit row.
    if (result.outcome === 'suppressed') {
      this.logger.debug(`PagerDuty incident ${event.data.id} suppressed by an active maintenance window`);
      return { status: 'suppressed', httpStatus: 200 };
    }

    await this.record(org, 'pagerduty.incident.created', 'allowed', {
      incidentId: result.incidentId,
      pdIncidentId: event.data.id,
      pdEventId: event.id,
      proposedSeverity: result.proposedSeverity,
    });
    this.logger.debug(
      `PagerDuty incident ${event.data.id} opened Landfall incident ${result.incidentId}`,
    );

    await this.draftRoomLinkNoteIfEligible(org, result.incidentId, event.data.id);

    return {
      status: 'created',
      incidentId: result.incidentId,
      workspaceUrl: result.workspaceUrl,
      httpStatus: 201,
    };
  }

  /**
   * FR-006 (room-link note, at most once): drafts — NEVER auto-approves, a
   * human still approves via the normal comms route (M4 makes an auto-approve
   * attempt here impossible even if one were tried) — a `pagerduty:note:<id>`
   * message carrying the room URL, unless one has already been sent for this
   * link or PD writes are not enabled for this tenant. Every failure here is
   * swallowed and logged: a room-link-note drafting problem must never turn an
   * authentic, successfully-processed PD delivery into a 503 that makes PD
   * retry a webhook whose actual job (opening/attaching the room) already
   * succeeded.
   */
  private async draftRoomLinkNoteIfEligible(org: TriggerOrg, incidentId: string, pdIncidentId: string): Promise<void> {
    if (!this.integrations || !this.pagingLinks) return;
    try {
      const status = await this.integrations.getPagingWriteStatus(org.slug);
      await this.pagingLinks.draftRoomLinkNoteIfEligible(org.slug, incidentId, 'pagerduty', pdIncidentId, this.workspaceUrl(org.slug, incidentId), status.pagerDuty.writeEnabled);
    } catch (error) {
      this.logger.warn(`pagerduty room-link note draft skipped — org=${org.slug} incident=${incidentId}: ${(error as Error).message}`);
    }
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

    // 195-paging-sync (senior design review finding M7): the ONLY PD event type
    // this feature can produce a self-authored echo of — `PD_EVENT_TYPES` never
    // dispatches an ack here (`unsupported_event_type`, dropped before this
    // method), and "create" is out of scope for v1 (M2/M3) — is a `resolved`
    // caused by Landfall's own `pagerduty:resolve:<id>` write. Compared by ID,
    // never by email: PD's real `event.agent` is a `user_reference` (id + type),
    // it carries no email at all.
    if (type === PAGERDUTY_EVENT_TYPES.RESOLVED && (await this.isSelfAuthoredResolve(org, event))) {
      await this.record(org, 'pagerduty.event.ignored', 'allowed', {
        reason: 'self_authored_echo',
        pdEventType: event.eventType,
        pdIncidentId: event.data.id,
        incidentId,
      });
      return { status: 'self-authored-echo', incidentId, httpStatus: 200 };
    }

    await this.appendAtNextSeq(org, incidentId, type, {
      externalRef: { ...pdExternalRef(event) },
      occurredAt: event.occurredAt,
      pdStatus: event.data.status ?? null,
      pdUrgency: event.data.urgency ?? null,
      escalationPolicy: event.data.escalationPolicySummary ?? null,
    });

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

  /**
   * M7: is this `resolved` delivery caused by Landfall's own
   * `pagerduty:resolve:<id>` write? Compares `event.agent.id` (PD's real
   * `user_reference`) against the tenant's stored `writeAsUserId` (resolved
   * once, at write-enable time, from `writeAsEmail` via the read-only
   * `GET /users` endpoint — see `IntegrationsService.setPagingWriteEnabled`).
   * `false` whenever PD sends no `agent` at all, the tenant has no
   * `writeAsUserId` on file (writes were never enabled), or the ids differ — a
   * genuine human resolving directly in PagerDuty is never suppressed.
   */
  private async isSelfAuthoredResolve(org: TriggerOrg, event: PdWebhookEvent): Promise<boolean> {
    if (!event.agent?.id || !this.integrations) return false;
    try {
      const writeAsUserId = await this.integrations.getPagerDutyWriteAsUserId(org.slug);
      return Boolean(writeAsUserId) && writeAsUserId === event.agent.id;
    } catch {
      return false;
    }
  }

  /**
   * Appends at the next free seq, retrying the optimistic-concurrency 409 that
   * `IncidentsService.appendSystemEvent` raises when another writer took it.
   *
   * The retry is not optional here. `nextSeq()` reads `MAX(seq)` in its own
   * transaction and the append happens in an unrelated one — the advisory lock
   * taken in `decide()` released on commit and only ever covered the decision.
   * PagerDuty legitimately delivers two follow-ups for one incident seconds
   * apart (an `escalated` then a `resolved`), which the replay check does not
   * and must not dedupe, so two requests can compute the same next seq. Letting
   * the loser's `ConflictException` escape would return a 409 for an authentic
   * delivery — exactly the non-2xx this file's header forbids, because
   * PagerDuty retries it with backoff and eventually disables the subscription.
   *
   * Same shape and same bound as feature 040's `SelfMonService.appendAtNextSeq`.
   */
  private async appendAtNextSeq(
    org: TriggerOrg,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.incidents.appendSystemEvent(
          org.slug,
          incidentId,
          { type, expectedSeq: await this.nextSeq(org.id, incidentId), payload },
          'pagerduty',
        );
        return;
      } catch (error) {
        const conflict =
          error instanceof Error && /expectedSeq stale/i.test(error.message);
        if (!conflict || attempt === 2) {
          throw error;
        }
      }
    }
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
        `failed to audit ${action}: ${errorMessage(error)}`,
      );
    }
  }

  /** The workspace URL for a linked incident (used by the controller's body). */
  workspaceUrl(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl}/o/${slug}/incidents/${incidentId}`;
  }
}
