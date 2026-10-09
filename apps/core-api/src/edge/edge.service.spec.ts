// edge.service.spec.ts — feature 116 (US3, T029) + feature 117 (CXI-1).
// `heartbeat()` must no longer append a durable `edge.participant.heartbeat`
// event; `join()`/`leave()` are unaffected (FR-002). Feature 117: durable
// appends now go through the injected ContextDriver (a single call per
// logical write, no more hand-rolled nextSeq()/retry in this class).
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EdgeService } from './edge.service';
import { ContextDriverConflictError, ContextDriverNotFoundError, type ContextDriver } from '@landfall/cxi';

function makeService() {
  const joinRow = {
    seq: 0,
    type: 'edge.participant.joined',
    payload: { humanActorId: 'h1', agentInstanceId: 'a1', displayName: 'jhonny', kind: 'agent' },
  };
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';
  const incidents = {
    resolveTenantId: jest.fn().mockResolvedValue(TENANT_ID),
    getTimeline: jest.fn(),
    appendEvent: jest.fn().mockResolvedValue({ seq: 1 }),
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const realtime = { publishPresenceUpdated: jest.fn() };
  // Feature 117: grant() reads the join grant through the driver, not raw
  // Prisma — the fake driver's `read()` stands in for "the timeline this
  // driver knows about", seeded with the one join row `grant()` needs to
  // find (mirrors what the old Prisma-mock's `timelineEvent.findMany` used
  // to return).
  const contextDriver: ContextDriver = {
    name: 'fake',
    capabilities: () => ({ logConditionalAppend: true, presence: true, nativeTenantIsolation: true }),
    append: jest.fn(async () => ({ seq: 1, version: 1 })),
    read: jest.fn(async () => [joinRow]),
    head: jest.fn(async () => ({ seq: -1, version: -1, freshnessMs: 0 })),
    setPresence: jest.fn(async () => {}),
    listPresence: jest.fn(async () => []),
  };
  const roomState = {
    setPresence: jest.fn().mockResolvedValue(undefined),
    listPresence: jest.fn().mockResolvedValue([]),
  };
  // Feature 20260823-105523: mint/revoke the proxied-signals grant on join/leave.
  const signalsProxyGrants = {
    mint: jest.fn().mockResolvedValue(undefined),
    isLive: jest.fn().mockResolvedValue(true),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeAllForIncident: jest.fn().mockResolvedValue(undefined),
  };
  // Feature 20260904-095747 (D1): the staging hand-off is a collaborator; the
  // spec observes what `contribute` asks it to stage.
  const staging = { stageContribution: jest.fn(async () => ({ staged: true as const, claimSeq: 99, reused: false })) };
  const svc = new EdgeService(
    incidents as never,
    prisma as never,
    realtime as never,
    contextDriver,
    roomState as never,
    signalsProxyGrants as never,
    staging as never,
  );
  return { svc, incidents, prisma, realtime, roomState, contextDriver, signalsProxyGrants, staging, TENANT_ID };
}

describe('EdgeService.heartbeat — presence is ephemeral (US3, FR-001)', () => {
  it('never calls appendEvent / the context driver (no durable edge.participant.heartbeat)', async () => {
    const { svc, incidents, realtime, roomState, contextDriver, TENANT_ID } = makeService();
    await svc.heartbeat('acme', 'inc-1', 'h1', 'a1', 'investigating');
    expect(incidents.appendEvent).not.toHaveBeenCalled();
    expect(contextDriver.append).not.toHaveBeenCalled();
    expect(roomState.setPresence).toHaveBeenCalledWith(TENANT_ID, 'inc-1', expect.objectContaining({ humanActorId: 'h1', agentInstanceId: 'a1' }), expect.any(Number), 'investigating');
    expect(realtime.publishPresenceUpdated).toHaveBeenCalled();
  });

  it('still refuses an unknown/unauthorized agent instance (grant unchanged)', async () => {
    const { svc } = makeService();
    await expect(svc.heartbeat('acme', 'inc-1', 'h1', 'not-a-real-instance', 'x')).rejects.toThrow(BadRequestException);
  });
});

describe('EdgeService web viewer presence (feature 20260921-101054, research.md R1, T013)', () => {
  const TENANT_ID = '11111111-1111-4111-8111-111111111111';

  it('touchWebPresence writes a web: member entry with the resolved name, never a durable event, and publishes', async () => {
    const { svc, incidents, realtime, roomState, contextDriver } = makeService();
    await svc.touchWebPresence(TENANT_ID, 'inc-1', { sub: 'h1', displayName: 'Ada' }, 'tab-A');
    expect(incidents.appendEvent).not.toHaveBeenCalled();
    expect(contextDriver.append).not.toHaveBeenCalled();
    const [tenantId, incidentId, actor, nowMs, doing] = roomState.setPresence.mock.calls[0];
    expect(tenantId).toBe(TENANT_ID);
    expect(incidentId).toBe('inc-1');
    expect(actor).toEqual({ humanActorId: 'h1', agentInstanceId: 'web:h1:tab-A', kind: 'member', displayName: 'Ada' });
    expect(actor.edgeAgentLabel).toBeUndefined();
    expect(Math.abs(Date.now() - nowMs)).toBeLessThan(5_000);
    expect(doing).toBeUndefined();
    expect(realtime.publishPresenceUpdated).toHaveBeenCalledWith(TENANT_ID, 'inc-1', expect.any(Array));
  });

  it('resolves the display name from the member profile when the caller did not supply one', async () => {
    const { svc, roomState, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValueOnce({ id: 'h1', displayName: 'Grace Hopper', email: 'grace@example.com' });
    await svc.touchWebPresence(TENANT_ID, 'inc-1', { sub: 'h1' }, 'tab-B');
    expect(roomState.setPresence.mock.calls[0][2]).toMatchObject({ displayName: 'Grace Hopper', kind: 'member', agentInstanceId: 'web:h1:tab-B' });
  });

  it('markWebAway rewrites the entry with lastActiveAt older than DEFAULT_STALE_MS so the next read says away, and publishes', async () => {
    const { svc, roomState, realtime } = makeService();
    await svc.markWebAway(TENANT_ID, 'inc-1', { sub: 'h1', displayName: 'Ada' }, 'tab-A');
    const after = Date.now();
    const [, , actor, lastActiveMs] = roomState.setPresence.mock.calls[0];
    expect(actor).toMatchObject({ agentInstanceId: 'web:h1:tab-A', kind: 'member' });
    // `active` is `nowMs - lastActiveMs < DEFAULT_STALE_MS` (45 s): it must be false at
    // any LATER read, so the clock is read after the call. Read before it, this
    // assertion held only when both reads fell in the same millisecond, and it
    // failed CI by one millisecond (44999) on 2026-10-02.
    expect(after - lastActiveMs).toBeGreaterThanOrEqual(45_000);
    expect(realtime.publishPresenceUpdated).toHaveBeenCalledTimes(1);
  });

  it('two tabs of one member are two entries under the same human', async () => {
    const { svc, roomState } = makeService();
    await svc.touchWebPresence(TENANT_ID, 'inc-1', { sub: 'h1', displayName: 'Ada' }, 'tab-A');
    await svc.touchWebPresence(TENANT_ID, 'inc-1', { sub: 'h1', displayName: 'Ada' }, 'tab-B');
    const ids = roomState.setPresence.mock.calls.map((c) => c[2].agentInstanceId);
    expect(ids).toEqual(['web:h1:tab-A', 'web:h1:tab-B']);
    expect(roomState.setPresence.mock.calls.every((c) => c[2].humanActorId === 'h1')).toBe(true);
  });

  it('the slug wrappers resolve the tenant once and pass the session subject through', async () => {
    const { svc, incidents, roomState } = makeService();
    await svc.webHeartbeat('acme', 'inc-1', 'h1', 'tab-A');
    await svc.webLeave('acme', 'inc-1', 'h1', 'tab-A');
    expect(incidents.resolveTenantId).toHaveBeenCalledTimes(2);
    expect(roomState.setPresence).toHaveBeenCalledTimes(2);
    expect(roomState.setPresence.mock.calls[0][0]).toBe(TENANT_ID);
    expect(roomState.setPresence.mock.calls[1][2].agentInstanceId).toBe('web:h1:tab-A');
  });

  it('getPresence lists a web entry as a present human with no edgeAgentLabel', async () => {
    const { svc, roomState } = makeService();
    // The fake room state is the same object the service holds; add the read.
    (roomState as { presenceWithFallback?: jest.Mock }).presenceWithFallback = jest.fn().mockResolvedValue([
      { humanActorId: 'h1', agentInstanceId: 'web:h1:tab-A', displayName: 'Ada', kind: 'member', active: true, lastActiveMs: Date.now() },
      { humanActorId: 'h1', agentInstanceId: 'web:h1:tab-B', displayName: 'Ada', kind: 'member', active: false, lastActiveMs: 0 },
    ]);
    const { participants } = await svc.getPresence('acme', 'inc-1');
    expect(participants).toEqual([
      { humanActorId: 'h1', agentInstanceId: 'web:h1:tab-A', edgeAgentLabel: undefined, displayName: 'Ada', kind: 'member', status: 'present' },
      { humanActorId: 'h1', agentInstanceId: 'web:h1:tab-B', edgeAgentLabel: undefined, displayName: 'Ada', kind: 'member', status: 'away' },
    ]);
  });
});

describe('EdgeService.join — durable append goes through the ContextDriver (feature 117)', () => {
  it('calls contextDriver.append exactly once, scoped to the resolved tenantId', async () => {
    const { svc, contextDriver, TENANT_ID } = makeService();
    await svc.join('acme', 'inc-1', 'h1', 'Claude Code');

    expect(contextDriver.append).toHaveBeenCalledTimes(1);
    const [scope, event, idempotencyKey] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(scope).toEqual({ tenantId: TENANT_ID, incidentId: 'inc-1' });
    expect(event.type).toBe('edge.participant.joined');
    expect(typeof idempotencyKey).toBe('string');
    expect(idempotencyKey.length).toBeGreaterThan(0);
  });

  it('never retries at this layer — the driver owns retry/idempotency internally (research.md R3)', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'origin pool unhealthy' });
    // Exactly one call — no hand-rolled nextSeq()/ConflictException retry loop
    // left in this class (the driver's own attemptAppend() loop is a SEPARATE
    // concern, exercised by postgres-context-driver.spec.ts).
    expect(contextDriver.append).toHaveBeenCalledTimes(1);
  });
});

