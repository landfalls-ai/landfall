// org-memory.repository.ts — the only place that reads/writes
// `org_memory_events`/`org_memory_entries` (feature 054, R4/R12).
// `org_memory_events` is the append-only source of truth; `org_memory_entries`
// is a projection this repository keeps in sync inline — never independently
// mutated (Constitution Principle IV).
//
// Seq allocation mirrors `IncidentsService.appendInternal`/`ChatReactionService
// .appendOcc`: read the current max seq for this entryId, propose the next
// one, and rely on the DB's `UNIQUE(entry_id, seq)` constraint to catch a
// concurrent writer — retrying with a freshly-read seq rather than losing or
// corrupting either update (the concurrent-writer Edge Case, tasks.md T017/G1).
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma, PrismaService, withTenant } from '@landfall/persistence';
import {
  nextStatus,
  type EmbeddingProvider,
  type MemoryEntry,
  type MemoryEntryStatus,
  type MemoryEventType,
  type MemoryWrite,
  type ExistingEntryForExtraction,
  type SourceClaimRef,
} from '@landfall/org-memory';
import { EMBEDDING_PROVIDER } from './embedding-provider.token';

const MAX_APPEND_ATTEMPTS = 6;

/**
 * Cosine-distance cutoff for `findRelevantByEmbedding` (data-model.md, FR-003 —
 * corrected by the senior design review: an unbounded "nearest N" search would
 * violate FR-003 by construction, always returning something regardless of how
 * distant it actually is). pgvector's `<=>` operator returns cosine distance in
 * `[0, 2]` (0 = identical direction, 1 = orthogonal/unrelated, 2 = opposite).
 * 0.5 is a deliberately permissive threshold for two SHORT free-text strings
 * (a title+summary, a query topic) rather than long documents — short text
 * embeddings cluster less tightly, so a stricter cutoff tuned for long-document
 * retrieval would reject genuinely related short incident descriptions.
 */
export const MAX_VECTOR_DISTANCE = 0.5;

