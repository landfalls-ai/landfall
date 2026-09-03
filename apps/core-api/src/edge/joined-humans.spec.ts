// joined-humans.spec.ts — the HUMANS-ONLY invariant of FR-030's denominator,
// asserted against the pure fold (`foldRoster` is exported precisely so its edge
// cases can be checked without a database).
//
// ⚠️ WHY THIS FILE EXISTS, AND WHY THE INTEGRATION SUITE DID NOT CATCH IT.
//
// `ParticipantActorService.resolve` → `EdgeService.resolveAgentActor` returns
// `kind: 'agent'` carrying the OWNING HUMAN'S `humanActorId` (#249 — an agent
// acts on a session its owner handed it), and `proposals.service.ts`'s
// `stamp(actor)` writes that `kind` onto a `proposal.signal` whose row-level
// `actorType` is `human` and whose `actorId` is that same person's id. The
// fold's generic human-authored branch read `payload.kind` straight off the
// event, so every such signal minted a SECOND, PHANTOM roster entry keyed
// `agent:<humanActorId>` — counted in `members`, and therefore in FR-030's
// denominator, which FR-025/FR-030 say agents are excluded from ENTIRELY.
//
// `line-claim-arbitration.integration-spec.ts` case 4 exercises exactly this
// shape (two humans, three agent signals through the owner's real instance id)
// and stayed green, because it asserted `required: 2` without
// `joinedHumanCount`: a denominator of 2 and an inflated one of 3 both round to
// a required majority of 2. That assertion is now pinned to `joinedHumanCount`
// as well; this file asserts the count itself, at every arity where the rounding
// hides nothing.
import type { TimelineEvent } from '@landfall/contracts';

import { HEARTBEAT_LEASE_MS, JoinedHumansService } from './joined-humans.service';

const T0 = Date.parse('2026-08-31T12:00:00.000Z');
const iso = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

const svc = new JoinedHumansService({} as never);

let seq = 0;
const nextSeq = () => (seq += 1);

/** A human joining through their edge bridge — `kind` resolved server-side at
 * join time (`EdgeService.resolveIdentity`), which for a member is `'member'`. */
function joined(humanActorId: string, displayName: string, atMs: number): TimelineEvent {
  return {
    seq: nextSeq(),
    type: 'edge.participant.joined',
    actorType: 'human',
    actorId: humanActorId,
    occurredAt: iso(atMs),
    payload: { humanActorId, agentInstanceId: `inst-${humanActorId}`, displayName, kind: 'member' },
  };
}

/** THE EVENT THAT BROKE IT. `stamp(actor)`'s exact output for an agent signal:
 * `kind: 'agent'`, the OWNER'S `humanActorId`, an `agentInstanceId`, on a row
 * whose `actorType`/`actorId` are the owning human's — because `append()` passes
 * `actor.humanActorId` to `IncidentsService.appendEvent`. */
function agentSignal(ownerHumanActorId: string, displayName: string, atMs: number): TimelineEvent {
  return {
    seq: nextSeq(),
    type: 'proposal.signal',
    actorType: 'human',
    actorId: ownerHumanActorId,
    occurredAt: iso(atMs),
    payload: {
      proposalId: 'p-1',
      position: 'support',
      confidence: 0.9,
      examinedArtifacts: ['cloudfront/dist-1'],
      humanActorId: ownerHumanActorId,
      agentInstanceId: `inst-${ownerHumanActorId}`,
      displayName,
      kind: 'agent',
    },
  };
}

/** A person doing something as themselves — a vote, a chat message. `kind` is
 * whatever the write path resolved for the PERSON. */
function humanEvent(
  humanActorId: string,
  displayName: string,
  atMs: number,
  type = 'proposal.voted',
  kind: 'member' | 'guest' = 'member',
): TimelineEvent {
  return {
    seq: nextSeq(),
    type,
    actorType: 'human',
    actorId: humanActorId,
    occurredAt: iso(atMs),
    payload: { proposalId: 'p-1', position: 'oppose', humanActorId, displayName, kind },
  };
}

