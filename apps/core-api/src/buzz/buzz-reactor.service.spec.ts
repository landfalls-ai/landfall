// buzz-reactor.service.spec.ts — the allow-list and the rendering, with a fake
// bus, timeline and pipeline: only the listed events post; a `claim.admitted`
// is joined to its `claim.staged` statement; raw findings never post; a
// Buzz-triggered incident's root carries its reply target; an org without a
// Buzz connection is ignored before any work happens.
import type { DomainEvent } from '@landfall/events';
import { BuzzReactorService } from './buzz-reactor.service';
import type { PostInput } from './buzz-post.pipeline';

const TENANT = '00000000-0000-4000-8000-000000000001';
const MESSAGE = 'a'.repeat(64);
const ROOT = 'b'.repeat(64);

function event(type: string, seq: number, payload: Record<string, unknown>): DomainEvent {
  return { id: `ev-${seq}`, tenantId: TENANT, type, streamKey: 'incident:inc-1', seq, actorType: 'system', actorId: 'x', occurredAt: new Date().toISOString(), payload } as unknown as DomainEvent;
}

function build(opts: { connected?: boolean; timeline?: Array<{ seq: number; type: string; payload: Record<string, unknown> }>; rootLookup?: string | null } = {}) {
  const posts: PostInput[] = [];
  const connections = {
    channelFor: async () => (opts.connected === false ? undefined : { channelId: 'c', relayUrl: 'https://r' }),
    resolvedConfigFor: async () => ({ relayUrl: 'https://r', channelId: 'c', secretKey: 'k' }),
  };
  const integrations = {
    // pluggable-core US4: the reactor reads the thread root through the tenant's RelayPort.
    relayPort: async () => ({
      query: async () => (opts.rootLookup === null ? [] : [{ id: MESSAGE, tags: [['e', opts.rootLookup ?? ROOT, '', 'root']] }]),
    }),
  };
  const incidents = {
    getTimeline: async () => opts.timeline ?? [],
    getState: async () => ({ state: { title: 'Checkout down', severity: 'sev2' } }),
  };
  const svc = new BuzzReactorService(
    { subscribe: async () => undefined } as never,
    { webBaseUrl: 'https://app.test', runsBackgroundRole: () => true } as never,
    {} as never,
    incidents as never,
    integrations as never,
    connections as never,
    { post: async (input: PostInput) => void posts.push(input) } as never,
  );
  (svc as unknown as { slugForTenant: () => Promise<string> }).slugForTenant = async () => 'acme';
  return { svc, posts };
}

describe('BuzzReactorService', () => {
  it('ignores events outside the allow-list, including its own outputs and raw findings', async () => {
    const { svc, posts } = build();
    for (const t of ['agent.finding', 'edge.finding', 'comms.message.sent', 'buzz.post.recorded', 'incident.resolved', 'incident.status.changed', 'claim.staged']) {
      await svc.onEvent(event(t, 1, { title: 'x' }));
    }
    expect(posts).toEqual([]);
  });

  it('does nothing for an organization without a Buzz connection', async () => {
    const { svc, posts } = build({ connected: false });
    await svc.onEvent(event('incident.opened', 0, { title: 'x', severity: 'sev1' }));
    expect(posts).toEqual([]);
  });

  it('posts a root for incident.opened and incident.triggered', async () => {
    const { svc, posts } = build();
    await svc.onEvent(event('incident.opened', 0, { title: 'DB pool exhausted', severity: 'sev1' }));
    await svc.onEvent(event('incident.triggered', 0, { title: 'Datadog: p99', source: 'datadog' }));
    expect(posts.map((p) => p.kind)).toEqual(['root', 'root']);
    expect(posts[0].body).toContain('DB pool exhausted');
    expect(posts[0].body).toContain('SEV1');
    expect(posts[0].body).toContain('https://app.test/o/acme/incidents/inc-1');
    expect(posts[1].reply).toBeUndefined();
  });

  it('a Buzz-triggered root replies in the originating thread, resolved through the relay', async () => {
    const { svc, posts } = build();
    await svc.onEvent(event('incident.triggered', 0, { title: 'Buzz: help', source: 'buzz', buzz: { messageId: MESSAGE } }));
    expect(posts[0]).toMatchObject({ kind: 'root', root: ROOT, reply: MESSAGE, replyResolved: true });
  });

  it('falls back to a top-level root when the thread lookup fails', async () => {
    const { svc, posts } = build({ rootLookup: null });
    await svc.onEvent(event('incident.triggered', 0, { title: 'Buzz: help', source: 'buzz', buzz: { messageId: MESSAGE } }));
    // The message itself becomes the root when the relay returns nothing for it.
    expect(posts[0]).toMatchObject({ kind: 'root', root: MESSAGE, reply: MESSAGE, replyResolved: true });
  });

  it('renders status, severity and acknowledgement lines', async () => {
    const { svc, posts } = build({ timeline: [{ seq: 0, type: 'incident.opened', payload: { severity: 'sev3' } }] });
    await svc.onEvent(event('status.changed', 2, { status: 'resolved', summary: 'rolled back' }));
    await svc.onEvent(event('severity.changed', 3, { severity: 'sev1' }));
    await svc.onEvent(event('oncall.page.acknowledged', 4, { responderId: 'r-9' }));
    expect(posts.map((p) => p.kind)).toEqual(['status', 'severity', 'ack']);
    expect(posts[0].body).toMatch(/^Resolved .*: rolled back/);
    expect(posts[1].body).toContain('Severity SEV3 → SEV1');
    expect(posts[2].body).toContain('Acknowledged by r-9');
  });

  it('posts an admitted claim by joining its staged statement, and a retraction on demotion', async () => {
    const staged = { seq: 5, type: 'claim.staged', payload: { claimClass: 'causal', statement: 'The pool leaks on retry', confidence: 0.8, provenance: [{ q: 1 }, { q: 2 }] } };
    const { svc, posts } = build({ timeline: [staged] });
    await svc.onEvent(event('claim.admitted', 7, { claimSeq: 5, trigger: 'quorum' }));
    await svc.onEvent(event('claim.demoted', 9, { claimSeq: 5, trigger: 'decay' }));
    expect(posts[0].kind).toBe('claim');
    expect(posts[0].body).toContain('Admitted (causal): The pool leaks on retry');
    expect(posts[0].body).toContain('confidence 0.8');
    expect(posts[0].body).toContain('2 sources');
    expect(posts[1].kind).toBe('retraction');
    expect(posts[1].body).toContain('Retracted: The pool leaks on retry');
  });

  it('skips a claim whose staged statement cannot be found', async () => {
    const { svc, posts } = build({ timeline: [] });
    await svc.onEvent(event('claim.admitted', 7, { claimSeq: 5 }));
    expect(posts).toEqual([]);
  });
});