describe('EdgeService.contribute — codeFinding widget emission (feature 20260818-202035, US4, T027/T028)', () => {
  it('a finding with BOTH codeRef and snippet emits the widget.requested + widget.executed pair, in addition to the finding itself', async () => {
    const { svc, contextDriver } = makeService();
    const codeRef = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', path: 'src/checkout.ts', lineStart: 41, permalink: 'https://github.com/acme/checkout/blob/a1b2c3d/src/checkout.ts#L41' };
    const snippet = { lines: ['const x = 1;', 'const y = 2;'], startLine: 41 };

    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'found it', codeRef, snippet });

    const calls = (contextDriver.append as jest.Mock).mock.calls;
    expect(calls).toHaveLength(3); // finding + widget.requested + widget.executed
    expect(calls[0][1].type).toBe('edge.finding');
    expect(calls[1][1].type).toBe('agent.widget.requested');
    expect(calls[1][1].payload.widgetType).toBe('codeFinding');
    expect(calls[2][1].type).toBe('agent.widget.executed');
    expect(calls[2][1].payload.type).toBe('codeFinding');
    expect(calls[2][1].payload.status).toBe('rendered');
    expect((calls[2][1].payload.data as { codeRef: unknown; snippet: unknown }).codeRef).toEqual(codeRef);
    expect((calls[2][1].payload.data as { codeRef: unknown; snippet: unknown }).snippet).toEqual(snippet);
  });

  it('a finding with codeRef but NO snippet produces no widget — graceful, not broken (the CLI-side snippet-supplying half is a follow-up)', async () => {
    const { svc, contextDriver } = makeService();
    const codeRef = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', permalink: 'https://github.com/acme/checkout/commit/a1b2c3d' };

    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'found it', codeRef });

    expect((contextDriver.append as jest.Mock).mock.calls).toHaveLength(1); // finding only
  });

  it('a finding with neither codeRef nor snippet is unaffected (FR-012: no widget for a finding with no codeRef)', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'origin pool unhealthy' });
    expect((contextDriver.append as jest.Mock).mock.calls).toHaveLength(1);
  });

  it('a malformed snippet (missing lines/startLine) does not throw and produces no widget', async () => {
    const { svc, contextDriver } = makeService();
    const codeRef = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', permalink: 'https://github.com/acme/checkout/commit/a1b2c3d' };
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'found it', codeRef, snippet: { lines: 'not-an-array' } });
    expect((contextDriver.append as jest.Mock).mock.calls).toHaveLength(1);
  });

  it('a widget-emission failure never fails the finding itself (best-effort)', async () => {
    const { svc, contextDriver } = makeService();
    const codeRef = { provider: 'github', owner: 'acme', repo: 'checkout', ref: 'a1b2c3d', permalink: 'https://github.com/acme/checkout/commit/a1b2c3d' };
    const snippet = { lines: ['x'], startLine: 1 };
    (contextDriver.append as jest.Mock)
      .mockResolvedValueOnce({ seq: 1, version: 1 }) // the finding itself succeeds
      .mockRejectedValueOnce(new Error('widget append boom')); // widget.requested fails

    await expect(svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'found it', codeRef, snippet })).resolves.toEqual({ ok: true, type: 'edge.finding', seq: 1 });
  });
});

