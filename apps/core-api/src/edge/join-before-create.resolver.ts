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
//   1. Does an entity hint exactly match an OPEN incident? → attach to it.
//      Exact match only; see `intent-match.ts` for why the similarity floor is
//      nowhere near enough on its own.
//   2. Failing that, have I (this same person) already got an open provisional
//      room for this same category? → attach to it. This is the only step that
//      catches the repeat-declaration case, which entity matching structurally
//      cannot: there is no entity to match on.
//   3. Otherwise → open a provisional incident that archives itself unless
//      something corroborates it.
//
// Step 1 is FIRST because it is the more specific answer, and putting it second
// was a real defect rather than a preference: `findOwnOpenProvisional` never
// reads `entityHints`, so a declaration naming `payments-api` was answered by
// the declarer's own stale, unrelated room in the same category while the real
// open `payments-api` incident went unjoined (#304 review). "Cheapest first" is
// not a tie-breaker worth having when the two steps disagree about which room
// the person belongs in.
//
// Every path is idempotent-ish in the way that matters: nothing here creates an
// incident unless steps 1 and 2 both found nothing, so a member declaring the
// same intent repeatedly converges on ONE room rather than a room per call.
//
// WHY THE WHOLE THING RUNS UNDER A LOCK. "Converges on ONE room" above is a
// claim about SEQUENTIAL calls, and on its own it is not enough: the decision is
// a read (`loadCandidates`) followed, on the no-match path, by an unconditional
// write (`openProvisional`) in a DIFFERENT transaction. Two declarations
// arriving at once — a client retry, two edge hooks firing together, or two
// engineers converging on one real outage — would both read "nothing matched"
// before either wrote, and both open a provisional incident for one
// investigation. That is precisely the junk-incident duplication this feature
// exists to prevent, so `resolve()` holds Postgres advisory locks across BOTH
// the read and the write. See {@link JoinBeforeCreateResolver.lockKeysFor}.
//
// WHAT THE LOCKS ARE KEYED ON, AND WHY IT IS NOT THE DECLARER. The first cut
// keyed one lock on (tenant, declarer, category), which serialized a person
// against THEMSELVES and nobody else — so two different engineers running
// `kubectl` against `payments-api` in the same tick took two different keys,
// both missed, and both opened a room for the same investigation. That is the
// single most realistic trigger for this whole feature, and it was the one case
// the lock did not cover (#304 review; operator decision 2026-08-06: "a new
// incident request should be checked if related to an existing one, and if so
// join the existing one and not open a new one").
//
// The keys are therefore derived from the ENTITY HINTS, which is what matching
// actually decides on, giving one clean invariant:
//
//   two intents can only attach to each other if they share an exact entity
//   hint — and sharing a hint means sharing a lock, so they are serialized.
//
// A declaration takes one lock per distinct normalized hint, plus one on
// (declarer, category) for the no-hint repeat case that `findOwnOpenProvisional`
// handles and entity matching structurally cannot. Locks are taken in sorted
// order, which is what makes a multi-lock transaction deadlock-free: every
// caller in the system requests overlapping keys in the same sequence.
//
// Note what this deliberately does NOT serialize: `payments-api` against
// `payments`. Those never match each other either (matching is exact), so two
// rooms is the correct answer there, not a duplicate.
import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { PrismaService, withTenant } from '@landfall/persistence';
import type { IntentOutcome } from '@landfall/contracts';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';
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

/**
 * How long the lock-holding transaction may live before Prisma aborts it.
 *
 * It has to cover the slowest honest resolve — a candidate read plus, on the
 * no-match path, the trigger ingest and the marker append. 15s is far above the
 * observed cost of all three and far below anything a caller would wait for:
 * this transaction does no work of its own, so a long one means the database is
 * already in trouble.
 *
 * ACCEPTED TRADEOFF (operator decision, 2026-08-06; #304 review). If this
 * timeout elapses while `fn` is still awaiting writes on its own connections,
 * the caller gets an error even though the incident may go on to commit — an
 * orphaned room nobody was handed a link to. It is left unhandled deliberately:
 * reaching it needs sustained >15s database slowness, the sweep archives the
 * orphan on its own within the grace window, and the alternatives (a
 * compensating delete, or a longer timeout) each trade a rare, self-healing
 * inconsistency for a permanent one.
 */
const LOCK_TX_TIMEOUT_MS = 15_000;

/** How long to wait for a connection before giving up on serializing at all. */
const LOCK_MAX_WAIT_MS = 5_000;

