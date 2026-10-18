import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
// specs/20261010-cost-guardrails: the per-organization cap on incidents declared by hand.
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';
import {
  Prisma,
  PrismaService,
  resolveTenantIdBySlug,
  withTenant,
  type DbClient,
  type TimelineEvent as TimelineRow,
} from '@landfall/persistence';
import { AUTHORIZER, incidentObject, orgObject, type Authorizer } from '@landfall/auth';
import { OutboxService, type DomainEvent } from '@landfall/events';
import {
  isHumanOnlyEventType,
  type ActorType,
  type AppendEvent,
  type CreateIncident,
  type IncidentState as IncidentStateDto,
  type TimelineEvent as TimelineEventDto,
} from '@landfall/contracts';
import { randomUUID } from 'node:crypto';
import { SCRIBE_EVENT_TYPES } from '@landfall/scribe';
import {
  computeIncidentMetrics,
  DEFAULT_RESOLVED_STATUSES,
  isExcludedFromMetrics,
  rollupOrgMetrics,
  type IncidentMetrics,
  type MetricEvent,
  type OrgMetrics,
} from '@landfall/org-metrics';
import { AppConfigService } from '@landfall/config';
import { withSpan } from '@landfall/observability';
import { AnalyticsService } from '../analytics/analytics.service';
import { incidentResolvedEmail } from '@landfall/email-templates';
import { MailerService } from '../onboarding/mailer.service';
import { buildDemoIncidents } from '@landfall/simulation';
import {
  foldTileFields,
  isSyntheticTimeline,
  projectState,
  TILE_MARKER_EVENT_TYPES,
  type IncidentTileFields,
  type ProjectableEvent,
} from './incident-events';
import { formatIncidentDisplayId } from './incident-display-id';
import { encodeCursor } from './incident-cursor';
import {
  rebuildRollupRow,
  toLibraryMetrics,
  writeRollup,
  type RollupInput,
} from './incident-metrics.store';
import { RealtimePublisher } from '../realtime/realtime.publisher';
import { errorMessage } from '../common/error-message';
import { APPLIED_CHECK_EVENT_TYPES, appliedSourceSeq, checkAppliedExternallySource } from './applied-externally';
import { incidentListWhere, type IncidentListStatusFilter } from './incident-list-filter';

/** Bounded batch size for the one-time lazy backfill of pre-047 incidents (FR-013). */
const METRICS_BACKFILL_BATCH_SIZE = 50;

/** The SAME resolved-status vocabulary the metrics fold uses — the email must
 * fire exactly when the product's own read models call an incident resolved. */
const RESOLVED_STATUSES = new Set(DEFAULT_RESOLVED_STATUSES.map((s) => s.toLowerCase()));
function isResolvedStatus(status: string | null | undefined): boolean {
  return !!status && RESOLVED_STATUSES.has(status.toLowerCase());
}

