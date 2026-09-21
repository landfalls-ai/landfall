// org-memory-summary.controller.spec.ts — specs/20260921-101054-war-room-chat-
// context (T052b/T057): `OrgMemoryIncidentHistoryController.history()` folds
// any `memory.proposal.decided` this reactor missed before reading (research.md
// R11), best-effort (a fold failure must not break the read); `OrgMemory
// SummaryController.entries()` returns each entry's `expiresAt` (migration
// 0068). Same plain-construction, hand-built-fake style as
// `members.controller.spec.ts`.
import { OrgMemoryIncidentHistoryController, OrgMemorySummaryController } from './org-memory-summary.controller';

const resolveTenantIdBySlug = jest.fn(async (_prisma: unknown, slug: string) => (slug === 'acme' ? 't-acme' : undefined));
const orgByTenantId = jest.fn(async () => ({ name: 'Acme Co' }));

jest.mock('@landfall/persistence', () => ({
  resolveTenantIdBySlug: (...args: unknown[]) => (resolveTenantIdBySlug as (...a: unknown[]) => unknown)(...args),
  orgByTenantId: (...args: unknown[]) => (orgByTenantId as (...a: unknown[]) => unknown)(...args),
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

    const result = await controller.history('acme', 'inc-1');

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

    await expect(controller.history('acme', 'inc-1')).resolves.toEqual({ entries: [] });
  });
});

describe('OrgMemorySummaryController.entries — expiresAt (T057)', () => {
  function controllerWith(rows: Array<Record<string, unknown>>) {
    const read = { listVisibleForMember: jest.fn(async () => rows) };
    const authz = { check: jest.fn(async () => true) };
    return new OrgMemorySummaryController(PRISMA, read as never, authz as never);
  }

  it('returns expiresAt when the entry has one', async () => {
    const expiresAt = '2026-12-01T00:00:00.000Z';
    const controller = controllerWith([
      { id: 'e1', subjectType: 'service', subjectKey: 'checkout-api', tags: [], title: 't', summary: 's', confidence: 'established', status: 'active', revision: 1, sourceIncidentIds: [], createdAt: 'c', updatedAt: 'u', expiresAt },
    ]);
    const result = await controller.entries('acme', { user: { sub: 'u-dana' } } as never);
    expect(result.entries[0]!.expiresAt).toBe(expiresAt);
  });

  it('returns null expiresAt for an entry with none', async () => {
    const controller = controllerWith([
      { id: 'e1', subjectType: 'service', subjectKey: 'checkout-api', tags: [], title: 't', summary: 's', confidence: 'established', status: 'active', revision: 1, sourceIncidentIds: [], createdAt: 'c', updatedAt: 'u' },
    ]);
    const result = await controller.entries('acme', { user: { sub: 'u-dana' } } as never);
    expect(result.entries[0]!.expiresAt).toBeNull();
  });
});