describe('EdgeService.append — driver errors translated back to HTTP-appropriate exceptions (Fable review finding 1)', () => {
  it('ContextDriverNotFoundError (an unknown/cross-tenant incident) becomes NotFoundException, not an unhandled 500', async () => {
    const { svc, contextDriver } = makeService();
    (contextDriver.append as jest.Mock).mockRejectedValueOnce(new ContextDriverNotFoundError({ tenantId: 't', incidentId: 'inc-1' }));
    await expect(svc.join('acme', 'inc-1', 'h1', 'Claude Code')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ContextDriverConflictError (retries exhausted) becomes ConflictException, not an unhandled 500', async () => {
    const { svc, contextDriver } = makeService();
    (contextDriver.append as jest.Mock).mockRejectedValueOnce(new ContextDriverConflictError({ tenantId: 't', incidentId: 'inc-1' }, 3));
    await expect(svc.join('acme', 'inc-1', 'h1', 'Claude Code')).rejects.toBeInstanceOf(ConflictException);
  });
});

// ---------------------------------------------------------------------------
// Landfall Edge — the capture contribution kind (T068) and the SERVER side of
// FR-009's one redaction ruleset (T074).
// ---------------------------------------------------------------------------

describe('EdgeService.contribute — the `capture` kind (Landfall Edge T068, FR-008/FR-011)', () => {
  const captureBody = {
    captureId: '0199a0f0-0000-7000-8000-0000000000dd',
    captureKind: 'query',
    summary: 'queried cloudwatch 5xxErrorRate for the eu-west-1 distribution',
    entityHints: ['cloudwatch', '5xxErrorRate'],
    observedAt: '2026-08-31T14:02:00.000Z',
    redacted: false,
    redactionCount: 0,
  };

  it('appends `edge.capture.summarized` through the SAME driver path as every other contribution', async () => {
    const { svc, contextDriver, TENANT_ID } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'capture', { ...captureBody });

    // No parallel write path and no new event store — EDGE_AGENT_INTEGRATION.md
    // §6.2 forbids one, and a review note records that bypassing this wrapper
    // once silently dropped the realtime publish.
    expect(contextDriver.append).toHaveBeenCalledTimes(1);
    const [scope, event] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(scope).toEqual({ tenantId: TENANT_ID, incidentId: 'inc-1' });
    expect(event.type).toBe('edge.capture.summarized');
    expect(event.payload.summary).toBe(captureBody.summary);
    // `captureKind`, not `kind` — `kind` on the payload is the PARTICIPANT kind
    // (member/guest/agent), and the controller has already eaten the
    // contribution kind. Conflating the three is how every capture ends up
    // recorded as the sort of step called "capture".
    expect(event.payload.captureKind).toBe('query');
    expect(event.payload.kind).not.toBe('capture');
  });

  it('drops any field the allow-list does not name, rather than spreading the body onto the timeline', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'capture', {
      ...captureBody,
      rawOutput: 'the entire 40MB tool response',
      execute: 'rm -rf /',
    });
    const [, event] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(event.payload.rawOutput).toBeUndefined();
    expect(event.payload.execute).toBeUndefined();
  });

  it('carries the client-supplied idempotency key through to the driver (T035)', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'capture', { ...captureBody }, 'capture-key-0001');
    const [, , idempotencyKey] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(idempotencyKey).toBe('capture-key-0001');
  });
});

