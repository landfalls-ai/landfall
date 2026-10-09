// org-memory-summary.controller.spec.ts — specs/20260921-101054-war-room-chat-
// context (T052b/T057): `OrgMemoryIncidentHistoryController.history()` folds
// any `memory.proposal.decided` this reactor missed before reading (research.md
// R11), best-effort (a fold failure must not break the read); `OrgMemory
// SummaryController.entries()` returns each entry's `expiresAt` (migration
// 0068). Same plain-construction, hand-built-fake style as
// `members.controller.spec.ts`.
//
// specs/20261002-second-brain-learning-cycle (contracts/rest.md section 1):
// the list's added fields and `GET /o/:slug/memory/entries/:entryId`, over the
// REAL presenter, read service and in-memory store. Only the incident lookup
// (display id and title) is faked, so the shapes asserted here are the ones
// the route returns.
import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { InMemoryMemoryRetriever, InMemoryMemoryStore, type MemoryEvidenceItem, type MemoryWrite } from '@landfall/org-memory';
import { OrgMemoryIncidentHistoryController, OrgMemorySummaryController } from './org-memory-summary.controller';
import { MemoryEntryPresenter } from './memory-entry-presenter';
import { OrgMemoryReadService } from './org-memory-read.service';

const orgByTenantId = jest.fn(async () => ({ name: 'Acme Co' }));
/** The tenant's incidents, as `tx.incident.findMany` answers for them. */
const INCIDENTS = new Map<string, { id: string; number: number; title: string }>();

jest.mock('@landfall/persistence', () => ({
  orgByTenantId: (...args: unknown[]) => (orgByTenantId as (...a: unknown[]) => unknown)(...args),
  withTenant: async (_prisma: unknown, _tenantId: string, fn: (tx: unknown) => unknown) =>
    fn({ incident: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (INCIDENTS.has(id) ? [INCIDENTS.get(id)] : [])) } }),
}));

const PRISMA = {} as never;

describe('OrgMemoryIncidentHistoryController.history — folds missed decisions first (T052b)', () => {
  it('calls foldDecisions for this incident before reading, then returns the relevant entries', async () => {
    const calls: string[] = [];
    const incidents = {
      getState: jest.fn(async () => {
        calls.push('getState');
        return { state: { title: 'CPU high on checkout', severity: 'sev1' } };
      }),
    };
    const read = {
      findRelevant: jest.fn(async () => {
        calls.push('findRelevant');
        return [{ id: 'e1', subjectType: 'service', subjectKey: 'checkout-api', tags: [], title: 't', summary: 's', confidence: 'established', status: 'active', revision: 1, sourceIncidentIds: [] }];
      }),
    };
    const memoryProposals = {
      foldDecisions: jest.fn(async (tenantId: string, incidentId: string) => {
        calls.push(`foldDecisions:${tenantId}:${incidentId}`);
      }),
    };
    const controller = new OrgMemoryIncidentHistoryController(PRISMA, read as never, incidents as never, memoryProposals as never);

    const result = await controller.history('acme', 't-acme', 'inc-1');

    expect(memoryProposals.foldDecisions).toHaveBeenCalledWith('t-acme', 'inc-1');
    // getState resolves the 404 check first; the fold still lands BEFORE the
    // relevance read, so a decision made while the reactor was down is
    // reflected in the entries this same call returns.
    expect(calls).toEqual(['getState', 'foldDecisions:t-acme:inc-1', 'findRelevant']);
    expect(result.entries).toHaveLength(1);
  });

  it('a foldDecisions failure does not break the read (best-effort)', async () => {
    const incidents = { getState: jest.fn(async () => ({ state: { title: 'x', severity: 'sev2' } })) };
    const read = { findRelevant: jest.fn(async () => []) };
    const memoryProposals = { foldDecisions: jest.fn(async () => { throw new Error('reactor db unavailable'); }) };
    const controller = new OrgMemoryIncidentHistoryController(PRISMA, read as never, incidents as never, memoryProposals as never);

    await expect(controller.history('acme', 't-acme', 'inc-1')).resolves.toEqual({ entries: [] });
  });
});

