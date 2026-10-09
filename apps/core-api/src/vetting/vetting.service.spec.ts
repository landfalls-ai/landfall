// vetting.service.spec.ts — the two reachability fixes Main-Context Governance
// makes to feature 029's flag/vote surface (research R2/R3, tasks T008/T009).
//
// WHY THIS FILE EXISTS: "voted out after entering" was unreachable for exactly
// the two item kinds that can be IN the main context. `FLAGGABLE_TYPES` never
// included `claim.staged` (a claim's anchor) or `proposal.decided` (a verdict's
// anchor), so a flag on an admitted claim was a 400 — and a `concur` on either
// carried no reason, so nothing could ever answer "why did this leave?". This
// pins both rules on the service itself, in the fast unit job that runs on
// every change; the HTTP-level path over real Postgres is the integration
// suites' job.
//
// A FAKE TIMELINE, NOT A DATABASE — `edge/proposals.spec.ts`'s harness, reduced
// to what these two writes need: `IncidentsService.appendEvent` /
// `appendSystemEvent` write `expectedSeq` verbatim and a taken seq is a
// `ConflictException`. Everything the service reads back (`getTimeline`) is the
// same array, so an assertion on "what was appended" is an assertion on the
// event the real timeline would hold.
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ActorRef } from '@landfall/vetting';

import { VettingService } from './vetting.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { ParticipantActorService } from './participant-actor.service';
import type { AdmissionGateService } from './admission-gate.service';
import type { AppConfigService } from '@landfall/config';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const RAE: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000bb',
  agentInstanceId: '',
  displayName: 'Rae',
  kind: 'member',
};

interface FakeEvent {
  seq: number;
  type: string;
  actorType?: 'human' | 'system';
  actorId?: string;
  payload: Record<string, unknown>;
}

class FakeTimeline {
  readonly events: FakeEvent[] = [];

  nextSeq(): number {
    return this.events.length ? Math.max(...this.events.map((e) => e.seq)) + 1 : 0;
  }

  /** Seed an event the way another writer would have committed it. */
  push(type: string, payload: Record<string, unknown> = {}, actorType: 'human' | 'system' = 'human'): FakeEvent {
    const event: FakeEvent = { seq: this.nextSeq(), type, actorType, actorId: 'seed', payload };
    this.events.push(event);
    return event;
  }

  ofType(type: string): FakeEvent[] {
    return this.events.filter((e) => e.type === type);
  }

  asIncidents(): IncidentsService {
    const write = (dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }, actorType: 'human' | 'system'): FakeEvent => {
      if (this.events.some((e) => e.seq === dto.expectedSeq)) {
        throw new ConflictException('expectedSeq stale, retry');
      }
      const event: FakeEvent = { seq: dto.expectedSeq, type: dto.type, actorType, payload: dto.payload };
      this.events.push(event);
      return event;
    };
    return {
      getTimeline: async () =>
        this.events.map((e) => ({
          seq: e.seq,
          type: e.type,
          actorType: e.actorType,
          actorId: e.actorId,
          payload: e.payload,
          occurredAt: '2026-09-03T10:00:00.000Z',
        })),
      appendEvent: async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) =>
        write(dto, 'human'),
      appendSystemEvent: async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) =>
        write(dto, 'system'),
    } as unknown as IncidentsService;
  }
}

function makeService(timeline: FakeTimeline): VettingService {
  // The quorum is irrelevant to these two rules; a threshold no single voter
  // can cross keeps `reconcileQuarantine` from appending anything on its own,
  // so every event in the fake is one the test put there or the write under
  // test produced.
  const config = { vetting: { threshold: 2, minVoters: 2 } } as unknown as AppConfigService;
  const participants = { resolve: async () => RAE } as unknown as ParticipantActorService;
  const gate = {} as unknown as AdmissionGateService;
  return new VettingService(timeline.asIncidents(), config, participants, gate);
}

