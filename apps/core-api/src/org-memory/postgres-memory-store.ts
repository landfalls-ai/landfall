// postgres-memory-store.ts — the production `MemoryStore` over
// `org_memory_events`/`org_memory_entries`/`org_memory_citations`
// (pluggable-core T072, research.md R15). The store side of what
// `org-memory.repository.ts` used to be, moved verbatim (feature 054, R4/R12):
// `org_memory_events` is the append-only source of truth; `org_memory_entries`
// is a projection this store keeps in sync inline — never independently
// mutated (Constitution Principle IV).
//
// Seq allocation mirrors `IncidentsService.appendInternal`/`ChatReactionService
// .appendOcc`: read the current max seq for this entryId, propose the next
// one, and rely on the DB's `UNIQUE(entry_id, seq)` constraint to catch a
// concurrent writer — retrying with a freshly-read seq rather than losing or
// corrupting either update (the concurrent-writer Edge Case, tasks.md T017/G1).
//
// The embedding write that used to be this file's private `embedAndStore`
// is the retriever's `indexEntry` now; every write site still triggers it
// fire-and-forget AFTER its own transaction has committed (research.md R1/R2).
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  foldEvidence,
  markWithdrawn,
  MemoryNotFoundError,
  nextStatus,
  supportingIncidentIds,
  SUPPORTING_EVENT_TYPES,
  unionEvidence,
  type DowngradeOptions,
  type ExistingEntryForExtraction,
  type ManualEntryInput,
  type MemoryCapabilities,
  type MemoryCitation,
  type MemoryCitationRow,
  type MemoryEntry,
  type MemoryEntryStatus,
  type MemoryEventRecord,
  type MemoryEventType,
  type MemoryLink,
  type MemoryLinkInput,
  type MemoryOfferedVia,
  type MemoryRelation,
  type MemoryStore,
  type MemoryUseOutcome,
  type MemoryWrite,
  type SourceClaimRef,
} from '@landfall/org-memory';
import { toMemoryEntry } from './memory-entry-row';
import { POSTGRES_EMBEDDING_DIMENSIONS, PostgresMemoryRetriever } from './postgres-memory-retriever';
import { errorMessage } from '../common/error-message';

const MAX_APPEND_ATTEMPTS = 6;

/** specs/20260921-101054-war-room-chat-context (T052c, migration 0068): the
 * shared `expires_at`-exclusion predicate for `listActive`/`listVisible` — a
 * `null` `expires_at` never expires. A FUNCTION, not a module-level constant
 * — `new Date()` must be evaluated at call time, not once at import time, or
 * every request after process start would compare against the same stale
 * "now". Spread into a `where` clause alongside `tenantId`/`status`, never
 * used alone (RLS is defense in depth here, not the sole isolation
 * mechanism, same as every other query in this file). */
function notExpired() {
  return { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] };
}

@Injectable()
export class PostgresMemoryStore implements MemoryStore {
  readonly name = 'postgres';
  private readonly logger = new Logger(PostgresMemoryStore.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly retriever: PostgresMemoryRetriever,
  ) {}

  capabilities(): MemoryCapabilities {
    return { embeddingDimensions: POSTGRES_EMBEDDING_DIMENSIONS, temporal: false, extractsItself: false };
  }

  /**
   * Fire-and-forget index refresh, called AFTER each write site's own
   * transaction has already committed — NEVER from inside one (research.md
   * R1/R2; see `PostgresMemoryRetriever.indexEntry` for why). Mirrors
   * `diagnosis.service.ts`'s own citation-recording pattern exactly. A
   * failure here (FR-007's write-side guarantee) leaves `embedding` NULL —
   * the entry itself is already durable. Callers do not and must not
   * `await` this.
   */
  private embedAndStore(tenantId: string, entryId: string, title: string, summary: string): void {
    void this.retriever.indexEntry(tenantId, { id: entryId, title, summary }).catch((e: unknown) => {
      this.logger.warn(`embedAndStore failed for entry ${entryId}, embedding left NULL: ${errorMessage(e)}`);
    });
  }

