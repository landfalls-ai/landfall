// admission.service.spec.ts — the admin-admit rules of feature
// 20260904-095747 (D2, FR-007/FR-009; tasks T021), on the service itself, in
// the fast unit job that runs on every change. The HTTP path over real
// Postgres (403 for a member, the audit row on the setting change, the
// postmortem line) is `test/integration/admin-admit.integration-spec.ts`.
//
// WHY THE CHECK IS ON THE SERVICE. `POST …/claims/:seq/admit` is the admin
// route, but `POST …/claims/:seq/override { decision: 'admit' }` has existed
// since feature 034 with member permission. If the setting were enforced only
// on the new route, the old one would be a bypass. So it is enforced in
// `override()`, and this file pins that on the method both routes reach.
//
// A FAKE TIMELINE, NOT A DATABASE — `vetting.service.spec.ts`'s harness:
// `IncidentsService.appendEvent` / `appendSystemEvent` write `expectedSeq`
// verbatim and a taken seq is a `ConflictException`; `getTimeline` reads the
// same array, so "what was appended" IS the event the real timeline would hold.
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { Authorizer } from '@landfall/auth';
import type { PrismaService } from '@landfall/persistence';
import { KIND_POLICIES, type ActorRef } from '@landfall/vetting';
import {
  ADMIN_ADMIT_FORBIDDEN_MESSAGE,
  ADMIN_ADMIT_OFF_MESSAGE,
  AUTONOMOUS_MODE_ENABLE_FORBIDDEN_MESSAGE,
  AdmissionService,
  AUTHOR_AGENT_VOTE_MESSAGE,
  AUTHOR_VOTE_MESSAGE,
  OWN_AGENT_VOTE_MESSAGE,
  OWN_PERSON_VOTE_MESSAGE,
  isAuthorsOwnVote,
} from './admission.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { AdmissionGateService } from './admission-gate.service';
import type { ParticipantActorService } from './participant-actor.service';

// The tenant-id resolver is a `SECURITY DEFINER` SQL function behind Prisma;
// here it is a fixed answer, so the FGA object the service checks is known.
jest.mock('@landfall/persistence', () => ({
  resolveTenantIdBySlug: jest.fn(async () => '0199a0f0-0000-7000-8000-0000000000a0'),
}));

const SLUG = 'acme';
const TENANT = '0199a0f0-0000-7000-8000-0000000000a0';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const ADMIN: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000bb',
  agentInstanceId: '',
  displayName: 'Rae (admin)',
  kind: 'member',
};
/** A plain responder: an org MEMBER with no `admin` relation. */
const MEMBER: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000cc',
  agentInstanceId: '',
  displayName: 'Sam',
  kind: 'member',
};
/** An agent-attributed actor (feature 20260920-132909) — resolves via a
 * proven edge grant, never trusted as a human. */
const AGENT: ActorRef = {
  humanActorId: '',
  agentInstanceId: 'edge-a1',
  displayName: 'Claude Code',
  kind: 'agent',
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
          occurredAt: '2026-09-04T10:00:00.000Z',
        })),
      appendEvent: async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) =>
        write(dto, 'human'),
      appendSystemEvent: async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) =>
        write(dto, 'system'),
    } as unknown as IncidentsService;
  }
}

/**
 * The service under test with an FGA store that holds ONE tuple: `ADMIN` is
 * `admin` on the organization. Every other subject (the `MEMBER` responder, a
 * guest) is refused, which is exactly what `PoliciesGuard` would see.
 */
