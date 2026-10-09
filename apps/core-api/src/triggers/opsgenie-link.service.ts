// opsgenie-link.service.ts — the alert→incident index behind Opsgenie's
// open-or-attach decision (task #385, story #207, tasks.md T009).
//
// One question, asked on every delivery: "has THIS Opsgenie alert already opened
// a Landfall incident, and is that incident still open?" A `Create` for an alert
// nobody has seen opens a room; a `Create` for one we have seen attaches to it;
// an `Acknowledge`/`Close` for an alert with no link is accepted and ignored
// (FR-007). That is the whole surface — the dispatch itself lands in T013/T014.
//
// SINCE T020 (#396) this service also WRITES, in exactly one place:
// {@link OpsgenieLinkService.recordAction} appends an `opsgenie.alert.acknowledged`
// or `opsgenie.alert.closed` event to the room an alert is already linked to.
// That is the only method here that touches the timeline, and it reaches it
// through `IncidentsService.appendSystemEvent` — the same append every other
// system writer in this directory uses — rather than writing a `TimelineEvent`
// row itself. The index above stays a pure read.
//
// WHAT THIS TABLE IS. `OpsgenieAlertLink` is a DERIVED index, the same status as
// `IncidentMetrics`: droppable, rebuildable from the timeline's own
// `incident.triggered` payloads. It is never a second source of truth about an
// incident, and nothing reads it to learn anything except which room an alert id
// points at (data-model.md).
//
// WHY EVERY QUERY NAMES `tenant_id` EXPLICITLY, on top of RLS. `withTenant` sets
// the RLS GUC, but dev's `DATABASE_URL` is a Postgres superuser and superusers
// are exempt from RLS — so on the only environment this is verified against, the
// tenant predicate IS the isolation boundary, exactly as `PagerDutyWebhookService`
// spells out for the same reason. Opsgenie alert ids are not secret (they sit in
// alert URLs), so without it an organization holding a valid webhook secret for
// its OWN connection could name another organization's alert id and be told
// which of its rooms that alert opened.

import { Injectable } from '@nestjs/common';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  TRIGGER_EVENT_TYPES,
  type OpsgenieAlertActionPayload,
} from '@landfall/contracts';
import { OPSGENIE_WRITEBACK_ACTOR } from '@landfall/integrations';
import {
  isOpenStatus,
  projectState,
  type ProjectableEvent,
} from '../incidents/incident-events';
import { IncidentsService } from '../incidents/incidents.service';

/**
 * A re-point lost its race (or addressed no row of this tenant's).
 *
 * A named class rather than a bare `Error` so the one caller that must not
 * swallow it — `TriggersService.ingestOpsgenie`, running inside the incident's
 * own transaction — cannot be mistaken for handling a generic failure, and so
 * the 503 it becomes is traceable to a cause in the log.
 */
export class OpsgenieLinkConflictError extends Error {
  constructor(opsgenieAlertId: string) {
    super(
      `Opsgenie alert ${opsgenieAlertId} was re-linked concurrently; ` +
        'this delivery must be retried rather than open a second room.',
    );
    this.name = 'OpsgenieLinkConflictError';
  }
}

/** The row shape callers need; a subset of the Prisma model, by design. */
export interface OpsgenieLink {
  id: string;
  tenantId: string;
  opsgenieAlertId: string;
  incidentId: string;
  createdAt: Date;
}

/**
 * A transaction to run inside, when the caller already has one.
 *
 * Every method takes it optionally: passing one composes this work into the
 * caller's transaction (the open path MUST create the link in the same
 * transaction as the incident-creation write it accompanies, so a rollback
 * cannot leave a link pointing at an incident that was never committed);
 * omitting it opens a `withTenant` transaction of this method's own.
 */
type Tx = Prisma.TransactionClient;

/**
 * The two timeline event types {@link OpsgenieLinkService.recordAction} may
 * append, and no others.
 *
 * A union rather than a `string`, so "Acknowledge appends `acknowledged`, Close
 * appends `closed`, never the other type and never both" is settled by the
 * compiler at the call site instead of by a test hoping to catch a typo.
 */