/** A room with one of every anchor kind this file cares about. */
function seedRoom(): { tl: FakeTimeline; chat: number; agentMsg: number; claim: number; verdict: number; query: number } {
  const tl = new FakeTimeline();
  tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
  const chat = tl.push('chat.message', { text: 'origin looks fine to me', humanActorId: 'u-other' }).seq;
  const agentMsg = tl.push('agent.message', { text: 'checking the deploy log' }, 'system').seq;
  const claim = tl.push('claim.staged', {
    claimClass: 'causal',
    statement: 'the origin rollback at 14:02 caused the 5xx spike',
    provenance: [],
    contradicts: [],
    humanActorId: 'u-other',
    displayName: 'Sam',
    kind: 'member',
    at: '2026-09-03T10:00:00.000Z',
  }).seq;
  const verdict = tl.push(
    'proposal.decided',
    { proposalId: 'p-1', outcome: 'accepted', decidedAt: '2026-09-03T10:00:00.000Z' },
    'system',
  ).seq;
  const query = tl.push('agent.query', { descriptor: { source: 'cloudwatch' } }, 'system').seq;
  return { tl, chat, agentMsg, claim, verdict, query };
}

describe('VettingService — main-context anchors are flaggable (T008, research R2)', () => {
  it('a claim.staged anchor can be flagged, bucketed as a finding', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    const r = await service.flag(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.claim, reason: 'wrong incident' });

    expect(r.ok).toBe(true);
    const flagged = room.tl.ofType('context.flagged');
    expect(flagged).toHaveLength(1);
    expect(flagged[0].payload).toMatchObject({ targetSeq: room.claim, targetKind: 'finding', reason: 'wrong incident' });
  });

  it('a proposal.decided anchor can be flagged, bucketed as the new verdict kind', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await service.flag(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.verdict, reason: 'decided on a stale read' });

    const flagged = room.tl.ofType('context.flagged');
    expect(flagged).toHaveLength(1);
    expect(flagged[0].payload).toMatchObject({ targetSeq: room.verdict, targetKind: 'verdict' });
  });

  it('chat.message and agent.message still map to the chat.message kind', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await service.flag(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.chat, reason: 'misleading' });
    await service.flag(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.agentMsg, reason: 'misleading' });

    const kinds = room.tl.ofType('context.flagged').map((e) => [e.payload['targetSeq'], e.payload['targetKind']]);
    expect(kinds).toEqual([
      [room.chat, 'chat.message'],
      [room.agentMsg, 'chat.message'],
    ]);
  });

  it('re-derivable data (a query result) is still not flaggable', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await expect(service.flag(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.query })).rejects.toThrow(BadRequestException);
    expect(room.tl.ofType('context.flagged')).toHaveLength(0);
  });
});

