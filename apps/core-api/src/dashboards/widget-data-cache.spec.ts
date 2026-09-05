// Feature 20260904-130050: the 5 s per-tenant cache (FR-016) never crosses a tenant.
import { WidgetDataCache } from './widget-data-cache';

describe('WidgetDataCache', () => {
  it('keys by tenant, module, descriptor, connection and a window bucket', () => {
    const base = { moduleId: 'm', descriptor: { sourceId: 0 }, fromMs: 1_000_000, toMs: 2_000_000 };
    expect(WidgetDataCache.key({ tenantId: 'a', ...base })).not.toBe(WidgetDataCache.key({ tenantId: 'b', ...base }));
    expect(WidgetDataCache.key({ tenantId: 'a', ...base, connectionId: 'prod' })).not.toBe(WidgetDataCache.key({ tenantId: 'a', ...base, connectionId: 'staging' }));
    expect(WidgetDataCache.key({ tenantId: 'a', ...base })).toBe(WidgetDataCache.key({ tenantId: 'a', ...base, toMs: 2_000_000 + 4_000 }));
    expect(WidgetDataCache.key({ tenantId: 'a', ...base })).not.toBe(WidgetDataCache.key({ tenantId: 'a', ...base, toMs: 2_000_000 + 6_000 }));
  });

  it('expires after the TTL and dedupes concurrent computes', async () => {
    let now = 0;
    const cache = new WidgetDataCache<number>(5_000, () => now);
    let calls = 0;
    const compute = async (): Promise<number> => {
      calls += 1;
      return 42;
    };
    const [a, b] = await Promise.all([cache.getOrCompute('k', compute), cache.getOrCompute('k', compute)]);
    expect([a, b]).toEqual([42, 42]);
    expect(calls).toBe(1);
    now = 4_999;
    expect(await cache.getOrCompute('k', compute)).toBe(42);
    expect(calls).toBe(1);
    now = 5_001;
    await cache.getOrCompute('k', compute);
    expect(calls).toBe(2);
  });

  it('evicts the oldest entry at capacity', () => {
    const cache = new WidgetDataCache<number>(5_000, () => 0, 2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(2);
  });
});