function makeService(
  timeline: FakeTimeline,
  adminAdmitEnabled: boolean,
  actor: ActorRef = ADMIN,
): { service: AdmissionService; gate: { adminAdmitEnabled: jest.Mock }; openfga: { check: jest.Mock } } {
  const gate = {
    adminAdmitEnabled: jest.fn(async () => adminAdmitEnabled),
    // Feature 20260920-132909's stage()/enableAutonomousMode()/
    // disableAutonomousMode() all call reconcile() → project() →
    // effectiveGate() — absent from this mock before this feature, since
    // override() (this file's original subject) never calls reconcile().
    effectiveGate: jest.fn(async () => ({ policy: KIND_POLICIES.incident, gateEnabled: true, mode: 'on' as const })),
  };
  const participants = {
    resolve: async () => actor,
    // Real behavior (mirrors ParticipantActorService.assertHumanDecision), not
    // a no-op stub — feature 20260920-132909's guard tests depend on this
    // actually refusing an agent-attributed actor.
    assertHumanDecision: (a: ActorRef, what: string) => {
      if (a.kind === 'agent') throw new ForbiddenException(`${what} is a human decision — an agent may take a position, not decide`);
    },
  } as unknown as ParticipantActorService;
  const openfga = {
    check: jest.fn(async (user: string, relation: string, object: string) => user === `user:${ADMIN.humanActorId}` && relation === 'admin' && object === `organization:${TENANT}`),
  };
  const service = new AdmissionService(
    timeline.asIncidents(),
    gate as unknown as AdmissionGateService,
    participants,
    openfga as unknown as Authorizer,
    {} as PrismaService,
  );
  return { service, gate, openfga };
}

/** A room with one WAITING causal claim (nobody has corroborated it). */
function seedRoom(): { tl: FakeTimeline; claim: number } {
  const tl = new FakeTimeline();
  tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
  const claim = tl.push('claim.staged', {
    claimClass: 'causal',
    statement: 'the origin rollback at 14:02 caused the 5xx spike',
    provenance: [],
    contradicts: [],
    humanActorId: 'u-other',
    displayName: 'Sam',
    kind: 'member',
    at: '2026-09-04T10:00:00.000Z',
  }).seq;
  return { tl, claim };
}