describe('OrgMemorySummaryController (contracts/rest.md section 1)', () => {
  const TENANT = 't-acme';
  const ACTOR = 'system:learning';
  const AT = '2026-10-01T09:00:00.000Z';
  const REQ = { user: { sub: 'u-dana' } } as never;

  function incident(number: number, title: string): string {
    const id = randomUUID();
    INCIDENTS.set(id, { id, number, title });
    return id;
  }
  const evidence = (incidentId: string, seq: number, quote: string, at = AT): MemoryEvidenceItem => ({ incidentId, seq, quote, at });
  function lesson(id: string, incidentId: string, seq: number, over: Partial<Extract<MemoryWrite, { kind: 'create' }>> = {}): MemoryWrite {
    return {
      kind: 'create',
      entryId: id,
      subjectType: 'service',
      subjectKey: 'checkout-api',
      tags: ['checkout', 'pool'],
      title: 'checkout-api exhausts its pool',
      summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.',
      confidence: 'unconfirmed',
      sourceIncidentId: incidentId,
      sourceClaimRef: { incidentId, seq },
      learned: { lens: 'stability', reasoning: 'The finding ties the 5xx to the pool.', evidence: [evidence(incidentId, seq, 'pool exhausted under load')] },
      ...over,
    };
  }

  function setup() {
    INCIDENTS.clear();
    const store = new InMemoryMemoryStore();
    const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
    const presenter = new MemoryEntryPresenter(PRISMA, read, store);
    const authz = { check: jest.fn(async () => true) };
    const controller = new OrgMemorySummaryController(PRISMA, read, authz as never, presenter);
    return { store, controller };
  }

  describe('GET entries: the list fields', () => {
    it('a learned lesson says what kind of belief it is, how mature it is and what it rests on', async () => {
      const { store, controller } = setup();
      const a = incident(12, 'Checkout 5xx');
      const id = randomUUID();
      await store.applyWrite(TENANT, lesson(id, a, 7), ACTOR);

      const { entries, canAdminister } = await controller.entries(TENANT, REQ);
      expect(canAdminister).toBe(true);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        id,
        kind: 'lesson',
        lens: 'stability',
        maturity: 'seedling',
        corroborations: 1,
        uses: { total: 0, helped: 0, wrong: 0 },
        contested: false,
        evidenceCount: 1,
        humanCorrected: false,
        supersededBy: null,
        lastConfirmedAt: AT,
        expiresAt: null,
        sourceIncidents: [{ incidentId: a, incidentDisplayId: 'Acme Co 12' }],
      });
      // The raw evidence (incident ids) and the raw id list never ride in a list item.
      expect(entries[0]).not.toHaveProperty('evidence');
      expect(entries[0]).not.toHaveProperty('sourceIncidentIds');
      expect(entries[0]).not.toHaveProperty('reasoning');
    });

    it('maturity is derived: a second incident makes it growing, a helpful use on two incidents makes it established', async () => {
      const { store, controller } = setup();
      const a = incident(12, 'Checkout 5xx');
      const b = incident(19, 'Checkout 5xx again');
      const c = incident(23, 'Storefront slow');
      const id = randomUUID();
      await store.applyWrite(TENANT, lesson(id, a, 7), ACTOR);
      await store.applyWrite(TENANT, { kind: 'corroborate', entryId: id, evidence: [evidence(b, 3, 'seen again', '2026-10-02T09:00:00.000Z')], sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 3 } }, ACTOR);
      expect((await controller.entries(TENANT, REQ)).entries[0]).toMatchObject({ maturity: 'growing', corroborations: 2, evidenceCount: 2, confidence: 'established', lastConfirmedAt: '2026-10-02T09:00:00.000Z' });

      await store.recordCitation(TENANT, id, c, 'room-open');
      await store.recordCitationOutcome(TENANT, id, c, 'helped');
      expect((await controller.entries(TENANT, REQ)).entries[0]).toMatchObject({ maturity: 'established', uses: { total: 1, helped: 1, wrong: 0 } });
    });

    it('a belief an active belief contradicts reads as contested and cannot be established; a superseded one is retired and names its replacement', async () => {
      const { store, controller } = setup();
      const [a, b, c, d] = [incident(1, 'a'), incident(2, 'b'), incident(3, 'c'), incident(4, 'd')];
      const held = randomUUID();
      await store.applyWrite(TENANT, lesson(held, a, 1), ACTOR);
      for (const [i, inc] of [b, c].entries()) {
        await store.applyWrite(TENANT, { kind: 'corroborate', entryId: held, evidence: [evidence(inc, i + 2, 'again')], sourceIncidentId: inc, sourceClaimRef: { incidentId: inc, seq: i + 2 } }, ACTOR);
      }
      const disputing = randomUUID();
      await store.applyWrite(TENANT, lesson(disputing, d, 9, { title: 'the pool is not the limit', summary: 'The orders database is the limit, not the pool.' }), ACTOR);
      await store.link(TENANT, { fromEntryId: disputing, toEntryId: held, relation: 'contradicts', reason: 'the database saturated first', incidentId: d }, ACTOR);

      const byId = new Map((await controller.entries(TENANT, REQ)).entries.map((e) => [e.id, e]));
      // Three incidents would be established; the dispute holds it at growing.
      expect(byId.get(held)).toMatchObject({ contested: true, maturity: 'growing', corroborations: 3, status: 'active' });
      expect(byId.get(disputing)).toMatchObject({ contested: false, maturity: 'seedling' });

      const seedling = randomUUID();
      await store.applyWrite(TENANT, lesson(seedling, a, 5, { subjectKey: 'orders-db' }), ACTOR);
      await store.applyWrite(TENANT, { kind: 'supersede', entryId: seedling, supersededBy: disputing, reason: 'replaced', sourceIncidentId: d, sourceClaimRef: { incidentId: d, seq: 9 } }, ACTOR);
      const after = (await controller.entries(TENANT, REQ)).entries.find((e) => e.id === seedling);
      expect(after).toMatchObject({ status: 'downgraded', maturity: 'retired', supersededBy: disputing });
    });

    it('an entry from before the learning cycle is a fact with no lens; a hand-added one is growing', async () => {
      const { store, controller } = setup();
      const a = incident(5, 'Legacy');
      await store.applyWrite(
        TENANT,
        { kind: 'create', subjectType: 'service', subjectKey: 'legacy-api', tags: [], title: 'legacy fact', summary: 'legacy summary', confidence: 'established', sourceIncidentId: a, sourceClaimRef: { incidentId: a, seq: 2 } },
        'system:extraction',
      );
      const manual = await store.createManual(TENANT, { subjectType: 'runbook', subjectKey: 'pager', title: 'page the owner', summary: 'page the database owner first', tags: [] }, 'u-dana', 'Dana Ops');

      const byTitle = new Map((await controller.entries(TENANT, REQ)).entries.map((e) => [e.title, e]));
      expect(byTitle.get('legacy fact')).toMatchObject({ kind: 'fact', lens: null, maturity: 'seedling', evidenceCount: 1, lastConfirmedAt: null });
      expect(byTitle.get('page the owner')).toMatchObject({ id: manual.id, kind: 'fact', maturity: 'growing', createdByName: 'Dana Ops', evidenceCount: 0 });
    });

    it('returns expiresAt when the entry has one (T057), and an expired entry is retired', async () => {
      const store = new InMemoryMemoryStore();
      const read = new OrgMemoryReadService(store, new InMemoryMemoryRetriever(store));
      // The store's member list leaves expired entries out; the admin view does
      // not. The derived maturity must call one retired wherever it is listed.
      jest.spyOn(read, 'listVisibleForMember').mockResolvedValue([
        { id: randomUUID(), subjectType: 'service', subjectKey: 'checkout-api', tags: [], title: 't', summary: 's', confidence: 'established', status: 'active', revision: 1, sourceIncidentIds: [], createdAt: 'c', updatedAt: 'u', expiresAt: '2020-01-01T00:00:00.000Z' },
      ]);
      const controller = new OrgMemorySummaryController(PRISMA, read, { check: jest.fn(async () => false) } as never, new MemoryEntryPresenter(PRISMA, read, store));
      const result = await controller.entries(TENANT, REQ);
      expect(result.canAdminister).toBe(false);
      expect(result.entries[0]).toMatchObject({ expiresAt: '2020-01-01T00:00:00.000Z', maturity: 'retired' });
    });
  });

  describe('GET entries/:entryId: why the brain holds a belief', () => {
    async function scenario() {
      const ctx = setup();
      const a = incident(12, 'Checkout 5xx');
      const b = incident(19, 'Checkout 5xx again');
      const c = incident(23, 'Storefront slow');
      const d = incident(31, 'Orders database saturated');
      const id = randomUUID();
      await ctx.store.applyWrite(TENANT, lesson(id, a, 7), ACTOR);
      await ctx.store.applyWrite(TENANT, { kind: 'corroborate', entryId: id, evidence: [evidence(b, 3, 'the same exhaustion')], sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 3 } }, ACTOR);
      await ctx.store.withdrawEvidence(TENANT, id, { incidentId: b, seq: 3 }, { reason: 'The finding was quarantined.' });
      const disputing = randomUUID();
      await ctx.store.applyWrite(TENANT, lesson(disputing, d, 9, { title: 'the pool is not the limit', summary: 'The orders database is the limit.' }), ACTOR);
      await ctx.store.link(TENANT, { fromEntryId: disputing, toEntryId: id, relation: 'contradicts', reason: 'the database saturated first', incidentId: d }, ACTOR);
      await ctx.store.recordCitation(TENANT, id, c, 'room-open');
      await ctx.store.recordCitationOutcome(TENANT, id, c, 'helped');
      return { ...ctx, id, disputing, a, b, c, d };
    }

    it('returns the reasoning, each finding quoted with its incident, withdrawn evidence shown as withdrawn', async () => {
      const { controller, id, a, b } = await scenario();
      const detail = await controller.entry(TENANT, id);
      expect(detail.reasoning).toBe('The finding ties the 5xx to the pool.');
      expect(detail.evidence).toEqual([
        { incidentId: a, incidentDisplayId: 'Acme Co 12', incidentTitle: 'Checkout 5xx', seq: 7, quote: 'pool exhausted under load', at: AT, stillAdmitted: true },
        { incidentId: b, incidentDisplayId: 'Acme Co 19', incidentTitle: 'Checkout 5xx again', seq: 3, quote: 'the same exhaustion', at: AT, stillAdmitted: false },
      ]);
      // The list item inside the detail is the list's own shape: the withdrawn
      // incident no longer supports it, the helpful use still counts.
      expect(detail.entry).toMatchObject({ id, kind: 'lesson', lens: 'stability', corroborations: 1, evidenceCount: 1, contested: true, maturity: 'growing', uses: { total: 1, helped: 1, wrong: 0 } });
      expect(detail.entry.sourceIncidents).toEqual([{ incidentId: a, incidentDisplayId: 'Acme Co 12' }]);
    });

    it('returns the history in order, each row with its cause, and never a user id', async () => {
      const { controller, id, a, b } = await scenario();
      const { history } = await controller.entry(TENANT, id);
      expect(history.map((h) => [h.seq, h.type])).toEqual([
        [1, 'memory.entry.created'],
        [2, 'memory.entry.corroborated'],
        [3, 'memory.entry.evidence_withdrawn'],
        [4, 'memory.entry.linked'],
      ]);
      expect(history[0]).toMatchObject({ actor: 'Learning pass', summary: 'Learned from Acme Co 12.', incidentId: a, incidentDisplayId: 'Acme Co 12' });
      expect(history[1]).toMatchObject({ summary: 'Supported again by Acme Co 19.', incidentId: b });
      expect(history[2]).toMatchObject({ actor: 'Evidence check', summary: 'A finding from Acme Co 19 it rested on was withdrawn. The finding was quarantined.' });
      expect(history[3].summary).toBe('Another belief contradicts this one. the database saturated first');
      for (const h of history) expect(typeof h.at).toBe('string');
    });

    it('returns the links with their reasons from both ends, and the uses with how each was offered and what came of it', async () => {
      const { controller, id, disputing, c } = await scenario();
      const detail = await controller.entry(TENANT, id);
      expect(detail.links).toEqual([
        { direction: 'in', relation: 'contradicts', reason: 'the database saturated first', entry: { id: disputing, title: 'the pool is not the limit', maturity: 'seedling', status: 'active' } },
      ]);
      expect(detail.citations).toEqual([{ incidentId: c, incidentDisplayId: 'Acme Co 23', citedAt: expect.any(String), offeredVia: 'room-open', outcome: 'helped' }]);

      const other = await controller.entry(TENANT, disputing);
      expect(other.links).toEqual([{ direction: 'out', relation: 'contradicts', reason: 'the database saturated first', entry: expect.objectContaining({ id, status: 'active', maturity: 'growing' }) }]);
      expect(other.citations).toEqual([]);
    });

    it('a refinement keeps the previous wording in the history', async () => {
      const { store, controller, id, d } = await scenario();
      await store.applyWrite(
        TENANT,
        { kind: 'revise', entryId: id, subjectType: 'service', subjectKey: 'checkout-api', title: 'sharper', summary: 'sharper statement', confidence: 'unconfirmed', sourceIncidentId: d, sourceClaimRef: { incidentId: d, seq: 11 }, learned: { lens: 'stability', reasoning: 'narrowed', evidence: [evidence(d, 11, 'narrower')] } },
        ACTOR,
      );
      const { history, entry } = await controller.entry(TENANT, id);
      const revised = history.find((h) => h.type === 'memory.entry.revised');
      expect(revised?.previous).toEqual({ title: 'checkout-api exhausts its pool', summary: 'When concurrency exceeds the pool, checkout-api returns 5xx.' });
      expect(entry.title).toBe('sharper');
    });

    // Review round 2026-10-02: the history says why, in words, for the three
    // things that round added (an automatic match, a restored wording, a
    // belief back in force).
    it('says when a corroboration was matched automatically, when a wording was restored, and when a belief is back in force', async () => {
      const { store, controller } = setup();
      const a = incident(12, 'Checkout 5xx');
      const b = incident(19, 'Checkout 5xx again');
      const id = randomUUID();
      await store.applyWrite(TENANT, lesson(id, a, 7), ACTOR);
      const matched = 'Matched automatically to an existing lesson about the same subject (distance 0.12).';
      await store.applyWrite(TENANT, { kind: 'corroborate', entryId: id, evidence: [evidence(b, 3, 'seen again')], sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 3 }, reason: matched }, ACTOR);
      await store.applyWrite(
        TENANT,
        { kind: 'revise', entryId: id, subjectType: 'service', subjectKey: 'checkout-api', title: 'sharper', summary: 'sharper statement', confidence: 'established', sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 4 }, learned: { lens: 'stability', reasoning: 'narrowed', evidence: [evidence(b, 4, 'narrower')] } },
        ACTOR,
      );
      await store.withdrawEvidence(TENANT, id, { incidentId: b, seq: 4 }, { reason: 'The finding is no longer in the main context.' });

      const detail = await controller.entry(TENANT, id);
      expect(detail.entry.title).toBe('checkout-api exhausts its pool'); // restored
      expect(detail.history.find((h) => h.type === 'memory.entry.corroborated')!.summary).toBe(`Supported again by Acme Co 19. ${matched}`);
      expect(detail.history.at(-1)).toMatchObject({ type: 'memory.entry.evidence_withdrawn', summary: 'A finding from Acme Co 19 it rested on was withdrawn. The finding is no longer in the main context. The earlier wording was restored.' });

      // A superseded belief that comes back.
      const old = randomUUID();
      const replacement = randomUUID();
      await store.applyWrite(TENANT, lesson(old, a, 8, { subjectKey: 'orders-db', title: 'the pool is the limit' }), ACTOR);
      await store.applyWrite(TENANT, lesson(replacement, b, 5, { subjectKey: 'orders-db', title: 'the database is the limit' }), ACTOR);
      await store.applyWrite(TENANT, { kind: 'supersede', entryId: old, supersededBy: replacement, reason: 'the database saturated first', sourceIncidentId: b, sourceClaimRef: { incidentId: b, seq: 5 } }, ACTOR);
      await store.reinstate(TENANT, old, { reason: 'The finding that replaced it is no longer in the main context.' });

      const back = await controller.entry(TENANT, old);
      expect(back.entry).toMatchObject({ supersededBy: null });
      expect(back.history.map((h) => h.type)).toEqual(['memory.entry.created', 'memory.entry.superseded', 'memory.entry.reinstated']);
      expect(back.history[2]).toMatchObject({ actor: 'Evidence check', summary: 'Back in force: The finding that replaced it is no longer in the main context.' });
    });

    it('an entry from before the learning cycle shows the finding it stored as its evidence', async () => {
      const { store, controller } = setup();
      const a = incident(5, 'Legacy');
      await store.applyWrite(
        TENANT,
        { kind: 'create', subjectType: 'service', subjectKey: 'legacy-api', tags: [], title: 'legacy fact', summary: 'the legacy finding, word for word', confidence: 'established', sourceIncidentId: a, sourceClaimRef: { incidentId: a, seq: 2 } },
        'system:extraction',
      );
      const id = (await store.listAll(TENANT))[0].id;
      const detail = await controller.entry(TENANT, id);
      expect(detail.reasoning).toBeNull();
      expect(detail.evidence).toEqual([expect.objectContaining({ incidentId: a, incidentDisplayId: 'Acme Co 5', seq: 2, quote: 'the legacy finding, word for word', stillAdmitted: true })]);
      expect(detail.history[0]).toMatchObject({ type: 'memory.entry.created', summary: 'Recorded from Acme Co 5.' });
    });

    it('404s for an entry that does not exist in the tenant, for a deleted one and for an id that is not an id', async () => {
      const { store, controller, id } = await scenario();
      await expect(controller.entry(TENANT, randomUUID())).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.entry(TENANT, 'not-a-uuid')).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.entry('t-other', id)).rejects.toBeInstanceOf(NotFoundException);
      await store.delete(TENANT, id, 'u-dana');
      await expect(controller.entry(TENANT, id)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
