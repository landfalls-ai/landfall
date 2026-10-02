// change-card.service.spec.ts — specs/20260921-101054-war-room-chat-context
// (T055, FR-030). Same hand-built-fake style as
// `github-repo-mapping.service.spec.ts`/`related-incidents.service.spec.ts`:
// bare construction with mocks, no Nest DI, a real in-memory timeline + OCC
// append, a mocked `@landfall/persistence` (`orgByTenantId`), and a mocked
// global `fetch` standing in for GitHub (this service calls GitHub directly
// via `GithubAppAuth` + `tracedFetch` — see the service file's header for
// why it does not go through `SignalsService`).
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import type { GithubAppAuth } from '@landfall/integrations';
import { ChangeCardService, dedupeRepoTargets, mapCommits, mapPulls } from './change-card.service';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme' })),
}));

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const INSTALLATION_ID = '154672421';
const T0 = Date.parse('2026-09-21T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function ghCommit(sha: string, at_: string, message = 'a commit', author = 'octocat'): unknown {
  return { sha, commit: { message, author: { name: author, date: at_ } }, html_url: `https://github.com/acme/checkout/commit/${sha}`, author: { login: author } };
}

function ghPull(number: number, mergedAt: string | null, title = 'a pull request', author = 'octocat'): unknown {
  return { number, title, user: { login: author }, html_url: `https://github.com/acme/checkout/pull/${number}`, merged_at: mergedAt };
}

interface Harness {
  service: ChangeCardService;
  timeline: TimelineEvent[];
  deliver: (event: { type: string; payload?: Record<string, unknown> }) => Promise<void>;
  append: (type: string, payload: Record<string, unknown>) => number;
  audit: { record: jest.Mock };
  storeGet: jest.Mock;
  fetchMock: jest.SpyInstance;
}

/** Routes a mocked `fetch` by URL: `/commits` → `opts.commits`, `/pulls` →
 * `opts.pulls`. A repo owner/repo named `flaky` (matched by URL substring)
 * returns a 500, for the "one repo fails, others don't" test. */
function harness(opts: { installationId?: string | undefined; repoMappings?: unknown[]; commits?: unknown[]; pulls?: unknown[] } = {}): Harness {
  const timeline: TimelineEvent[] = [];
  const append = (type: string, payload: Record<string, unknown>): number => {
    const seq = timeline.length;
    timeline.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  };
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const config = { runsBackgroundRole: () => true };
  const bus = {
    subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => {
      handler = h;
    }),
  };
  const incidents = {
    getTimeline: jest.fn(async () => [...timeline]),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, ev: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (ev.expectedSeq !== timeline.length) throw new ConflictException('seq');
      timeline.push({ seq: ev.expectedSeq, type: ev.type, actorType: 'system', actorId: 'system:change-cards', occurredAt: at(ev.expectedSeq), payload: ev.payload } as TimelineEvent);
    }),
  };
  const githubAppAuth = { installationToken: jest.fn().mockResolvedValue('itok-abc') } as unknown as GithubAppAuth;
  const audit = { record: jest.fn(async () => undefined) };
  const installationId = 'installationId' in opts ? opts.installationId : INSTALLATION_ID;
  const storeGet = jest.fn(async () => ({ configured: true, nonSecrets: { installationId, repoMappings: opts.repoMappings ?? [] } }));
  const store = { get: storeGet };

  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('flaky')) return jsonResponse(500, {});
    if (url.includes('/commits')) return jsonResponse(200, opts.commits ?? []);
    if (url.includes('/pulls')) return jsonResponse(200, opts.pulls ?? []);
    throw new Error(`unexpected fetch: ${url}`);
  });

  const service = new ChangeCardService(bus as never, incidents as never, {} as never, config as never, githubAppAuth, audit as never, store as never);
  const deliver = async (event: { type: string; payload?: Record<string, unknown> }): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: event.type, tenantId: TENANT, actorId: 'system:diagnosis', payload: event.payload ?? {} });
  };
  return { service, timeline, deliver, append, audit, storeGet, fetchMock };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ChangeCardService pure helpers', () => {
  it('mapCommits skips a row missing sha or a committer date, keeps message/author/url/at', () => {
    const raw = [ghCommit('sha1', at(1), 'fix pool leak', 'alice'), { sha: 'sha2' }, {}];
    expect(mapCommits(raw)).toEqual([{ sha: 'sha1', message: 'fix pool leak', author: 'alice', url: 'https://github.com/acme/checkout/commit/sha1', at: at(1) }]);
  });

  it('mapPulls leaves mergedAt absent for a closed-not-merged PR', () => {
    const raw = [ghPull(10, at(2), 'merged fix'), ghPull(11, null, 'closed without merge')];
    const pulls = mapPulls(raw);
    expect(pulls[0]).toMatchObject({ number: 10, mergedAt: at(2) });
    expect(pulls[1]).toEqual(expect.not.objectContaining({ mergedAt: expect.anything() }));
  });

  it('dedupeRepoTargets is case-insensitive and keeps the FIRST occurrence (mapped status wins over a later attached entry)', () => {
    const out = dedupeRepoTargets([
      { owner: 'acme', repo: 'Checkout', status: 'confirmed' },
      { owner: 'ACME', repo: 'checkout', status: 'attached' },
      { owner: 'acme', repo: 'billing', status: 'attached' },
    ]);
    expect(out).toEqual([
      { owner: 'acme', repo: 'Checkout', status: 'confirmed' },
      { owner: 'acme', repo: 'billing', status: 'attached' },
    ]);
  });
});