function toMemoryEntry(row: {
  id: string;
  subjectType: string;
  subjectKey: string;
  tags: string[];
  title: string;
  summary: string;
  confidence: string;
  status: string;
  revision: number;
  sourceIncidentIds: string[];
  createdByName?: string | null;
  createdAt: Date;
  updatedAt: Date;
}): MemoryEntry {
  return {
    id: row.id,
    subjectType: row.subjectType as MemoryEntry['subjectType'],
    subjectKey: row.subjectKey,
    tags: row.tags,
    title: row.title,
    summary: row.summary,
    confidence: row.confidence as MemoryEntry['confidence'],
    status: row.status as MemoryEntryStatus,
    revision: row.revision,
    sourceIncidentIds: row.sourceIncidentIds,
    // Grandbo epic (Story 3): present only on a manually-created entry.
    // Deliberately NOT `createdByUserId` here — that column is server-side
    // only, never part of the `MemoryEntry` shape any consumer sees
    // (research.md R13, senior review S6 — avoids leaking a raw user id
    // through the broader-scoped Edge Bridge route, which spreads whatever
    // this function returns verbatim).
    ...(row.createdByName ? { createdByName: row.createdByName } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class OrgMemoryRepository {
  private readonly logger = new Logger(OrgMemoryRepository.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddingProvider: EmbeddingProvider,
  ) {}

  /**
   * 20260823-grandbo-memory-architecture (research.md R1/R2, data-model.md):
   * fire-and-forget embed-then-UPDATE, called AFTER each write site's own
   * `applyWrite`/`createManual`/`correct` transaction has already committed —
   * NEVER from inside one. Embedding is a real network call (Bedrock or
   * Ollama) that can be slow; running it inside the same transaction risked
   * exceeding Prisma's default 5000ms transaction timeout, which would roll
   * back the WHOLE write (losing the entry itself, not just its embedding) —
   * mirrors `diagnosis.service.ts`'s own existing citation-recording
   * fire-and-forget pattern (`void promise.catch(() => undefined)`) exactly.
   *
   * Post-merge review fix (2026-08-21, real finding, confirmed against
   * migrations 0006/0030 before fixing): the UPDATE MUST run through
   * `withTenant` — a bare `this.prisma.$executeRaw` never sets the
   * `app.tenant_id` GUC that `org_memory_entries`'s `FORCE ROW LEVEL
   * SECURITY` policy checks. In any environment connecting as the
   * non-superuser `landfall_app` role (AWS dev/prod, per migration 0006 —
   * the ONLY role production ever uses), that UPDATE silently matches ZERO
   * rows: `$executeRaw` doesn't throw on a no-op, so `embedding` just stays
   * NULL forever, indistinguishable from FR-007's intended graceful-
   * degradation path. Only the local/Testcontainers bootstrap superuser
   * (which bypasses RLS entirely) ever let this appear to work. This is its
   * own separate `withTenant` transaction, not the entry's own — still
   * strictly AFTER the entry's own write commits, per the design above.
   *
   * A failure here (FR-007's write-side guarantee) leaves `embedding` NULL —
   * the entry itself is already durably created/updated by the time this
   * runs, and NULL is eligible for the backfill script (T019) later. Callers
   * do not and must not `await` this.
   */
  private embedAndStore(tenantId: string, entryId: string, title: string, summary: string): void {
    void this.embeddingProvider
      .embed(`${title}\n${summary}`)
      .then((vec) => {
        if (!vec) return; // provider degraded gracefully — leave embedding NULL
        return withTenant(this.prisma, tenantId, (tx) =>
          tx.$executeRaw`
            UPDATE org_memory_entries SET embedding = ${JSON.stringify(vec)}::vector
            WHERE id = ${entryId}::uuid AND tenant_id = ${tenantId}::uuid`,
        );
      })
      .catch((e: unknown) => {
        this.logger.warn(`embedAndStore failed for entry ${entryId}, embedding left NULL: ${e instanceof Error ? e.message : String(e)}`);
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
        select: { id: true, subjectType: true, subjectKey: true, status: true, confidence: true, title: true, summary: true, sourceIncidentIds: true },
      }),
    );
    const refs = await this.sourceClaimRefsByEntry(tenantId, rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      subjectType: r.subjectType as ExistingEntryForExtraction['subjectType'],
      subjectKey: r.subjectKey,
      status: r.status as MemoryEntryStatus,
      confidence: r.confidence as ExistingEntryForExtraction['confidence'],
      title: r.title,
      summary: r.summary,
      sourceClaimRefs: refs.get(r.id) ?? [],
      sourceIncidentIds: r.sourceIncidentIds,
    }));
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
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: 'active' }, select: { id: true } }),
    );
    const refs = await this.sourceClaimRefsByEntry(tenantId, rows.map((r) => r.id));
    return rows.flatMap((r) => {
      const list = refs.get(r.id);
      return list && list.length ? [{ entryId: r.id, refs: list }] : [];
    });
  }

  /** The `sourceClaimRef`s recorded on `entryIds`' events, grouped by entry.
   * Filtered in code rather than with a JSON-null predicate: the volume is one
   * organization's memory events, and Prisma's nullable-Json filter shapes
   * are the kind of thing that is easy to get subtly wrong. */
  private async sourceClaimRefsByEntry(tenantId: string, entryIds: string[]): Promise<Map<string, SourceClaimRef[]>> {
    const out = new Map<string, SourceClaimRef[]>();
    if (entryIds.length === 0) return out;
    const events = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEvent.findMany({
        where: { tenantId, entryId: { in: entryIds } },
        select: { entryId: true, sourceClaimRef: true },
        orderBy: { seq: 'asc' },
      }),
    );
    for (const e of events) {
      const ref = e.sourceClaimRef as Partial<SourceClaimRef> | null;
      if (!ref || typeof ref.incidentId !== 'string' || typeof ref.seq !== 'number') continue;
      const list = out.get(e.entryId) ?? [];
      if (!list.some((r) => r.incidentId === ref.incidentId && r.seq === ref.seq)) list.push({ incidentId: ref.incidentId, seq: ref.seq });
      out.set(e.entryId, list);
    }
    return out;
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
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: { not: 'deleted' } }, orderBy: { updatedAt: 'desc' } }),
    );
    return rows.map(toMemoryEntry);
  }

  /** Only `active` entries — the eligible set for every read-only consumer
   * (diagnosis port, chat, MCP tool, Edge Bridge). */
  async listActive(tenantId: string): Promise<MemoryEntry[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.findMany({ where: { tenantId, status: 'active' } }),
    );
    return rows.map(toMemoryEntry);
  }

  /**
   * 20260823-grandbo-memory-architecture (research.md R3/R6): the vector-
   * similarity half of hybrid retrieval — ids only, ordered nearest-first, so
   * `findRelevant` (org-memory-read.service.ts) can fuse them with the
   * existing lexical ranking via `fuseRankings` and re-hydrate from its own
   * already-fetched `listActive` map. Two explicit safety predicates, NEITHER
   * of which RLS alone provides here (RLS is DEFENSE IN DEPTH in this
   * codebase, never the sole isolation mechanism — this raw SQL still runs
   * inside `withTenant`'s RLS-scoped transaction, but also states its own
   * `tenant_id` predicate directly, matching every other raw-SQL site in this
   * repo, research.md R3): `tenant_id = $1` (tenant isolation) and
   * `embedding <=> $2::vector < MAX_VECTOR_DISTANCE` (FR-003's relevance
   * floor — an unbounded nearest-N search would always return something
   * regardless of how unrelated it actually is).
   *
   * The embedding is bound as a JSON-stringified array (`${JSON.stringify(
   * queryEmbedding)}::vector`), NOT the raw `number[]` — verified live: a raw
   * array fails Prisma's own parameter serialization for a Rust-side `Value`
   * conversion before it ever reaches Postgres, while pgvector's own text
   * input format (`[0.1,0.2,...]`) is byte-identical to `JSON.stringify`'s
   * output for a plain number array, which is why the cast succeeds.
   */
  async findRelevantByEmbedding(
    tenantId: string,
    queryEmbedding: readonly number[],
    candidatePool: number,
  ): Promise<string[]> {
    const vec = JSON.stringify(queryEmbedding);
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM org_memory_entries
        WHERE tenant_id = ${tenantId}::uuid
          AND status = 'active'
          AND embedding IS NOT NULL
          AND embedding <=> ${vec}::vector < ${MAX_VECTOR_DISTANCE}
        ORDER BY embedding <=> ${vec}::vector
        LIMIT ${candidatePool}
      `,
    );
    return rows.map((r) => r.id);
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
      const entryId = randomUUID();
      await this.appendEventWithRetry(
        tenantId,
        entryId,
        'memory.entry.created',
        actor,
        write.sourceIncidentId,
        write.sourceClaimRef,
        { title: write.title, summary: write.summary, confidence: write.confidence, subjectType: write.subjectType, subjectKey: write.subjectKey, tags: write.tags },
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
        { title: write.title, summary: write.summary, confidence: write.confidence, subjectType: write.subjectType, subjectKey: write.subjectKey },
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
          },
        }),
      );
      this.embedAndStore(tenantId, write.entryId, write.title, write.summary); // research.md R1/R2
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
  async downgrade(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string }): Promise<void> {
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
      opts?.reason ? { reason: opts.reason } : {},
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

  /** Admin correction (Story 6, FR-012/FR-014) — resolves a conflict back to `active`. */
  async correct(tenantId: string, entryId: string, actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry> {
    const current = await this.getById(tenantId, entryId);
    if (!current) throw new NotFoundException();
    const status = nextStatus(current.status, 'memory.entry.corrected');
    if (!status) throw new NotFoundException(); // byte-identical 404 for an invalid-state correction, same as unknown id
    const seq = await this.appendEventWithRetry(tenantId, entryId, 'memory.entry.corrected', `user:${actorUserId}`, null, null, {
      title: patch.title ?? current.title,
      summary: patch.summary ?? current.summary,
    });
    const row = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryEntry.update({
        where: { id: entryId },
        data: { ...(patch.title ? { title: patch.title } : {}), ...(patch.summary ? { summary: patch.summary } : {}), status, revision: seq },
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
    if (!current) throw new NotFoundException();
    const status = nextStatus(current.status, 'memory.entry.deleted');
    if (!status) throw new NotFoundException();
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
   * method does not itself look up the `User` row — research.md R12). */
  async createManual(
    tenantId: string,
    input: { subjectType: string; subjectKey: string; title: string; summary: string; tags: string[] },
    actorUserId: string,
    actorName: string,
  ): Promise<MemoryEntry> {
    const entryId = randomUUID();
    await this.appendEventWithRetry(tenantId, entryId, 'memory.entry.created', `user:${actorUserId}`, null, null, {
      title: input.title,
      summary: input.summary,
      confidence: 'established',
      subjectType: input.subjectType,
      subjectKey: input.subjectKey,
      tags: input.tags,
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
          sourceIncidentIds: [],
          createdByUserId: actorUserId,
          createdByName: actorName,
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
  async recordCitation(tenantId: string, entryId: string, citingIncidentId: string): Promise<void> {
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.upsert({
        where: { tenantId_entryId_citingIncidentId: { tenantId, entryId, citingIncidentId } },
        create: { tenantId, entryId, citingIncidentId },
        update: {},
      }),
    );
  }

  /** Grandbo epic (Story 4) — every incident that has cited `entryId`,
   * newest first. */
  async listCitations(tenantId: string, entryId: string): Promise<Array<{ citingIncidentId: string; citedAt: Date }>> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.orgMemoryCitation.findMany({
        where: { tenantId, entryId },
        orderBy: { citedAt: 'desc' },
        select: { citingIncidentId: true, citedAt: true },
      }),
    );
    return rows;
  }

  /** Idempotency check for extraction (R3): has this incident already been
   * fully extracted? Delegated to the caller checking the INCIDENT's own
   * timeline for a `memory.extraction.completed` marker — this repository has
   * no concept of "which incidents were processed", by design (R3's rationale). */
  private async mustGetForUpdate(tenantId: string, entryId: string): Promise<MemoryEntry> {
    const current = await this.getById(tenantId, entryId);
    if (!current) throw new NotFoundException(`org memory entry not found: ${entryId}`);
    return current;
  }
}