/**
 * Statuses that mean "this room is finished"; never attach to one.
 *
 * Derived from `@landfall/org-metrics`'s `DEFAULT_RESOLVED_STATUSES` rather than
 * hand-rolled, because a hand-rolled copy drifts and this one already had: it
 * listed `resolved`/`closed` but not `mitigated`/`recovered`/`done`, all of
 * which are reachable through the generic append endpoint and all of which the
 * rest of the codebase (`incidents.service.ts`'s `isResolvedStatus`, the org
 * metrics rollups) already treats as finished. A status this set does not know
 * about reads as "still open", and an incident everyone believes is over gets a
 * stranger's investigation attached to it (#304 review).
 *
 * `archived` is unioned on top: it is feature 036's/this feature's own sweep
 * outcome, not a resolution anyone declared, so it is not in the metrics
 * vocabulary. Compared lowercased, the same way `incidents.service.ts` does.
 */
const CLOSED_STATUSES: ReadonlySet<string> = new Set(
  [...DEFAULT_RESOLVED_STATUSES, 'archived'].map((s) => s.toLowerCase()),
);

@Injectable()
export class JoinBeforeCreateResolver implements DeclaredIntentResolver {
  private readonly logger = new Logger(JoinBeforeCreateResolver.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly edge: EdgeService,
    private readonly config: AppConfigService,
    // No `forwardRef` on the INJECTION, and that is now a checked fact rather
    // than an assumption. There IS a module cycle — an indirect one this
    // comment previously denied, `EdgeModule → TriggersModule →
    // DiagnosisModule → VettingModule → EdgeModule` — but it is broken at the
    // two module imports (`edge.module.ts`, `triggers.module.ts`), which is
    // enough for Nest to resolve this provider normally. `app-module-graph.spec.ts`
    // compiles the real graph, so if that ever stops being true it fails in the
    // cheap CI job rather than in a suite that only runs on a deploy.
    private readonly triggers: TriggersService,
  ) {}

  async resolve(input: ResolvableIntent): Promise<IntentOutcome> {
    // The locks span the read AND the write. Serializing only the read would be
    // decoration: the duplicate is created in the gap between them.
    return this.withDeclarationLocks(this.lockKeysFor(input), () =>
      this.decide(input),
    );
  }

  /**
   * The advisory-lock keys one declaration must hold, in the order they must be
   * taken.
   *
   * One per distinct entity hint, so that any two declarations that COULD match
   * each other are serialized against each other (see the file header for why
   * this is not keyed on the declarer), plus one on (declarer, category) for the
   * hint-less repeat case only `findOwnOpenProvisional` can catch.
   *
   * Hints are normalized the same way matching compares them — trimmed and
   * lowercased — because a lock on `Payments-API` that does not exclude a
   * concurrent `payments-api` is not a lock at all. Blank hints are dropped
   * rather than collapsed into one shared empty key, which would serialize every
   * unrelated declaration in the organization behind a single lock.
   *
   * SORTED, and that is load-bearing rather than tidiness: taking more than one
   * lock in a transaction deadlocks the moment two callers request the same two
   * keys in opposite orders. A total order over the key strings means every
   * caller in the system walks any overlapping subset the same way.
   */
  private lockKeysFor(input: ResolvableIntent): string[] {
    const { tenantId, humanActorId, intent } = input;
    const keys = new Set<string>([
      `edge-intent:${tenantId}:d:${humanActorId}:${intent.category}`,
    ]);
    for (const hint of intent.entityHints) {
      const normalized = hint.trim().toLowerCase();
      if (normalized) keys.add(`edge-intent:${tenantId}:e:${normalized}`);
    }
    return [...keys].sort();
  }

  /**
   * The three-step decision itself. Always runs under the declaration lock.
   *
   * ENTITY MATCHING RUNS FIRST, and the order is the whole point rather than an
   * implementation detail. It used to be the other way round, which meant a
   * declaration that named a specific entity could still be routed into the
   * declarer's own unrelated provisional room: `findOwnOpenProvisional` matches
   * on (declarer, category) and never reads `entityHints` at all, so an engineer
   * with any stale open `kubernetes` room who then ran a command against
   * `payments-api` was attached to the stale room while the real, already-open
   * `payments-api` incident never learned anyone was on it (#304 review). That
   * is the feature failing at exactly the case it exists for.
   *
   * The named-entity answer is the more specific one, so it wins. Step 2 is then
   * what its own doc says it is — the fallback for a declaration entity matching
   * structurally cannot place — rather than a shortcut that pre-empts it.
   *
   * Gating step 2 on `entityHints.length === 0` instead was the narrower fix and
   * was rejected: a declaration can carry hints that match nothing (only the
   * FIRST hint becomes the new room's entity, so a later declaration naming only
   * the second hint matches nothing), and under that version each such repeat
   * would open a fresh room — reintroducing the junk-incident bug step 2 exists
   * to prevent. Running the match first and falling back keeps both properties.
   */
  private async decide(input: ResolvableIntent): Promise<IntentOutcome> {
    const { tenantId, slug, humanActorId, intent } = input;
    const candidates = await this.loadCandidates(tenantId);

    // 1. An exact entity match against any open incident.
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

    // 2. Nothing named a room — this person's own open provisional room for
    //    this category, which is the repeat-declaration case entity matching
    //    cannot see.
    const own = findOwnOpenProvisional(intent, humanActorId, candidates);
    if (own) {
      return this.attach(slug, own, humanActorId, 'own-open-provisional');
    }

    // 3. Nothing matched — open provisionally.
    return this.openProvisional(slug, humanActorId, intent);
  }