describe('AdmissionService.override — admin admit (feature 20260904-095747 T021, D2)', () => {
  it('refuses an admit with 409 naming the setting when direct admission is off, and appends nothing', async () => {
    const room = seedRoom();
    const { service, gate } = makeService(room.tl, false);

    await expect(service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: 'we saw it live' })).rejects.toMatchObject({
      status: 409,
      message: ADMIN_ADMIT_OFF_MESSAGE,
    });

    expect(gate.adminAdmitEnabled).toHaveBeenCalledWith(SLUG);
    expect(room.tl.ofType('claim.admitted')).toHaveLength(0);
    // The message names the setting's home, so the reader knows where to look.
    expect(ADMIN_ADMIT_OFF_MESSAGE).toContain('Settings → Governance');
  });

  it('appends claim.admitted { trigger: human-override, reason } when the setting is on', async () => {
    const room = seedRoom();
    const { service } = makeService(room.tl, true);

    const r = await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: 'confirmed on the LB health panel' });

    expect(r).toEqual({ ok: true, state: 'admitted' });
    const admitted = room.tl.ofType('claim.admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0].payload).toMatchObject({
      claimSeq: room.claim,
      trigger: 'human-override',
      reason: 'confirmed on the LB health panel',
      displayName: ADMIN.displayName,
    });
    // The actor is the SERVER-resolved participant, never the caller's word.
    expect(admitted[0].payload['humanActorId']).toBe(ADMIN.humanActorId);
  });

  it('sanitizes the reason: control characters and whitespace collapsed, bounded to 500 chars', async () => {
    const room = seedRoom();
    const { service } = makeService(room.tl, true);

    await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: `  saw it\n\n  live ${'x'.repeat(600)}` });

    const reason = String(room.tl.ofType('claim.admitted')[0].payload['reason']);
    expect(reason.startsWith('saw it live x')).toBe(true);
    expect(reason).not.toMatch(/[\x00-\x1F]/);
    expect(reason.length).toBe(500);
  });

  it('omits the reason field entirely when none was given (the legacy override route)', async () => {
    const room = seedRoom();
    const { service } = makeService(room.tl, true);

    await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit' });

    expect(room.tl.ofType('claim.admitted')[0].payload).not.toHaveProperty('reason');
  });

  it('is a no-op on a claim whose latest decision is already claim.admitted — one entry, the first write wins (spec edge case)', async () => {
    const room = seedRoom();
    room.tl.push('claim.admitted', { claimSeq: room.claim, trigger: 'bar-met', at: '2026-09-04T10:01:00.000Z' }, 'system');
    const { service } = makeService(room.tl, true);

    const r = await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: 'late admit' });

    expect(r).toEqual({ ok: true, state: 'admitted' });
    const admitted = room.tl.ofType('claim.admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0].payload['trigger']).toBe('bar-met');
    expect(admitted[0].payload).not.toHaveProperty('reason');
  });

  it('admits again after a demotion — the no-op is about the LATEST decision, not "ever admitted"', async () => {
    const room = seedRoom();
    room.tl.push('claim.admitted', { claimSeq: room.claim, trigger: 'bar-met' }, 'system');
    room.tl.push('claim.demoted', { claimSeq: room.claim, trigger: 'stale', shortfall: { text: 'stale', missing: {} } }, 'system');
    const { service } = makeService(room.tl, true);

    await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: 'still true' });

    const admitted = room.tl.ofType('claim.admitted');
    expect(admitted).toHaveLength(2);
    expect(admitted[1].payload).toMatchObject({ trigger: 'human-override', reason: 'still true' });
  });

  it('refuses a plain member with 403 through the legacy override route — an admit is an admin decision on EITHER route (D2)', async () => {
    const room = seedRoom();
    const { service, gate, openfga } = makeService(room.tl, true, MEMBER);

    await expect(service.override(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { decision: 'admit', reason: 'I insist' })).rejects.toMatchObject({
      status: 403,
      message: ADMIN_ADMIT_FORBIDDEN_MESSAGE,
    });

    // The SAME check the `/admit` guard runs: the caller's subject, the `admin`
    // relation, this organization's object.
    expect(openfga.check).toHaveBeenCalledWith(`user:${MEMBER.humanActorId}`, 'admin', `organization:${TENANT}`);
    // Role before setting: a member is refused without the setting being read,
    // so the refusal never leaks whether direct admission is on.
    expect(gate.adminAdmitEnabled).not.toHaveBeenCalled();
    expect(room.tl.ofType('claim.admitted')).toHaveLength(0);
  });

  it('lets an org admin/owner admit through the legacy override route (the integration specs’ onboarding owner)', async () => {
    const room = seedRoom();
    const { service, openfga } = makeService(room.tl, true, ADMIN);

    const r = await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'admit', reason: 'saw it live' });

    expect(r).toEqual({ ok: true, state: 'admitted' });
    expect(openfga.check).toHaveBeenCalledWith(`user:${ADMIN.humanActorId}`, 'admin', `organization:${TENANT}`);
    expect(room.tl.ofType('claim.admitted')).toHaveLength(1);
  });

  it('a member may still DEMOTE through override: the role check is on the admit decision only', async () => {
    const room = seedRoom();
    const { service, openfga } = makeService(room.tl, true, MEMBER);

    const r = await service.override(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { decision: 'demote', reason: 'wrong region' });

    expect(r).toEqual({ ok: true, state: 'staged' });
    expect(openfga.check).not.toHaveBeenCalled();
    expect(room.tl.ofType('claim.demoted')).toHaveLength(1);
  });

  it('leaves DEMOTE untouched by the setting: it is kept for demote and compatibility', async () => {
    const room = seedRoom();
    const { service, gate } = makeService(room.tl, false);

    const r = await service.override(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { decision: 'demote', reason: 'wrong region' });

    expect(r).toEqual({ ok: true, state: 'staged' });
    expect(gate.adminAdmitEnabled).not.toHaveBeenCalled();
    expect(room.tl.ofType('claim.demoted')).toHaveLength(1);
    expect(room.tl.ofType('claim.demoted')[0].payload).toMatchObject({ trigger: 'human-override', shortfall: { text: 'wrong region' } });
  });
});