/** Human-actor ids are user uuids; guests ('guest:…') and agent labels are not. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "1h 22m" — the shape the resolved email's hero promises. */
function fmtDurationMs(ms: number): string {
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** What the resolved-notification needs, captured INSIDE the append
 * transaction (where the freshly-folded timeline is at hand) and consumed
 * after commit — the email must never be able to fail the append. */
interface ResolvedNotice {
  number: number;
  title: string | null;
  severity: string | null;
  durationMs: number | null;
  participantCount: number;
  humanActorIds: string[];
}

/** The projected incident record returned by create / reads. */
export interface IncidentView {
  id: string;
  createdAt: string;
  /** Feature 031: stable, per-org human-readable number (never a raw uuid). */
  number: number;
  /** Feature 031: "{org name} {number}" — the id shown to users. */
  displayId: string;
  title: string | null;
  status: string | null;
  severity: string | null;
  /**
   * 639-incident-classification (FR-013, S5): the incident's classification,
   * present EVERYWHERE this view is — including `create()` — unlike the
   * `IncidentTileFields` group below. These two ride the same denormalized-
   * column path as `title`/`status`/`severity` above (Decision 5: they join
   * `refreshProjections`'/`listIncidents`'s existing `select`, not the
   * separate marker-event fold `IncidentTileFields` uses), so they behave
   * exactly like those three fields, not like `selfMonitoring`/`alertSource`
   * below. A freshly-created incident simply reads `category: null,
   * categoryConfirmed: false`, same as `title: null` does today.
   */
  category: string | null;
  categoryConfirmed: boolean;
  /**
   * The incident-tile fields ({@link IncidentTileFields}), present on LIST
   * responses only: `listIncidents` folds them from the page's creation-time
   * marker events so the org dashboard renders its per-row badges without a
   * `GET .../state` per row (which used to fire 50 concurrent requests per
   * page load and trip the deployed per-IP edge rate limit). Absent from
   * create/single reads — the war-room surfaces keep reading `/state`, which
   * remains the authoritative full projection.
   */
  selfMonitoring?: boolean;
  alertSource?: string | null;
  alertContext?: string | null;
  alertEntity?: { kind: string; id: string } | null;
  /**
   * True for a demo room (a `demo.marked { synthetic: true }` fold): the first-run
   * guided demo or a Demo sandbox run. The web shows it as a Demo pill.
   */
  synthetic?: boolean;
}

/**
 * The incident event backbone (US7, T070–T072).
 *
 * An incident is an append-only stream of {@link TimelineEvent} rows, totally
 * ordered per incident by `seq` and guarded by a UNIQUE(incident_id, seq)
 * constraint. That stream is the source of truth (FR-016/FR-031): the incident's
 * current state — and any historical state — is a pure fold over its events. On
 * every append we (1) enforce optimistic concurrency via the caller's
 * `expectedSeq`, (2) refresh the denormalized read-model columns from the fold,
 * and (3) enqueue a domain event on the transactional outbox — all in one
 * transaction so they commit atomically.
 */
@Injectable()
export class IncidentsService {
  private readonly logger = new Logger(IncidentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    @Inject(AUTHORIZER) private readonly authz: Authorizer,
    private readonly realtime: RealtimePublisher,
    private readonly mailer: MailerService,
    private readonly config: AppConfigService,
    private readonly analytics: AnalyticsService,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  /**
   * Creates an incident with an empty timeline under the org identified by
   * `slug`. Writes a best-effort OpenFGA tuple linking the incident to its
   * parent organization so incident-scoped policy checks can inherit org roles.
   *
   * `tx` (story #207, task #390) lets a caller that ALREADY holds a tenant-set
   * transaction have the incident row created inside it, so a write of its own
   * commits atomically with the incident or not at all. Opsgenie's open path is
   * the first such caller: its `OpsgenieAlertLink` row must never survive a
   * rolled-back incident, nor an incident exist without the link that stops the
   * next delivery for the same alert opening a second room.
   *
   * Passing it is otherwise a no-op — the same statements run in the same order
   * against the caller's transaction instead of one opened here — so every
   * existing caller keeps byte-identical behavior. The caller owns setting the
   * RLS GUC (i.e. its transaction came from `withTenant`); this method does not
   * re-set it, exactly as it does not open a second transaction.
   */
  /**
   * `source` (feature 102) records HOW the incident came to exist, for
   * analytics only — it changes no behaviour and is written to no column.
   *
   * It is a parameter rather than something derived here because at this point
   * the incident genuinely is not distinguishable: feature 036's guided-demo
   * seed marks itself with a `demo.marked` timeline event AFTER creation, and a
   * trigger-created incident looks identical to a hand-declared one. The old
   * browser call site papered over that by hardcoding `source: 'manual'` and
   * `is_demo: false`, which made both properties constants that could never
   * segment anything. Only the caller knows, so the caller says.
   */
  /**
   * `declared` (2026-09-28, room copy and declare): what the person entered in
   * the web's Declare dialog — a title, optionally a severity and a short
   * description. Read only for a `'manual'` create, where it rides the
   * declaration event below; the trigger and demo paths carry their own title
   * on their own seq-0 event and ignore it.
   */
  async create(
    slug: string,
    actor: string,
    tx?: Prisma.TransactionClient,
    source: 'manual' | 'trigger' | 'demo' = 'manual',
    declared?: CreateIncident,
    /**
     * A Demo sandbox room (specs/20261002-124029-practice-rooms): opened by the
     * trigger core, so its `source` is `'trigger'`, yet it never really happened.
     * For analytics only, like `source`: `incident.created` reports `is_demo: true`.
     */
    synthetic = false,
  ): Promise<IncidentView> {
    const org = await this.resolveOrg(slug);
    const tenantId = org.id;
    // specs/20261010-cost-guardrails: only an incident a PERSON declares is capped. A trigger (a
    // monitoring webhook), the demo seed and a practice room are never refused here: incident intake
    // must keep working when an organization is busy, which is the whole point of the product. What an
    // alert storm can spend is bounded by the diagnosis caps instead, which stop the AI and leave the
    // incident open.
    if (source === 'manual') await this.guardrails?.assertIncidentAllowed(tenantId, actor);
    // Resolved BEFORE the transaction opens: `users` is a global table (no RLS
    // concern) and a slow profile read must not hold the org-counter row lock.
    const declarationPayload =
      source === 'manual' ? await this.declarationPayload(actor, declared) : {};

    const createIncident = async (tx: Prisma.TransactionClient) => {
      // Feature 031: allocate the next per-org number atomically. The row-locked
      // increment on the org row serializes concurrent creations within the org
      // (distinct numbers, no read-then-write race — FR-002/FR-006); orgs are
      // independent, so numbering is tenant-isolated (FR-004).
      const bumped = await tx.organization.update({
        where: { id: tenantId },
        data: { incidentCounter: { increment: 1 } },
        select: { incidentCounter: true },
      });
      const created = await tx.incident.create({
        data: { tenantId, number: bumped.incidentCounter },
      });

      // Feature 047 (FR-003): seed the metrics rollup for this incident, in
      // the SAME transaction, so an incident with no events is still counted
      // in totalIncidents — the fold of an empty timeline (lastSeq = -1).
      await tx.incidentMetrics.create({
        data: {
          incidentId: created.id,
          tenantId,
          lastSeq: -1n,
          open: true,
          excludedFromMetrics: false,
        },
      });

      // Feature 20260904-095747 (US5, FR-021, research.md R6): a hand-declared
      // incident gets its declaration as its FIRST event, in the SAME
      // transaction as the row — so the governance projection's
      // `status.declaredAt` / "Incident declared" point (folded from
      // `incident.opened` or `incident.triggered`, `libs/vetting/src/
      // governance.ts`) exists for a web-declared incident exactly as it does
      // for a trigger-created one, and the row can never commit without it
      // (Constitution IV). Only `'manual'` declares here: the trigger path
      // appends its own `incident.triggered` at seq 0 (`triggers.service.ts`,
      // `selfmon.service.ts`) and the demo paths append `demo.marked` /
      // their scenario's own `incident.opened` at seq 0 (`DemoSeedService`,
      // `seedDemoIncidents` below) — declaring for them would collide on
      // UNIQUE(incident_id, seq) and double-declare. 2026-09-28: the web's
      // Declare dialog now sends a title (and optionally a severity and a
      // description), and the declarer's display name is stamped the way the
      // human-only events stamp theirs, so the room can say who declared it
      // and what it is about. The projection already folds `title` and
      // `severity` from this event. An empty body still yields a bare payload
      // (plus the name); `appendEventInTx` stamps `number` into it.
      const declaration =
        source === 'manual'
          ? await this.appendEventInTx(
              tx,
              tenantId,
              created.id,
              { type: 'incident.opened', expectedSeq: 0, payload: declarationPayload },
              'human',
              actor,
            )
          : null;

      return { created, declaration };
    };

    // The ONLY difference the parameter makes: whose transaction the writes
    // above land in. Everything after this point — the FGA tuple, the log line,
    // the returned view — is identical either way, and deliberately stays
    // OUTSIDE the transaction so a slow/down FGA cannot hold a row lock on the
    // organization counter.
    const { created: incident, declaration } = tx
      ? await createIncident(tx)
      : await withTenant(this.prisma, tenantId, createIncident);

    // `appendEventInTx` runs none of `appendInternal`'s post-commit effects
    // (`postgres-context-driver.ts` records the same limitation). For an
    // `incident.opened` the only one that applies is the realtime fan-out —
    // the resolved-email notice is `status.changed`-only and the displayName
    // stamp is `chat.message`/human-only-only — so it is reproduced here,
    // after the commit, the way `appendInternal` does it. It is best-effort
    // and, at declare time, mostly moot: the incident id does not exist until
    // this method returns, so no socket can have subscribed to its room yet,
    // and the web's first load of the war room reads the committed timeline.
    // When the CALLER owns the transaction we cannot know when (or whether) it
    // commits, so nothing is published; the event is still durable and is
    // read on first load. No live caller does this for `'manual'` today —
    // the only `tx`-passing caller is the trigger path.
    if (declaration && !tx) {
      this.realtime.publishIncidentEvent(tenantId, incident.id, declaration.event);
    }

    // Best-effort: a down FGA never breaks incident creation (mirrors org
    // creation). `incident:<id> parent organization:<tenantId>`.
    await this.authz.writeTuples([
      {
        user: orgObject(tenantId),
        relation: 'parent',
        object: incidentObject(incident.id),
      },
    ]);

    this.logger.debug(`Incident ${incident.id} created (actor=${actor})`);
    // Feature 102 (US2/US4). `is_demo` is derived from `source` rather than
    // passed separately, so the two can never disagree.
    //
    // Attributed to a person whenever one is known. On the trigger and
    // self-monitoring paths `actor` is a service identifier, not an account id,
    // and pseudonymising it would invent an analytics "person" who is a piece
    // of software and then attribute real activity to them, those stay
    // anonymous deliberately. The demo path is different: DemoSeedService
    // passes the new organization owner as `actor` (a real account id), and
    // dropping it here was why most `incident.created` events in the live
    // project belonged to a person literally named "anonymous" (2026-08-17
    // analytics fix, roughly seven of ten organizations are demo-seeded).
    this.analytics.capture(source === 'trigger' ? null : actor, 'incident.created', {
      source,
      is_demo: source === 'demo' || synthetic,
    });
    return this.toIncidentView(incident, org.name);
  }

  /**
   * The `incident.opened` payload for a hand-declared incident: the declared
   * title / severity / description (each only when given), and the declarer's
   * display name. The name is read from the global `users` table, falling back
   * to the email's local part like `appendEvent`'s chat stamp (a room never prints a full address); a failed read only omits it
   * (the event's own `actorId` still records who declared).
   */
  private async declarationPayload(
    actor: string,
    declared?: CreateIncident,
  ): Promise<Record<string, unknown>> {
    const payload: Record<string, unknown> = {};
    if (declared?.title) payload['title'] = declared.title;
    if (declared?.severity) payload['severity'] = declared.severity;
    if (declared?.description) payload['description'] = declared.description;
    let displayName: string | undefined;
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: actor },
        select: { displayName: true, email: true },
      });
      displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || undefined;
    } catch {
      displayName = undefined;
    }
    if (displayName) payload['displayName'] = displayName;
    return payload;
  }

  /**
   * Appends an event to an incident's timeline with optimistic concurrency.
   *
   * `expectedSeq` is the next seq the caller believes is free; it is written
   * verbatim. A concurrent writer that already took that seq trips the
   * UNIQUE(incident_id, seq) constraint (Prisma P2002) and we translate that to
   * a 409 so the caller re-reads and retries. In the same transaction we refold
   * the read-model and enqueue the outbox event, so state, read-model and event
   * all commit together (FR-018/FR-036).
   */
  async appendEvent(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actor: string,
  ): Promise<TimelineEventDto> {
    // #1305: stamp the sender's display name onto human chat messages at
    // append time — the same pattern participant events already use — so the
    // feed never has to render a raw actor-id fragment (feature 024's "never
    // a raw UUID" guardrail). Server-stamped from the session's own actor;
    // any client-supplied value is overwritten so a sender cannot label a
    // message with someone else's name. (`users` is a global table — this is
    // not a tenant-scoped read, so no RLS concern.)
    // Feature 20260817-095429: the same stamp on the human-only decision events
    // (resolve/reopen, pin/unpin, applied-externally) so their system lines can
    // name who acted without a second lookup.
    // 2026-09-28 (room copy and declare), PR review: the client's own
    // `displayName` is dropped FIRST, whether or not the lookup finds one. It
    // used to survive a failed or empty lookup, so "overwritten" held only
    // when the profile read succeeded. `incident.opened` is human-only now,
    // so the room's "<name> declared this incident" is always the server's
    // word for who appended it.
    if (dto.type === 'chat.message' || isHumanOnlyEventType(dto.type)) {
      const user = await this.prisma.user
        .findUnique({ where: { id: actor }, select: { displayName: true, email: true } })
        .catch(() => null);
      const displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || undefined;
      const payload: Record<string, unknown> = { ...(dto.payload ?? {}) };
      delete payload['displayName'];
      if (displayName) payload['displayName'] = displayName;
      dto = { ...dto, payload };
    }
    // 2026-09-28: a record that a suggestion was applied outside Landfall must
    // name a real, still-current suggestion in THIS incident (Beacon's or any
    // agent's). One targeted read of the suggestion events from `sourceSeq`
    // on, for this event type only.
    if (dto.type === 'remediation.applied-externally') {
      dto = await this.checkAppliedExternally(slug, incidentId, dto);
    }
    const appended = await this.appendInternal(slug, incidentId, dto, 'human', actor);
    // 20260903-223324 (suggest-only remediation): the human's record that a
    // suggestion was applied outside Landfall is the funnel step that replaced
    // `agent_action.approved`. Captured after the durable append, never before.
    if (dto.type === 'remediation.applied-externally') {
      this.analytics.capture(actor, 'remediation.applied_externally', {
        with_note: typeof (dto.payload as Record<string, unknown> | undefined)?.['note'] === 'string',
      });
    }
    return appended;
  }

  /** See `applied-externally.ts`: reads the suggestion the record names, and
   * every suggestion after it (a later version of the same Beacon lane
   * replaces it) and every record after it (2026-09-28 merge review: a
   * suggestion is recorded as applied once), and checks the record against
   * them. The append that follows is OCC-checked on `expectedSeq`, so a
   * re-proposal or another person's record landing between this read and that
   * append is a seq conflict the client retries into this check. */
  private async checkAppliedExternally(slug: string, incidentId: string, dto: AppendEvent): Promise<AppendEvent> {
    const sourceSeq = appliedSourceSeq(dto.payload as Record<string, unknown> | undefined);
    if (sourceSeq === undefined) {
      throw new BadRequestException('sourceSeq must name a suggestion in this incident');
    }
    const tenantId = await this.resolveTenantId(slug);
    const rows = await this.getTimelineByTenant(tenantId, incidentId, undefined, APPLIED_CHECK_EVENT_TYPES, sourceSeq - 1);
    const source = rows.find((e) => e.seq === sourceSeq);
    const later = rows.filter((e) => (e.seq ?? -1) > sourceSeq);
    return checkAppliedExternallySource(dto, source, later);
  }

  /**
   * Appends a **system-actor** event to an incident's timeline (feature 002).
   * Same append-only, optimistic-concurrency, refold + outbox + realtime path as
   * {@link appendEvent}, but records `actorType=system` and `actorId=<source>`
   * (e.g. `datadog`/`cloudwatch`/a user id) so machine-originated timeline
   * entries (trigger, threshold, change) are attributed distinctly from humans.
   */
  async appendSystemEvent(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actorId: string,
  ): Promise<TimelineEventDto> {
    return this.appendInternal(slug, incidentId, dto, 'system', actorId);
  }

  /**
   * Transaction-scoped append core (feature 117, research.md R2/R3): the
   * actual existence check, insert, refold, and outbox enqueue — takes an
   * ALREADY-OPEN transaction and a resolved `tenantId`, never a slug. Exists
   * so `PostgresContextDriver.append()` can make its OWN idempotency-table
   * work (a separate small table this insert knows nothing about) atomic
   * with this insert, inside ONE `withTenant` transaction it opens itself —
   * calling the public, slug-based `appendEvent()` would have opened a
   * SECOND, independent transaction with a real crash-between-them window
   * (research.md R2's own incident-and-fix narrative). `appendInternal`
   * below is now a thin wrapper over this: open one transaction, commit,
   * then run the post-commit effects — every existing caller of the public
   * `appendEvent()`/`appendSystemEvent()` keeps its exact current behavior,
   * unaffected by this split.
   */
  async appendEventInTx(
    tx: DbClient,
    tenantId: string,
    incidentId: string,
    dto: AppendEvent,
    actorType: ActorType,
    actorId: string,
  ): Promise<{ event: TimelineEventDto; resolvedNotice: ResolvedNotice | null }> {
    // Hardening pass (issue #167, FR-007): this is the single seam every
    // timeline-append path passes through — including PostgresContextDriver's
    // own append (its docblock records calling this directly to keep the CXI
    // idempotency write in the same transaction), so wrapping it here covers
    // both.
    return withSpan(
      'incidents.appendEventInTx',
      async () => this.appendEventInTxImpl(tx, tenantId, incidentId, dto, actorType, actorId),
      { 'incident.id': incidentId, 'tenant.id': tenantId },
    );
  }

  private async appendEventInTxImpl(
    tx: DbClient,
    tenantId: string,
    incidentId: string,
    dto: AppendEvent,
    actorType: ActorType,
    actorId: string,
  ): Promise<{ event: TimelineEventDto; resolvedNotice: ResolvedNotice | null }> {
    const existing = await tx.incident.findUnique({
      where: { id: incidentId },
      select: { id: true, number: true, status: true },
    });
    if (!existing) {
      throw new NotFoundException(`Incident not found: ${incidentId}`);
    }

    // Feature 031: stamp the stable per-org number into the `incident.opened`
    // payload so the id is event-sourced/replayable (Principle IV). Callers
    // need not know the number — it is authoritative on the incident row.
    const payload: Record<string, unknown> =
      dto.type === 'incident.opened'
        ? { ...dto.payload, number: existing.number }
        : dto.payload;

    const created = await tx.timelineEvent.create({
      data: {
        tenantId,
        incidentId,
        seq: BigInt(dto.expectedSeq),
        type: dto.type,
        actorType,
        actorId,
        payload: payload as Prisma.InputJsonValue,
      },
    });

    // Refresh both derived projections by refolding the full stream
    // (including the event just appended) — authoritative from the stream.
    const { state, rows } = await this.refreshProjections(tx, incidentId, tenantId);

    // A HUMAN decided this incident is resolved (Principle V — status
    // changes only ever arrive as explicit `status.changed` appends); the
    // email is a notification of that decision, on the open→resolved
    // TRANSITION only. `existing.status` is the fold as of BEFORE this
    // event (the previous refresh wrote it), so a repeat resolved append
    // is not a transition and sends nothing.
    //
    // Never for a demo room (specs/20261002-124029-practice-rooms, FR-026): an
    // incident that never happened sends nothing outside the product. `rows` is
    // the full stream this append just refolded, so the marker is at hand.
    let resolvedNotice: ResolvedNotice | null = null;
    if (
      dto.type === 'status.changed' &&
      !isResolvedStatus(existing.status) &&
      isResolvedStatus(state.status) &&
      !isSyntheticTimeline(rows)
    ) {
      const participants = new Set<string>();
      const humanActorIds = new Set<string>();
      for (const row of rows) {
        if (row.actorType === 'system') continue;
        participants.add(`${row.actorType}:${row.actorId}`);
        if (row.actorType === 'human') humanActorIds.add(row.actorId);
      }
      const first = rows[0]?.occurredAt ?? null;
      const last = rows[rows.length - 1]?.occurredAt ?? null;
      resolvedNotice = {
        number: existing.number,
        title: state.title ?? null,
        severity: state.severity ?? null,
        durationMs: first && last ? last.getTime() - first.getTime() : null,
        participantCount: participants.size,
        humanActorIds: [...humanActorIds],
      };
    }

    const event: DomainEvent = {
      id: randomUUID(),
      tenantId,
      type: dto.type,
      streamKey: `incident:${incidentId}`,
      seq: dto.expectedSeq,
      actorType,
      actorId,
      payload: { incidentId, ...payload },
      occurredAt: created.occurredAt.toISOString(),
    };
    await this.outbox.enqueue(tx, event);

    return { event: this.toTimelineDto(created), resolvedNotice };
  }

  /** Shared append core for {@link appendEvent} / {@link appendSystemEvent} —
   * a thin wrapper over {@link appendEventInTx}: resolve the org, open ONE
   * transaction, commit, then run the post-commit effects (realtime,
   * resolved-email) exactly as before this feature's split. */
  private async appendInternal(
    slug: string,
    incidentId: string,
    dto: AppendEvent,
    actorType: ActorType,
    actorId: string,
  ): Promise<TimelineEventDto> {
    const org = await this.resolveOrg(slug);
    const tenantId = org.id;

    let result: { event: TimelineEventDto; resolvedNotice: ResolvedNotice | null };
    try {
      result = await withTenant(this.prisma, tenantId, (tx) =>
        this.appendEventInTx(tx, tenantId, incidentId, dto, actorType, actorId),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('expectedSeq stale, retry');
      }
      throw error;
    }

    // Fan out the committed event to realtime subscribers (US8, FR-033/FR-034).
    // Best-effort: the publisher swallows its own errors, so a realtime failure
    // never fails the append that already committed.
    this.realtime.publishIncidentEvent(tenantId, incidentId, result.event);

    // After commit, best-effort: the notification can never fail (or roll
    // back) the append that already happened.
    if (result.resolvedNotice) {
      await this.sendIncidentResolvedEmails(org.name, slug, incidentId, result.resolvedNotice);
    }

    return result.event;
  }

  /**
   * "Land in sight" (feature 048 follow-up) — the resolved wrap-up email, to
   * every human who took part in the incident's timeline (the creator's
   * `incident.opened` makes them a participant by construction). The template
   * shipped with feature a283fcf but nothing ever sent it. Best-effort twice
   * over: this method swallows its own lookup failures, and MailerService
   * swallows delivery failures.
   */
  private async sendIncidentResolvedEmails(
    orgName: string,
    slug: string,
    incidentId: string,
    notice: ResolvedNotice,
  ): Promise<void> {
    try {
      // Guests ('guest:…') and any non-uuid actor ids have no account/email.
      const ids = notice.humanActorIds.filter((id) => UUID_RE.test(id)).slice(0, 20);
      if (ids.length === 0) return;
      // Users are not tenant-scoped (same read the invitations accept path does).
      const users = await this.prisma.user.findMany({
        where: { id: { in: ids } },
        select: { email: true },
      });
      if (users.length === 0) return;

      // The link opens a page of the web app, so it is built on the web
      // address. `publicBaseUrl` is the API's host, where `/?postmortem=1`
      // is not a page: the emailed link was dead on every deployed env.
      const base = this.config.webBaseUrl.replace(/\/$/, '');
      const email = incidentResolvedEmail({
        postmortemUrl: `${base}/?postmortem=1&slug=${encodeURIComponent(slug)}&incident=${encodeURIComponent(incidentId)}`,
        displayId: formatIncidentDisplayId(orgName, notice.number),
        title: notice.title,
        severity: notice.severity,
        duration: notice.durationMs !== null ? fmtDurationMs(notice.durationMs) : null,
        participantCount: notice.participantCount,
      });
      for (const user of users) {
        await this.mailer.send(user.email, email);
      }
    } catch (error) {
      this.logger.warn(
        `Could not send incident-resolved email for ${incidentId}: ${
          errorMessage(error)
        }`,
      );
    }
  }

  /**
   * Returns the incident's timeline ordered by `seq`, optionally truncated to
   * events with `seq <= throughSeq` (for replay).
   */
  async getTimeline(
    slug: string,
    incidentId: string,
    throughSeq?: number,
  ): Promise<TimelineEventDto[]> {
    const tenantId = await this.resolveTenantId(slug);
    return this.getTimelineByTenant(tenantId, incidentId, throughSeq);
  }

  /**
   * Transaction-opening, tenantId-keyed read core (feature 117, research.md
   * R2/R9) — what {@link getTimeline} becomes a thin slug-resolving wrapper
   * over. Exists because `ContextDriver.read()`/`head()` only ever have a
   * resolved `ContextScope{tenantId, incidentId}` (FR-013 — the driver never
   * resolves a slug itself), and preserves `getTimeline`'s existing
   * `assertIncidentExists` 404 for both callers identically.
   *
   * `types`, added post-merge (Fable review, research.md R13): a WHERE-clause
   * type filter, pushed down to `loadTimeline` — restores feature 116's own
   * targeted-query optimization (D5) for `ContextDriver.read(scope, {types})`,
   * which `PostgresContextDriver` uses for `EdgeService.grant()`'s join-grant
   * check instead of loading the full timeline on every heartbeat/contribute.
   */
  async getTimelineByTenant(
    tenantId: string,
    incidentId: string,
    throughSeq?: number,
    types?: readonly string[],
    sinceSeq?: number,
  ): Promise<TimelineEventDto[]> {
    const rows = await withTenant(this.prisma, tenantId, async (tx) => {
      await this.assertIncidentExists(tx, incidentId);
      return this.loadTimeline(tx, incidentId, throughSeq, types, sinceSeq);
    });

    return rows.map((row) => this.toTimelineDto(row));
  }

  /**
   * The timeline SINCE a cursor — `seq > sinceSeq`, in order (Landfall Edge
   * T037; `contracts/control-plane.md` §4.3).
   *
   * ⚠️ THIS IS A PERFORMANCE FIX WITH A REAL NUMBER BEHIND IT.
   * `realtime.gateway.ts`'s `onResync` used to load the WHOLE timeline and
   * filter it in JavaScript, one `client.emit` per event. One real incident in
   * this repository produced **2,034 timeline events with 3 agents**, and
   * FR-008's automatic capture only increases that — so a responder whose VPN
   * blinked was costing a full-table read and two thousand round trips through
   * the event loop to recover the four events they had missed.
   *
   * The `types` predicate added for `EdgeService.grant()`'s join-grant check is
   * both the precedent and the shape; this is the same push-down for the other
   * axis.
   */
  async getTimelineSince(
    slug: string,
    incidentId: string,
    sinceSeq: number,
  ): Promise<TimelineEventDto[]> {
    const tenantId = await this.resolveTenantId(slug);
    return this.getTimelineByTenant(tenantId, incidentId, undefined, undefined, sinceSeq);
  }

  /**
   * Returns the incident's projected state — the fold over its timeline. With
   * `throughSeq` it returns the historical state as-of that point (FR-031),
   * authoritative from the stream rather than the denormalized columns.
   */
  async getState(
    slug: string,
    incidentId: string,
    throughSeq?: number,
  ): Promise<IncidentStateDto> {
    const org = await this.resolveOrg(slug);
    const { rows, number } = await withTenant(this.prisma, org.id, async (tx) => {
      const incident = await tx.incident.findUnique({
        where: { id: incidentId },
        select: { id: true, number: true },
      });
      if (!incident) {
        throw new NotFoundException(`Incident not found: ${incidentId}`);
      }
      return {
        rows: await this.loadTimeline(tx, incidentId, throughSeq),
        number: incident.number,
      };
    });

    const state = projectState(rows.map(toProjectable));
    // Feature 031: surface the stable number + human-readable id so the web
    // header shows "{org name} {number}" and never a raw uuid (FR-001/FR-021).
    // Prefer the event-sourced number; fall back to the authoritative column.
    const resolvedNumber = state.number ?? number;
    return {
      incidentId,
      throughSeq,
      state: {
        ...state,
        number: resolvedNumber,
        displayId: formatIncidentDisplayId(org.name, resolvedNumber),
      },
    };
  }

  /**
   * Seeds a set of demo incidents for the tenant (feature 019c) so the org
   * dashboard is explorable on day one. Writes through the normal create/append
   * path (each event is a real, ordered, audited timeline append) — the demos are
   * indistinguishable from real incidents to every read model. Best-effort per
   * incident: a failure on one does not abort the rest. Returns the created ids.
   */
  async seedDemoIncidents(slug: string, actorUserId: string): Promise<string[]> {
    const demos = buildDemoIncidents();
    const created: string[] = [];
    for (const demo of demos) {
      try {
        // `'demo'`, not the `'manual'` default: each scenario's first event
        // is its own `incident.opened` at seq 0 (`@landfall/simulation`), and
        // a `'manual'` create now declares at seq 0 itself (FR-021 above),
        // which would collide. These are demo incidents, so the analytics
        // `source`/`is_demo` this feeds are also now truthful for them.
        const incident = await this.create(slug, actorUserId, undefined, 'demo');
        let seq = 0;
        for (const ev of demo.events) {
          await this.appendEvent(slug, incident.id, { type: ev.type, expectedSeq: seq, payload: ev.payload }, actorUserId);
          seq += 1;
        }
        created.push(incident.id);
      } catch (err) {
        this.logger.warn(`demo-seed: skipped an incident for ${slug}: ${(err as Error).message}`);
      }
    }
    return created;
  }

  /**
   * Lists the tenant's incidents (feature 019c), keyset-paginated (feature
   * 047/#122) by `Incident.number` descending — a TOTAL order within the
   * tenant (`@@unique([tenantId, number])`, feature 031), unlike the previous
   * `createdAt desc` ordering, which ties on same-millisecond creation and so
   * cannot back a stable cursor. Read-only over the denormalized read-model
   * columns; no timeline replay needed for a listing.
   *
   * Fetches `limit + 1` rows as an "is there a next page?" probe, then slices
   * it off — `nextCursor` is emitted only when the probe row came back, so
   * its absence is an exact end-of-list signal (FR-018), not a heuristic.
   *
   * The incident-tile fields (self-monitoring badge + alert source/context/
   * entity) ride on each item, folded from ONE batched read of the page's
   * marker events (`TILE_MARKER_EVENT_TYPES` — a few creation-time rows per
   * incident, not a timeline replay). Before this, the dashboard fetched
   * `GET .../:id/state` once per visible row for exactly these fields: 50
   * concurrent requests per page load, which alone tripped the deployed
   * per-IP edge rate limit (60 req/10s) and surfaced in the browser as
   * spurious CORS/429 failures that also took down the realtime socket.
   */
  async listIncidents(
    slug: string,
    opts: { limit: number; cursorNumber?: number; status?: IncidentListStatusFilter; q?: string },
  ): Promise<{ items: IncidentView[]; nextCursor: string | null }> {
    const org = await this.resolveOrg(slug);
    const { rows, markerRows } = await withTenant(this.prisma, org.id, async (tx) => {
      const rows = await tx.incident.findMany({
        // The explicit tenantId predicate is not redundant with RLS: dev's
        // DATABASE_URL is a Postgres superuser, exempt from RLS, so on the
        // only environment this is verified against, this filter IS the
        // isolation boundary (specs/OPEN-WORK.md; same posture as feature
        // 042's incident-reader.ts).
        // specs/20261018-ui-overhaul (R8): the optional Open / Closed / All view
        // and search narrow this same predicate (incident-list-filter.ts).
        where: incidentListWhere(org.id, opts),
        select: {
          id: true,
          createdAt: true,
          number: true,
          title: true,
          status: true,
          severity: true,
          // 639-incident-classification (M1): without this, `toIncidentView`
          // below has nothing to read — see its param type's comment.
          category: true,
          categoryConfirmed: true,
        },
        orderBy: { number: 'desc' },
        take: opts.limit + 1,
      });
      // Marker events for the PAGE only (the probe row never renders, so its
      // tile is never needed). `seq asc` keeps per-incident fold order right.
      const pageIds = rows.slice(0, opts.limit).map((r) => r.id);
      const markerRows =
        pageIds.length === 0
          ? []
          : await tx.timelineEvent.findMany({
              where: {
                tenantId: org.id,
                incidentId: { in: pageIds },
                type: { in: [...TILE_MARKER_EVENT_TYPES] },
              },
              select: { incidentId: true, type: true, payload: true },
              orderBy: { seq: 'asc' },
            });
      return { rows, markerRows };
    });

    const markersByIncident = new Map<string, ProjectableEvent[]>();
    for (const row of markerRows) {
      const events = markersByIncident.get(row.incidentId) ?? [];
      events.push({ type: row.type, payload: (row.payload ?? {}) as Record<string, unknown> });
      markersByIncident.set(row.incidentId, events);
    }
    const tileFor = (id: string): IncidentTileFields | undefined => {
      const events = markersByIncident.get(id);
      return events ? foldTileFields(events) : undefined;
    };

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const nextCursor = hasMore ? encodeCursor(page[page.length - 1]!.number) : null;

    return {
      items: page.map((r) => ({ ...this.toIncidentView(r, org.name), ...tileFor(r.id) })),
      nextCursor,
    };
  }

  /**
   * Org operational-metrics rollup (feature 019b; feature 047/#122 changed
   * where the numbers come from, never what they are): MTTR/MTTA + incident
   * counts, read from the derived per-incident `incident_metrics` projection
   * rather than by folding every incident's full timeline on every call. The
   * projection is refreshed synchronously inside the append transaction
   * (see {@link refreshProjections}), so there is no eventual-consistency
   * window here. Incidents that predate the projection (no row yet) are
   * folded and persisted transparently, once, on this read (FR-013).
   *
   * Feature 036 FR-013 / feature 040 FR-015: the guided-demo incident and
   * self-monitoring incidents are excluded from every org-level metric —
   * recorded on the rollup as `excludedFromMetrics` by {@link
   * isExcludedFromMetrics} — for different reasons (the demo incident never
   * happened; a self-monitoring incident happened to Landfall's own
   * infrastructure, not the customer's). Both stay in the incident LISTING;
   * only the metrics exclude them.
   *
   * `20260826-org-metrics-clarity` FR-006/M1: this same lazy-backfill path
   * also self-heals a row that WAS already folded, but under the pre-fix
   * `computeIncidentMetrics` (no `incident.triggered` status branch) — such
   * a row has a real `lastSeq` yet `status: null` for an incident that is
   * genuinely `open`. Rejected alternatives (senior design review M1):
   * (a) an `OnModuleInit` sweep — an unconditional full-tenant scan on every
   * process boot is disproportionate to a fix this narrow, and no existing
   * `BACKGROUND_ROLES` role is metrics-shaped; (b) a standalone
   * `ts-node`/nx script — means standing up a second core-api process on the
   * single t4g.small prod box, a real operational cost given that box's
   * documented fragility (`dev-deploy-outage-2026-09-05`) for a fix this
   * cheap. Re-folding an UNCHANGED timeline is idempotent (identical
   * `lastSeq`, so {@link writeRollup}'s monotonic guard still accepts the
   * write) and self-limiting: once healed, `status` is non-null and this
   * branch never revisits that row again. The one case that re-folds on
   * every read forever is an incident with neither `incident.opened` nor
   * `incident.triggered` — `status` staying `null` there is documented,
   * correct behavior (spec.md Edge Cases: "should not exist"), expected to
   * be an empty set in practice, so the wasted re-fold is a non-issue.
   */
  async getOrgMetrics(slug: string): Promise<OrgMetrics> {
    const tenantId = await this.resolveTenantId(slug);

    const entries = await withTenant(this.prisma, tenantId, async (tx) => {
      const incidents = await tx.incident.findMany({
        where: { tenantId },
        select: { id: true },
      });
      const rows = await tx.incidentMetrics.findMany({ where: { tenantId } });

      const byId = new Map<string, { metrics: IncidentMetrics; excludedFromMetrics: boolean }>(
        rows.map((row) => [
          row.incidentId,
          { metrics: toLibraryMetrics(row), excludedFromMetrics: row.excludedFromMetrics },
        ]),
      );

      // One-time lazy backfill (FR-013): incidents created before this
      // projection existed have no row yet. This is the ONLY path on which a
      // metrics read touches timeline_events for a never-folded incident.
      //
      // Also re-folds any row already flagged stale-null-status above (M1) —
      // see the method doc for why re-fold-on-read was chosen over a
      // separate rebuild mechanism.
      const staleNullStatus = rows.filter((row) => row.status === null).map((row) => row.incidentId);
      const neverFolded = incidents.map((i) => i.id).filter((id) => !byId.has(id));
      const toRefold = [...neverFolded, ...staleNullStatus];
      if (toRefold.length > 0) {
        let refolded = 0;
        for (let i = 0; i < toRefold.length; i += METRICS_BACKFILL_BATCH_SIZE) {
          const batch = toRefold.slice(i, i + METRICS_BACKFILL_BATCH_SIZE);
          for (const incidentId of batch) {
            const timelineRows = await this.loadTimeline(tx, incidentId);
            const input = this.computeRollup(incidentId, tenantId, timelineRows);
            await writeRollup(tx, input);
            byId.set(incidentId, {
              metrics: input.metrics,
              excludedFromMetrics: input.excludedFromMetrics,
            });
            refolded += 1;
          }
        }
        this.logger.debug(
          `incident-metrics: lazily (re)folded ${refolded} row(s) for tenant ${tenantId} ` +
            `(${neverFolded.length} never-folded, ${staleNullStatus.length} stale-null-status)`,
        );
      }

      return [...byId.values()];
    });

    const included = entries.filter((e) => !e.excludedFromMetrics).map((e) => e.metrics);
    const excludedIncidentCount = entries.filter((e) => e.excludedFromMetrics).length;
    return rollupOrgMetrics(included, excludedIncidentCount);
  }

  /**
   * Drops and rebuilds the metrics rollup for one incident, or every incident
   * in the tenant (feature 047 US3). Unconditional write — a rebuild is
   * authoritative by definition, unlike {@link refreshProjections}'s
   * monotonic-guarded write. Never on a request path.
   */
  async rebuildIncidentMetrics(slug: string, opts?: { incidentId?: string }): Promise<number> {
    const tenantId = await this.resolveTenantId(slug);
    return withTenant(this.prisma, tenantId, async (tx) => {
      const incidents = await tx.incident.findMany({
        where: { tenantId, ...(opts?.incidentId ? { id: opts.incidentId } : {}) },
        select: { id: true },
      });
      let rebuilt = 0;
      for (let i = 0; i < incidents.length; i += METRICS_BACKFILL_BATCH_SIZE) {
        const batch = incidents.slice(i, i + METRICS_BACKFILL_BATCH_SIZE);
        for (const { id: incidentId } of batch) {
          const rows = await this.loadTimeline(tx, incidentId);
          const input = this.computeRollup(incidentId, tenantId, rows);
          await rebuildRollupRow(tx, input);
          rebuilt += 1;
        }
      }
      return rebuilt;
    });
  }

  /**
   * Reports every incident whose rollup has fallen behind its timeline
   * (feature 047 US3, FR-012): compares the row's `lastSeq` against
   * `MAX(seq)` from `timeline_events`, plus incidents with no row at all.
   * This is the feature's ONLY deliberate full scan — an operator/test
   * entrypoint, never called from a request path.
   */
  async checkIncidentMetrics(
    slug: string,
  ): Promise<Array<{ incidentId: string; rowLastSeq: number | null; timelineMaxSeq: number }>> {
    const tenantId = await this.resolveTenantId(slug);
    return withTenant(this.prisma, tenantId, async (tx) => {
      const incidents = await tx.incident.findMany({ where: { tenantId }, select: { id: true } });
      const rows = await tx.incidentMetrics.findMany({ where: { tenantId } });
      const rowByIncident = new Map(rows.map((r) => [r.incidentId, r.lastSeq]));

      const disagreements: Array<{
        incidentId: string;
        rowLastSeq: number | null;
        timelineMaxSeq: number;
      }> = [];
      for (const { id: incidentId } of incidents) {
        const maxSeqRow = await tx.timelineEvent.aggregate({
          where: { incidentId },
          _max: { seq: true },
        });
        const timelineMaxSeq = maxSeqRow._max.seq === null ? -1 : Number(maxSeqRow._max.seq);
        const rowLastSeqBig = rowByIncident.get(incidentId);
        const rowLastSeq = rowLastSeqBig === undefined ? null : Number(rowLastSeqBig);
        if (rowLastSeq !== timelineMaxSeq) {
          disagreements.push({ incidentId, rowLastSeq, timelineMaxSeq });
        }
      }
      return disagreements;
    });
  }

  /**
   * Loads timeline rows ordered by seq, optionally truncated at `throughSeq`,
   * filtered to `types`, and/or opened at `sinceSeq` (exclusive).
   *
   * `sinceSeq` and `throughSeq` compose into ONE `seq` predicate rather than
   * two spread objects: two `seq` keys in the same Prisma `where` would silently
   * overwrite each other, so `{ seq: { gt } }` spread after `{ seq: { lte } }`
   * would drop the truncation and replay past the point a caller asked to stop
   * at. Building the range in one object makes that impossible instead of
   * merely unlikely (Landfall Edge T037).
   */
  private loadTimeline(
    tx: DbClient,
    incidentId: string,
    throughSeq?: number,
    types?: readonly string[],
    sinceSeq?: number,
  ): Promise<TimelineRow[]> {
    const seqRange = {
      ...(sinceSeq !== undefined ? { gt: BigInt(sinceSeq) } : {}),
      ...(throughSeq !== undefined ? { lte: BigInt(throughSeq) } : {}),
    };
    return tx.timelineEvent.findMany({
      where: {
        incidentId,
        ...(Object.keys(seqRange).length ? { seq: seqRange } : {}),
        ...(types && types.length ? { type: { in: types as string[] } } : {}),
      },
      orderBy: { seq: 'asc' },
    });
  }

  /**
   * Refolds the full timeline and writes back BOTH derived projections: the
   * denormalized `incidents.title/status/severity` read-model columns
   * (unchanged), and the metrics rollup (feature 047) — computed from the
   * SAME loaded rows, at no extra read cost. The rollup is refreshed
   * synchronously, in this transaction, rather than off an async projection:
   * this append path already refolds the full timeline to maintain the first
   * projection, so the second piggybacks on a read that already happened
   * (research §2), and a human resolving an incident sees the change on the
   * dashboard immediately, with no eventual-consistency window.
   */
  private async refreshProjections(
    tx: DbClient,
    incidentId: string,
    tenantId: string,
  ): Promise<{ state: ReturnType<typeof projectState>; rows: TimelineRow[] }> {
    const rows = await this.loadTimeline(tx, incidentId);
    const state = projectState(rows.map(toProjectable));
    await tx.incident.update({
      where: { id: incidentId },
      data: {
        title: state.title,
        status: state.status,
        severity: state.severity,
        // 639-incident-classification (M1): the denormalized read-model
        // columns this method exists to keep in sync — without this write,
        // `category`/`categoryConfirmed` would fold correctly in `getState`
        // (which reads the timeline directly) but never reach the `incidents`
        // row `listIncidents`/`create` read from.
        category: state.category,
        categoryConfirmed: state.categoryConfirmed,
      },
    });
    await writeRollup(tx, this.computeRollup(incidentId, tenantId, rows));
    // Returned so the append path can observe the freshly-folded state (the
    // resolved-transition detection) without a second timeline load.
    return { state, rows };
  }

  /**
   * Folds a loaded, seq-ascending timeline into a full rollup input (feature
   * 047). Pure given the rows — callers own loading them, so a caller that
   * already has the rows (e.g. {@link refreshProjections}) pays no extra
   * query.
   */
  private computeRollup(
    incidentId: string,
    tenantId: string,
    rows: TimelineRow[],
  ): RollupInput {
    const events: MetricEvent[] = rows.map((row) => ({
      type: row.type,
      occurredAt: row.occurredAt.toISOString(),
      payload: (row.payload as Record<string, unknown>) ?? {},
    }));
    const metrics = computeIncidentMetrics({ incidentId, events });
    const lastSeq = rows.length === 0 ? -1n : rows[rows.length - 1].seq;
    // specs/20260911-153730-org-signin-dashboard (data-model.md §3): folded
    // HERE, not inside computeIncidentMetrics (@landfall/org-metrics) — that
    // library is a pure incident-lifecycle-timing fold with no reason to know
    // about postmortems. `events` is already loaded for the metrics fold
    // above, so this costs no extra query (same "pure given the rows"
    // discipline this method's own doc comment describes). Last-wins on
    // occurredAt, defensively, in case a future re-draft event ever exists —
    // today there is exactly one `scribe.postmortem.drafted` per incident.
    let postmortemStatus: string | null = null;
    let postmortemUpdatedAt: Date | null = null;
    for (const ev of events) {
      if (ev.type === SCRIBE_EVENT_TYPES.drafted) {
        postmortemStatus = 'draft';
        postmortemUpdatedAt = new Date(ev.occurredAt);
      }
    }
    return {
      incidentId,
      tenantId,
      metrics,
      excludedFromMetrics: isExcludedFromMetrics(events),
      lastSeq,
      postmortemStatus,
      postmortemUpdatedAt,
    };
  }

  /** Throws 404 when no incident with `incidentId` exists in the tenant. */
  private async assertIncidentExists(
    tx: DbClient,
    incidentId: string,
  ): Promise<void> {
    // 2026-09-28: a malformed id ("undefined" from a caller's missing argument)
    // is simply not an incident. Without this, Postgres rejects the uuid cast,
    // Prisma raises P2023 and the caller got a 500.
    if (!UUID_RE.test(incidentId)) {
      throw new NotFoundException(`Incident not found: ${incidentId}`);
    }
    const incident = await tx.incident.findUnique({
      where: { id: incidentId },
      select: { id: true },
    });
    if (!incident) {
      throw new NotFoundException(`Incident not found: ${incidentId}`);
    }
  }

  /**
   * The incident's human-readable id — `"{organization} {number}"` (feature
   * 031) — for a surface that needs to NAME an incident without projecting it.
   *
   * `getState` already returns this, but it folds the entire timeline to do so.
   * Callers that only need the name (the post-incident record's title and
   * exported filename) would be paying a full replay for one string, and the
   * postmortem path in particular has already read the timeline itself. Two
   * columns is what the answer actually costs.
   *
   * 404s on an unknown incident rather than inventing a label, matching
   * `getState`: a record titled for an incident that does not exist would be a
   * worse outcome than an error.
   */
  async getDisplayId(slug: string, incidentId: string): Promise<string> {
    const org = await this.resolveOrg(slug);
    const incident = await withTenant(this.prisma, org.id, (tx) =>
      tx.incident.findUnique({ where: { id: incidentId }, select: { number: true } }),
    );
    if (!incident) {
      throw new NotFoundException(`Incident not found: ${incidentId}`);
    }
    return formatIncidentDisplayId(org.name, incident.number);
  }

  /** Resolves the tenant id for a workspace slug (404 if unknown). */
  async resolveTenantId(slug: string): Promise<string> {
    return (await this.resolveOrg(slug)).id;
  }

  /**
   * The reverse hop: tenant id -> workspace slug (Landfall Edge T033).
   *
   * Needed because the realtime PUBLISH path only ever has a resolved
   * `tenantId` — it runs after a committed append, from
   * `PostgresContextDriver` and from this service, neither of which is holding
   * a slug — while `AdmissionGateService.effectiveGate()` is keyed on the slug.
   * Resolving here rather than adding a second `effectiveGate` overload keeps
   * the gate computed in exactly one place, which is the reason
   * `admission-gate.service.ts` was split out to begin with.
   *
   * Read INSIDE `withTenant`: the tenant is already known, so this is ordinary
   * tenant row data and needs no `SECURITY DEFINER` hop. A bare
   * `organization.findUnique({ where: { slug } })` under the FORCE-RLS
   * `landfall_app` role matches zero rows — the same trap `resolveOrg` below
   * documents in the other direction.
   */
  async resolveSlugByTenantId(tenantId: string): Promise<string> {
    const org = await withTenant(this.prisma, tenantId, (tx) =>
      tx.organization.findUnique({ where: { id: tenantId }, select: { slug: true } }),
    );
    if (!org?.slug) {
      throw new NotFoundException(`Organization not found: ${tenantId}`);
    }
    return org.slug;
  }

  /**
   * Resolves the org id (= tenant id) and current name for a slug (404 if
   * unknown).
   *
   * Two steps on purpose. The slug -> id hop is genuinely pre-tenant — it is
   * what decides the tenant — so it goes through the `SECURITY DEFINER`
   * resolver, which is the only thing that can see past RLS before a tenant is
   * set. The NAME is ordinary tenant row data, so it is read normally, inside
   * `withTenant`, once the tenant is known.
   */
  private async resolveOrg(slug: string): Promise<{ id: string; name: string }> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    const org = await withTenant(this.prisma, id, (tx) =>
      tx.organization.findUnique({ where: { id }, select: { name: true } }),
    );
    return { id, name: org?.name ?? slug };
  }

  private toIncidentView(
    incident: {
      id: string;
      createdAt: Date;
      number: number;
      title: string | null;
      status: string | null;
      severity: string | null;
      // 639-incident-classification (M1): both call sites (`create()`'s raw
      // Prisma-created row and `listIncidents()`'s explicit `select`, below)
      // must actually carry these two columns, or this mapping silently
      // drops them before the response — the exact bug the senior design
      // review's M1 caught (the plan added `category` to the Prisma schema
      // and to `listIncidents`'s select but never here, so nothing would
      // ever have reached a consumer).
      category: string | null;
      categoryConfirmed: boolean;
    },
    orgName: string,
  ): IncidentView {
    return {
      id: incident.id,
      createdAt: incident.createdAt.toISOString(),
      number: incident.number,
      displayId: formatIncidentDisplayId(orgName, incident.number),
      title: incident.title,
      status: incident.status,
      severity: incident.severity,
      category: incident.category,
      categoryConfirmed: incident.categoryConfirmed,
    };
  }

  private toTimelineDto(row: TimelineRow): TimelineEventDto {
    return {
      id: row.id,
      incidentId: row.incidentId,
      seq: Number(row.seq),
      type: row.type,
      actorType: row.actorType,
      actorId: row.actorId,
      payload: row.payload as Record<string, unknown>,
      occurredAt: row.occurredAt.toISOString(),
    };
  }
}

/**
 * Narrows a persisted timeline row to the {@link ProjectableEvent} the fold
 * needs, coercing the JSON `payload` (which Prisma types as possibly-null /
 * non-object) to a plain record.
 */
function toProjectable(row: TimelineRow): ProjectableEvent {
  const payload = row.payload;
  return {
    type: row.type,
    payload:
      payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {},
  };
}
