// join-before-create.resolver.ts — story #192, task #235.
//
// #231 built the door and decided nothing on purpose; this is the decision. It
// replaces `NoopDeclaredIntentResolver` at the `DECLARED_INTENT_RESOLVER` token
// and is the ONLY thing that changed to make that happen — the controller, the
// gate, the schema, the rate limit and the audit entry are all untouched, which
// is what the seam was for.
//
// THE ORDER IS THE FEATURE. Story #192's hard constraint is join-before-create,
// "creation is the exception", so this runs three steps and stops at the first
// that answers:
//
//   1. Have I (this same person) already got an open provisional room for this
//      same category? → attach to it. Cheapest, and the only step that catches
//      the repeat-declaration case, which entity matching structurally cannot.
//   2. Does an entity hint exactly match an OPEN incident? → attach to it.
//      Exact match only; see `intent-match.ts` for why the similarity floor is
//      nowhere near enough on its own.
//   3. Otherwise → open a provisional incident that archives itself unless
//      something corroborates it.
//
// Every path is idempotent-ish in the way that matters: nothing here creates an
// incident unless steps 1 and 2 both found nothing, so a member declaring the
// same intent repeatedly converges on ONE room rather than a room per call.
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import type { IntentOutcome } from '@landfall/contracts';
import { IncidentsService } from '../incidents/incidents.service';
import { TriggersService } from '../triggers/triggers.service';
import type { NormalizedTrigger } from '../triggers/triggers.types';
import { EdgeService } from './edge.service';
import {
  type DeclaredIntentResolver,
  type ResolvableIntent,
} from './declared-intent.resolver';
import {
  findOwnOpenProvisional,
  matchDeclaredIntent,
  type MatchCandidate,
} from './intent-match';
import {
  EDGE_INVESTIGATION_SOURCE,
  EDGE_PROVISIONAL_EVENT,
  provisionalPayload,
  provisionalTitle,
} from './provisional';

/**
 * How many OPEN incidents are ranked. An organization with more than this many
 * simultaneously open incidents has a bigger problem than intent matching, and
 * an unbounded scan on a request path that a laptop can trigger is how this
 * becomes a denial-of-service against the org's own database.
 */
const CANDIDATE_LIMIT = 100;

/** Statuses that mean "this room is finished"; never attach to one. */
const CLOSED_STATUSES: ReadonlySet<string> = new Set([
  'archived',
  'resolved',
  'closed',
]);

@Injectable()
export class JoinBeforeCreateResolver implements DeclaredIntentResolver {
  private readonly logger = new Logger(JoinBeforeCreateResolver.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly edge: EdgeService,
    private readonly config: AppConfigService,
    @Inject(forwardRef(() => TriggersService))
    private readonly triggers: TriggersService,
  ) {}

  async resolve(input: ResolvableIntent): Promise<IntentOutcome> {
    const { tenantId, slug, humanActorId, intent } = input;
    const candidates = await this.loadCandidates(tenantId);

    // 1. This person's own open provisional room for this category.
    const own = findOwnOpenProvisional(intent, humanActorId, candidates);
    if (own) {
      return this.attach(slug, own, humanActorId, 'own-open-provisional');
    }

    // 2. An exact entity match against any open incident.
    const match = matchDeclaredIntent(intent, candidates);
    if (match.kind === 'attach') {
      this.logger.debug(
        `intent matched incident ${match.incidentId} (score ${match.score}: ${match.reasons.join(', ')})`,
      );
      return this.attach(
        slug,
        match.incidentId,
        humanActorId,
        'matched-open-incident',
      );
    }

    // 3. Nothing matched — open provisionally.
    return this.openProvisional(slug, humanActorId, intent);
  }

  /**
   * Join an existing room with the declaring member's edge agent.
   *
   * A join, not a bare "here is the id": the whole point of attaching is that
   * the room learns someone is investigating. `EdgeService.join` appends
   * `edge.participant.joined` to the shared timeline, which is what makes the
   * attachment visible to everyone already in the room, and — not incidentally —
   * is itself a second signal for any provisional incident being joined.
   *
   * A failed join is NOT fatal. The member is a verified member of this org and
   * the incident is real, so the honest answer is still "attach, here it is":
   * failing the whole declaration because the presence event did not append
   * would turn a cosmetic problem into a refusal to point someone at the room
   * they should be in.
   */
  private async attach(
    slug: string,
    incidentId: string,
    humanActorId: string,
    reason: string,
  ): Promise<IntentOutcome> {
    await this.edge
      .join(slug, incidentId, humanActorId, 'landfall-edge')
      .catch((e) =>
        this.logger.warn(
          `edge join for declared intent failed on ${incidentId}: ${(e as Error).message}`,
        ),
      );
    return {
      decision: 'attach',
      incidentId,
      workspaceUrl: this.workspaceUrl(slug, incidentId),
      reason,
    };
  }