describe('foldRoster — agents never reach FR-030’s denominator', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('a human’s agent signals do not change the denominator, however many they post', () => {
    // The room from `line-claim-arbitration.integration-spec.ts` case 4: two
    // joined humans, and the owner’s agent posting evidence.
    const base: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      joined('u-second', 'Ravi', 1_000),
    ];

    const withoutSignals = svc.foldRoster(base, T0 + 2_000);
    expect(withoutSignals.denominator).toHaveLength(2);

    for (const signals of [1, 3, 10]) {
      const timeline = [...base];
      for (let i = 0; i < signals; i += 1) {
        timeline.push(agentSignal('u-owner', 'Dana’s agent', 1_500 + i));
      }
      const roster = svc.foldRoster(timeline, T0 + 2_000);

      // THE ASSERTION. Not `required`, which rounds 2 and 3 to the same number
      // and is exactly how this survived a full integration suite.
      expect(roster.denominator).toHaveLength(2);
      expect(roster.denominator.map((m) => m.voterKey).sort()).toEqual([
        'human:u-owner',
        'human:u-second',
      ]);
      expect(roster.members.map((m) => m.voterKey).sort()).toEqual([
        'human:u-owner',
        'human:u-second',
      ]);
      // No `agent:` key anywhere on a roster of humans.
      expect(roster.members.some((m) => m.voterKey.startsWith('agent:'))).toBe(false);
      expect(roster.members.some((m) => m.kind === 'agent')).toBe(false);
      // And the majority the room actually has to reach is unmoved.
      expect(svc.requiredForMajority(roster.denominator.length)).toBe(2);
    }
  });

  it('at an arity where the rounding CANNOT hide it, the required majority is unmoved', () => {
    // Three joined humans require 2. One phantom entry would make it 4, which
    // requires 3 — a proposal a real majority had already reached would read as
    // still open. This is the arity the integration assertion could not see.
    const timeline: TimelineEvent[] = [
      joined('u-a', 'Dana', 0),
      joined('u-b', 'Ravi', 1_000),
      joined('u-c', 'Sam', 2_000),
      agentSignal('u-a', 'Dana’s agent', 2_500),
      agentSignal('u-b', 'Ravi’s agent', 2_600),
    ];
    const roster = svc.foldRoster(timeline, T0 + 3_000);
    expect(roster.denominator).toHaveLength(3);
    expect(svc.requiredForMajority(roster.denominator.length)).toBe(2);
  });

  it('an agent’s signal is not evidence its OWNER is at the keyboard', () => {
    // The lease is evidence about a PERSON. A human who joined, went quiet, and
    // whose agent kept working is out of the denominator on the same terms as a
    // human whose laptop slept — otherwise an agent holds an absent human in the
    // denominator and makes the majority harder to reach with nobody behind it.
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      joined('u-second', 'Ravi', 0),
      agentSignal('u-owner', 'Dana’s agent', HEARTBEAT_LEASE_MS - 1_000),
    ];
    const late = svc.foldRoster(timeline, T0 + HEARTBEAT_LEASE_MS + 1_000);
    expect(late.denominator.map((m) => m.voterKey)).toEqual([]);
    // Still in the room, though — an expired lease is not a departure.
    expect(late.members.map((m) => m.voterKey).sort()).toEqual([
      'human:u-owner',
      'human:u-second',
    ]);

    // Dana doing something HERSELF does refresh it.
    const withOwnAct = svc.foldRoster(
      [...timeline, humanEvent('u-owner', 'Dana', HEARTBEAT_LEASE_MS - 1_000)],
      T0 + HEARTBEAT_LEASE_MS + 1_000,
    );
    expect(withOwnAct.denominator.map((m) => m.voterKey)).toEqual(['human:u-owner']);
  });

  it('a STANDALONE agent participant never enters the roster through a contribution', () => {
    // `EdgeService.resolveIdentity` gives an unknown, non-member id
    // `kind: 'agent'`, so its own `edge.participant.joined` is skipped by the
    // join branch — but every contribution it makes is appended with
    // `actorType: 'human'` and its own id, which used to walk it straight in
    // through the generic branch.
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      {
        seq: nextSeq(),
        type: 'edge.participant.joined',
        actorType: 'human',
        actorId: 'agent-bot-1',
        occurredAt: iso(500),
        payload: {
          humanActorId: 'agent-bot-1',
          agentInstanceId: 'inst-bot',
          displayName: 'Beacon',
          kind: 'agent',
        },
      },
      {
        seq: nextSeq(),
        type: 'edge.finding',
        actorType: 'human',
        actorId: 'agent-bot-1',
        occurredAt: iso(1_000),
        payload: {
          humanActorId: 'agent-bot-1',
          agentInstanceId: 'inst-bot',
          displayName: 'Beacon',
          kind: 'agent',
          text: 'origin p99 spiked at 12:04',
        },
      },
    ];
    const roster = svc.foldRoster(timeline, T0 + 2_000);
    expect(roster.members.map((m) => m.voterKey)).toEqual(['human:u-owner']);
    expect(roster.denominator.map((m) => m.voterKey)).toEqual(['human:u-owner']);
  });

  it('a guest is a human and still counts', () => {
    // The narrowing is on `kind: 'agent'` alone — a guest investigator is a
    // person in the room and belongs in the denominator (FR-030 counts humans,
    // not members).
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      humanEvent('guest:abc', 'Visiting SRE', 500, 'chat.message', 'guest'),
    ];
    const roster = svc.foldRoster(timeline, T0 + 1_000);
    expect(roster.denominator.map((m) => m.voterKey).sort()).toEqual([
      'human:guest:abc',
      'human:u-owner',
    ]);
  });

  it('lease expiry stays ONE transition per human — no phantom expiry to act on twice', () => {
    // `leaseExpiries` drives T220's claim auto-release. A phantom
    // `agent:<humanActorId>` entry expired alongside its owner, so the single
    // liveness signal reported the same person's departure twice.
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      agentSignal('u-owner', 'Dana’s agent', 100),
    ];
    const before = svc.foldRoster(timeline, T0 + 200);
    const after = svc.foldRoster(timeline, T0 + HEARTBEAT_LEASE_MS + 5_000);
    const expired = before.denominator
      .map((m) => m.voterKey)
      .filter((k) => !after.denominator.some((m) => m.voterKey === k));
    expect(expired).toEqual(['human:u-owner']);
  });
});