describe('EdgeService.contribute — server-side capture redaction (Landfall Edge T074, FR-009/FR-051)', () => {
  const base = {
    captureId: '0199a0f0-0000-7000-8000-0000000000dd',
    captureKind: 'command',
    observedAt: '2026-08-31T14:02:00.000Z',
    entityHints: [],
  };

  it('removes a secret a client failed to redact — the SERVER is the source of truth', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'capture', {
      ...base,
      summary: 'ran a deploy with AKIAIOSFODNN7EXAMPLE in the environment',
      redacted: false,
      redactionCount: 0,
    });

    const [, event] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(String(event.payload.summary)).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(String(event.payload.summary)).toContain('[redacted]');
    // And the entry is MARKED, so the responder is told rather than silently
    // rewritten — `redact.go`'s earned rule, applied on this side too.
    expect(event.payload.redacted).toBe(true);
    expect(Number(event.payload.redactionCount)).toBeGreaterThan(0);
  });

  it('adds the client count to its own rather than overwriting it', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'capture', {
      ...base,
      // Already clean, and the client says it removed two values on a machine
      // this server cannot see. That count must survive.
      summary: 'ran aws sts get-caller-identity',
      redacted: true,
      redactionCount: 2,
    });
    const [, event] = (contextDriver.append as jest.Mock).mock.calls[0];
    expect(event.payload.redactionCount).toBe(2);
    expect(event.payload.redacted).toBe(true);
  });

  it('does NOT apply to the other contribution kinds — the shipped CLI path is unchanged', async () => {
    const { svc, contextDriver } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', {
      text: 'the config still names AKIAIOSFODNN7EXAMPLE',
    });
    const [, event] = (contextDriver.append as jest.Mock).mock.calls[0];
    // Deliberate narrowing, recorded in `capture-redaction.ts`: widening this to
    // every kind would change shipped Go CLI behaviour for existing customers
    // inside a feature that is supposed to be additive. FR-051's whole-record
    // pass is Phase 9's (T187) and reuses the same module.
    expect(String(event.payload.text)).toContain('AKIAIOSFODNN7EXAMPLE');
  });
});