export type OpsgenieActionEventType =
  | typeof TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_ACKNOWLEDGED
  | typeof TRIGGER_EVENT_TYPES.OPSGENIE_ALERT_CLOSED;

/**
 * The organization an action is recorded against.
 *
 * RECORDED DIVERGENCE from the task's stated signature, which passes a bare
 * `tenantId`. `IncidentsService.appendSystemEvent` is addressed by SLUG, not by
 * tenant id, and the tenant id is still needed for the sequence read — so a
 * `tenantId`-only parameter would force this service to look the organization
 * back up by id to recover a slug the caller had all along. Both values come
 * off the same object the guard already attached to the request (structurally
 * `OpsgenieOrg`), so nothing new is resolved and nothing is read from the body.
 * Declared locally rather than imported from the guard to keep this service
 * free of a dependency on the HTTP layer.
 */
export interface OpsgenieActionOrg {
  id: string;
  slug: string;
}

/**
 * What became of an Acknowledge/Close delivery.
 *
 * Structurally a subset of the controller's `OpsgenieIngestResponse`, so it
 * assigns straight into the HTTP answer without this service importing the
 * controller it is a collaborator of.
 */
export type OpsgenieActionRecord =
  | { outcome: 'recorded'; incidentId: string }
  | { outcome: 'ignored' }
  // 195-paging-sync (senior design review finding M6): a self-authored echo of
  // Landfall's own write — recognized, no timeline event, but distinguished
  // from the "no link at all" `ignored` case so the caller's audit trail names
  // the real reason rather than a misleading `no_linked_alert`.
  | { outcome: 'self-authored'; incidentId: string };