describe('AdmissionService.stage — tool-error taint stamped once, at genesis (feature 20260920-132909, US1)', () => {
  it('stamps taintedByToolError: true when provenance cites an event with payload.toolError === true', async () => {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
    const hyp = tl.push('agent.hypothesis.raised', { statement: 'bad hypothesis', toolError: true }, 'system');
    const { service } = makeService(tl, true);

    await service.stage(SLUG, INCIDENT, MEMBER.humanActorId, {
      claimClass: 'causal',
      statement: 'the origin rollback caused it',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hyp.seq, quote: 'bad hypothesis' }],
    });

    const staged = tl.ofType('claim.staged').at(-1);
    expect(staged?.payload['taintedByToolError']).toBe(true);
  });

  it('does NOT stamp the flag when the cited event has no toolError marker', async () => {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
    const hyp = tl.push('agent.hypothesis.raised', { statement: 'good hypothesis' }, 'system');
    const { service } = makeService(tl, true);

    await service.stage(SLUG, INCIDENT, MEMBER.humanActorId, {
      claimClass: 'causal',
      statement: 'the origin rollback caused it',
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hyp.seq, quote: 'good hypothesis' }],
    });

    const staged = tl.ofType('claim.staged').at(-1);
    expect(staged?.payload).not.toHaveProperty('taintedByToolError');
  });

  it('is producer-agnostic: an edge.finding carrying toolError taints just the same as agent.hypothesis.raised', async () => {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
    const finding = tl.push('edge.finding', { text: 'LocalStack Pro-gate error', toolError: true }, 'system');
    const { service } = makeService(tl, true);

    await service.stage(SLUG, INCIDENT, MEMBER.humanActorId, {
      claimClass: 'observation',
      statement: 'ecs describeServices failed',
      provenance: [{ sourceType: 'finding', sourceSeq: finding.seq, quote: 'LocalStack Pro-gate error' }],
    });

    const staged = tl.ofType('claim.staged').at(-1);
    expect(staged?.payload['taintedByToolError']).toBe(true);
  });
});

