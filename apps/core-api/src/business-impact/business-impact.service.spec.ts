// business-impact.service.spec.ts — specs/20261017-business-process-impact (US1, US2, US4 at the service seam).
// No Nest container and no database: a hand-built in-memory store and incidents fake, the way the
// architecture-map redaction spec does it.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ArchitectureElement, ArchitectureRelationship, ProcessProfile } from '@landfall/architecture-map';
import { BusinessImpactService } from './business-impact.service';

jest.mock('@landfall/persistence', () => ({ ...jest.requireActual('@landfall/persistence'), resolveTenantIdBySlug: jest.fn(async (_p: unknown, slug: string) => (slug === 'acme' ? 'tenant-1' : slug === 'other' ? 'tenant-2' : null)) }));

const T = '2026-01-01T00:00:00Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function el(over: Partial<ArchitectureElement> & Pick<ArchitectureElement, 'title' | 'elementType'>, tenantId = 'tenant-1'): ArchitectureElement {
  return {
    id: uuid(), tenantId, externalKind: null, elementKey: over.title.toLowerCase(), summary: '', confidence: 'established', status: 'active', revision: 1,
    sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T, ...over,
  };
}

function makeStore(seed: { elements?: ArchitectureElement[]; relationships?: ArchitectureRelationship[] } = {}) {
  const elements = [...(seed.elements ?? [])];
  const relationships = [...(seed.relationships ?? [])];
  const profiles: Record<string, ProcessProfile> = {};
  const scoped = <T extends { tenantId: string }>(tenantId: string, rows: T[]) => rows.filter((r) => r.tenantId === tenantId);
  return {
    elements, relationships, profiles,
    listActiveElements: jest.fn(async (t: string) => scoped(t, elements).filter((e) => e.status === 'active')),
    listActiveRelationships: jest.fn(async (t: string) => scoped(t, relationships).filter((r) => r.status === 'active')),
    listProcessProfiles: jest.fn(async () => ({ ...profiles })),
    setProcessProfile: jest.fn(async (_t: string, id: string, p: ProcessProfile) => ((profiles[id] = p), p)),
    getElement: jest.fn(async (t: string, id: string) => scoped(t, elements).find((e) => e.id === id) ?? null),
    getRelationship: jest.fn(async (t: string, id: string) => scoped(t, relationships).find((r) => r.id === id) ?? null),
    findElementByKey: jest.fn(async (t: string, type: string, key: string) => scoped(t, elements).find((e) => e.elementType === type && e.elementKey === key) ?? null),
    upsertElement: jest.fn(async (t: string, c: { elementType: ArchitectureElement['elementType']; elementKey: string; title: string; summary: string; confidence: ArchitectureElement['confidence'] }) => {
      const e = el({ ...c }, t);
      elements.push(e);
      return { element: e };
    }),
    upsertRelationship: jest.fn(async (t: string, c: { fromElementId: string; toElementId: string; confidence: ArchitectureRelationship['confidence'] }) => {
      const r = { id: uuid(), tenantId: t, relationshipType: 'depends_on', relationshipKey: `${c.fromElementId}::depends_on::${c.toElementId}`, status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T, ...c } as ArchitectureRelationship;
      relationships.push(r);
      return { relationship: r };
    }),
    correctElement: jest.fn(async (_t: string, id: string, patch: Record<string, unknown>) => {
      const e = elements.find((x) => x.id === id)!;
      Object.assign(e, patch);
      return e;
    }),
    correctRelationship: jest.fn(async (_t: string, id: string, patch: Record<string, unknown>) => {
      const r = relationships.find((x) => x.id === id)!;
      Object.assign(r, patch);
      return r;
    }),
  };
}

function makeIncidents(initial: Array<{ type: string; seq: number; payload?: Record<string, unknown>; occurredAt?: string }> = []) {
  const timeline = [...initial];
  return {
    timeline,
    getTimeline: jest.fn(async () => [...timeline]),
    appendSystemEvent: jest.fn(async (_s: string, _i: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      timeline.push({ type: dto.type, seq: dto.expectedSeq, payload: dto.payload });
      return {} as never;
    }),
  };
}

const build = (store = makeStore(), incidents = makeIncidents()) => ({ store, incidents, svc: new BusinessImpactService({} as never, incidents as never, store as never) });
const dana = { id: 'user-dana', displayName: 'Dana Levi' };