  /**
   * Run `fn` while holding transaction-scoped Postgres advisory locks, so that
   * two concurrent declarations that could resolve to the same room are
   * serialized ACROSS REPLICAS rather than racing each other into two rooms.
   *
   * WHY A LOCK-ONLY TRANSACTION. `pg_advisory_xact_lock` releases on commit or
   * rollback with no cleanup path — no table, no Redis, no leaked lock if the
   * process dies mid-request — but it is only held for the life of ITS
   * transaction. The write this has to cover happens in `IncidentsService`'s and
   * `TriggersService`'s own transactions (feature 002's pipeline is reused
   * verbatim, and Prisma will not nest `$transaction`), so taking the lock
   * inside the candidate read — the shape `selfmon.service.ts` uses, where the
   * decision reads are all that need covering — would release it before the
   * incident is created and serialize nothing that matters. This transaction
   * therefore does no work at all: it exists to hold the lock while the real
   * work runs on other connections.
   *
   * The lock is keyed, so only declarations that could actually duplicate each
   * other wait. `hashtext` is int4, so unrelated keys can collide and serialize
   * needlessly; that costs latency on a rate-limited endpoint and nothing else.
   *
   * DEGRADES, NEVER REFUSES. Two failure modes are handled rather than
   * propagated, because neither is the caller's fault and both have a correct
   * answer that is not "your declaration failed":
   *   * the lock could not be acquired (pool exhausted, `maxWait` elapsed) —
   *     run unserialized, which is exactly the pre-lock behaviour;
   *   * the transaction ended abnormally AFTER `fn` completed (e.g. the 15s
   *     timeout elapsed while committing) — `fn`'s writes committed on their own
   *     connections and are not rolled back by this, so return its result
   *     instead of reporting a failure that did not happen.
   * An error from `fn` itself is always propagated untouched.
   */
  private async withDeclarationLocks<T>(
    keys: string[],
    fn: () => Promise<T>,
  ): Promise<T> {
    let started = false;
    let completed = false;
    let result!: T;

    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Sequential, in the caller's sorted order — see `lockKeysFor`. This
          // must not become a `Promise.all`: concurrent acquisition throws the
          // ordering away, which is the only thing preventing a deadlock
          // between two declarations sharing two hints.
          for (const key of keys) {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
          }
          started = true;
          result = await fn();
          completed = true;
        },
        { timeout: LOCK_TX_TIMEOUT_MS, maxWait: LOCK_MAX_WAIT_MS },
      );
      return result;
    } catch (err) {
      if (completed) {
        this.logger.warn(
          `declaration lock transaction ended abnormally after the work committed (${keys.join(' ')}): ${(err as Error).message}`,
        );
        return result;
      }
      if (started) throw err; // the decision itself failed — report it
      this.logger.warn(
        `declaration lock unavailable, resolving unserialized (${keys.join(' ')}): ${(err as Error).message}`,
      );
      return fn();
    }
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
        select: { id: true, title: true, status: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: CANDIDATE_LIMIT,
      });
      // Filtered in code, not in the `where`: `status` is a read-model column
      // projected from the timeline and is null for incidents whose projection
      // predates feature 040's repair, and `NOT IN (...)` in SQL does not match
      // nulls. An incident with an unknown status is treated as open, which errs
      // toward attaching to a real room rather than opening a duplicate.
      const live = open.filter(
        (i) => !i.status || !CLOSED_STATUSES.has(i.status.toLowerCase()),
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
          ...(i.createdAt ? { createdAtMs: i.createdAt.getTime() } : {}),
          ...(provisional ? { provisional } : {}),
        };
      });
    });
  }

  private workspaceUrl(slug: string, incidentId: string): string {
    return `${this.config.webBaseUrl}/o/${slug}/incidents/${incidentId}`;
  }
}
