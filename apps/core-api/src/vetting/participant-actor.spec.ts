// participant-actor.spec.ts — the cheap half of #249's proof. The integration
// suite (`test/integration/edge-vetting-quorum.integration-spec.ts`) drives the
// real controllers over HTTP and needs Testcontainers; this pins the decision
// itself, so the rule that decides whether a vote counts as a human one is
// covered in the fast job that runs on every change.
import { ForbiddenException } from '@nestjs/common';
import type { ActorRef } from '@landfall/edge-consolidation';
import { ParticipantActorService } from './participant-actor.service';

describe('ParticipantActorService (#249)', () => {
  const AGENT: ActorRef = {
    humanActorId: 'u-1',
    agentInstanceId: 'inst-9',
    edgeAgentLabel: 'Claude Code',
    displayName: 'Ada',
    kind: 'agent',
  };

  function make(opts: { user?: { displayName?: string | null; email: string } | null; agent?: ActorRef | Error } = {}) {
    const calls: Array<[string, string, string, string]> = [];
    const edge = {
      resolveAgentActor: jest.fn(async (slug: string, incidentId: string, human: string, instance: string) => {
        calls.push([slug, incidentId, human, instance]);
        if (opts.agent instanceof Error) throw opts.agent;
        return opts.agent ?? AGENT;
      }),
    };
    const prisma = { user: { findUnique: jest.fn(async () => opts.user ?? null) } };
    return {
      calls,
      edge,
      service: new ParticipantActorService(edge as never, prisma as never),
    };
  }

  it('resolves an agentInstanceId through the edge grant — never from the request', async () => {
    const { service, edge, calls } = make({ agent: AGENT });
    const actor = await service.resolve('acme', 'inc-1', 'u-1', 'inst-9');

    expect(actor.kind).toBe('agent');
    expect(actor.agentInstanceId).toBe('inst-9');
    expect(actor.displayName).toBe('Ada');
    expect(edge.resolveAgentActor).toHaveBeenCalledTimes(1);
    // the human and the incident come from the caller's verified context, and the
    // instance id is the only thing that travelled on the body
    expect(calls[0]).toEqual(['acme', 'inc-1', 'u-1', 'inst-9']);
  });

  it('propagates a failed grant rather than falling back to the human', async () => {
    // The fallback is the tempting bug: an unknown/forged instance id would then
    // silently become a HUMAN vote — strictly worse than the behaviour this
    // whole change exists to fix.
    const { service } = make({ agent: new Error('unknown or unauthorized agent instance for this incident') });
    await expect(service.resolve('acme', 'inc-1', 'u-1', 'bogus')).rejects.toThrow(/unauthorized agent instance/);
  });

  it('with no agentInstanceId, the caller is the human — a member', async () => {
    const { service, edge } = make({ user: { displayName: 'Ada Lovelace', email: 'ada@example.com' } });
    const actor = await service.resolve('acme', 'inc-1', 'u-1');
    expect(actor.kind).toBe('member');
    expect(actor.agentInstanceId).toBe('');
    expect(actor.displayName).toBe('Ada Lovelace');
    expect(edge.resolveAgentActor).not.toHaveBeenCalled();
  });

  it('a blank or whitespace agentInstanceId is absent, not a grant lookup', async () => {
    const { service, edge } = make({ user: { displayName: 'Ada', email: 'ada@example.com' } });
    for (const blank of ['', '   ', undefined]) {
      const actor = await service.resolve('acme', 'inc-1', 'u-1', blank);
      expect(actor.kind).toBe('member');
    }
    expect(edge.resolveAgentActor).not.toHaveBeenCalled();
  });

  it('a guest is a human, not an agent', async () => {
    // The 021 agent link and the 037 human share link redeem to byte-identical
    // token shapes, so keying "is this an agent?" on the edge scope would
    // reclassify every human guest as one and stop their vote counting as human.
    const { service } = make();
    const actor = await service.resolve('acme', 'inc-1', 'guest:abc');
    expect(actor.kind).toBe('guest');
    expect(actor.displayName).toBe('Guest');
  });

  it('falls back to the email local-part, and never leaks a raw id as a name', async () => {
    const { service } = make({ user: { displayName: null, email: 'ada@example.com' } });
    const actor = await service.resolve('acme', 'inc-1', 'u-1');
    expect(actor.displayName).toBe('ada');

    const unknown = make({ user: null });
    const fallback = await unknown.service.resolve('acme', 'inc-1', 'u-404');
    expect(fallback.displayName).toBe('Member');
    expect(fallback.displayName).not.toContain('u-404');
  });

  it('refuses an agent on a human-only decision, and allows every human kind', async () => {
    const { service } = make();
    expect(() => service.assertHumanDecision(AGENT, 'overriding a vetting decision')).toThrow(ForbiddenException);
    expect(() => service.assertHumanDecision(AGENT, 'overriding a vetting decision')).toThrow(/human decision/);

    for (const kind of ['member', 'guest'] as const) {
      expect(() => service.assertHumanDecision({ ...AGENT, kind }, 'restoring')).not.toThrow();
    }
  });
});