describe('ChangeCardService — changes.observed on agent.run.started / context.attached (T055, FR-030)', () => {
  it('appends changes.observed for a repo mapped to the incident entity service, capped at 20 and filtered to merged pulls in window', async () => {
    const commits = Array.from({ length: 25 }, (_, i) => ghCommit(`sha${i}`, at(1)));
    const pulls = [
      ghPull(1, at(1), 'merged inside window'),
      ghPull(2, '2020-01-01T00:00:00Z', 'merged long before the window'),
      ghPull(3, null, 'closed, never merged'),
      ...Array.from({ length: 25 }, (_, i) => ghPull(100 + i, at(1))),
    ];
    const h = harness({ repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }], commits, pulls });
    h.append('incident.triggered', { source: 'datadog', title: 'checkout 5xx', entity: { kind: 'service', id: 'checkout-api' } });

    await h.deliver({ type: 'agent.run.started' });

    const observed = h.timeline.filter((e) => e.type === 'changes.observed');
    expect(observed).toHaveLength(1);
    const payload = observed[0].payload as { repo: unknown; commits: unknown[]; pulls: unknown[]; mappingStatus: string; service?: string };
    expect(payload.repo).toEqual({ owner: 'acme', repo: 'checkout' });
    expect(payload.mappingStatus).toBe('confirmed');
    expect(payload.service).toBe('checkout-api');
    expect(payload.commits).toHaveLength(20); // capped
    expect(payload.pulls.length).toBeLessThanOrEqual(20);
    expect(payload.pulls.every((p) => (p as { number: number }).number === 1 || (p as { number: number }).number >= 100)).toBe(true);
    expect(payload.pulls.some((p) => (p as { number: number }).number === 2)).toBe(false); // outside the window
    expect(payload.pulls.some((p) => (p as { number: number }).number === 3)).toBe(false); // never merged
    expect(h.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'github.changes.observed', tenantId: TENANT, targetId: INCIDENT }));
  });

  // specs/20261002-124029-practice-rooms: a demo room's system is simulated. The
  // organization's real commits have nothing to do with it and are never read into it.
  it.each([
    ['a Demo sandbox room, from its seq-0 alert', { source: 'cloudwatch', title: 'checkout 5xx', entity: { kind: 'service', id: 'checkout-api' }, synthetic: true, practice: { runId: 'run-1' } }, undefined],
    ['a room carrying the demo marker', { source: 'cloudwatch', title: 'checkout 5xx', entity: { kind: 'service', id: 'checkout-api' } }, { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } }],
  ])('reads nothing from GitHub and appends nothing in %s', async (_name, triggered, marker) => {
    const h = harness({ repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }], commits: [ghCommit('sha1', at(1))] });
    h.append('incident.triggered', triggered);
    if (marker) h.append('demo.marked', marker);

    await h.deliver({ type: 'agent.run.started' });
    await h.deliver({ type: 'context.attached', payload: { kind: 'repo' } });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(0);
    expect(h.fetchMock).not.toHaveBeenCalled();
    expect(h.storeGet).not.toHaveBeenCalled();
  });

  it('a repository explicitly attached (context.attached kind: repo) but not otherwise mapped gets mappingStatus "attached"', async () => {
    const h = harness({ repoMappings: [], commits: [], pulls: [] });
    h.append('context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'edge-cli' }, label: 'acme/edge-cli' });

    await h.deliver({ type: 'context.attached', payload: { kind: 'repo', ref: { owner: 'acme', repo: 'edge-cli' }, label: 'acme/edge-cli' } });

    const observed = h.timeline.filter((e) => e.type === 'changes.observed');
    expect(observed).toHaveLength(1);
    expect((observed[0].payload as { mappingStatus: string; repo: unknown }).mappingStatus).toBe('attached');
    expect((observed[0].payload as { repo: unknown }).repo).toEqual({ owner: 'acme', repo: 'edge-cli' });
  });

  it('does nothing when no repo is mapped or attached', async () => {
    const h = harness({ repoMappings: [] });

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(0);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it('does nothing when a repo is mapped but the GitHub connection has no installationId on record', async () => {
    const h = harness({ installationId: undefined, repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }] });
    h.append('incident.triggered', { source: 'datadog', title: 'checkout 5xx', entity: { kind: 'service', id: 'checkout-api' } });

    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(0);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it('does nothing when a repo is EXPLICITLY ATTACHED (no mapping needed) but there is no installationId to call GitHub with', async () => {
    const h = harness({ installationId: undefined, repoMappings: [] });
    h.append('context.attached', { kind: 'repo', ref: { owner: 'acme', repo: 'edge-cli' }, label: 'acme/edge-cli' });

    await h.deliver({ type: 'context.attached', payload: { kind: 'repo', ref: { owner: 'acme', repo: 'edge-cli' }, label: 'acme/edge-cli' } });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(0);
    expect(h.fetchMock).not.toHaveBeenCalled();
  });

  it('ignores a context.attached that is neither window nor repo', async () => {
    const h = harness({ repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }] });

    await h.deliver({ type: 'context.attached', payload: { kind: 'source', ref: { source: 'datadog' } } });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(0);
  });

  it('uses the pinned window verbatim when the room has one attached', async () => {
    const h = harness({ repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }] });
    h.append('context.attached', { kind: 'window', ref: { since: '2026-09-20T00:00:00.000Z', until: '2026-09-20T06:00:00.000Z' } });

    await h.deliver({ type: 'agent.run.started' });

    const payload = h.timeline.find((e) => e.type === 'changes.observed')!.payload as { window: { since: string; until: string } };
    expect(payload.window).toEqual({ since: '2026-09-20T00:00:00.000Z', until: '2026-09-20T06:00:00.000Z' });
  });

  it('does not duplicate a changes.observed row for the SAME repo and the SAME (pinned) window on a second trigger', async () => {
    const h = harness({ repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed' }] });
    h.append('context.attached', { kind: 'window', ref: { since: '2026-09-20T00:00:00.000Z', until: '2026-09-20T06:00:00.000Z' } });

    await h.deliver({ type: 'agent.run.started' });
    await h.deliver({ type: 'agent.run.started' });

    expect(h.timeline.filter((e) => e.type === 'changes.observed')).toHaveLength(1);
    expect(h.fetchMock).toHaveBeenCalledTimes(4); // 2 scans × (commits + pulls) — the second scan still runs, it just doesn't duplicate the append or re-audit
    expect(h.audit.record).toHaveBeenCalledTimes(1);
  });

  it('a failed GitHub call for one repo is logged and does not stop the others', async () => {
    const h = harness({
      repoMappings: [
        { service: 'checkout-api', owner: 'acme', repo: 'flaky', status: 'confirmed' },
        { service: 'checkout-api', owner: 'acme', repo: 'stable', status: 'confirmed' },
      ],
      commits: [ghCommit('sha1', at(1))],
      pulls: [],
    });

    await h.deliver({ type: 'agent.run.started' });

    const observed = h.timeline.filter((e) => e.type === 'changes.observed');
    expect(observed).toHaveLength(1);
    expect((observed[0].payload as { repo: { repo: string } }).repo.repo).toBe('stable');
  });
});