@Injectable()
export class OpsgenieLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * The incident this Opsgenie alert id is linked to within this tenant, or
   * `null` when the alert has never opened one.
   */
  async findLink(
    tenantId: string,
    opsgenieAlertId: string,
    tx?: Tx,
  ): Promise<OpsgenieLink | null> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.opsgenieAlertLink.findUnique({
        // The compound unique key carries the tenant id, so the tenant
        // predicate is part of the lookup itself rather than a filter applied
        // to a wider result — an unknown alert id and another tenant's alert id
        // are the same miss.
        where: {
          tenantId_opsgenieAlertId: { tenantId, opsgenieAlertId },
        },
      });
      return row ? toLink(row) : null;
    });
  }

  /**
   * Record that this Opsgenie alert opened this incident.
   *
   * Call it inside the same transaction as the incident-creation write (pass
   * `tx`). Rows are written once and never updated: a re-opened alert under the
   * same Opsgenie alert id after its incident closes is out of scope for this
   * story (data-model.md), and a `Create` that races itself is settled by the
   * `@@unique([tenantId, opsgenieAlertId])` constraint rather than by a
   * read-then-write this service could lose.
   */
  async createLink(
    tenantId: string,
    opsgenieAlertId: string,
    incidentId: string,
    tx?: Tx,
  ): Promise<OpsgenieLink> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.opsgenieAlertLink.create({
        data: { tenantId, opsgenieAlertId, incidentId },
      });
      return toLink(row);
    });
  }

  /**
   * The reverse of {@link findLink} (195-paging-sync, data-model.md §5): which
   * Opsgenie alert, if any, THIS incident is linked to. Read-only, no schema
   * change — `incidentId` is already a plain (non-unique) column. Used by the
   * room UI/draft path to know what an OG write should address, and by the
   * room-link-note at-most-once check's write-enable gate.
   */
  async findByIncident(tenantId: string, incidentId: string, tx?: Tx): Promise<OpsgenieLink | null> {
    return this.run(tenantId, tx, async (db) => {
      const row = await db.opsgenieAlertLink.findFirst({ where: { tenantId, incidentId } });
      return row ? toLink(row) : null;
    });
  }

  /**
   * Re-point an EXISTING link at a newly opened incident (story #207, task
   * #390) — the "the alert fired again after its incident was resolved" case.
   *
   * WHY THIS EXISTS AS A SECOND METHOD, and is not {@link createLink} made into
   * an upsert. The two callers want opposite things from a collision:
   *
   *   * `createLink` (no link yet) must FAIL on a clash. Two concurrent first
   *     `Create`s for one alert each open a room; letting the unique constraint
   *     throw turns the loser into the contract's 503, Opsgenie retries, and the
   *     retry attaches to the winner's room. An upsert there would quietly keep
   *     both rooms and point the alert at whichever committed last.
   *   * This method (link exists, its incident is closed) must SUCCEED, or the
   *     alert id is stuck pointing at a closed incident forever and every later
   *     `Create` opens yet another room — an incident storm on a re-firing
   *     alert.
   *
   * RECORDED DIVERGENCE from data-model.md, which says the row is "never
   * updated, only read". That clause cannot hold together with tasks.md T012
   * (issue #388), which requires a `Create` for an alert whose incident is no
   * longer open to open a genuinely NEW incident: the row would then have to
   * point at an incident that is not the current one, and the same comment's
   * own opening sentence already calls the row "which Landfall incident, if any,
   * a given Opsgenie alert id is CURRENTLY linked to". Updating it is what makes
   * that sentence true. Nothing is lost by the update: this table is a derived
   * index, and the alert→room history it is not keeping lives on the timeline,
   * which is the actual source of truth (Principle IV).
   *
   * WHY THIS IS A COMPARE-AND-SWAP AND NOT A PLAIN `update`. `expectedIncidentId`
   * is the incident the CALLER read a moment ago and judged closed, and the
   * update only applies while the row still says that. Without the predicate two
   * overlapping re-fire deliveries for one alert both read the closed incident,
   * both open a room, and both issue an unconditional write: under Postgres's
   * default READ COMMITTED the second blocks on the first's row lock, re-reads
   * the just-committed row, matches an unconditional `WHERE`, and overwrites —
   * with NO error. Two open incidents exist for one alert, the index names only
   * the last, and the first is orphaned beyond the reach of every future de-dup
   * check, since all of them key off this row. That is exactly the
   * duplicate-incident failure epic #189 names, reintroduced on the one path
   * `createLink`'s unique constraint does not cover.
   *
   * With the predicate the loser matches zero rows and throws
   * {@link OpsgenieLinkConflictError}, which rolls back its whole transaction —
   * including the incident it had just created, since {@link createLink}'s
   * caller runs both in one — and surfaces as the contract's 503. Opsgenie
   * retries, the retry finds the link pointing at the winner's OPEN incident,
   * and attaches. Identical shape to the collision `createLink` gets for free
   * from `@@unique([tenantId, opsgenieAlertId])`: the loser is refused, never
   * silently accepted.
   *
   * @param expectedIncidentId the incident this link pointed at when the caller
   *   read it; the swap applies only if that is still true.
   */
  async relinkAlert(
    tenantId: string,
    opsgenieAlertId: string,
    incidentId: string,
    expectedIncidentId: string,
    tx?: Tx,
  ): Promise<void> {
    return this.run(tenantId, tx, async (db) => {
      // `updateMany` rather than `update` because only `updateMany` accepts a
      // predicate beyond the unique key — and `@@unique([tenantId,
      // opsgenieAlertId])` still bounds it to at most one row, so "many" is a
      // Prisma spelling, not a wider blast radius. Tenant-scoped in the
      // predicate itself, exactly as `findLink` is: another tenant's alert id
      // addresses no row here.
      const { count } = await db.opsgenieAlertLink.updateMany({
        where: { tenantId, opsgenieAlertId, incidentId: expectedIncidentId },
        data: { incidentId },
      });
      if (count === 0) {
        // The row moved under us (a concurrent delivery won), was deleted, or
        // never belonged to this tenant. All three mean the same thing to the
        // caller: do not commit an incident this index will not point at.
        throw new OpsgenieLinkConflictError(opsgenieAlertId);
      }
    });
  }

  /**
   * Is the linked incident still open — i.e. may a `Create` attach to it?
   *
   * The answer comes from the timeline fold every other read of incident status
   * uses (`projectState` + {@link isOpenStatus}), NOT from a second notion of
   * "open" invented for this feature and not from the denormalized
   * `Incident.status` column, which is a cache of that same fold.
   *
   * An incident that does not exist in this tenant is not open. That is the
   * safe direction: the caller opens a fresh room rather than attaching to
   * something it cannot see.
   */
  async isIncidentOpen(
    tenantId: string,
    incidentId: string,
    tx?: Tx,
  ): Promise<boolean> {
    return this.run(tenantId, tx, async (db) => {
      const incident = await db.incident.findFirst({
        where: { id: incidentId, tenantId },
        select: { id: true },
      });
      if (!incident) return false;

      const rows = await db.timelineEvent.findMany({
        where: { incidentId, tenantId },
        orderBy: { seq: 'asc' },
        select: { type: true, payload: true },
      });
      return isOpenStatus(projectState(rows.map(toProjectable)).status);
    });
  }

  /**
   * Record that Opsgenie acknowledged or closed an alert, on the room that
   * alert is linked to (story #207, US2, tasks.md T020 / issue #396).
   *
   * TWO OUTCOMES, AND THE MISS IS THE COMMON ONE. A link hit appends the event
   * and answers `recorded`; a link MISS writes nothing from HERE — no timeline
   * event, no link row — and answers `ignored` (FR-007). Since T011/#427 the
   * caller turns that `ignored` into an audit row of its own, so the delivery
   * leaves a trail without this service growing a second kind of write; this
   * method stays the index plus one append. That is
   * not an error path: an Opsgenie account fires Acknowledge and Close on alerts
   * that never opened a Landfall room (they were acknowledged before anyone
   * looked, or they predate the integration), and refusing them would make
   * Opsgenie retry a delivery there is nothing to do with.
   *
   * WHAT THIS METHOD MUST NEVER DO, and the reason it is spelled out rather
   * than left to the diff: append `status.changed`, or otherwise move the
   * incident's own status (FR-008). "Opsgenie closed its alert" is a fact about
   * OPSGENIE. Whether the war room is resolved is a human's decision
   * (Principle V), and a `Close` that quietly resolved the incident would close
   * a room over people still working in it. The only writer reachable from here
   * is {@link appendAtNextSeq}, which appends one of the two event types in
   * {@link OpsgenieActionEventType} and nothing else.
   *
   * THE PAYLOAD IS THE FROZEN `OpsgenieAlertActionPayloadSchema` SHAPE, exactly
   * — `{opsgenieAlertId, actionAt}`. Notably absent is `actionAtSource` (the
   * marker PR #942 added to the NORMALIZED delivery saying whether `actionAt` is
   * Opsgenie's own timestamp or a receipt-time fallback). It is deliberately not
   * written here: widening a merged contract is not this task's, and the
   * redelivery de-dup below does not need it — see
   * {@link OpsgenieLinkService.appendActionState} for why the receipt-time case
   * degrades correctly on the payload alone.
   *
   * REDELIVERY IS IDEMPOTENT, AND STILL A SUCCESS (FR-011, task #398). Opsgenie
   * retries any delivery it did not see a 2xx for, so the same Acknowledge can
   * arrive twice for reasons that have nothing to do with the alert changing.
   * The second one appends NOTHING and still answers
   * `{outcome:'recorded', incidentId}` — an error would make Opsgenie retry a
   * delivery there is nothing left to do with, and eventually disable the
   * integration outright.
   */
  async recordAction(
    org: OpsgenieActionOrg,
    opsgenieAlertId: string,
    eventType: OpsgenieActionEventType,
    actionAt: string,
    /**
     * 195-paging-sync (M6): `normalized.actor` off the inbound payload. Checked
     * right after the link lookup (needed anyway, to name the incident on the
     * `self-authored` outcome) and BEFORE the existing `(type, opsgenieAlertId,
     * actionAt)` redelivery dedup below — that dedup cannot catch a
     * self-authored echo on its own, since `actionAt` genuinely differs between
     * a human's original action and Landfall's echo of it.
     */
    actor?: string,
  ): Promise<OpsgenieActionRecord> {
    const link = await this.findLink(org.id, opsgenieAlertId);
    if (!link) {
      // FR-007. Note what is NOT consulted: whether the incident is still open.
      // An Acknowledge on a room a human already resolved is still a true fact
      // about that room's alert, and dropping it would lose the record of an
      // alert that kept firing after someone declared it handled.
      return { outcome: 'ignored' };
    }
    if (actor === OPSGENIE_WRITEBACK_ACTOR) {
      return { outcome: 'self-authored', incidentId: link.incidentId };
    }

    const payload: OpsgenieAlertActionPayload = {
      opsgenieAlertId,
      actionAt,
    };
    await this.appendAtNextSeq(org, link.incidentId, eventType, payload);

    return { outcome: 'recorded', incidentId: link.incidentId };
  }

  /**
   * Appends at the next free seq — unless this exact action is already on the
   * timeline — retrying the optimistic-concurrency conflict
   * `IncidentsService.appendSystemEvent` raises when another writer took it.
   *
   * Same shape and same bound as `PagerDutyWebhookService.appendAtNextSeq` and
   * feature 040's `SelfMonService.appendAtNextSeq`, for the same reason:
   * {@link appendActionState} reads the timeline in its own transaction and the
   * append happens in an unrelated one, so two deliveries seconds apart — which
   * is precisely what an Acknowledge followed by a Close is — can compute the
   * same next seq. Letting the loser's conflict escape would surface as this
   * route's 503 for a delivery that was authentic and processable, and Opsgenie
   * retries a non-2xx with backoff before disabling the integration outright.
   *
   * THE DE-DUP CHECK IS INSIDE THE RETRY LOOP, NOT AHEAD OF IT, and that is
   * what makes it hold between replicas rather than only within one process.
   * Two copies of one redelivery landing on two replicas both read a timeline
   * without the event, both compute the same seq, and one loses the append; the
   * loser then re-reads — and now sees the winner's event, and skips. The check
   * a caller would have written once, before the loop, would let the loser
   * append a second copy on its retry.
   */
  private async appendAtNextSeq(
    org: OpsgenieActionOrg,
    incidentId: string,
    type: OpsgenieActionEventType,
    payload: OpsgenieAlertActionPayload,
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { nextSeq, alreadyRecorded } = await this.appendActionState(
        org.id,
        incidentId,
        type,
        payload,
      );
      if (alreadyRecorded) {
        // FR-011. A re-delivery, not a new fact — so there is nothing to write,
        // and the caller still answers `recorded`.
        return;
      }
      try {
        await this.incidents.appendSystemEvent(
          org.slug,
          incidentId,
          { type, expectedSeq: nextSeq, payload: { ...payload } },
          'opsgenie',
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

  /**
   * The two things the append path needs from the incident's own timeline, read
   * in ONE query: the next free sequence number, and whether this exact action
   * is already recorded there.
   *
   * WHY THIS REPLACED A `MAX(seq)` AGGREGATE RATHER THAN JOINING IT. The append
   * path already had to read this incident's timeline to compute `expectedSeq`;
   * widening that same read to carry `type` and `payload` answers the de-dup
   * question for free (FR-011's "no additional round-trip"). A separate dedup
   * table — or a second query against this one — would have cost a round-trip
   * per delivery on the hot path and added state to keep consistent with the
   * timeline, which is the actual source of truth (Principle IV). This mirrors
   * feature 048's `voice.segment` at-most-once check, which rides its own
   * append-path read exactly the same way, and `isIncidentOpen` above already
   * reads this incident's timeline in this shape.
   *
   * THE IDENTITY IS `(type, opsgenieAlertId, actionAt)` — the event type plus
   * the whole frozen payload. `actionAt` is Opsgenie's own action timestamp, so
   * a redelivery of one action carries the same value while a genuinely second
   * acknowledgement of a re-opened alert carries a later one, and the two are
   * distinguishable. When Opsgenie sends no timestamp at all the normalizer
   * degrades `actionAt` to receipt time (`actionAtSource: 'receipt'`), which
   * differs per delivery — so a redelivery in that case appends twice, exactly
   * as it does today. That is the honest outcome rather than a bug worked
   * around here: without a timestamp from Opsgenie nothing in the delivery can
   * tell a retry from a repeat, and collapsing them on the alert id alone would
   * silently drop the second, real acknowledgement of a flapping alert.
   */
  private async appendActionState(
    tenantId: string,
    incidentId: string,
    type: OpsgenieActionEventType,
    payload: OpsgenieAlertActionPayload,
  ): Promise<{ nextSeq: number; alreadyRecorded: boolean }> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.findMany({
        where: { incidentId, tenantId },
        select: { seq: true, type: true, payload: true },
      }),
    );

    let maxSeq = -1;
    let alreadyRecorded = false;
    for (const row of rows) {
      const seq = Number(row.seq);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
      if (!alreadyRecorded && row.type === type && isSameAction(row.payload, payload)) {
        alreadyRecorded = true;
      }
    }
    // An incident with no events yet starts at 0, as the aggregate this
    // replaced did — not at NaN and not at 1.
    return { nextSeq: maxSeq + 1, alreadyRecorded };
  }

  /**
   * Runs `fn` against the caller's transaction when there is one, and against a
   * `withTenant` transaction of its own when there is not. Either way the work
   * is tenant-scoped — there is no path through this service that touches the
   * database outside a tenant-set transaction.
   */
  private run<T>(
    tenantId: string,
    tx: Tx | undefined,
    fn: (db: Tx) => Promise<T>,
  ): Promise<T> {
    return tx ? fn(tx) : withTenant(this.prisma, tenantId, fn);
  }
}