describe('EdgeService.contribute — an agent share is proposed to the main context (feature 20260904-095747, D1)', () => {
  const appended = (contextDriver: ContextDriver) => (contextDriver.append as jest.Mock).mock.calls.map((c: unknown[]) => c[1] as { type: string; payload: Record<string, unknown> });

  it('stamps a finding gated and stages it with the edge seq as provenance', async () => {
    const { svc, contextDriver, staging } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'RDS CPU at 91% since 09:11', confidence: 0.6 });
    const row = appended(contextDriver).find((r) => r.type === 'edge.finding');
    expect(row?.payload['gated']).toBe(true);
    expect(staging.stageContribution).toHaveBeenCalledWith(expect.objectContaining({ kind: 'finding', edgeSeq: 1, statement: 'RDS CPU at 91% since 09:11', confidence: 0.6, humanActorId: 'h1', agentInstanceId: 'a1' }));
  });

  it('stamps a hypothesis gated and stages it as a causal proposal', async () => {
    const { svc, contextDriver, staging } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'hypothesis', { statement: 'build 4471 introduced an unindexed query', confidence: 0.7 });
    expect(appended(contextDriver).find((r) => r.type === 'edge.hypothesis')?.payload['gated']).toBe(true);
    expect(staging.stageContribution).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hypothesis', statement: 'build 4471 introduced an unindexed query' }));
  });

  it('leaves a note, a query, an action and a widget ungated and unstaged', async () => {
    const { svc, contextDriver, staging } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'note', { text: 'just a note' });
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'query', { source: 'cloudwatch', operation: 'getMetricStatistics', resource: 'rds' });
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'action', { description: 'roll back', dryRunPreview: 'x' });
    // 20260904-130050: a widget names a catalog type and carries data that matches it (an unknown type is refused before the gate is even consulted).
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'widget', { title: 'w', widgetType: 'stat', data: { value: 1 } });
    expect(appended(contextDriver).some((r) => r.payload['gated'] === true)).toBe(false);
    expect(staging.stageContribution).not.toHaveBeenCalled();
  });

  it('a finding cannot talk itself out of the gate with a spoofed contributionKind (review finding 1)', async () => {
    const { svc, contextDriver, staging } = makeService();
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'smuggled', contributionKind: 'note' });
    expect(appended(contextDriver).find((r) => r.type === 'edge.finding')?.payload['gated']).toBe(true);
    expect(staging.stageContribution).toHaveBeenCalledTimes(1);
  });

  it('never fails the contribution when staging reports a failure', async () => {
    const { svc, staging } = makeService();
    staging.stageContribution.mockResolvedValueOnce({ staged: false, reason: 'failed' } as never);
    await expect(svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'x' })).resolves.toMatchObject({ ok: true, type: 'edge.finding' });
  });
});