describe('AdmissionService.enableAutonomousMode / disableAutonomousMode (feature 20260920-132909, US2)', () => {
  it('refuses an agent-attributed actor for BOTH enable and disable — an agent may never turn this on or off', async () => {
    const room = seedRoom();
    const { service } = makeService(room.tl, true, AGENT);

    await expect(service.enableAutonomousMode(SLUG, INCIDENT, AGENT.humanActorId, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.disableAutonomousMode(SLUG, INCIDENT, AGENT.humanActorId, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(room.tl.ofType('admission.autonomous_mode.enabled')).toHaveLength(0);
    expect(room.tl.ofType('admission.autonomous_mode.disabled')).toHaveLength(0);
  });

  it('refuses a non-admin member for ENABLE (the bar-weakening direction needs the override({admit}) tier)', async () => {
    const room = seedRoom();
    const { service, openfga } = makeService(room.tl, true, MEMBER);

    await expect(service.enableAutonomousMode(SLUG, INCIDENT, MEMBER.humanActorId, {})).rejects.toMatchObject({
      status: 403,
      message: AUTONOMOUS_MODE_ENABLE_FORBIDDEN_MESSAGE,
    });
    expect(openfga.check).toHaveBeenCalledWith(`user:${MEMBER.humanActorId}`, 'admin', `organization:${TENANT}`);
    expect(room.tl.ofType('admission.autonomous_mode.enabled')).toHaveLength(0);
  });

  it('lets an org admin enable it, and any human/member — not just an admin — disable it', async () => {
    const room = seedRoom();
    const { service: asAdmin } = makeService(room.tl, true, ADMIN);
    await asAdmin.enableAutonomousMode(SLUG, INCIDENT, ADMIN.humanActorId, { reason: 'stepping away' });
    expect(room.tl.ofType('admission.autonomous_mode.enabled')).toHaveLength(1);
    expect(room.tl.ofType('admission.autonomous_mode.enabled')[0].payload).toMatchObject({ reason: 'stepping away' });

    const { service: asMember } = makeService(room.tl, true, MEMBER);
    await asMember.disableAutonomousMode(SLUG, INCIDENT, MEMBER.humanActorId, {});
    expect(room.tl.ofType('admission.autonomous_mode.disabled')).toHaveLength(1);
  });

  it('enabling durably admits an already-qualifying staged observation in the SAME call (reconcile-on-toggle)', async () => {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
    const botA: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
    const botB: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };
    const botC: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a2', displayName: 'Codex', kind: 'agent' };
    const claimSeq = tl.push('claim.staged', {
      claimClass: 'observation',
      statement: 'p95 rose',
      provenance: [],
      contradicts: [],
      ...botA,
      at: '2026-09-04T10:00:00.000Z',
    }).seq;
    tl.push('claim.corroborated', { claimSeq, position: 'corroborate', ...botB, at: '2026-09-04T10:01:00.000Z' });
    tl.push('claim.corroborated', { claimSeq, position: 'corroborate', ...botC, at: '2026-09-04T10:02:00.000Z' });

    const { service } = makeService(tl, true, ADMIN);
    expect(tl.ofType('claim.admitted')).toHaveLength(0);

    await service.enableAutonomousMode(SLUG, INCIDENT, ADMIN.humanActorId, {});

    const admitted = tl.ofType('claim.admitted');
    expect(admitted).toHaveLength(1);
    expect(admitted[0].payload).toMatchObject({ claimSeq, trigger: 'autonomous-mode' });
  });
});

describe('AdmissionService.position — a vote on your own agent\'s claim is refused, not silently dropped', () => {
  /** MEMBER's own edge agent, acting for MEMBER. */
  const MEMBERS_AGENT: ActorRef = {
    humanActorId: MEMBER.humanActorId,
    agentInstanceId: 'edge-sam-1',
    displayName: "Sam's Claude Code",
    kind: 'agent',
  };

  function seedAgentClaim(author: ActorRef): { tl: FakeTimeline; claim: number } {
    const tl = new FakeTimeline();
    tl.push('incident.opened', { title: 'CloudFront 5xx' }, 'system');
    const claim = tl.push('claim.staged', {
      claimClass: 'observation',
      statement: 'p95 on the origin rose at 14:02',
      provenance: [],
      contradicts: [],
      ...author,
      at: '2026-09-04T10:00:00.000Z',
    }).seq;
    return { tl, claim };
  }

  it('refuses the human whose own agent made the claim with a 409 naming why, and appends nothing', async () => {
    const room = seedAgentClaim(MEMBERS_AGENT);
    const { service } = makeService(room.tl, true, MEMBER);

    await expect(service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'corroborate' })).rejects.toMatchObject({
      status: 409,
      message: OWN_AGENT_VOTE_MESSAGE,
    });
    expect(room.tl.ofType('claim.corroborated')).toHaveLength(0);
    expect(room.tl.ofType('claim.admitted')).toHaveLength(0);
  });

  it('refuses a contest by that human too: neither direction ever counted', async () => {
    const room = seedAgentClaim(MEMBERS_AGENT);
    const { service } = makeService(room.tl, true, MEMBER);

    await expect(service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'contest' })).rejects.toBeInstanceOf(ConflictException);
    expect(room.tl.ofType('claim.contested')).toHaveLength(0);
  });

  it('refuses the authoring agent instance voting on its own claim', async () => {
    const room = seedAgentClaim(MEMBERS_AGENT);
    const { service } = makeService(room.tl, true, MEMBERS_AGENT);

    await expect(
      service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'corroborate', agentInstanceId: MEMBERS_AGENT.agentInstanceId }),
    ).rejects.toMatchObject({ status: 409, message: AUTHOR_AGENT_VOTE_MESSAGE });
    expect(room.tl.ofType('claim.corroborated')).toHaveLength(0);
  });

  it('words the two refusals as the operator asked (posting already counted as the vote)', () => {
    expect(OWN_AGENT_VOTE_MESSAGE).toBe('Your agent posted this, so it already counts as your vote. It needs a vote from someone other than you.');
    expect(AUTHOR_AGENT_VOTE_MESSAGE).toBe('Posting this already counted as your vote. It needs a vote from someone other than you.');
  });

  it('records a different member\'s vote on that same claim as before', async () => {
    const room = seedAgentClaim(MEMBERS_AGENT);
    const { service } = makeService(room.tl, true, ADMIN);

    const r = await service.position(SLUG, INCIDENT, ADMIN.humanActorId, room.claim, { position: 'corroborate' });

    expect(r.ok).toBe(true);
    const votes = room.tl.ofType('claim.corroborated');
    expect(votes).toHaveLength(1);
    expect(votes[0].payload).toMatchObject({ claimSeq: room.claim, humanActorId: ADMIN.humanActorId });
  });

  it('records a different agent\'s vote on it (another instance, even one acting for another person)', async () => {
    const room = seedAgentClaim(MEMBERS_AGENT);
    const { service } = makeService(room.tl, true, AGENT);

    await service.position(SLUG, INCIDENT, AGENT.humanActorId, room.claim, { position: 'corroborate', agentInstanceId: AGENT.agentInstanceId });

    expect(room.tl.ofType('claim.corroborated')).toHaveLength(1);
  });

  it('records a member\'s vote on a claim somebody else staged by hand', async () => {
    const room = seedRoom(); // staged by u-other
    const { service } = makeService(room.tl, true, MEMBER);

    await service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'corroborate' });

    expect(room.tl.ofType('claim.corroborated')).toHaveLength(1);
  });

  it('refuses a person\'s second vote on a claim they staged by hand (FR-007): posting already counted', async () => {
    const room = seedAgentClaim(MEMBER);
    const { service } = makeService(room.tl, true, MEMBER);

    await expect(service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'corroborate' })).rejects.toMatchObject({
      status: 409,
      message: AUTHOR_VOTE_MESSAGE,
    });
    await expect(service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'contest' })).rejects.toBeInstanceOf(ConflictException);
    expect(room.tl.ofType('claim.corroborated')).toHaveLength(0);
    expect(room.tl.ofType('claim.contested')).toHaveLength(0);
    expect(AUTHOR_VOTE_MESSAGE).toBe('Posting this already counted as your vote. It needs a vote from someone other than you.');
    expect(AUTHOR_AGENT_VOTE_MESSAGE).toBe(AUTHOR_VOTE_MESSAGE);
  });

  // 2026-09-29: this used to be recorded and counted, so a person and their
  // own agent admitted the person's observation with nobody else vouching.
  it('refuses a vote by that person\'s own agent on their hand-staged claim: it needs someone else', async () => {
    const room = seedAgentClaim(MEMBER);
    const { service } = makeService(room.tl, true, MEMBERS_AGENT);

    await expect(
      service.position(SLUG, INCIDENT, MEMBER.humanActorId, room.claim, { position: 'corroborate', agentInstanceId: MEMBERS_AGENT.agentInstanceId }),
    ).rejects.toMatchObject({ status: 409, message: OWN_PERSON_VOTE_MESSAGE });
    expect(room.tl.ofType('claim.corroborated')).toHaveLength(0);
    expect(room.tl.ofType('claim.admitted')).toHaveLength(0);
    expect(OWN_PERSON_VOTE_MESSAGE).toBe('The person you act for posted this, so it already counts as their vote. It needs a vote from someone other than them.');
  });

  it('isAuthorsOwnVote: the author, a person on their own agent\'s claim, an agent on its own person\'s claim; nothing else', () => {
    expect(isAuthorsOwnVote(MEMBER, MEMBERS_AGENT)).toBe(true);
    expect(isAuthorsOwnVote(MEMBERS_AGENT, MEMBERS_AGENT)).toBe(true);
    expect(isAuthorsOwnVote(MEMBER, { ...MEMBER })).toBe(true);
    expect(isAuthorsOwnVote(MEMBERS_AGENT, MEMBER)).toBe(true);
    expect(isAuthorsOwnVote({ ...MEMBERS_AGENT, agentInstanceId: 'edge-sam-2' }, MEMBER)).toBe(true);
    expect(isAuthorsOwnVote(ADMIN, MEMBERS_AGENT)).toBe(false);
    expect(isAuthorsOwnVote(ADMIN, MEMBER)).toBe(false);
    expect(isAuthorsOwnVote(AGENT, MEMBERS_AGENT)).toBe(false);
    expect(isAuthorsOwnVote(AGENT, MEMBER)).toBe(false);
    // a sibling agent on an agent's claim stays allowed
    expect(isAuthorsOwnVote({ ...MEMBERS_AGENT, agentInstanceId: 'edge-sam-2' }, MEMBERS_AGENT)).toBe(false);
    expect(isAuthorsOwnVote(MEMBER, { ...MEMBERS_AGENT, humanActorId: '' })).toBe(false);
    expect(isAuthorsOwnVote(MEMBER, undefined)).toBe(false);
  });
});