  /**
   * Open a provisional incident and mark it as one.
   *
   * The marker is appended AFTER the two seed events, so the incident exists and
   * is well-formed before anything claims it is provisional. If the marker
   * append fails, the sweep will never archive this incident — so the failure is
   * logged loudly and the outcome degrades to `none` rather than pointing the
   * member at a room that has quietly become permanent. Better to have opened
   * one unmarked incident an operator can see and close than to hand out a link
   * to a room the system has lost track of.
   */
  private async openProvisional(
    slug: string,
    humanActorId: string,
    intent: ResolvableIntent['intent'],
  ): Promise<IntentOutcome> {
    const normalized: NormalizedTrigger = {
      source: EDGE_INVESTIGATION_SOURCE,
      title: provisionalTitle(intent),
      occurredAt: intent.startedAt,
      // `service:<hint>` is the existing feature-002 hint form that
      // `resolveTrigger` understands, so the entity resolves to the name the
      // engineer's own policy file supplied instead of falling through to
      // `{kind:'unknown', id: title}`. Only the first hint becomes THE entity —
      // the rest stay in the title, where keyword overlap can still use them.
      entityHints: intent.entityHints.slice(0, 1).map((h) => `service:${h}`),
      severityHints: {},
      rawSummary: `Declared local ${intent.category} investigation${
        intent.entityHints.length
          ? ` touching ${intent.entityHints.join(', ')}`
          : ''
      }`,
      // The classification, verbatim and complete. There is nothing to redact:
      // #231's schema is what guarantees no command line was ever here.
      rawPayload: {
        category: intent.category,
        entityHints: intent.entityHints,
        startedAt: intent.startedAt,
        declaredBy: humanActorId,
      },
    };

    const result = await this.triggers.ingestEdgeInvestigation(
      normalized,
      slug,
      humanActorId,
    );

    try {
      await this.incidents.appendSystemEvent(
        slug,
        result.incidentId,
        {
          type: EDGE_PROVISIONAL_EVENT,
          // seq 2: `incident.triggered` (0) and `severity.proposed` (1) were
          // just written by the ingest above. An unexpected seq here means
          // something else raced into this brand-new incident, which is itself
          // a second signal — so the append fails and the catch below reports
          // the room without claiming it is provisional. That is the correct
          // outcome, not a lost write.
          expectedSeq: 2,
          payload: { ...provisionalPayload(intent, humanActorId, new Date()) },
        },
        humanActorId,
      );
    } catch (e) {
      this.logger.error(
        `provisional marker failed on ${result.incidentId} — it will NOT be swept: ${(e as Error).message}`,
      );
      return {
        decision: 'none',
        incidentId: result.incidentId,
        workspaceUrl: this.workspaceUrl(slug, result.incidentId),
        reason: 'provisional-marker-failed',
      };
    }

    return {
      decision: 'open',
      incidentId: result.incidentId,
      workspaceUrl: this.workspaceUrl(slug, result.incidentId),
      reason: 'no-open-incident-matched',
    };
  }

  /**
   * Load the OPEN incidents worth ranking, plus the two payload fields matching
   * needs, in two bounded queries.
   *
   * Two queries rather than one timeline read per incident: this runs on a
   * request path an engineer's shell can trigger, and N+1 reads over N open
   * rooms is the shape that makes a feature look fine in test and fall over on
   * the org that actually has incidents.
   */
  private async loadCandidates(tenantId: string): Promise<MatchCandidate[]> {
    return withTenant(this.prisma, tenantId, async (tx) => {
      const open = await tx.incident.findMany({
        where: { tenantId },
        select: { id: true, title: true, status: true },
        orderBy: { createdAt: 'desc' },
        take: CANDIDATE_LIMIT,
      });
      // Filtered in code, not in the `where`: `status` is a read-model column
      // projected from the timeline and is null for incidents whose projection
      // predates feature 040's repair, and `NOT IN (...)` in SQL does not match
      // nulls. An incident with an unknown status is treated as open, which errs
      // toward attaching to a real room rather than opening a duplicate.
      const live = open.filter(
        (i) => !i.status || !CLOSED_STATUSES.has(i.status),
      );
      if (live.length === 0) return [];

      const ids = live.map((i) => i.id);
      const events = await tx.timelineEvent.findMany({
        where: {
          tenantId,
          incidentId: { in: ids },
          type: { in: ['incident.triggered', EDGE_PROVISIONAL_EVENT] },
        },
        select: { incidentId: true, type: true, payload: true },
      });

      const entityById = new Map<string, string>();
      const provisionalById = new Map<
        string,
        { declaredBy: string; category: string }
      >();
      for (const e of events) {
        const payload = (e.payload ?? {}) as Record<string, unknown>;
        if (e.type === 'incident.triggered') {
          const entity = payload['entity'] as { id?: unknown } | undefined;
          if (typeof entity?.id === 'string') {
            entityById.set(e.incidentId, entity.id);
          }
        } else {
          const declaredBy = payload['declaredBy'];
          const category = payload['category'];
          if (typeof declaredBy === 'string' && typeof category === 'string') {
            provisionalById.set(e.incidentId, { declaredBy, category });
          }
        }
      }

      return live.map((i) => {
        const provisional = provisionalById.get(i.id);
        return {
          incidentId: i.id,
          title: i.title ?? '',
          entity: entityById.get(i.id) ?? '',
          // See `MatchCandidate`: only an edge-opened room gets a category as
          // its signal. A monitoring-created incident keeps `''` so it can never
          // collect a free same-signal +3 on a coincidence of vocabulary.
          signal: provisional?.category ?? '',
          ...(provisional ? { provisional } : {}),
        };
      });
    });
  }

  private workspaceUrl(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl}/o/${slug}/incidents/${incidentId}`;
  }
}