  /** Every entry the extraction fold needs to see, in the narrow shape it
   * wants — including, since feature 20260904-095747 (D6), the source claims
   * each entry has rested on, so `buildMemoryWrites` can match a re-extracted
   * claim to its entry before falling back to the subject key. */
  async listExistingForExtraction(tenantId: string): Promise<ExistingEntryForExtraction[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({
        where: { tenantId, status: 'active' },
      }),
    );
    const { refs, corrected } = await this.supportByEntry(tenantId, rows.map(toMemoryEntry));
    return rows.map((r) => {
      const entry = toMemoryEntry(r);
      return {
        id: r.id,
        subjectType: r.subjectType as ExistingEntryForExtraction['subjectType'],
        subjectKey: r.subjectKey,
        status: r.status as MemoryEntryStatus,
        confidence: r.confidence as ExistingEntryForExtraction['confidence'],
        title: r.title,
        summary: r.summary,
        sourceClaimRefs: refs.get(r.id) ?? [],
        sourceIncidentIds: r.sourceIncidentIds,
        // specs/20261002-second-brain-learning-cycle: what `buildLearningWrites`
        // reads beyond the legacy fold. `humanTouched` also covers an entry
        // corrected before migration 0070 added the column, by its event.
        kind: entry.kind,
        lens: entry.lens ?? null,
        evidence: entry.evidence ?? [],
        humanTouched: !!r.createdByName || r.humanCorrected || corrected.has(r.id),
        supersededBy: r.supersededBy,
      };
    });
  }

  /**
   * Every ACTIVE entry that rests on at least one source claim, with those
   * claims — the backfill's input (feature 20260904-095747, FR-019). An entry
   * with no `sourceClaimRef` on any event (a manual admin entry) is not
   * returned: it never came from a claim, so admission has nothing to say
   * about it. Downgraded/conflicted/deleted entries are excluded here, which
   * is what makes the backfill idempotent by state (research R5).
   */
  async listActiveSourceClaimRefs(tenantId: string): Promise<Array<{ entryId: string; refs: SourceClaimRef[] }>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.findMany({ where: { tenantId, status: 'active' } }));
    const { refs } = await this.supportByEntry(tenantId, rows.map(toMemoryEntry));
    return rows.flatMap((r) => {
      const list = refs.get(r.id);
      return list && list.length ? [{ entryId: r.id, refs: list }] : [];
    });
  }

  /** The claims each entry rests on, grouped by entry, plus which entries a
   * person has corrected. Refs come from the `sourceClaimRef` of the events
   * that ADD support (`SUPPORTING_EVENT_TYPES`: the claim on a supersede or a
   * link is the one that disagreed, not support) and from the entry's own
   * `evidence`, where a lesson keeps the findings beyond its primary one.
   * Filtered in code rather than with a JSON-null predicate: the volume is one
   * organization's memory events, and Prisma's nullable-Json filter shapes
   * are the kind of thing that is easy to get subtly wrong. */
  private async supportByEntry(tenantId: string, entries: MemoryEntry[]): Promise<{ refs: Map<string, SourceClaimRef[]>; corrected: Set<string> }> {
    const refs = new Map<string, SourceClaimRef[]>();
    const corrected = new Set<string>();
    if (entries.length === 0) return { refs, corrected };
    const events = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEvent.findMany({
        where: { tenantId, entryId: { in: entries.map((e) => e.id) } },
        select: { entryId: true, eventType: true, sourceClaimRef: true },
        orderBy: { seq: 'asc' },
      }),
    );
    const add = (entryId: string, ref: SourceClaimRef): void => {
      const list = refs.get(entryId) ?? [];
      if (!list.some((r) => r.incidentId === ref.incidentId && r.seq === ref.seq)) list.push({ incidentId: ref.incidentId, seq: ref.seq });
      refs.set(entryId, list);
    };
    for (const e of events) {
      if (e.eventType === 'memory.entry.corrected') corrected.add(e.entryId);
      if (!SUPPORTING_EVENT_TYPES.has(e.eventType as MemoryEventType)) continue;
      const ref = e.sourceClaimRef as Partial<SourceClaimRef> | null;
      if (!ref || typeof ref.incidentId !== 'string' || typeof ref.seq !== 'number') continue;
      add(e.entryId, { incidentId: ref.incidentId, seq: ref.seq });
    }
    for (const entry of entries) for (const ev of entry.evidence ?? []) add(entry.id, { incidentId: ev.incidentId, seq: ev.seq });
    return { refs, corrected };
  }

  /** Every entry (any status) for the admin view (Story 6 — FR-012). */
  async listAll(tenantId: string): Promise<MemoryEntry[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId }, orderBy: { updatedAt: 'desc' } }),
    );
    return rows.map(toMemoryEntry);
  }

  /** Grandbo epic (Story 1/2, research.md R14): every entry a MEMBER (not
   * just an admin) may browse — `active`/`conflicted`/`downgraded`, never
   * `deleted` (FR-007). A deliberate, spec-documented (FR-006) widening of
   * read visibility beyond `listActive()`'s "eligible as established fact"
   * set: conflicted/downgraded stay inspectable, just never presented as
   * settled fact — this is the read Grandbo's general page uses; `listAll()`
   * above (including `deleted`) stays the Story 6 admin-audit-only view. */
  async listVisible(tenantId: string): Promise<MemoryEntry[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: { not: 'deleted' }, ...notExpired() }, orderBy: { updatedAt: 'desc' } }),
    );
    return rows.map(toMemoryEntry);
  }

  /** Only `active` entries — the eligible set for every read-only consumer
   * (diagnosis port, chat, MCP tool, Edge Bridge). specs/20260921-101054-
   * war-room-chat-context (T052c): excludes an expired entry — `null`
   * `expires_at` never expires. */
  async listActive(tenantId: string): Promise<MemoryEntry[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: 'active', ...notExpired() } }),
    );
    return rows.map(toMemoryEntry);
  }

  async getById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.findFirst({ where: { tenantId, id: entryId } }));
    return row ? toMemoryEntry(row) : null;
  }

  /** Append one `org_memory_events` row for `entryId`, retrying on a concurrent
   * seq collision (the G1 fix). Returns the seq actually used. */
  private async appendEventWithRetry(
    tenantId: string,
    entryId: string,
    eventType: MemoryEventType,
    actor: string,
    sourceIncidentId: string | null,
    sourceClaimRef: unknown,
    payload: Record<string, unknown>,
  ): Promise<number> {
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
      try {
        return await withTenant(this.prisma, tenantId, async (tx) => {
          const last = await tx.orgMemoryEvent.findFirst({
            where: { tenantId, entryId },
            orderBy: { seq: 'desc' },
            select: { seq: true },
          });
          const seq = (last?.seq ?? 0) + 1;
          await tx.orgMemoryEvent.create({
            data: {
              tenantId,
              entryId,
              seq,
              eventType,
              actor,
              sourceIncidentId,
              sourceClaimRef: sourceClaimRef as Prisma.InputJsonValue,
              payload: payload as Prisma.InputJsonValue,
            },
          });
          return seq;
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue; // concurrent writer — re-read + retry
        throw e;
      }
    }
    throw new ConflictException('org-memory event append: seq allocation did not converge');
  }

  /** Apply one proposed write (from `buildMemoryWrites`) — appends the event
   * AND updates the projection, atomically per write. */
  async applyWrite(tenantId: string, write: MemoryWrite, actor: string): Promise<void> {
    if (write.kind === 'create') {
      // The learning pass names the entry itself, so a link or a supersede in
      // the same batch can refer to it; every other caller gets a fresh id.
      const entryId = write.entryId ?? randomUUID();
      const learned = write.learned;
      await this.appendEventWithRetry(
        tenantId,
        entryId,
        'memory.entry.created',
        actor,
        write.sourceIncidentId,
        write.sourceClaimRef,
        {
          title: write.title,
          summary: write.summary,
          confidence: write.confidence,
          subjectType: write.subjectType,
          subjectKey: write.subjectKey,
          tags: write.tags,
          ...(learned ? { kind: 'lesson', lens: learned.lens, reasoning: learned.reasoning, evidence: learned.evidence } : {}),
        },
      );
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryEntry.create({
          data: {
            id: entryId,
            tenantId,
            subjectType: write.subjectType,
            subjectKey: write.subjectKey,
            tags: write.tags,
            title: write.title,
            summary: write.summary,
            confidence: write.confidence,
            status: 'active',
            revision: 1,
            sourceIncidentIds: [write.sourceIncidentId],
            ...(learned
              ? {
                  kind: 'lesson',
                  lens: learned.lens,
                  reasoning: learned.reasoning,
                  evidence: unionEvidence([], learned.evidence) as unknown as Prisma.InputJsonValue,
                }
              : {}),
          },
        }),
      );
      this.embedAndStore(tenantId, entryId, write.title, write.summary); // research.md R1/R2 — AFTER commit, fire-and-forget
      return;
    }

    if (write.kind === 'revise') {
      const current = await this.mustGetForUpdate(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.revised');
      if (!status) return; // not a valid transition from the current status — silently no-op (e.g. raced to conflicted/downgraded first)
      const seq = await this.appendEventWithRetry(
        tenantId,
        write.entryId,
        'memory.entry.revised',
        actor,
        write.sourceIncidentId,
        write.sourceClaimRef,
        {
          title: write.title,
          summary: write.summary,
          confidence: write.confidence,
          subjectType: write.subjectType,
          subjectKey: write.subjectKey,
          // specs/20261002-second-brain-learning-cycle (FR-011): a learned
          // refinement keeps what the belief said before, in its history.
          ...(write.learned
            ? { previous: { title: current.title, summary: current.summary }, lens: write.learned.lens, reasoning: write.learned.reasoning, evidence: write.learned.evidence }
            : {}),
        },
      );
      // `subjectType`/`subjectKey` move with the revise (feature
      // 20260904-095747, PR #2174 review): an entry filed under a stale
      // tag-derived key is re-filed under the subject the re-extracted claim
      // now derives, so the next incident about that subject revises it
      // instead of creating a duplicate beside it. A same-subject revise
      // writes the same values back, which is a no-op for the columns.
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryEntry.update({
          where: { id: write.entryId },
          data: {
            subjectType: write.subjectType,
            subjectKey: write.subjectKey,
            title: write.title,
            summary: write.summary,
            confidence: write.confidence,
            revision: seq,
            sourceIncidentIds: Array.from(new Set([...current.sourceIncidentIds, write.sourceIncidentId])),
            ...(write.learned
              ? {
                  kind: 'lesson',
                  // A belief keeps the lens it was learned through.
                  lens: current.lens ?? write.learned.lens,
                  reasoning: write.learned.reasoning,
                  evidence: unionEvidence(current.evidence ?? [], write.learned.evidence) as unknown as Prisma.InputJsonValue,
                }
              : {}),
          },
        }),
      );
      this.embedAndStore(tenantId, write.entryId, write.title, write.summary); // research.md R1/R2
      return;
    }

    // specs/20261002-second-brain-learning-cycle (FR-010): a later incident
    // supports the belief. The text is not touched, so there is nothing to
    // re-embed; the incident and its evidence are added.
    if (write.kind === 'corroborate') {
      const current = await this.mustGetForUpdate(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.corroborated');
      if (!status) return; // raced to downgraded or deleted first: nothing to support
      const seq = await this.appendEventWithRetry(tenantId, write.entryId, 'memory.entry.corroborated', actor, write.sourceIncidentId, write.sourceClaimRef, {
        evidence: write.evidence,
      });
      const sourceIncidentIds = Array.from(new Set([...current.sourceIncidentIds, write.sourceIncidentId]));
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryEntry.update({
          where: { id: write.entryId },
          data: {
            revision: seq,
            sourceIncidentIds,
            evidence: unionEvidence(current.evidence ?? [], write.evidence) as unknown as Prisma.InputJsonValue,
            // Two independent incidents make an assumption a belief
            // (research.md G, rule 3). One incident read twice is still one.
            ...(sourceIncidentIds.length >= 2 ? { confidence: 'established' } : {}),
          },
        }),
      );
      return;
    }

    // FR-012: an untouched seedling replaced by a later lesson. Guarded on the
    // status this call read, like `downgrade` below, so a person's correction
    // landing in between is never overwritten by a retirement.
    if (write.kind === 'supersede') {
      const current = await this.mustGetForUpdate(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.superseded');
      if (!status) return;
      const seq = await this.appendEventWithRetry(tenantId, write.entryId, 'memory.entry.superseded', actor, write.sourceIncidentId, write.sourceClaimRef, {
        supersededBy: write.supersededBy,
        reason: write.reason,
      });
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryEntry.updateMany({
          where: { id: write.entryId, tenantId, status: current.status, humanCorrected: false },
          data: { status, revision: seq, supersededBy: write.supersededBy },
        }),
      );
      return;
    }

    if (write.kind === 'conflict') {
      const current = await this.mustGetForUpdate(tenantId, write.entryId);
      const status = nextStatus(current.status, 'memory.entry.conflict_flagged');
      if (!status) return;
      const seq = await this.appendEventWithRetry(
        tenantId,
        write.entryId,
        'memory.entry.conflict_flagged',
        actor,
        write.sourceIncidentId,
        write.sourceClaimRef,
        { existingTitle: current.title, existingSummary: current.summary, proposedTitle: write.proposedTitle, proposedSummary: write.proposedSummary },
      );
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryEntry.update({ where: { id: write.entryId }, data: { status, revision: seq } }),
      );
    }
  }

  /** Downgrade (R5, FR-015) — retained forever, never deleted.
   *
   * PR #464 review (non-blocking): the projection write is now a CONDITIONAL
   * update guarded on the status this call actually read (mirroring feature
   * 051's `deleted_at IS NULL` pattern) rather than a blind `update()`. Two
   * downgrade-trigger events racing on the same entry can still both append a
   * `memory.entry.downgraded` audit event — that remains log noise, not a
   * wrong-state bug — but only the writer whose read is still current moves
   * the projection; a loser's update is a no-op rather than an overwrite of
   * whatever the winner already wrote. */
  async downgrade(tenantId: string, entryId: string, opts?: DowngradeOptions): Promise<void> {
    const current = await this.getById(tenantId, entryId);
    if (!current) return;
    const status = nextStatus(current.status, 'memory.entry.downgraded');
    if (!status) return; // already downgraded, or not in a downgradeable status
    // Feature 20260904-095747 (FR-019): the reason and the actor ride on the
    // event so the Grandbo page can say WHY an entry was downgraded ("never
    // entered the main context", from the backfill) rather than only that it
    // was. The downgrade detector's call site is unchanged and keeps its
    // original actor and an empty payload.
    const seq = await this.appendEventWithRetry(
      tenantId,
      entryId,
      'memory.entry.downgraded',
      opts?.actor ?? 'system:downgrade-detector',
      null,
      null,
      // `actorName` (20261002): who retired it, for the entry's history. The
      // detector and the backfill pass none, so their payload is unchanged.
      { ...(opts?.reason ? { reason: opts.reason } : {}), ...(opts?.actorName ? { actorName: opts.actorName } : {}) },
    );
    const result = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.updateMany({ where: { id: entryId, tenantId, status: current.status }, data: { status, revision: seq } }),
    );
    if (result.count === 0) {
      // Another writer already moved this entry past the status we read —
      // our event is still a truthful audit record (the claim WAS found
      // unadmitted at this moment), just not the one that changed the
      // projection. Nothing to reconcile.
      this.logger.warn(`org-memory downgrade: entry ${entryId} status changed concurrently, projection update skipped`);
    }
  }

  /** Admin correction (Story 6, FR-012/FR-014) — resolves a conflict back to
   * `active`. Throws `MemoryNotFoundError` (the controller's 404) for an
   * unknown id AND for an invalid-state correction — byte-identical, so a
   * caller cannot tell the two apart. */
  async correct(tenantId: string, entryId: string, actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry> {
    const current = await this.getById(tenantId, entryId);
    if (!current) throw new MemoryNotFoundError(entryId);
    const status = nextStatus(current.status, 'memory.entry.corrected');
    if (!status) throw new MemoryNotFoundError(entryId);
    const seq = await this.appendEventWithRetry(tenantId, entryId, 'memory.entry.corrected', `user:${actorUserId}`, null, null, {
      title: patch.title ?? current.title,
      summary: patch.summary ?? current.summary,
    });
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.update({
        where: { id: entryId },
        // `humanCorrected` (migration 0070): from here on learning never
        // rewrites this entry (FR-013).
        data: { ...(patch.title ? { title: patch.title } : {}), ...(patch.summary ? { summary: patch.summary } : {}), status, revision: seq, humanCorrected: true },
      }),
    );
    // research.md R1/R2 — the 4th write site. Re-embeds unconditionally from
    // the resulting row (not just when title/summary were in the patch): a
    // correction that only resolves status still leaves the existing
    // embedding valid for the UNCHANGED title/summary, so re-running embed on
    // the same text is a harmless no-op in that case, not a correctness risk.
    this.embedAndStore(tenantId, entryId, row.title, row.summary);
    return toMemoryEntry(row);
  }

  /** Admin deletion (Story 6, FR-012/FR-014) — event-sourced, row retained. */
  async delete(tenantId: string, entryId: string, actorUserId: string): Promise<void> {
    const current = await this.getById(tenantId, entryId);
    if (!current) throw new MemoryNotFoundError(entryId);
    const status = nextStatus(current.status, 'memory.entry.deleted');
    if (!status) throw new MemoryNotFoundError(entryId);
    const seq = await this.appendEventWithRetry(tenantId, entryId, 'memory.entry.deleted', `user:${actorUserId}`, null, null, {});
    await withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.update({ where: { id: entryId }, data: { status, revision: seq } }));
  }

  /** Grandbo epic (Story 3) — an admin's direct, manually-authored entry.
   * Deliberately bypasses `applyWrite`/`MemoryWrite` entirely (research.md
   * R8): `correct()`/`delete()` above already established the precedent that
   * a direct admin action isn't routed through the extraction fold, because
   * it has no `sourceClaimRef` to carry. `tags` MUST be supplied by the
   * caller — this method does not compute them (that's `computeTags()`,
   * called at the controller layer per research.md R11, since it's a pure
   * `@landfall/org-memory` function with no I/O, not something this
   * persistence-layer method should own) — an empty `tags` array here would
   * silently reproduce the M2 finding (an entry `matchRelevantEntries()` can
   * never return). `actorName` must already be resolved by the caller (this
   * method does not itself look up the `User` row — research.md R12).
   *
   * specs/20260921-101054-war-room-chat-context (T052b/T057): also the write
   * path for an in-room memory proposal a human accepted or edited —
   * `MemoryProposalService` is the other caller, passing `expiresAt` (an
   * optional expiry the room recorded) and `sourceIncidentIds` (the one
   * incident the proposal came from) alongside the same admin-authored shape.
   * An admin's own hand-written entry (the original Story 3 caller) still
   * passes neither and gets the original behaviour: never expires, credited
   * to no incident. */
  async createManual(tenantId: string, input: ManualEntryInput, actorUserId: string, actorName: string): Promise<MemoryEntry> {
    const entryId = randomUUID();
    const sourceIncidentIds = input.sourceIncidentIds ?? [];
    await this.appendEventWithRetry(tenantId, entryId, 'memory.entry.created', `user:${actorUserId}`, sourceIncidentIds[0] ?? null, null, {
      title: input.title,
      summary: input.summary,
      confidence: 'established',
      subjectType: input.subjectType,
      subjectKey: input.subjectKey,
      tags: input.tags,
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt ? input.expiresAt.toISOString() : null } : {}),
    });
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.create({
        data: {
          id: entryId,
          tenantId,
          subjectType: input.subjectType,
          subjectKey: input.subjectKey,
          tags: input.tags,
          title: input.title,
          summary: input.summary,
          confidence: 'established',
          status: 'active',
          revision: 1,
          sourceIncidentIds,
          createdByUserId: actorUserId,
          createdByName: actorName,
          expiresAt: input.expiresAt ?? null,
        },
      }),
    );
    this.embedAndStore(tenantId, entryId, input.title, input.summary); // research.md R1/R2
    return toMemoryEntry(row);
  }

  /** Grandbo epic (Story 4) — record that `entryId` was consulted and
   * matched by the diagnosis agent's `query_org_memory` tool call while
   * working `citingIncidentId` (research.md R4's operational definition of
   * "cited"). Idempotent per `(tenantId, entryId, citingIncidentId)` —
   * calling this twice for the same triple (e.g. two overlapping-topic tool
   * calls in one investigation) records one row, not two. */
  async recordCitation(tenantId: string, entryId: string, citingIncidentId: string, offeredVia: MemoryOfferedVia = 'query'): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.upsert({
        where: { tenantId_entryId_citingIncidentId: { tenantId, entryId, citingIncidentId } },
        create: { tenantId, entryId, citingIncidentId, offeredVia },
        // The first offer stands: a belief offered when the room opened stays
        // `room-open` when Beacon also asks for it later.
        update: {},
      }),
    );
  }

  /** Grandbo epic (Story 4) — every incident that has cited `entryId`,
   * newest first. */
  async listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.findMany({
        where: { tenantId, entryId },
        orderBy: { citedAt: 'desc' },
        select: { citingIncidentId: true, citedAt: true, offeredVia: true, outcome: true, outcomeAt: true },
      }),
    );
    return rows.map((r) => ({
      citingIncidentId: r.citingIncidentId,
      citedAt: r.citedAt,
      offeredVia: (r.offeredVia === 'room-open' ? 'room-open' : 'query') as MemoryOfferedVia,
      outcome: (r.outcome ?? null) as MemoryUseOutcome | null,
      outcomeAt: r.outcomeAt ?? null,
    }));
  }

  // ── specs/20261002-second-brain-learning-cycle ─────────────────────────────

  /** A relation between two beliefs (FR-012). The unique index on
   * (tenant, from, to, relation) is the idempotency guard: a second call hits
   * it and writes nothing, so a learning pass re-run for the same close does
   * not add a second history row to either entry. */
  async link(tenantId: string, input: MemoryLinkInput, actor: string): Promise<void> {
    try {
      await withTenant(this.prisma, tenantId, (tx) =>
        tx.orgMemoryLink.create({
          data: {
            tenantId,
            fromEntryId: input.fromEntryId,
            toEntryId: input.toEntryId,
            relation: input.relation,
            reason: input.reason,
            incidentId: input.incidentId ?? null,
            actor,
          },
        }),
      );
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // already linked
      throw e;
    }
    // Both ends get the link in their history. Only the lesson that draws the
    // relation carries the claim: on the other end that claim is the one that
    // disagreed, and it must never read as something that entry rests on.
    const from = await this.getById(tenantId, input.fromEntryId);
    if (from && nextStatus(from.status, 'memory.entry.linked')) {
      const seq = await this.appendEventWithRetry(tenantId, from.id, 'memory.entry.linked', actor, input.incidentId ?? null, input.sourceClaimRef ?? null, {
        direction: 'out',
        otherEntryId: input.toEntryId,
        relation: input.relation,
        reason: input.reason,
      });
      await withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.updateMany({ where: { id: from.id, tenantId }, data: { revision: seq } }));
    }
    const to = await this.getById(tenantId, input.toEntryId);
    if (to && nextStatus(to.status, 'memory.entry.linked')) {
      const seq = await this.appendEventWithRetry(tenantId, to.id, 'memory.entry.linked', actor, null, null, {
        direction: 'in',
        otherEntryId: input.fromEntryId,
        relation: input.relation,
        reason: input.reason,
        ...(input.incidentId ? { incidentId: input.incidentId } : {}),
      });
      await withTenant(this.prisma, tenantId, (tx) => tx.orgMemoryEntry.updateMany({ where: { id: to.id, tenantId }, data: { revision: seq } }));
    }
  }

  async listLinks(tenantId: string, entryIds?: readonly string[]): Promise<MemoryLink[]> {
    if (entryIds && entryIds.length === 0) return [];
    const ids = entryIds ? [...entryIds] : null;
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryLink.findMany({
        where: { tenantId, ...(ids ? { OR: [{ fromEntryId: { in: ids } }, { toEntryId: { in: ids } }] } : {}) },
        orderBy: { createdAt: 'asc' },
      }),
    );
    return rows.map((r) => ({
      fromEntryId: r.fromEntryId,
      toEntryId: r.toEntryId,
      relation: r.relation as MemoryRelation,
      reason: r.reason,
      incidentId: r.incidentId,
      createdAt: r.createdAt,
    }));
  }

  async listEvents(tenantId: string, entryId: string): Promise<MemoryEventRecord[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEvent.findMany({ where: { tenantId, entryId }, orderBy: { seq: 'asc' } }),
    );
    return rows.map((r) => {
      const ref = r.sourceClaimRef as Partial<SourceClaimRef> | null;
      return {
        entryId: r.entryId,
        seq: r.seq,
        eventType: r.eventType as MemoryEventType,
        actor: r.actor,
        sourceIncidentId: r.sourceIncidentId,
        sourceClaimRef: ref && typeof ref.incidentId === 'string' && typeof ref.seq === 'number' ? { incidentId: ref.incidentId, seq: ref.seq } : null,
        payload: (r.payload ?? {}) as Record<string, unknown>,
        createdAt: r.createdAt,
      };
    });
  }

  /** One finding the entry rested on is no longer admitted while something
   * else still supports it (FR-015). The evidence is rebuilt from the entry's
   * own events, so an entry written before the learning cycle (a claim ref on
   * its events, nothing in `evidence`) gets its evidence materialized here,
   * with the withdrawn finding marked and the rest intact. */
  async withdrawEvidence(tenantId: string, entryId: string, ref: SourceClaimRef, opts?: { reason?: string; actor?: string }): Promise<void> {
    const current = await this.getById(tenantId, entryId);
    if (!current) return;
    if (!nextStatus(current.status, 'memory.entry.evidence_withdrawn')) return;
    const before = foldEvidence(await this.listEvents(tenantId, entryId), current.summary);
    const item = before.find((e) => e.incidentId === ref.incidentId && e.seq === ref.seq);
    // Not something the entry rests on, or already withdrawn: nothing to do.
    if (!item || item.admitted === false) return;
    const seq = await this.appendEventWithRetry(
      tenantId,
      entryId,
      'memory.entry.evidence_withdrawn',
      opts?.actor ?? 'system:downgrade-detector',
      ref.incidentId,
      { incidentId: ref.incidentId, seq: ref.seq },
      { incidentId: ref.incidentId, seq: ref.seq, ...(opts?.reason ? { reason: opts.reason } : {}) },
    );
    const evidence = markWithdrawn(before, ref);
    const stillSupporting = supportingIncidentIds(evidence);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.updateMany({
        where: { id: entryId, tenantId },
        data: {
          revision: seq,
          evidence: evidence as unknown as Prisma.InputJsonValue,
          // An incident with nothing admitted left no longer supports the entry.
          sourceIncidentIds: current.sourceIncidentIds.filter((id) => id !== ref.incidentId || stillSupporting.includes(id)),
        },
      }),
    );
  }

  async recordCitationOutcome(tenantId: string, entryId: string, citingIncidentId: string, outcome: MemoryUseOutcome): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.updateMany({ where: { tenantId, entryId, citingIncidentId }, data: { outcome, outcomeAt: new Date() } }),
    );
  }

  async findCitations(tenantId: string, filter?: { citingIncidentId?: string }): Promise<MemoryCitationRow[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.findMany({
        where: { tenantId, ...(filter?.citingIncidentId ? { citingIncidentId: filter.citingIncidentId } : {}) },
        orderBy: { citedAt: 'desc' },
        select: { entryId: true, citingIncidentId: true, citedAt: true, offeredVia: true, outcome: true, outcomeAt: true },
      }),
    );
    return rows.map((r) => ({
      entryId: r.entryId,
      citingIncidentId: r.citingIncidentId,
      citedAt: r.citedAt,
      offeredVia: (r.offeredVia === 'room-open' ? 'room-open' : 'query') as MemoryOfferedVia,
      outcome: (r.outcome ?? null) as MemoryUseOutcome | null,
      outcomeAt: r.outcomeAt ?? null,
    }));
  }

  /** Idempotency check for extraction (R3): has this incident already been
   * fully extracted? Delegated to the caller checking the INCIDENT's own
   * timeline for a `memory.extraction.completed` marker — this store has
   * no concept of "which incidents were processed", by design (R3's rationale). */
  private async mustGetForUpdate(tenantId: string, entryId: string): Promise<MemoryEntry> {
    const current = await this.getById(tenantId, entryId);
    if (!current) throw new MemoryNotFoundError(entryId);
    return current;
  }
}