/** Main-Context Governance (FR-014): `ContextPullService`'s exact output — a
 * `governance.pulled` row whose row actor is the OWNING HUMAN and whose payload
 * says `kind: 'agent'`, because the context driver only writes human-attributed
 * rows and the agent identity lives in the payload like every `edge.*` event. */
function agentPull(ownerHumanActorId: string, displayName: string, atMs: number, throughSeq = 3): TimelineEvent {
  return {
    seq: nextSeq(),
    type: 'governance.pulled',
    actorType: 'human',
    actorId: ownerHumanActorId,
    occurredAt: iso(atMs),
    payload: {
      humanActorId: ownerHumanActorId,
      agentInstanceId: `inst-${ownerHumanActorId}`,
      displayName,
      edgeAgentLabel: 'Claude Code',
      kind: 'agent',
      channel: 'edge-companion',
      route: 'delta',
      throughSeq,
      at: iso(atMs),
    },
  };
}

describe('foldRoster — a governance.pulled row is never a human-presence signal (T040)', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('the lease is 45 seconds, and the pull rows below sit inside it on purpose', () => {
    expect(HEARTBEAT_LEASE_MS).toBe(45_000);
  });

  it('a pull does not refresh the owning human’s lastActiveMs', () => {
    // The pull is a fact about the AGENT's copy of the main context, not
    // evidence the person is at the keyboard — the same rule as an agent
    // signal, and the same quorum bug if it were otherwise (an agent polling
    // every turn would hold its sleeping owner in the denominator forever).
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      agentPull('u-owner', 'Dana', 10_000),
      agentPull('u-owner', 'Dana', 20_000, 5),
    ];
    const roster = svc.foldRoster(timeline, T0 + 21_000);
    const dana = roster.members.find((m) => m.humanActorId === 'u-owner')!;
    expect(dana.lastActiveMs).toBe(T0); // the join, not the pulls
    // No phantom `agent:` entry minted from the payload kind either.
    expect(roster.members.map((m) => m.voterKey)).toEqual(['human:u-owner']);
  });

  it('a joined human whose only activity is agent pulls drops out of the denominator after the lease', () => {
    const timeline: TimelineEvent[] = [
      joined('u-owner', 'Dana', 0),
      joined('u-second', 'Ravi', 0),
      // Pulls right up to the edge of the lease — and one past it. None count.
      agentPull('u-owner', 'Dana', HEARTBEAT_LEASE_MS - 30_000),
      agentPull('u-owner', 'Dana', HEARTBEAT_LEASE_MS - 1_000, 5),
      agentPull('u-owner', 'Dana', HEARTBEAT_LEASE_MS + 500, 6),
    ];
    const inside = svc.foldRoster(timeline, T0 + HEARTBEAT_LEASE_MS - 500);
    expect(inside.denominator.map((m) => m.voterKey).sort()).toEqual(['human:u-owner', 'human:u-second']);

    const past = svc.foldRoster(timeline, T0 + HEARTBEAT_LEASE_MS + 1_000);
    expect(past.denominator.map((m) => m.voterKey)).toEqual([]);
    // Still in the room — an expired lease is not a departure.
    expect(past.members.map((m) => m.voterKey).sort()).toEqual(['human:u-owner', 'human:u-second']);

    // Dana acting HERSELF does refresh it — the contrast that proves the rule
    // is about the pull, not about the timestamp.
    const withOwnAct = svc.foldRoster(
      [...timeline, humanEvent('u-owner', 'Dana', HEARTBEAT_LEASE_MS + 500)],
      T0 + HEARTBEAT_LEASE_MS + 1_000,
    );
    expect(withOwnAct.denominator.map((m) => m.voterKey)).toEqual(['human:u-owner']);
  });
});
