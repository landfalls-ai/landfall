// opsgenie-link.service.ts — the alert→incident index behind Opsgenie's
// open-or-attach decision (task #385, story #207, tasks.md T009).
//
// One question, asked on every delivery: "has THIS Opsgenie alert already opened
// a Landfall incident, and is that incident still open?" A `Create` for an alert
// nobody has seen opens a room; a `Create` for one we have seen attaches to it;
// an `Acknowledge`/`Close` for an alert with no link is accepted and ignored
// (FR-007). That is the whole surface — the dispatch itself lands in T013/T014.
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
  isOpenStatus,
  projectState,
  type ProjectableEvent,
} from '../incidents/incident-events';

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

@Injectable()
export class OpsgenieLinkService {
  constructor(private readonly prisma: PrismaService) {}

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