describe('VettingService — a concur on a main-context anchor needs a reason (T009, research R3)', () => {
  const REQUIRED = 'a reason is required to remove an item from the shared context';

  it('concur on a claim.staged target without a reason is a 400 and appends nothing', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);
    const before = room.tl.events.length;

    await expect(service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.claim, stance: 'concur' })).rejects.toThrow(
      new BadRequestException(REQUIRED),
    );
    // whitespace is not a reason either — the sanitizer trims before the check
    await expect(service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.claim, stance: 'concur', reason: '   \n ' })).rejects.toThrow(
      BadRequestException,
    );
    expect(room.tl.events).toHaveLength(before);
  });

  it('concur on a proposal.decided target without a reason is the same 400', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await expect(service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.verdict })).rejects.toThrow(new BadRequestException(REQUIRED));
    expect(room.tl.ofType('context.voted')).toHaveLength(0);
  });

  it('concur on a claim.staged target with a reason is appended, reason on the payload', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    const r = await service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.claim, stance: 'concur', reason: '  contradicted by\tthe deploy log ' });

    expect(r.ok).toBe(true);
    const voted = room.tl.ofType('context.voted');
    expect(voted).toHaveLength(1);
    expect(voted[0].payload).toMatchObject({
      targetSeq: room.claim,
      stance: 'concur',
      reason: 'contradicted by the deploy log',
      humanActorId: RAE.humanActorId,
      displayName: 'Rae',
      kind: 'member',
    });
  });

  it('concur on a chat.message target without a reason keeps 029 behavior: allowed, no reason on the payload', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    const r = await service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.chat, stance: 'concur' });

    expect(r.ok).toBe(true);
    const voted = room.tl.ofType('context.voted');
    expect(voted).toHaveLength(1);
    expect(voted[0].payload).toMatchObject({ targetSeq: room.chat, stance: 'concur' });
    expect(voted[0].payload).not.toHaveProperty('reason');
  });

  it('dissent on a main-context anchor needs no reason — only removal must say why', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: room.claim, stance: 'dissent' });

    const voted = room.tl.ofType('context.voted');
    expect(voted).toHaveLength(1);
    expect(voted[0].payload).toMatchObject({ targetSeq: room.claim, stance: 'dissent' });
  });

  it('a vote on an unknown targetSeq is a 400, as a flag on one already was', async () => {
    const room = seedRoom();
    const service = makeService(room.tl);

    await expect(service.vote(SLUG, INCIDENT, RAE.humanActorId, { targetSeq: 999, stance: 'concur', reason: 'x' })).rejects.toThrow(
      new BadRequestException('unknown targetSeq'),
    );
    expect(room.tl.ofType('context.voted')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 2026-09-29: vote requests respect the admission gate.
//
// `getAttention` is what the bridge reads for its vote-request piggyback. It
// used to answer an edge agent with every staged claim in the room, statement
// and author included, while `get_brief`/`get_updates`/search withheld the
// same claim from that agent until a person vouched for it. The agent is the
// participant `ParticipantActorService` resolves from a VERIFIED
// agentInstanceId (kind `agent`); a human reader must be answered exactly as
// before.
// ---------------------------------------------------------------------------

describe('VettingService.getAttention: an agent is held to the admission gate', () => {
  const DANA: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' };
  const DANA_AGENT: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'ai-dana-1', displayName: 'Dana', edgeAgentLabel: 'claude', kind: 'agent' };
  const RAVI_SECRET = 'the payments replica lost quorum at 14:02';
  const MAYA_SECRET = 'the connection pool was resized in the 13:55 deploy';

  function stagedBy(tl: FakeTimeline, author: Record<string, unknown>, statement: string): number {
    return tl.push('claim.staged', {
      claimClass: 'observation',
      statement,
      provenance: [],
      contradicts: [],
      at: '2026-09-03T10:00:00.000Z',
      ...author,
    }).seq;
  }

  function room(): { tl: FakeTimeline; own: number } {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'Checkout errors' }, 'system');
    stagedBy(tl, { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi', kind: 'member' }, RAVI_SECRET);
    stagedBy(tl, { humanActorId: 'u-maya', agentInstanceId: 'ai-maya-1', displayName: 'Maya', kind: 'agent' }, MAYA_SECRET);
    const own = stagedBy(tl, { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana', kind: 'member' }, 'my own theory');
    return { tl, own };
  }

  function makeAttentionService(tl: FakeTimeline): { service: VettingService; resolved: Array<string | undefined> } {
    const resolved: Array<string | undefined> = [];
    const config = { vetting: { threshold: 2, minVoters: 2 } } as unknown as AppConfigService;
    // Stands in for the grant check: an instance id resolves to the agent, its
    // absence to the human, which is exactly the split the real service makes.
    const participants = {
      resolve: async (_slug: string, _incident: string, _human: string, agentInstanceId?: string) => {
        resolved.push(agentInstanceId);
        return agentInstanceId ? DANA_AGENT : DANA;
      },
    } as unknown as ParticipantActorService;
    const gate = { effectiveGate: async () => ({ gateEnabled: true, mode: 'on' }) } as unknown as AdmissionGateService;
    return { service: new VettingService(tl.asIncidents(), config, participants, gate), resolved };
  }

  it("answers an agent with a count for teammates' staged claims, never their words", async () => {
    const { tl, own } = room();
    const { service, resolved } = makeAttentionService(tl);

    const out = await service.getAttention(SLUG, INCIDENT, DANA.humanActorId, 'ai-dana-1');

    expect(resolved).toEqual(['ai-dana-1']);
    // Its own human's claim is readable but not asked about: it needs a vote
    // from someone other than that person.
    expect(out.votesAwaited.map((v) => v.claimSeq)).not.toContain(own);
    expect(out.votesAwaited).toEqual([]);
    expect(out.waitingForPeople).toEqual({ count: 2, text: "2 findings from teammates are waiting for a person's vote" });
    const wire = JSON.stringify(out);
    expect(wire).not.toContain(RAVI_SECRET);
    expect(wire).not.toContain(MAYA_SECRET);
    expect(wire).not.toContain('Ravi');
    expect(wire).not.toContain('Maya');
  });

  it('answers the human exactly as before: every teammate claim, with its statement, and no count', async () => {
    const { tl } = room();
    const { service } = makeAttentionService(tl);

    const out = await service.getAttention(SLUG, INCIDENT, DANA.humanActorId);

    expect(out.votesAwaited.map((v) => v.statement).sort()).toEqual([MAYA_SECRET, RAVI_SECRET].sort());
    expect('waitingForPeople' in out).toBe(false);
  });
});
