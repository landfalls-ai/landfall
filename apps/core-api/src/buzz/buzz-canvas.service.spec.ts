// buzz-canvas.service.spec.ts — the canvas mirror through fakes: a dashboard
// change debounces into one republish, the rendered block carries the widgets
// and the deep link, an unchanged block is not re-posted, and an org without
// Buzz schedules nothing.
import { CANVAS_END, CANVAS_START } from '@landfall/buzz-bridge';
import type { DomainEvent } from '@landfall/events';
import { BuzzCanvasService } from './buzz-canvas.service';
import { payloadHashOf, type PostInput } from './buzz-post.pipeline';

const TENANT = '00000000-0000-4000-8000-000000000001';

function event(type: string, seq: number): DomainEvent {
  return { id: `ev-${seq}`, tenantId: TENANT, type, streamKey: 'incident:inc-1', seq, actorType: 'system', actorId: 'x', occurredAt: new Date().toISOString(), payload: {} } as unknown as DomainEvent;
}

function build(opts: { connected?: boolean; lastHash?: string | null; incidents?: Array<{ id: string; title: string }>; demoRooms?: string[] } = {}) {
  const posts: PostInput[] = [];
  let lastHash: string | null = opts.lastHash ?? null;
  const dashboards = {
    getDashboard: async () => ({
      incidentId: 'inc-1',
      version: 2,
      widgets: [
        { id: 'w2', type: 'timeseries', title: 'p99 latency', moduleId: 'm' },
        { id: 'w1', type: 'stat', title: 'Error rate', moduleId: 'm' },
      ],
      layout: [
        { widgetId: 'w1', x: 0, y: 0, w: 6, h: 4 },
        { widgetId: 'w2', x: 6, y: 0, w: 6, h: 4 },
      ],
      provenance: [],
    }),
    getWidgetsData: async () => ({
      window: { from: 'a', to: 'b', label: 'last 1h' },
      fetchedAt: 'now',
      widgets: { w1: { widgetId: 'w1', status: 'rendered', data: { value: 3.2 }, fetchedAt: 'now' }, w2: { widgetId: 'w2', status: 'no-data', fetchedAt: 'now' } },
    }),
  };
  const svc = new BuzzCanvasService(
    { subscribe: async () => undefined } as never,
    { webBaseUrl: 'https://app.test', runsBackgroundRole: () => true } as never,
    {} as never,
    dashboards as never,
    { channelFor: async () => (opts.connected === false ? undefined : { channelId: '11111111-2222-4333-8444-555555555555', relayUrl: 'https://r' }) } as never,
    { lastCanvasHash: async () => lastHash } as never,
    {
      post: async (input: PostInput) => {
        posts.push(input);
        lastHash = payloadHashOf(input.body, 'buzz:11111111-2222-4333-8444-555555555555!canvas');
        return 'sent' as const;
      },
    } as never,
  );
  svc.debounceMs = 5;
  (svc as unknown as { slugForTenant: () => Promise<string> }).slugForTenant = async () => 'acme';
  (svc as unknown as { openIncidents: () => Promise<unknown[]> }).openIncidents = async () =>
    (opts.incidents ?? [{ id: 'inc-1', title: 'Checkout down' }]).map((i) => ({ ...i, severity: 'sev2', status: 'open', createdAt: new Date('2026-09-05T10:00:00Z') }));
  (svc as unknown as { demoRooms: (tenantId: string, ids: string[]) => Promise<Set<string>> }).demoRooms = async (_tenantId, ids) =>
    new Set(ids.filter((id) => (opts.demoRooms ?? []).includes(id)));
  return { svc, posts, setHash: (h: string | null) => (lastHash = h) };
}

const settle = () => new Promise((r) => setTimeout(r, 25));

describe('BuzzCanvasService', () => {
  it('debounces several dashboard changes into one canvas post with the widgets and deep link', async () => {
    const { svc, posts } = build();
    await svc.onEvent(event('dashboard.version.created', 3));
    await svc.onEvent(event('widget.pinned', 4));
    await svc.onEvent(event('widget.unpinned', 5));
    await settle();
    expect(posts).toHaveLength(1);
    const p = posts[0];
    expect(p.kind).toBe('canvas');
    expect(p.sourceSeq).toBe(5);
    expect(p.body.startsWith(CANVAS_START)).toBe(true);
    expect(p.body.trim().endsWith(CANVAS_END)).toBe(true);
    expect(p.body).toContain('## Landfall · Checkout down (SEV2, open)');
    expect(p.body).toContain('https://app.test/o/acme/incidents/inc-1#canvas');
    // Ordered by canvas position: w1 (x=0) before w2 (x=6).
    expect(p.body.indexOf('Error rate')).toBeLessThan(p.body.indexOf('p99 latency'));
    expect(p.body).toContain('rendered · 3.2 · last 1h');
    // "Updated" is the time of the change that caused the republish, not the
    // incident's creation time (PR #2185 review).
    expect(p.body).not.toContain('Updated 2026-09-05 10:00 UTC');
    expect(p.body).toMatch(/_Updated \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
    svc.onModuleDestroy();
  });

  // specs/20261002-124029-practice-rooms (FR-026): the block goes to the real channel.
  it('never carries a demo room: a pin in a real incident does not post the running demo to the real channel', async () => {
    const { svc, posts } = build({
      incidents: [
        { id: 'demo-1', title: 'Checkout 5xx through CloudFront E123ABC, eu-west-1 worst' },
        { id: 'inc-1', title: 'Checkout down' },
      ],
      demoRooms: ['demo-1'],
    });
    expect(await svc.republish(TENANT, 'inc-1', 7)).toBe('posted');
    expect(posts[0].body).toContain('Checkout down');
    expect(posts[0].body).not.toContain('E123ABC');
    expect(posts[0].body).not.toContain('demo-1');
  });

  it('posts nothing at all when the only open room is a demo', async () => {
    const { svc, posts } = build({ incidents: [{ id: 'demo-1', title: 'Demo' }], demoRooms: ['demo-1'] });
    expect(await svc.republish(TENANT, 'demo-1', 7)).toBe('skipped');
    expect(posts).toEqual([]);
  });

  it('stamps the canvas with the triggering event time', async () => {
    const { svc, posts } = build();
    await svc.republish(TENANT, 'inc-1', 7, new Date('2026-09-05T14:05:00Z'));
    expect(posts[0].body).toContain('_Updated 2026-09-05 14:05 UTC');
  });

  it('does not re-post an unchanged block', async () => {
    const { svc, posts } = build();
    const first = await svc.republish(TENANT, 'inc-1', 1);
    expect(first).toBe('posted');
    const second = await svc.republish(TENANT, 'inc-1', 2);
    expect(second).toBe('unchanged');
    expect(posts).toHaveLength(1);
  });

  it('ignores unrelated events and organizations without Buzz', async () => {
    const { svc, posts } = build();
    await svc.onEvent(event('status.changed', 1));
    await settle();
    expect(posts).toEqual([]);
    const none = build({ connected: false });
    await none.svc.onEvent(event('dashboard.version.created', 1));
    await settle();
    expect(none.posts).toEqual([]);
  });
});
