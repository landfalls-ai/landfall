// memory-conformance.ts — the implementation-agnostic battery for the
// MemoryStore / MemoryRetriever ports (pluggable-core T076;
// contracts/phase-2-ports.md's Conformance paragraph, plugin-contract §7).
// One `it()` per behaviour, baseline-relative (never an absolute id). Runs
// against the in-memory pair in this lib's own Jest project
// (test/in-memory.conformance.spec.ts), against Postgres in core-api's
// Testcontainers suite (postgres-memory-conformance.integration-spec.ts) and
// against Zep Cloud when ZEP_API_KEY is present.
//
// Import from the concrete modules, not the package barrel — the barrel does
// not export this file (Jest globals must not leak into the lib), and the
// path alias `@landfall/org-memory/conformance` points straight here.
import { withAdmissionGuard } from '../src/admission-guard';
import { computeTags } from '../src/relevance';
import type { MemoryRetriever, MemoryStore } from '../src/ports';
import type { MemoryEntry, MemoryWrite, SourceClaimRef } from '../src/types';

export interface MemoryConformanceHarness {
  readonly store: MemoryStore;
  readonly retriever: MemoryRetriever;
  /** A tenant nothing else has written to — a NEW one per call (a real
   * organization for a backend with a real tenant table). */
  freshTenant(): Promise<string> | string;
  /** A source claim ref the harness treats as admitted — a new one per call. */
  admittedRef(): SourceClaimRef;
  /** A source claim ref the harness treats as NOT admitted — a new one per call. */
  unadmittedRef(): SourceClaimRef;
  /**
   * The same backend's retriever built over an embedder that always fails
   * (throws or returns null). Only meaningful when the implementation has a
   * vector half (`embeddingDimensions` is a number); omit otherwise and the
   * degraded-retrieval behaviour is not asserted.
   */
  retrieverWithFailingEmbedder?(): Promise<MemoryRetriever> | MemoryRetriever;
}

const ACTOR = 'system:conformance';
/** Acting admins: uuids, because a backend with a real `created_by_user_id`
 * column (Postgres) rejects anything else. */
const ADMIN_A = '00000000-0000-4000-8000-0000000000aa';
const ADMIN_B = '00000000-0000-4000-8000-0000000000bb';
let counter = 0;
/** A subject key unique to this process run, so lexical hits are unambiguous. */
const uniqueSubject = (): string => `conf-subject-${Date.now().toString(36)}-${++counter}`;

/**
 * Capability-declared skip (plugin-contract §7): the harness is resolved
 * lazily inside each `it()`, so `it.skip` cannot be decided at define time.
 * The test passes vacuously and says so on stderr.
 */
function notDeclared(capability: string): void {
  console.warn(`memory conformance: implementation does not declare capability ${capability}; behaviour not asserted`);
}

function createWrite(ref: SourceClaimRef, subjectKey: string, over: Partial<Extract<MemoryWrite, { kind: 'create' }>> = {}): MemoryWrite {
  const title = `${subjectKey} connection pool exhausted`;
  return {
    kind: 'create',
    subjectType: 'service',
    subjectKey,
    tags: computeTags(title),
    title,
    summary: `${subjectKey} ran out of database connections under load`,
    confidence: 'established',
    sourceIncidentId: ref.incidentId,
    sourceClaimRef: ref,
    ...over,
  };
}

async function findBySubject(store: MemoryStore, tenantId: string, subjectKey: string): Promise<MemoryEntry> {
  const entry = (await store.listAll(tenantId)).find((e) => e.subjectKey === subjectKey);
  if (!entry) throw new Error(`conformance: no entry for subject ${subjectKey}`);
  return entry;
}