describe('EdgeService.contribute — widgets follow the catalog (feature 20260904-130050)', () => {
  const appended = (contextDriver: ContextDriver) => (contextDriver.append as jest.Mock).mock.calls.map((c: unknown[]) => c[1] as { type: string; payload: Record<string, unknown> });
  it('refuses a codeFinding widget: that type is produced only by the finding path', async () => {
    const { svc, contextDriver } = makeService();
    await expect(
      svc.contribute('acme', 'inc-1', 'h1', 'a1', 'widget', {
        title: 'fabricated citation',
        widgetType: 'codeFinding',
        data: { codeRef: { owner: 'acme', repo: 'web', ref: 'abc', permalink: 'https://github.com/acme/web/blob/abc/x.ts' }, snippet: { lines: ['x'], startLine: 1 } },
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('unknown widget type "codeFinding"') });
    expect(appended(contextDriver).some((r) => r.type === 'edge.widget')).toBe(false);
  });

  it('refuses data that does not match the type and resolves geo places before appending', async () => {
    const { svc, contextDriver } = makeService();
    await expect(svc.contribute('acme', 'inc-1', 'h1', 'a1', 'widget', { title: 'bad', widgetType: 'stat', data: { html: '<b>' } })).rejects.toMatchObject({ message: expect.stringContaining('does not match') });
    await svc.contribute('acme', 'inc-1', 'h1', 'a1', 'widget', { title: 'map', widgetType: 'geo', data: { points: [{ place: 'eu-west-1', value: 12.4, tone: 'critical' }] } });
    const row = appended(contextDriver).find((r) => r.type === 'edge.widget');
    expect(row?.payload['widgetType']).toBe('geo');
    expect((row?.payload['data'] as { points: Array<{ lat?: number; lon?: number }> }).points[0]).toMatchObject({ lat: 53.3, lon: -6.3 });
    expect(typeof row?.payload['capturedAt']).toBe('string');
  });
});
