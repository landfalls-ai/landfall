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
  const svc = new EdgeService(
    incidents as never,
    prisma as never,
    realtime as never,
    contextDriver,
    roomState as never,
    signalsProxyGrants as never,
  );
  return { svc, incidents, realtime, roomState, contextDriver, signalsProxyGrants, TENANT_ID };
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

    await expect(svc.contribute('acme', 'inc-1', 'h1', 'a1', 'finding', { text: 'found it', codeRef, snippet })).resolves.toEqual({ ok: true, type: 'edge.finding' });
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