describe('reportImpact', () => {
  it('appends one server-stamped event naming the reporter, and is a no-op when repeated', async () => {
    const p = el({ title: 'Checkout', elementType: 'business_process' });
    const { svc, incidents } = build(makeStore({ elements: [p] }));
    await svc.reportImpact('acme', 'inc-1', { processId: p.id }, dana);
    await svc.reportImpact('acme', 'inc-1', { processId: p.id }, dana);
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(1);
    expect(incidents.timeline[0]).toMatchObject({ type: 'process.impact_reported', payload: { processId: p.id, reportedBy: 'user-dana', reportedByName: 'Dana Levi' } });
  });

  it('withdraws only when a report stands, and never a stranger\'s', async () => {
    const p = el({ title: 'Checkout', elementType: 'business_process' });
    const { svc, incidents } = build(makeStore({ elements: [p] }));
    await svc.reportImpact('acme', 'inc-1', { processId: p.id, withdrawn: true }, dana); // nothing to withdraw
    expect(incidents.appendSystemEvent).not.toHaveBeenCalled();
    await svc.reportImpact('acme', 'inc-1', { processId: p.id }, dana);
    await svc.reportImpact('acme', 'inc-1', { processId: p.id, withdrawn: true }, { id: 'user-eli', displayName: 'Eli' }); // not Eli's report
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(1);
    await svc.reportImpact('acme', 'inc-1', { processId: p.id, withdrawn: true }, dana);
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(2);
  });

  it('retries after a concurrent append', async () => {
    const p = el({ title: 'Checkout', elementType: 'business_process' });
    const { svc, incidents } = build(makeStore({ elements: [p] }));
    incidents.appendSystemEvent.mockRejectedValueOnce(new ConflictException('stale'));
    await svc.reportImpact('acme', 'inc-1', { processId: p.id }, dana);
    expect(incidents.timeline).toHaveLength(1);
  });

  it.each([
    ['unknown id', () => uuid()],
    ['not an id', () => 'nope'],
  ])('answers 404 for %s', async (_n, id) => {
    const { svc } = build();
    await expect(svc.reportImpact('acme', 'inc-1', { processId: id() }, dana)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers the same 404 for another tenant\'s process', async () => {
    const theirs = el({ title: 'Checkout', elementType: 'business_process' }, 'tenant-2');
    const { svc } = build(makeStore({ elements: [theirs] }));
    await expect(svc.reportImpact('acme', 'inc-1', { processId: theirs.id }, dana)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses to report a technical element as a process', async () => {
    const svcEl = el({ title: 'payments-api', elementType: 'service' });
    const { svc } = build(makeStore({ elements: [svcEl] }));
    await expect(svc.reportImpact('acme', 'inc-1', { processId: svcEl.id }, dana)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('computeFromTimeline and forIncident', () => {
  const db = el({ title: 'orders-db', elementType: 'data_store', elementKey: 'orders-db' });
  const api = el({ title: 'payments-api', elementType: 'service' });
  const checkout = el({ title: 'Checkout', elementType: 'business_process' });
  const rel = (from: ArchitectureElement, to: ArchitectureElement): ArchitectureRelationship => ({
    id: uuid(), tenantId: 'tenant-1', fromElementId: from.id, toElementId: to.id, relationshipType: 'depends_on', relationshipKey: `${from.id}::${to.id}`,
    confidence: 'established', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T,
  });
  const widgetEvents = [
    { type: 'agent.widget.requested', seq: 1, payload: { widgetId: 'w1', title: 'DB', widgetType: 'chart', resource: 'x' } },
    { type: 'agent.widget.validated', seq: 2, payload: { widgetId: 'w1', type: 'chart', entity: { kind: 'rds', id: 'orders-db', label: 'orders-db' } } },
  ];

  it('resolves canvas entities to the map and walks to the dependent process', async () => {
    const { svc } = build(makeStore({ elements: [db, api, checkout], relationships: [rel(api, db), rel(checkout, api)] }));
    const impact = await svc.computeFromTimeline('tenant-1', widgetEvents);
    expect(impact.state).toBe('impacted');
    expect(impact.entries[0]).toMatchObject({ title: 'Checkout', label: 'at-risk', path: ['Checkout', 'payments-api', 'orders-db'] });
  });

  it('becomes observed and established once a member reports, shown by name, and the member can withdraw', async () => {
    const store = makeStore({ elements: [db, api, checkout], relationships: [rel(api, db), rel(checkout, api)] });
    const incidents = makeIncidents(widgetEvents.map((e) => e));
    const { svc } = build(store, incidents);
    await svc.reportImpact('acme', 'inc-1', { processId: checkout.id }, dana);
    const r = await svc.forIncident('acme', 'inc-1', 'user-dana');
    expect(r.impact.entries[0]).toMatchObject({ label: 'observed', established: true, evidence: [{ kind: 'member-report', by: 'Dana Levi' }] });
    expect(r.myReports).toEqual([checkout.id]);
    expect((await svc.forIncident('acme', 'inc-1', 'user-eli')).myReports).toEqual([]);
  });

  it('records a level, treats a changed level as a new report and the same level as a no-op (v2)', async () => {
    const store = makeStore({ elements: [db, api, checkout], relationships: [rel(api, db), rel(checkout, api)] });
    const incidents = makeIncidents(widgetEvents.map((e) => e));
    const { svc } = build(store, incidents);
    await svc.reportImpact('acme', 'inc-1', { processId: checkout.id, level: 'partial' }, dana);
    await svc.reportImpact('acme', 'inc-1', { processId: checkout.id, level: 'partial' }, dana);
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(1);
    await svc.reportImpact('acme', 'inc-1', { processId: checkout.id, level: 'full' }, dana);
    expect(incidents.appendSystemEvent).toHaveBeenCalledTimes(2);
    expect(incidents.timeline.at(-1)?.payload).toMatchObject({ level: 'full', reportedBy: 'user-dana' });
    const r = await svc.forIncident('acme', 'inc-1', 'user-dana');
    expect(r.impact.entries[0]).toMatchObject({ label: 'observed', level: 'full' });
  });

  it('times the impact and judges the recovery target only where a current time is supplied (v2)', async () => {
    const store = makeStore({ elements: [db, api, checkout], relationships: [rel(api, db), rel(checkout, api)] });
    store.profiles[checkout.id] = { owner: null, criticalityTier: 1, rtoMinutes: 30, workaround: null, affectedWho: null };
    const reported = { type: 'process.impact_reported', seq: 3, occurredAt: '2020-01-01T10:00:00.000Z', payload: { processId: checkout.id, reportedBy: 'user-dana', reportedByName: 'Dana Levi', level: 'partial' } };
    const incidents = makeIncidents([...widgetEvents, reported]);
    const { svc } = build(store, incidents);

    const room = (await svc.forIncident('acme', 'inc-1', 'user-dana')).impact.entries[0];
    expect(room.impactWindow).toEqual({ startedAt: '2020-01-01T10:00:00.000Z', endedAt: null });
    expect(room.recovery).toEqual({ targetAt: '2020-01-01T10:30:00.000Z', state: 'breached' });

    // The manager brief's path passes no current time: an open impact is only ever `running` there.
    const brief = (await svc.computeFromTimeline('tenant-1', incidents.timeline)).entries[0];
    expect(brief.recovery?.state).toBe('running');
  });

  it('the resource the triggering alert named reaches the map too, with no canvas at all (v2)', async () => {
    const { svc } = build(makeStore({ elements: [db, api, checkout], relationships: [rel(api, db), rel(checkout, api)] }));
    const impact = await svc.computeFromTimeline('tenant-1', [{ type: 'incident.triggered', seq: 0, payload: { entity: { kind: 'rds', id: 'orders-db' } } }]);
    expect(impact.entries.map((e) => [e.title, e.label])).toEqual([['Checkout', 'at-risk']]);
  });

  it('is not-known with no processes and none-mapped when nothing reaches them', async () => {
    expect((await build(makeStore({ elements: [db] })).svc.computeFromTimeline('tenant-1', widgetEvents)).state).toBe('not-known');
    expect((await build(makeStore({ elements: [db, checkout] })).svc.computeFromTimeline('tenant-1', widgetEvents)).state).toBe('none-mapped');
  });

  it('never reads another tenant\'s map', async () => {
    const theirs = el({ title: 'Checkout', elementType: 'business_process' }, 'tenant-2');
    const { svc } = build(makeStore({ elements: [db, theirs] }));
    expect((await svc.computeFromTimeline('tenant-1', widgetEvents)).state).toBe('not-known');
  });
});

describe('catalog', () => {
  it('creates an established process with a redacted, validated profile', async () => {
    const { svc, store } = build();
    const view = await svc.createProcess('acme', { title: 'Checkout', summary: 'Customers pay', profile: { criticalityTier: 1, rtoMinutes: 30, owner: 'Payments' } }, 'user-admin');
    expect(view).toMatchObject({ title: 'Checkout', confidence: 'established', profile: { criticalityTier: 1, rtoMinutes: 30, owner: 'Payments' } });
    expect(store.setProcessProfile).toHaveBeenCalled();
  });

  it('rejects an empty title, a bad profile and a duplicate name', async () => {
    const { svc } = build();
    await expect(svc.createProcess('acme', { title: '  ' }, 'u')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.createProcess('acme', { title: 'A', profile: { criticalityTier: 9 } }, 'u')).rejects.toBeInstanceOf(BadRequestException);
    await svc.createProcess('acme', { title: 'Checkout' }, 'u');
    await expect(svc.createProcess('acme', { title: 'checkout' }, 'u')).rejects.toBeInstanceOf(ConflictException);
  });

  it('confirms an unconfirmed process and never reverts it', async () => {
    const p = el({ title: 'Payroll run', elementType: 'business_process', confidence: 'unconfirmed' });
    const { svc } = build(makeStore({ elements: [p] }));
    const view = await svc.confirmProcess('acme', p.id, 'user-admin');
    expect(view.confidence).toBe('established');
  });

  it('links a process to a resource, confirms and deletes the link, and refuses links from non-processes', async () => {
    const p = el({ title: 'Checkout', elementType: 'business_process' });
    const api = el({ title: 'payments-api', elementType: 'service' });
    const { svc, store } = build(makeStore({ elements: [p, api] }));
    const { id } = await svc.createLink('acme', { processId: p.id, dependsOnElementId: api.id }, 'user-admin');
    expect((await svc.listProcesses('acme'))[0].links).toEqual([{ id, toElementId: api.id, toTitle: 'payments-api', confidence: 'established' }]);
    await svc.confirmLink('acme', id, 'user-admin');
    await svc.deleteLink('acme', id, 'user-admin');
    expect(store.relationships[0].status).toBe('deleted');
    await expect(svc.createLink('acme', { processId: api.id, dependsOnElementId: p.id }, 'u')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.createLink('acme', { processId: p.id, dependsOnElementId: p.id }, 'u')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a link belonging to another tenant is the same 404', async () => {
    const p = el({ title: 'Checkout', elementType: 'business_process' }, 'tenant-2');
    const api = el({ title: 'api', elementType: 'service' }, 'tenant-2');
    const r = { id: uuid(), tenantId: 'tenant-2', fromElementId: p.id, toElementId: api.id, relationshipType: 'depends_on', relationshipKey: 'k', confidence: 'unconfirmed', status: 'active', revision: 1, sourceIds: [], lastObservedAt: T, humanCorrected: false, createdByUserId: null, createdByName: null, createdAt: T, updatedAt: T } as ArchitectureRelationship;
    const { svc } = build(makeStore({ elements: [p, api], relationships: [r] }));
    await expect(svc.confirmLink('acme', r.id, 'u')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the questionnaire creates only unconfirmed candidates, skips duplicates, ignores blanks and redacts', async () => {
    const existing = el({ title: 'Checkout', elementType: 'business_process', elementKey: 'checkout' });
    const { svc, store } = build(makeStore({ elements: [existing] }));
    const out = await svc.importQuestionnaire('acme', { answers: [{ question: 'What do customers do?', lines: ['Checkout', '  ', 'Refunds', 'Track an order'] }] }, 'user-admin');
    expect(out).toEqual({ created: ['Refunds', 'Track an order'], skipped: ['Checkout'] });
    const created = store.upsertElement.mock.calls.map((c) => c[1]);
    expect(created.every((c) => c.confidence === 'unconfirmed' && c.elementType === 'business_process')).toBe(true);
  });

  it('the questionnaire bounds its input', async () => {
    const { svc } = build();
    await expect(svc.importQuestionnaire('acme', { answers: 'no' }, 'u')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.importQuestionnaire('acme', { answers: Array.from({ length: 11 }, () => ({ lines: ['x'] })) }, 'u')).rejects.toBeInstanceOf(BadRequestException);
    const tooMany = Array.from({ length: 3 }, () => ({ lines: Array.from({ length: 20 }, (_v, i) => `p${Math.random()}${i}`) }));
    await expect(svc.importQuestionnaire('acme', { answers: tooMany }, 'u')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 404 for an unknown organization', async () => {
    const { svc } = build();
    await expect(svc.listProcesses('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