/** Narrows a Prisma row to the shape this service publishes. */
function toLink(row: {
  id: string;
  tenantId: string;
  opsgenieAlertId: string;
  incidentId: string;
  createdAt: Date;
}): OpsgenieLink {
  return {
    id: row.id,
    tenantId: row.tenantId,
    opsgenieAlertId: row.opsgenieAlertId,
    incidentId: row.incidentId,
    createdAt: row.createdAt,
  };
}

/**
 * Is a timeline event's stored payload the SAME Opsgenie action as this
 * delivery — i.e. is this delivery a re-delivery of it?
 *
 * Compares the two fields the frozen `OpsgenieAlertActionPayloadSchema` has and
 * nothing else, field by field, rather than by serializing both sides: a JSON
 * round-trip through Postgres does not promise key order, so a string compare
 * would answer "different" for two byte-identical facts and let the duplicate
 * through. A stored payload that is not an object at all (a hand-written row,
 * an event from before the schema was frozen) is not a match — the safe
 * direction, since the only cost is appending an event the timeline may already
 * carry, versus silently dropping one it does not.
 */
function isSameAction(
  stored: unknown,
  delivery: OpsgenieAlertActionPayload,
): boolean {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
    return false;
  }
  const p = stored as Record<string, unknown>;
  return (
    p.opsgenieAlertId === delivery.opsgenieAlertId &&
    p.actionAt === delivery.actionAt
  );
}

/** A timeline row as the pure fold wants it (mirrors `IncidentsService`'s own). */
function toProjectable(row: {
  type: string;
  payload: unknown;
}): ProjectableEvent {
  const payload = row.payload;
  return {
    type: row.type,
    payload:
      payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {},
  };
}
