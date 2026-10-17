import { OverviewService } from './overview.service';

function makeService(over: { metrics?: unknown; list?: unknown; improvements?: unknown; memory?: unknown } = {}) {
  const incidents = {
    getOrgMetrics: jest.fn(async () => {
      if (over.metrics instanceof Error) throw over.metrics;
      return over.metrics ?? { totalIncidents: 2 };
    }),
    listIncidents: jest.fn(async () => {
      if (over.list instanceof Error) throw over.list;
      return { items: over.list ?? [{ id: 'i1' }], nextCursor: null };
    }),
  };
  const improvements = {
    list: jest.fn(async () => {
      if (over.improvements instanceof Error) throw over.improvements;
      return over.improvements ?? [{ id: 'm1' }];
    }),
  };
  const memory = { listVisibleForMember: jest.fn(async () => [{ id: 'row' }]) };
  const presenter = {
    toListItems: jest.fn(async () => {
      if (over.memory instanceof Error) throw over.memory;
      return over.memory ?? [{ id: 'e1', title: 'T', summary: 'S', status: 'active', updatedAt: '2026-10-01T00:00:00Z' }];
    }),
  };
  const service = new OverviewService(incidents as never, improvements as never, memory as never, presenter as never);
  return { service, incidents, improvements, memory, presenter };
}

describe('OverviewService', () => {
  it('reads the four sources once each, for the right tenant and slug', async () => {
    const { service, incidents, improvements, memory } = makeService();
    const out = await service.get('acme', 'tenant-1');
    expect(incidents.getOrgMetrics).toHaveBeenCalledWith('acme');
    expect(incidents.listIncidents).toHaveBeenCalledWith('acme', { limit: 50 });
    expect(improvements.list).toHaveBeenCalledWith('tenant-1', 'open');
    expect(memory.listVisibleForMember).toHaveBeenCalledWith('tenant-1');
    expect(out.unavailable).toEqual([]);
    expect(out.incidents).toEqual([{ id: 'i1' }]);
    expect(out.memory?.[0]?.id).toBe('e1');
  });

  it('still answers when one source fails, naming it', async () => {
    const { service } = makeService({ improvements: new Error('db down') });
    const out = await service.get('acme', 'tenant-1');
    expect(out.improvements).toBeNull();
    expect(out.unavailable).toEqual(['improvements']);
    expect(out.metrics).not.toBeNull();
  });

  it('does not throw when every source fails', async () => {
    const e = new Error('x');
    const { service } = makeService({ metrics: e, list: e, improvements: e, memory: e });
    const out = await service.get('acme', 'tenant-1');
    expect(out.unavailable.sort()).toEqual(['improvements', 'incidents', 'memory', 'metrics']);
  });
});