export function runMemoryConformance(getHarness: () => Promise<MemoryConformanceHarness> | MemoryConformanceHarness): void {
  const harness = async (): Promise<MemoryConformanceHarness> => getHarness();

  describe('MemoryStore conformance', () => {
    it('declares a name and its capabilities on both ports', async () => {
      const h = await harness();
      expect(typeof h.store.name).toBe('string');
      expect(h.store.name.length).toBeGreaterThan(0);
      expect(h.retriever.name).toBe(h.store.name);
      for (const caps of [h.store.capabilities(), h.retriever.capabilities()]) {
        expect(caps.embeddingDimensions === null || typeof caps.embeddingDimensions === 'number').toBe(true);
        expect(typeof caps.temporal).toBe('boolean');
        expect(typeof caps.extractsItself).toBe('boolean');
      }
    });

    it('applyWrite(create) then getById: an active, revision-1 entry attributed to its source incident', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const ref = h.admittedRef();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(ref, subject), ACTOR);
      const listed = await findBySubject(h.store, tenant, subject);
      const got = await h.store.getById(tenant, listed.id);
      expect(got).toMatchObject({ id: listed.id, subjectKey: subject, status: 'active', revision: 1, confidence: 'established', sourceIncidentIds: [ref.incidentId] });
      expect(got!.createdByName).toBeUndefined();
    });

    it('getById of an id nothing wrote resolves null', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      expect(await h.store.getById(tenant, '00000000-0000-4000-8000-000000000000')).toBeNull();
    });

    it('applyWrite(revise) moves the entry to the revised subject, bumps the revision and unions the source incidents', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const first = h.admittedRef();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(first, subject, { subjectType: 'other', subjectKey: `${subject}-stale` }), ACTOR);
      const entry = await findBySubject(h.store, tenant, `${subject}-stale`);
      const second = h.admittedRef();
      await h.store.applyWrite(
        tenant,
        { kind: 'revise', entryId: entry.id, subjectType: 'service', subjectKey: subject, title: 'revised title', summary: 'revised summary', confidence: 'established', sourceIncidentId: second.incidentId, sourceClaimRef: second },
        ACTOR,
      );
      const got = await h.store.getById(tenant, entry.id);
      expect(got).toMatchObject({ subjectType: 'service', subjectKey: subject, title: 'revised title', summary: 'revised summary', status: 'active' });
      expect(got!.revision).toBeGreaterThan(entry.revision);
      expect(new Set(got!.sourceIncidentIds)).toEqual(new Set([first.incidentId, second.incidentId]));
    });

    it('applyWrite(conflict) flags the entry conflicted and never auto-resolves it', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const ref = h.admittedRef();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(ref, subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      const other = h.admittedRef();
      await h.store.applyWrite(tenant, { kind: 'conflict', entryId: entry.id, proposedTitle: 'the opposite', proposedSummary: 'it was DNS', sourceIncidentId: other.incidentId, sourceClaimRef: other }, ACTOR);
      expect((await h.store.getById(tenant, entry.id))!.status).toBe('conflicted');
      expect((await h.store.listActive(tenant)).some((e) => e.id === entry.id)).toBe(false);
    });

    it('listVisible excludes deleted and includes downgraded and conflicted; listActive includes only active; listAll includes everything', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subjects = { active: uniqueSubject(), downgraded: uniqueSubject(), conflicted: uniqueSubject(), deleted: uniqueSubject() };
      for (const s of Object.values(subjects)) await h.store.applyWrite(tenant, createWrite(h.admittedRef(), s), ACTOR);
      const downgraded = await findBySubject(h.store, tenant, subjects.downgraded);
      await h.store.downgrade(tenant, downgraded.id);
      const conflicted = await findBySubject(h.store, tenant, subjects.conflicted);
      const other = h.admittedRef();
      await h.store.applyWrite(tenant, { kind: 'conflict', entryId: conflicted.id, proposedTitle: 'x', proposedSummary: 'y', sourceIncidentId: other.incidentId, sourceClaimRef: other }, ACTOR);
      const deleted = await findBySubject(h.store, tenant, subjects.deleted);
      await h.store.delete(tenant, deleted.id, ADMIN_A);

      const visible = (await h.store.listVisible(tenant)).map((e) => e.subjectKey);
      expect(visible).toEqual(expect.arrayContaining([subjects.active, subjects.downgraded, subjects.conflicted]));
      expect(visible).not.toContain(subjects.deleted);
      const active = (await h.store.listActive(tenant)).map((e) => e.subjectKey);
      expect(active).toContain(subjects.active);
      expect(active).not.toContain(subjects.downgraded);
      expect(active).not.toContain(subjects.conflicted);
      expect(active).not.toContain(subjects.deleted);
      const all = (await h.store.listAll(tenant)).map((e) => e.subjectKey);
      expect(all).toEqual(expect.arrayContaining(Object.values(subjects)));
    });

    it('createManual → correct → delete: status transitions, the corrected wording sticks, the row is retained as deleted', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      const created = await h.store.createManual(tenant, { subjectType: 'runbook', subjectKey: subject, title: 'before', summary: 'before summary', tags: ['runbook'] }, ADMIN_A, 'Ada Admin');
      expect(created).toMatchObject({ subjectKey: subject, status: 'active', revision: 1, confidence: 'established', createdByName: 'Ada Admin', sourceIncidentIds: [] });

      const corrected = await h.store.correct(tenant, created.id, ADMIN_A, { title: 'after' });
      expect(corrected).toMatchObject({ id: created.id, title: 'after', summary: 'before summary', status: 'active' });
      expect(corrected.revision).toBeGreaterThan(created.revision);

      await h.store.delete(tenant, created.id, ADMIN_A);
      const gone = await h.store.getById(tenant, created.id);
      expect(gone).toMatchObject({ id: created.id, status: 'deleted' });
      expect((await h.store.listAll(tenant)).some((e) => e.id === created.id)).toBe(true);
    });

    it('correct resolves a conflicted entry back to active', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      const other = h.admittedRef();
      await h.store.applyWrite(tenant, { kind: 'conflict', entryId: entry.id, proposedTitle: 'x', proposedSummary: 'y', sourceIncidentId: other.incidentId, sourceClaimRef: other }, ACTOR);
      const resolved = await h.store.correct(tenant, entry.id, ADMIN_A, { summary: 'settled' });
      expect(resolved).toMatchObject({ status: 'active', summary: 'settled' });
    });

    it('correct and delete reject an unknown id and an invalid transition with MemoryNotFoundError', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const unknown = '00000000-0000-4000-8000-000000000001';
      await expect(h.store.correct(tenant, unknown, ADMIN_A, { title: 'x' })).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
      await expect(h.store.delete(tenant, unknown, ADMIN_A)).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
      const created = await h.store.createManual(tenant, { subjectType: 'service', subjectKey: uniqueSubject(), title: 't', summary: 's', tags: [] }, ADMIN_A, 'Ada');
      await h.store.delete(tenant, created.id, ADMIN_A);
      await expect(h.store.delete(tenant, created.id, ADMIN_A)).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
      await expect(h.store.correct(tenant, created.id, ADMIN_A, { title: 'x' })).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
    });

    it('downgrade marks an active entry downgraded, is a no-op on a second call and on an unknown id, and keeps the row', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      await h.store.downgrade(tenant, entry.id, { reason: 'conformance', actor: 'system:conformance' });
      const once = await h.store.getById(tenant, entry.id);
      expect(once!.status).toBe('downgraded');
      await h.store.downgrade(tenant, entry.id);
      expect(await h.store.getById(tenant, entry.id)).toMatchObject({ status: 'downgraded', revision: once!.revision });
      await expect(h.store.downgrade(tenant, '00000000-0000-4000-8000-000000000002')).resolves.toBeUndefined();
    });

    it('recordCitation is visible in listCitations, newest first, and idempotent per (entry, incident)', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const created = await h.store.createManual(tenant, { subjectType: 'service', subjectKey: uniqueSubject(), title: 't', summary: 's', tags: [] }, ADMIN_A, 'Ada');
      const citing = h.admittedRef().incidentId;
      await h.store.recordCitation(tenant, created.id, citing);
      await h.store.recordCitation(tenant, created.id, citing);
      const later = h.admittedRef().incidentId;
      await h.store.recordCitation(tenant, created.id, later);
      const citations = await h.store.listCitations(tenant, created.id);
      expect(citations).toHaveLength(2);
      expect(new Set(citations.map((c) => c.citingIncidentId))).toEqual(new Set([later, citing]));
      expect(citations.every((c) => c.citedAt instanceof Date)).toBe(true);
      // Newest first: non-increasing citedAt (two citations in the same
      // clock tick tie, so the order between them is not asserted).
      for (let i = 1; i < citations.length; i++) expect(citations[i - 1].citedAt.getTime()).toBeGreaterThanOrEqual(citations[i].citedAt.getTime());
    });

    it('listExistingForExtraction carries each active entry\'s source claim refs; listActiveSourceClaimRefs omits manual and downgraded entries', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const ref = h.admittedRef();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(ref, subject), ACTOR);
      const manual = await h.store.createManual(tenant, { subjectType: 'service', subjectKey: uniqueSubject(), title: 't', summary: 's', tags: [] }, ADMIN_A, 'Ada');
      const downgradedSubject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), downgradedSubject), ACTOR);
      const downgraded = await findBySubject(h.store, tenant, downgradedSubject);
      await h.store.downgrade(tenant, downgraded.id);

      const existing = await h.store.listExistingForExtraction(tenant);
      const mine = existing.find((e) => e.subjectKey === subject);
      expect(mine).toMatchObject({ status: 'active', confidence: 'established', sourceClaimRefs: [ref], sourceIncidentIds: [ref.incidentId] });
      expect(existing.some((e) => e.id === downgraded.id)).toBe(false);

      const refs = await h.store.listActiveSourceClaimRefs(tenant);
      expect(refs.find((r) => r.entryId === mine!.id)).toEqual({ entryId: mine!.id, refs: [ref] });
      expect(refs.some((r) => r.entryId === manual.id)).toBe(false);
      expect(refs.some((r) => r.entryId === downgraded.id)).toBe(false);
    });

    it('tenant A never sees tenant B: lists, getById, citations and retrieval are all scoped by the tenantId argument', async () => {
      const h = await harness();
      const a = await h.freshTenant();
      const b = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(a, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, a, subject);
      await h.store.recordCitation(a, entry.id, h.admittedRef().incidentId);

      expect((await h.store.listAll(b)).some((e) => e.id === entry.id)).toBe(false);
      expect((await h.store.listVisible(b)).some((e) => e.id === entry.id)).toBe(false);
      expect((await h.store.listActive(b)).some((e) => e.id === entry.id)).toBe(false);
      expect(await h.store.getById(b, entry.id)).toBeNull();
      expect(await h.store.listCitations(b, entry.id)).toEqual([]);
      expect((await h.store.listExistingForExtraction(b)).some((e) => e.id === entry.id)).toBe(false);
      await expect(h.store.correct(b, entry.id, ADMIN_B, { title: 'x' })).rejects.toMatchObject({ name: 'MemoryNotFoundError' });
      const found = await h.retriever.findRelevant(b, entry.title, { limit: 10 });
      expect(found.entries.some((r) => r.entry.id === entry.id)).toBe(false);
      expect((await h.store.getById(a, entry.id))!.title).toBe(entry.title); // the cross-tenant correct changed nothing
    });

    it('the admission guard rejects a write whose source claim is not admitted with MemoryAdmissionError, before the store is touched', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const admitted = new Set<string>();
      const key = (r: SourceClaimRef): string => `${r.incidentId}#${r.seq}`;
      const guarded = withAdmissionGuard(h.store, (_t, ref) => admitted.has(key(ref)));

      const bad = h.unadmittedRef();
      const badSubject = uniqueSubject();
      await expect(guarded.applyWrite(tenant, createWrite(bad, badSubject), ACTOR)).rejects.toMatchObject({ name: 'MemoryAdmissionError' });
      expect((await h.store.listAll(tenant)).some((e) => e.subjectKey === badSubject)).toBe(false);

      const good = h.admittedRef();
      admitted.add(key(good));
      const goodSubject = uniqueSubject();
      await guarded.applyWrite(tenant, createWrite(good, goodSubject), ACTOR);
      expect((await h.store.listAll(tenant)).some((e) => e.subjectKey === goodSubject)).toBe(true);

      const entry = await findBySubject(h.store, tenant, goodSubject);
      await expect(
        guarded.applyWrite(tenant, { kind: 'revise', entryId: entry.id, subjectType: 'service', subjectKey: goodSubject, title: 'x', summary: 'y', confidence: 'established', sourceIncidentId: bad.incidentId, sourceClaimRef: bad }, ACTOR),
      ).rejects.toMatchObject({ name: 'MemoryAdmissionError' });
      expect((await h.store.getById(tenant, entry.id))!.title).toBe(entry.title);
    });
  });

  describe('MemoryRetriever conformance', () => {
    it('findRelevant returns the written entry for its own subject, flagged as a lexical hit, not degraded', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      const result = await h.retriever.findRelevant(tenant, entry.title, { limit: 5 });
      const hit = result.entries.find((r) => r.entry.id === entry.id);
      expect(hit).toBeDefined();
      expect(hit!.lexical).toBe(true);
      expect(typeof hit!.score).toBe('number');
      expect(result.degraded).toBe(false);
      expect(result.entries.length).toBeLessThanOrEqual(5);
    });

    it('findRelevant never returns a non-active entry', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      await h.store.downgrade(tenant, entry.id);
      const result = await h.retriever.findRelevant(tenant, entry.title, { limit: 5 });
      expect(result.entries.some((r) => r.entry.id === entry.id)).toBe(false);
    });

    it('findRelevant with a failing embedder degrades to lexical hits and says so (embeddingDimensions)', async () => {
      const h = await harness();
      if (h.retriever.capabilities().embeddingDimensions === null || !h.retrieverWithFailingEmbedder) return notDeclared('embeddingDimensions');
      const degradedRetriever = await h.retrieverWithFailingEmbedder();
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      const result = await degradedRetriever.findRelevant(tenant, entry.title, { limit: 5 });
      expect(result.degraded).toBe(true);
      const hit = result.entries.find((r) => r.entry.id === entry.id);
      expect(hit).toBeDefined();
      expect(hit!.lexical).toBe(true);
      expect(hit!.vector).toBe(false);
    });

    it('findRelevantByEmbedding is empty for a backend without vectors and never crosses tenants (embeddingDimensions)', async () => {
      const h = await harness();
      const dims = h.retriever.capabilities().embeddingDimensions;
      const tenant = await h.freshTenant();
      const vector = Array.from({ length: dims ?? 8 }, () => 0.03);
      if (dims === null) {
        expect(await h.retriever.findRelevantByEmbedding(tenant, vector, 25)).toEqual([]);
        return;
      }
      const other = await h.freshTenant();
      const ids = await h.retriever.findRelevantByEmbedding(other, vector, 25);
      const mine = new Set((await h.store.listAll(tenant)).map((e) => e.id));
      expect(ids.some((id) => mine.has(id))).toBe(false);
    });

    it('summary counts only active entries by subject type and status', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const before = await h.retriever.summary(tenant);
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), uniqueSubject()), ACTOR);
      const removedSubject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), removedSubject), ACTOR);
      await h.store.downgrade(tenant, (await findBySubject(h.store, tenant, removedSubject)).id);
      const after = await h.retriever.summary(tenant);
      expect(after.totalEntries).toBe(before.totalEntries + 1);
      expect(after.bySubjectType['service']).toBe((before.bySubjectType['service'] ?? 0) + 1);
      expect(after.mostRecentUpdateAt).not.toBeNull();
    });

    it('indexEntry resolves for an existing entry', async () => {
      const h = await harness();
      const tenant = await h.freshTenant();
      const created = await h.store.createManual(tenant, { subjectType: 'service', subjectKey: uniqueSubject(), title: 't', summary: 's', tags: [] }, ADMIN_A, 'Ada');
      await expect(h.retriever.indexEntry(tenant, { id: created.id, title: created.title, summary: created.summary })).resolves.toBeUndefined();
    });

    it('a temporal backend reports a validity window on every hit (temporal)', async () => {
      const h = await harness();
      if (!h.retriever.capabilities().temporal) return notDeclared('temporal');
      const tenant = await h.freshTenant();
      const subject = uniqueSubject();
      await h.store.applyWrite(tenant, createWrite(h.admittedRef(), subject), ACTOR);
      const entry = await findBySubject(h.store, tenant, subject);
      const result = await h.retriever.findRelevant(tenant, entry.title, { limit: 5 });
      const hit = result.entries.find((r) => r.entry.id === entry.id);
      expect(hit).toBeDefined();
      expect(typeof hit!.validFrom).toBe('string');
    });
  });
}
