// postmortem.spec.ts — feature-008 gate. buildPostmortem projects a consolidated,
// attributed, deterministic draft; no fabrication when empty; no cross-participant
// leakage; failed remediations shown as failed.

import {
  actorLine,
  buildPostmortem,
  draftedEvent,
  establishedFindingsSentence,
  HEADLINE_REASONS,
  NO_ROOT_CAUSE_SENTENCE,
  PINNED_GATED_TEXT,
  remediationSentence,
  SUMMARY_FINDING_MAX_CHARS,
  type ScribeEvent,
} from '../src';
import {
  GOVERNANCE_EVENT_TYPES,
  admittedEvent,
  decideProposal,
  flaggedEvent,
  positionEvent,
  projectClaims,
  projectProposals,
  quarantinedEvent,
  restoredEvent,
  stagedEvent,
  tallyHumanVotes,
  verdictFromSnapshot,
  votedEvent,
  withdrawnEvent,
} from '@landfall/vetting';

const INC = 'inc-1';
function ev(type: string, payload: Record<string, unknown>, seq: number): ScribeEvent {
  return {
    seq,
    type,
    occurredAt: new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString(),
    payload,
  };
}

function populated(): ScribeEvent[] {
  return [
    ev('agent.finding', { text: 'origin 502s spiking' }, 1),
    ev(
      'agent.hypothesis.raised',
      { statement: 'origin regression from the rollback', confidence: 0.8 },
      2,
    ),
    ev('agent.hypothesis.raised', { statement: 'CDN misconfig', confidence: 0.3 }, 3),
    ev('agent.widget.requested', { widgetId: 'w-5xx', title: '5xx rate', widgetType: 'chart' }, 4),
    ev('agent.widget.executed', { widgetId: 'w-5xx', type: 'chart', status: 'rendered' }, 5),
    ev(
      'edge.finding',
      {
        humanActorId: 'user-a',
        agentInstanceId: 'a1',
        edgeAgentLabel: 'Claude Code',
        text: 'origin pool unhealthy',
      },
      6,
    ),
    ev(
      'edge.query',
      {
        humanActorId: 'user-b',
        agentInstanceId: 'b1',
        source: 'cloudwatch',
        operation: 'getMetricData',
        resource: 'origin/p99',
      },
      7,
    ),
    ev(
      'remediation.proposed',
      { remediationId: 'rem-1', description: 'roll back origin deploy' },
      8,
    ),
    ev('remediation.approved', { remediationId: 'rem-1', approvedBy: 'user-a' }, 9),
    ev('remediation.executed', { remediationId: 'rem-1', executor: 'user-a', simulated: true }, 10),
    ev('remediation.proposed', { remediationId: 'rem-2', description: 'restart edge cache' }, 11),
    ev(
      'remediation.failed',
      { remediationId: 'rem-2', executor: 'user-b', reason: 'adapter timeout' },
      12,
    ),
  ];
}

/**
 * Feature 20260904-095747 (D4): a hypothesis headlines only when a claim whose
 * provenance cites it is in the main context. This is the exact pair of events
 * the diagnosis agent produces (`stageClaimForHypothesis` + a corroboration or
 * override) — a `claim.staged` with `{ sourceType: 'hypothesis', sourceSeq }`
 * provenance, then a `claim.admitted`. Seqs are the caller's.
 */
const BOT = {
  humanActorId: '',
  agentInstanceId: 'diagnosis-agent',
  displayName: 'Diagnosis Agent',
  kind: 'agent' as const,
};
const DANA = {
  humanActorId: 'u-dana',
  agentInstanceId: '',
  displayName: 'Dana Ops',
  kind: 'member' as const,
};
function proposeHypothesis(
  hypothesisSeq: number,
  claimSeq: number,
  quote = 'hypothesis',
): ScribeEvent {
  const b = stagedEvent(
    {
      claimClass: 'causal',
      statement: `Hypothesis (seq ${hypothesisSeq}): ${quote}`,
      provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote }],
      actor: BOT,
    },
    new Date(Date.parse('2026-07-23T10:00:00Z') + claimSeq * 1000).toISOString(),
  );
  return { seq: claimSeq, type: b.type, payload: b.payload };
}
function admitHypothesis(hypothesisSeq: number, claimSeq: number, admitSeq: number): ScribeEvent[] {
  const a = admittedEvent(
    { claimSeq, trigger: 'bar-met', actor: DANA },
    new Date(Date.parse('2026-07-23T10:00:00Z') + admitSeq * 1000).toISOString(),
  );
  return [
    proposeHypothesis(hypothesisSeq, claimSeq),
    { seq: admitSeq, type: a.type, payload: a.payload },
  ];
}

/** `populated()` with the 0.8 hypothesis (seq 2) admitted to the main context. */
function populatedAdmitted(): ScribeEvent[] {
  return [...populated(), ...admitHypothesis(2, 20, 21)];
}

describe('scribe postmortem draft (feature 008)', () => {
  it('US1: ranks root cause, lists widgets + remediation ledger', () => {
    const d = buildPostmortem(INC, populatedAdmitted());
    expect(d.rootCause?.statement).toBe('origin regression from the rollback');
    expect(d.consideredHypotheses.map((h) => h.statement)).toContain('CDN misconfig');
    expect(d.widgets.find((w) => w.widgetId === 'w-5xx')?.status).toBe('rendered');
    const r1 = d.remediations.find((r) => r.remediationId === 'rem-1');
    expect(r1).toMatchObject({
      status: 'executed',
      approvedBy: 'user-a',
      executor: 'user-a',
      simulated: true,
    });
  });

  it('SC-003: a failed remediation is shown as failed, never succeeded', () => {
    const d = buildPostmortem(INC, populated());
    const r2 = d.remediations.find((r) => r.remediationId === 'rem-2');
    expect(r2?.status).toBe('failed');
    expect(d.remediations.some((r) => r.remediationId === 'rem-2' && r.status === 'executed')).toBe(
      false,
    );
  });

  it('US2 / SC-002: per-participant sections, no cross-leakage', () => {
    const d = buildPostmortem(INC, populated());
    const a = d.participants.find((p) => p.humanActorId === 'user-a');
    const b = d.participants.find((p) => p.humanActorId === 'user-b');
    expect(a?.items.join(' ')).toContain('origin pool unhealthy');
    expect(a?.items.join(' ')).not.toContain('origin/p99'); // that was B's query
    expect(b?.items.join(' ')).toContain('origin/p99');
    expect(a?.contributions).toBe(1);
  });

  it('022: an edge agent hypothesis can win the headline root cause over the central agent', () => {
    const events: ScribeEvent[] = [
      ev('agent.hypothesis.raised', { statement: 'transient origin issue', confidence: 0.85 }, 1),
      ev(
        'edge.hypothesis',
        {
          humanActorId: 'user-a',
          agentInstanceId: 'a1',
          edgeAgentLabel: 'Claude Code (Alice)',
          statement: 'DB_POOL_MAX=0 shipped in v2.3.1 exhausted the checkout pool',
          confidence: 0.9,
        },
        2,
      ),
      ev(
        'edge.hypothesis',
        {
          humanActorId: 'user-b',
          agentInstanceId: 'b1',
          edgeAgentLabel: 'Claude Code (Bob)',
          statement: 'the v2.3.1 deploy crash-looped checkout',
          confidence: 0.8,
        },
        3,
      ),
      // D4: all three were proposed to and accepted by the room, so ranking
      // alone decides the headline, as it always did.
      ...admitHypothesis(1, 10, 11),
      ...admitHypothesis(2, 12, 13),
      ...admitHypothesis(3, 14, 15),
    ];
    const d = buildPostmortem(INC, events);
    // highest confidence (0.9, an EDGE hypothesis) becomes the root cause headline
    expect(d.rootCause?.statement).toBe(
      'DB_POOL_MAX=0 shipped in v2.3.1 exhausted the checkout pool',
    );
    expect(d.rootCause?.confidence).toBe(0.9);
    // the other two are considered, not dropped
    expect(d.consideredHypotheses.map((h) => h.statement)).toEqual(
      expect.arrayContaining(['transient origin issue', 'the v2.3.1 deploy crash-looped checkout']),
    );
    expect(d.summary).toContain('DB_POOL_MAX=0');
  });

  it('022: the central diagnosis agent is a participant section like everyone else', () => {
    const d = buildPostmortem(INC, populated());
    const agent = d.participants.find((p) => p.humanActorId === 'diagnosis-agent');
    expect(agent?.edgeAgentLabel).toBe('Diagnosis Agent');
    expect(agent?.contributions).toBeGreaterThan(0);
    expect(agent?.items.join(' ')).toContain('hypothesis: origin regression from the rollback');
  });

  it('SC-004: empty timeline → valid draft, no fabrication', () => {
    const d = buildPostmortem(INC, []);
    expect(d.summary).toBe('No incident activity recorded yet.');
    expect(d.rootCause).toBeUndefined();
    expect(d.widgets).toHaveLength(0);
    expect(d.participants).toHaveLength(0);
    expect(d.remediations).toHaveLength(0);
  });

  it('INV-1: deterministic — same events produce the same draft', () => {
    expect(buildPostmortem(INC, populated())).toEqual(buildPostmortem(INC, populated()));
  });

  it('saved-draft snapshot event carries author + summary', () => {
    const e = draftedEvent('user-a', '2026-07-23T11:00:00Z', 'summary text');
    expect(e.type).toBe('scribe.postmortem.drafted');
    expect(e.payload).toMatchObject({ author: 'user-a', summary: 'summary text' });
  });

  it('020d: folds voice.segment events into a voice summary section (verbatim text)', () => {
    const events: ScribeEvent[] = [
      {
        seq: 1,
        type: 'voice.segment',
        payload: {
          speaker: 'alice',
          startMs: 0,
          endMs: 4000,
          text: 'The deploy caused it.',
          lang: 'en',
        },
      },
      {
        seq: 2,
        type: 'voice.segment',
        payload: {
          speaker: 'bob',
          startMs: 65_000,
          endMs: 68_000,
          text: 'רואה קפיצה בלייטנסי.',
          lang: 'he',
        },
      },
      {
        seq: 3,
        type: 'voice.segment',
        payload: {
          speaker: 'alice',
          startMs: 70_000,
          endMs: 72_000,
          text: 'Rolling back.',
          lang: 'en',
        },
      },
    ];
    const d = buildPostmortem(INC, events);
    expect(d.voice).toBeDefined();
    expect(d.voice!.segmentCount).toBe(3);
    expect(d.voice!.totalTalkMs).toBe(9000);
    expect(d.voice!.languages).toEqual(['en', 'he']);
    expect(d.voice!.speakers.find((x) => x.speaker === 'alice')).toMatchObject({
      utterances: 2,
      talkMs: 6000,
    });
    expect(d.voice!.digest[1]).toBe('[1:05] bob: רואה קפיצה בלייטנסי.');
  });

  it('020d: no voice section when there are no voice.segment events', () => {
    expect(buildPostmortem(INC, populated()).voice).toBeUndefined();
  });

  it('028: folds the on-call roster + paging/channel ledger — who was paged and who engaged', () => {
    const events: ScribeEvent[] = [
      ev(
        'oncall.resolved',
        {
          outcome: 'resolved',
          responders: [
            {
              responderId: 'PUSER1',
              displayName: 'Dana Ops',
              email: 'dana@acme.example',
              role: 'primary',
            },
            {
              responderId: 'PUSER2',
              displayName: 'Ravi On',
              email: 'ravi@acme.example',
              role: 'secondary',
            },
          ],
        },
        1,
      ),
      ev('comms.message.drafted', { messageId: 'm1', kind: 'page', responderId: 'PUSER1' }, 2),
      ev('comms.message.drafted', { messageId: 'm2', kind: 'page', responderId: 'PUSER2' }, 3),
      ev('oncall.channel.bound', { channelRef: 'C0INC' }, 4),
      ev(
        'oncall.channel.mirrored',
        { channelRef: 'C0INC', statusHash: 'h1', egressMode: 'simulated' },
        5,
      ),
      // Dana engages via her edge agent (matched by email == humanActorId).
      ev(
        'edge.finding',
        {
          humanActorId: 'dana@acme.example',
          agentInstanceId: 'a1',
          displayName: 'Dana Ops',
          text: 'origin 5xx',
        },
        6,
      ),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.onCall).toBeDefined();
    expect(d.onCall!.outcome).toBe('resolved');
    expect(d.onCall!.pagedCount).toBe(2);
    expect(d.onCall!.channelMirrored).toBe(1);
    expect(d.onCall!.channelRef).toBe('C0INC');
    const dana = d.onCall!.responders.find((r) => r.responderId === 'PUSER1')!;
    expect(dana).toMatchObject({ paged: true, engaged: true });
    const ravi = d.onCall!.responders.find((r) => r.responderId === 'PUSER2')!;
    expect(ravi).toMatchObject({ paged: true, engaged: false });
  });

  it('028: no on-call section when the timeline has no oncall.resolved', () => {
    expect(buildPostmortem(INC, populated()).onCall).toBeUndefined();
  });

  it('029: folds a wrong-context section when the timeline carried vetting events', () => {
    const ravi = {
      humanActorId: 'u-ravi',
      agentInstanceId: '',
      displayName: 'Ravi IC',
      kind: 'member' as const,
    };
    const guest = {
      humanActorId: 'guest:g1',
      agentInstanceId: '',
      displayName: 'Guest Sam',
      kind: 'guest' as const,
    };
    const src: ScribeEvent = {
      seq: 1,
      type: 'chat.message',
      actorType: 'human',
      actorId: 'u-dana',
      occurredAt: '2026-07-26T10:00:00Z',
      payload: {
        text: 'stale log',
        humanActorId: 'u-dana',
        displayName: 'Dana Ops',
        kind: 'member',
      },
    };
    const wrap = (
      b: { type: string; payload: Record<string, unknown> },
      seq: number,
    ): ScribeEvent => ({ seq, type: b.type, payload: b.payload });
    const events: ScribeEvent[] = [
      src,
      wrap(
        flaggedEvent(
          {
            targetSeq: 1,
            targetKind: 'chat.message',
            reason: 'log from a different incident',
            actor: ravi,
          },
          't1',
        ),
        2,
      ),
      wrap(votedEvent({ targetSeq: 1, stance: 'concur', actor: ravi }, 't2'), 3),
      wrap(votedEvent({ targetSeq: 1, stance: 'concur', actor: guest }, 't3'), 4),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.wrongContext).toBeDefined();
    expect(d.wrongContext!.entries).toHaveLength(1);
    expect(d.wrongContext!.entries[0]).toMatchObject({
      postedBy: 'Dana Ops',
      outcome: 'quarantined',
      rejectionReason: 'log from a different incident',
    });
  });

  it('029: a restored item is reflected as restored + contested in the section', () => {
    const dana = {
      humanActorId: 'u-dana',
      agentInstanceId: '',
      displayName: 'Dana Ops',
      kind: 'member' as const,
    };
    const ravi = {
      humanActorId: 'u-ravi',
      agentInstanceId: '',
      displayName: 'Ravi IC',
      kind: 'member' as const,
    };
    const guest = {
      humanActorId: 'guest:g1',
      agentInstanceId: '',
      displayName: 'Guest Sam',
      kind: 'guest' as const,
    };
    const src: ScribeEvent = {
      seq: 1,
      type: 'chat.message',
      actorType: 'human',
      actorId: 'u-dana',
      payload: { text: 'ctx', humanActorId: 'u-dana', displayName: 'Dana Ops', kind: 'member' },
    };
    const wrap = (
      b: { type: string; payload: Record<string, unknown> },
      seq: number,
    ): ScribeEvent => ({ seq, type: b.type, payload: b.payload });
    const events: ScribeEvent[] = [
      src,
      wrap(
        flaggedEvent(
          { targetSeq: 1, targetKind: 'chat.message', reason: 'wrong', actor: ravi },
          't1',
        ),
        2,
      ),
      wrap(votedEvent({ targetSeq: 1, stance: 'concur', actor: ravi }, 't2'), 3),
      wrap(votedEvent({ targetSeq: 1, stance: 'concur', actor: guest }, 't3'), 4),
      wrap(restoredEvent({ targetSeq: 1, actor: dana }, 't4'), 5),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.wrongContext!.entries[0]).toMatchObject({ outcome: 'restored', contested: true });
  });

  it('029: no wrong-context section when there were no vetting events', () => {
    expect(buildPostmortem(INC, populated()).wrongContext).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Feature 113 — artifact.shared events folded into the postmortem draft.
// Reuses @landfall/artifacts' own projectArtifacts for the listing; only
// participant-contribution attribution is folded inline in the switch, the
// same shape as the edge.* case immediately above it in postmortem.ts.
// ---------------------------------------------------------------------------
describe('113: artifacts folded into the postmortem draft', () => {
  function artifactShared(payload: Record<string, unknown>, seq: number): ScribeEvent {
    return ev(
      'artifact.shared',
      {
        artifactId: `art-${seq}`,
        incidentId: INC,
        filename: 'report.txt',
        contentType: 'text/plain',
        size: 100,
        sha256: `sha-${seq}`,
        safeRenderMode: 'text',
        kind: 'member',
        at: '2026-07-23T10:00:00Z',
        ...payload,
      },
      seq,
    );
  }

  it('T005/SC-001: a single member-uploaded artifact appears in draft.artifacts', () => {
    const events = [
      artifactShared(
        { humanActorId: 'user-a', displayName: 'Dana Ops', filename: 'summary.md' },
        1,
      ),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.artifacts).toHaveLength(1);
    expect(d.artifacts[0]).toMatchObject({
      filename: 'summary.md',
      sharer: { displayName: 'Dana Ops', kind: 'member' },
    });
  });

  it("T006/SC-002: an edge agent's artifact share lands in the SAME ParticipantSection as their other contributions", () => {
    const events = [
      ev(
        'edge.finding',
        {
          humanActorId: 'user-a',
          agentInstanceId: 'a1',
          edgeAgentLabel: 'Claude Code',
          text: 'origin pool unhealthy',
        },
        1,
      ),
      artifactShared(
        {
          humanActorId: 'user-a',
          agentInstanceId: 'a1',
          edgeAgentLabel: 'Claude Code',
          displayName: 'Alice',
          kind: 'member',
          filename: 'trace.log',
        },
        2,
      ),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.participants).toHaveLength(1); // one entry, not two
    const p = d.participants[0];
    expect(p.contributions).toBe(2);
    expect(p.items.join(' ')).toContain('shared artifact: trace.log');
    expect(p.items.join(' ')).toContain('origin pool unhealthy');
  });

  it('T007/SC-003: identical bytes shared twice collapse to one artifact', () => {
    const events = [
      artifactShared({ humanActorId: 'user-a', sha256: 'same-hash' }, 1),
      artifactShared({ humanActorId: 'user-a', sha256: 'same-hash' }, 2),
    ];
    expect(buildPostmortem(INC, events).artifacts).toHaveLength(1);
  });

  it('T008/SC-004: an incident with no shared artifacts is unaffected — artifacts is an empty array', () => {
    expect(buildPostmortem(INC, populated()).artifacts).toEqual([]);
    // and every pre-existing assertion this fixture already has elsewhere in
    // this file continues to pass unmodified — the regression bar.
  });

  it('T009/SC-005: a participant whose only event is an artifact share still gets a non-zero contribution', () => {
    const events = [artifactShared({ humanActorId: 'user-c', displayName: 'Casey' }, 1)];
    const d = buildPostmortem(INC, events);
    const p = d.participants.find((x) => x.humanActorId === 'user-c');
    expect(p?.contributions).toBe(1);
    expect(p?.items.join(' ')).toContain('shared artifact: report.txt');
  });

  it('T010 (edge case): a malformed share with no humanActorId does not throw, still appears in artifacts, contributes to no participant', () => {
    const events = [artifactShared({}, 1)]; // no humanActorId in payload
    expect(() => buildPostmortem(INC, events)).not.toThrow();
    const d = buildPostmortem(INC, events);
    expect(d.artifacts).toHaveLength(1); // projectArtifacts's own honest fallback
    expect(d.participants).toHaveLength(0);
  });

  it('T011 (edge case): a guest uploader is attributed as a guest, not defaulted to member', () => {
    const events = [
      artifactShared({ humanActorId: 'guest:g1', displayName: 'Guest Sam', kind: 'guest' }, 1),
    ];
    const d = buildPostmortem(INC, events);
    const p = d.participants.find((x) => x.humanActorId === 'guest:g1');
    expect(p?.kind).toBe('guest');
  });
});

// ---------------------------------------------------------------------------
// Feature 034 (T035) — the "considered, not admitted" appendix, mirroring the
// optional-section pattern 029's `wrongContext?` established. `buildPostmortem`
// keeps its signature; the section is folded from the same event stream.
// ---------------------------------------------------------------------------
describe('034: considered-not-admitted appendix', () => {
  const dana = {
    humanActorId: 'u-dana',
    agentInstanceId: '',
    displayName: 'Dana Ops',
    kind: 'member' as const,
  };
  const ravi = {
    humanActorId: 'u-ravi',
    agentInstanceId: '',
    displayName: 'Ravi IC',
    kind: 'member' as const,
  };
  const bot = {
    humanActorId: '',
    agentInstanceId: 'diagnosis-agent',
    displayName: 'Diagnosis Agent',
    kind: 'agent' as const,
  };
  const wrap = (
    b: { type: string; payload: Record<string, unknown> },
    seq: number,
  ): ScribeEvent => ({ seq, type: b.type, payload: b.payload });

  /** One admitted claim, one staged (agent-only), one author-withdrawn. */
  function withClaims(): ScribeEvent[] {
    return [
      wrap(
        stagedEvent(
          {
            claimClass: 'correlation',
            statement: 'the 5xx spike tracks the rollback',
            actor: dana,
          },
          't1',
        ),
        1,
      ),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, 't2'), 2),
      wrap(
        stagedEvent(
          { claimClass: 'causal', statement: 'the cache eviction caused it', actor: bot },
          't3',
        ),
        3,
      ),
      wrap(
        stagedEvent(
          { claimClass: 'directive', statement: 'SENSITIVE retracted directive', actor: dana },
          't4',
        ),
        4,
      ),
      wrap(withdrawnEvent({ claimSeq: 4, actor: dana }, 't5'), 5),
    ];
  }

  it('is present when the timeline carried claim events', () => {
    const d = buildPostmortem(INC, withClaims());
    expect(d.consideredNotAdmitted).toBeDefined();
    expect(d.consideredNotAdmitted!.entries).toHaveLength(1);
    expect(d.consideredNotAdmitted!.entries[0]).toMatchObject({
      claimSeq: 3,
      authoredBy: 'Diagnosis Agent',
      class: 'causal',
    });
    expect(d.consideredNotAdmitted!.entries[0].finalShortfall?.text.length).toBeGreaterThan(0);
  });

  it('reports withdrawn claims as a COUNT only, never by content (FR-034)', () => {
    const d = buildPostmortem(INC, withClaims());
    expect(d.consideredNotAdmitted!.withdrawnCount).toBe(1);
    expect(JSON.stringify(d)).not.toContain('SENSITIVE');
  });

  it('never lists an ADMITTED claim, and never folds an unadmitted one into the findings', () => {
    const d = buildPostmortem(INC, withClaims());
    expect(d.consideredNotAdmitted!.entries.some((e) => e.claimSeq === 1)).toBe(false);
    // the unadmitted claim's text must not appear in the hypothesis/root-cause surfaces
    const findings = JSON.stringify({
      rootCause: d.rootCause,
      considered: d.consideredHypotheses,
      timeline: d.timeline,
    });
    expect(findings).not.toContain('the cache eviction caused it');
  });

  it('carries the explicit empty note when nothing was left unadmitted (FR-035)', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'admitted', actor: dana }, 't1'), 1),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, 't2'), 2),
    ];
    expect(buildPostmortem(INC, events).consideredNotAdmitted).toEqual({
      entries: [],
      withdrawnCount: 0,
      note: 'No claims were left unadmitted.',
    });
  });

  it('is ABSENT when the timeline carried no claim events (mirrors wrongContext?)', () => {
    expect(buildPostmortem(INC, populated()).consideredNotAdmitted).toBeUndefined();
  });

  it('buildPostmortem keeps its signature and stays deterministic', () => {
    expect(buildPostmortem(INC, withClaims())).toEqual(buildPostmortem(INC, withClaims()));
  });
});

describe('#1301 — unsupported hypotheses never headline as an unqualified root cause', () => {
  // D4 (feature 20260904-095747): every hypothesis here is admitted, so the
  // #1301 ranking rule is exercised on its own, as before.
  it('carries unsupported/evidenceDenied through the fold', () => {
    const d = buildPostmortem(INC, [
      ev(
        'agent.hypothesis.raised',
        {
          statement: 'Coralogix integration issue',
          confidence: 0.8,
          unsupported: true,
          evidenceDenied: ['coralogix/query'],
        },
        1,
      ),
      ...admitHypothesis(1, 10, 11),
    ]);
    expect(d.rootCause).toMatchObject({ unsupported: true, evidenceDenied: ['coralogix/query'] });
  });

  it('a supported hypothesis outranks an unsupported one regardless of confidence', () => {
    const d = buildPostmortem(INC, [
      ev(
        'agent.hypothesis.raised',
        {
          statement: 'unsupported guess',
          confidence: 0.9,
          unsupported: true,
          evidenceDenied: ['coralogix/query'],
        },
        1,
      ),
      ev('agent.hypothesis.raised', { statement: 'evidenced explanation', confidence: 0.4 }, 2),
      ...admitHypothesis(1, 10, 11),
      ...admitHypothesis(2, 12, 13),
    ]);
    expect(d.rootCause?.statement).toBe('evidenced explanation');
    expect(d.consideredHypotheses.map((h) => h.statement)).toContain('unsupported guess');
    // admitted but outranked: considered, with NO "never entered" reason
    expect(
      d.consideredHypotheses.find((h) => h.statement === 'unsupported guess')?.reason,
    ).toBeUndefined();
  });

  it('the executive summary qualifies an unsupported headline and names the denied resources', () => {
    const d = buildPostmortem(INC, [
      ev(
        'agent.hypothesis.raised',
        {
          statement: 'Coralogix integration issue',
          confidence: 0.8,
          unsupported: true,
          evidenceDenied: ['coralogix/query'],
        },
        1,
      ),
      ...admitHypothesis(1, 10, 11),
    ]);
    expect(d.summary).toContain('Root cause not established');
    expect(d.summary).toContain('unsupported');
    expect(d.summary).toContain('coralogix/query');
    expect(d.summary).not.toContain('Likely root cause');
    expect(d.summary).not.toContain('80% confidence');
  });

  it('a supported hypothesis keeps the original unqualified summary', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'origin regression', confidence: 0.8 }, 1),
      ...admitHypothesis(1, 10, 11),
    ]);
    expect(d.summary).toContain('Likely root cause: origin regression (80% confidence).');
  });
});

describe('20260904-095747 D4: the headline requires admission (FR-013/FR-014/FR-015/FR-016)', () => {
  const closed = (seq: number): ScribeEvent => ev('status.changed', { status: 'resolved' }, seq);
  const withdraw = (claimSeq: number, seq: number): ScribeEvent => {
    const b = withdrawnEvent({ claimSeq, actor: BOT }, 't');
    return { seq, type: b.type, payload: b.payload };
  };

  it('AS1: an admitted hypothesis headlines over a higher-confidence unadmitted one, which is considered with its shortfall', () => {
    const events: ScribeEvent[] = [
      ev('agent.hypothesis.raised', { statement: 'the room accepted this', confidence: 0.5 }, 1),
      ev(
        'agent.hypothesis.raised',
        { statement: 'the agent was surer of this', confidence: 0.9 },
        2,
      ),
      ...admitHypothesis(1, 10, 11),
      proposeHypothesis(2, 12), // staged, never corroborated
    ];
    const d = buildPostmortem(INC, events);
    expect(d.rootCauseEstablished).toBe(true);
    expect(d.rootCause?.statement).toBe('the room accepted this');
    expect(d.summary).toContain('Likely root cause: the room accepted this');
    const surer = d.consideredHypotheses.find((h) => h.statement === 'the agent was surer of this');
    expect(surer?.seq).toBe(2);
    // the staged claim's own shortfall, verbatim
    const claim = projectClaims(events, { gateEnabled: true }).claims.find((c) => c.seq === 12)!;
    expect(claim.state).toBe('staged');
    expect(surer?.reason).toBe(claim.outcome?.shortfall?.text);
    expect(surer?.reason?.length).toBeGreaterThan(0);
    // and the appendix agrees: that same claim is the one left unadmitted
    expect(d.consideredNotAdmitted?.entries.map((e) => e.claimSeq)).toEqual([12]);
  });

  it('a hypothesis nobody ever proposed says so', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'raised in passing', confidence: 0.7 }, 1),
      ev(
        'edge.hypothesis',
        {
          humanActorId: 'user-a',
          agentInstanceId: 'a1',
          statement: 'an edge guess',
          confidence: 0.6,
        },
        2,
      ),
    ]);
    expect(d.rootCauseEstablished).toBe(false);
    expect(d.consideredHypotheses).toHaveLength(2);
    for (const h of d.consideredHypotheses) expect(h.reason).toBe(HEADLINE_REASONS.neverProposed);
  });

  it('a hypothesis whose claim was quarantined carries the rejection reason, and never headlines', () => {
    const events: ScribeEvent[] = [
      ev('agent.hypothesis.raised', { statement: 'admitted then removed', confidence: 0.8 }, 1),
      ...admitHypothesis(1, 10, 11),
      {
        seq: 12,
        type: flaggedEvent(
          { targetSeq: 10, targetKind: 'finding', reason: 'wrong region', actor: DANA },
          't',
        ).type,
        payload: flaggedEvent(
          { targetSeq: 10, targetKind: 'finding', reason: 'wrong region', actor: DANA },
          't',
        ).payload,
      },
      {
        seq: 13,
        type: quarantinedEvent(
          { targetSeq: 10, trigger: 'tally', rejectionReason: 'wrong region', actor: DANA },
          't',
        ).type,
        payload: quarantinedEvent(
          { targetSeq: 10, trigger: 'tally', rejectionReason: 'wrong region', actor: DANA },
          't',
        ).payload,
      },
    ];
    const d = buildPostmortem(INC, events);
    expect(d.rootCauseEstablished).toBe(false);
    expect(d.consideredHypotheses[0]).toMatchObject({
      statement: 'admitted then removed',
      reason: `${HEADLINE_REASONS.removed}: wrong region`,
    });
  });

  it('a hypothesis whose claim was withdrawn says so, without reproducing the withdrawn claim', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'later retracted', confidence: 0.8 }, 1),
      proposeHypothesis(1, 10),
      withdraw(10, 11),
    ]);
    expect(d.rootCauseEstablished).toBe(false);
    expect(d.consideredHypotheses[0].reason).toBe(HEADLINE_REASONS.withdrawn);
    expect(d.consideredNotAdmitted?.withdrawnCount).toBe(1);
  });

  it('AS2 (closed): nothing admitted → no rootCause key, and the summary says no root cause was established', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'never accepted', confidence: 0.9 }, 1),
      proposeHypothesis(1, 10),
      closed(11),
    ]);
    expect(d.rootCauseEstablished).toBe(false);
    expect('rootCause' in d).toBe(false);
    expect(d.summary.startsWith(NO_ROOT_CAUSE_SENTENCE.closed)).toBe(true);
    // 2026-09-13: the leading hypothesis is NAMED, with why it never entered,
    // so the record does not contradict the room's own view of a concluded
    // hypothesis. It is still never called a root cause.
    expect(d.summary).toContain(
      'The leading hypothesis, "never accepted" (90% confidence), is not in the shared context: To admit this causal claim',
    );
    expect(d.summary).not.toContain('Likely root cause');
    expect(d.summary).not.toContain('..');
  });

  it('with no hypothesis at all, the no-root-cause sentence stands alone', () => {
    const d = buildPostmortem(INC, [ev('agent.finding', { text: 'a finding' }, 1), closed(2)]);
    expect(d.summary.startsWith(`${NO_ROOT_CAUSE_SENTENCE.closed} `)).toBe(true);
    expect(d.summary).not.toContain('leading hypothesis');
  });

  it('AS2 (open draft): the same case in the present tense', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'never accepted', confidence: 0.9 }, 1),
      proposeHypothesis(1, 10),
    ]);
    expect(d.summary.startsWith(NO_ROOT_CAUSE_SENTENCE.open)).toBe(true);
    // a reopen after a close is an open draft again
    const reopened = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'never accepted', confidence: 0.9 }, 1),
      proposeHypothesis(1, 10),
      closed(11),
      ev('status.changed', { status: 'investigating' }, 12),
    ]);
    expect(reopened.summary.startsWith(NO_ROOT_CAUSE_SENTENCE.open)).toBe(true);
  });

  it('the empty-timeline summary is unchanged', () => {
    expect(buildPostmortem(INC, []).summary).toBe('No incident activity recorded yet.');
    expect(buildPostmortem(INC, []).rootCauseEstablished).toBe(false);
  });

  it('AS3 (report-only org): the headline, the appendix and the main-context section all read the same gate', () => {
    const events: ScribeEvent[] = [
      ev('agent.hypothesis.raised', { statement: 'staged only, under shadow', confidence: 0.6 }, 1),
      proposeHypothesis(1, 10), // staged, never corroborated
    ];
    const shadow = buildPostmortem(INC, events, undefined, {
      governance: { gate: { mode: 'shadow' } },
      admission: { gateEnabled: false },
    });
    // in report-only the gate excludes nothing, so the live Context tab shows
    // the item in context, and the record's three surfaces agree with it
    expect(shadow.rootCauseEstablished).toBe(true);
    expect(shadow.rootCause?.statement).toBe('staged only, under shadow');
    expect(shadow.consideredNotAdmitted?.entries).toEqual([]);
    expect(shadow.mainContext?.entries[0]).toMatchObject({ finalState: 'in-context' });
    expect(shadow.mainContext?.entries[0].entry?.reason).toBe('gate-shadow');

    // and under the enforcing default the same events say the opposite, on
    // all three surfaces at once
    const on = buildPostmortem(INC, events);
    expect(on.rootCauseEstablished).toBe(false);
    expect(on.consideredNotAdmitted?.entries.map((e) => e.claimSeq)).toEqual([10]);
    expect(on.consideredHypotheses[0].reason).toBe(
      on.consideredNotAdmitted?.entries[0].finalShortfall?.text,
    );
    expect(on.mainContext?.entries[0]).toMatchObject({ finalState: 'waiting' });
  });

  it('threads the policy through the main-context section (FR-016) and stays deterministic with admission options', () => {
    const events: ScribeEvent[] = [
      ev('agent.hypothesis.raised', { statement: 'h', confidence: 0.6 }, 1),
      ...admitHypothesis(1, 10, 11),
    ];
    const policy = projectClaims(events).policy;
    const opts = {
      governance: {
        gate: { mode: 'on' as const, policy, gateEnabledAt: '2026-07-01T00:00:00.000Z' },
        now: '2026-07-24T00:00:00.000Z',
      },
      admission: {
        gateEnabled: true,
        policy,
        gateEnabledAt: '2026-07-01T00:00:00.000Z',
        now: '2026-07-24T00:00:00.000Z',
      },
    };
    expect(buildPostmortem(INC, events, 'Acme 9', opts)).toEqual(
      buildPostmortem(INC, events, 'Acme 9', opts),
    );
    expect(buildPostmortem(INC, events, 'Acme 9', opts).rootCause?.statement).toBe('h');
  });
});

/**
 * 2026-09-28 room-trust fixes: a room that admitted findings but no hypothesis
 * used to produce a record reading "no root cause" and nothing else, with the
 * admitted finding only visible far down in Main context. The record now names
 * the admitted non-hypothesis claims as `establishedFindings`, and the summary
 * leads with them.
 */
describe('established findings: admitted non-hypothesis claims', () => {
  const iso = (seq: number) => new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString();
  const closed = (seq: number): ScribeEvent => ev('status.changed', { status: 'resolved' }, seq);
  const ADMIN = { humanActorId: 'u-admin', agentInstanceId: '', displayName: 'Ari Admin', kind: 'member' as const };
  const LEE = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee Oncall', kind: 'member' as const };
  const stage = (
    seq: number,
    statement: string,
    claimClass: 'observation' | 'correlation' | 'causal' | 'directive' = 'observation',
    actor: typeof BOT | typeof DANA = BOT,
  ): ScribeEvent => {
    const b = stagedEvent({ claimClass, statement, provenance: [], actor }, iso(seq));
    return { seq, type: b.type, payload: b.payload };
  };
  const corroborate = (claimSeq: number, seq: number, actor: typeof DANA | typeof BOT): ScribeEvent => {
    const b = positionEvent({ claimSeq, position: 'corroborate', actor }, iso(seq));
    return { seq, type: b.type, payload: b.payload };
  };
  const admit = (
    claimSeq: number,
    seq: number,
    trigger: 'bar-met' | 'human-override' = 'bar-met',
    actor: typeof DANA = DANA,
  ): ScribeEvent => {
    const b = admittedEvent(
      { claimSeq, trigger, actor, ...(trigger === 'human-override' ? { reason: 'confirmed on the dashboard' } : {}) },
      iso(seq),
    );
    return { seq, type: b.type, payload: b.payload };
  };

  it('findings only (closed): names the finding, and the summary leads with it', () => {
    const d = buildPostmortem(INC, [
      stage(10, 'origin p99 latency tripled at 09:58'),
      corroborate(10, 11, DANA),
      admit(10, 12),
      closed(13),
    ]);
    expect(d.rootCauseEstablished).toBe(false);
    expect('rootCause' in d).toBe(false);
    expect(d.establishedFindings).toEqual([
      {
        seq: 10,
        statement: 'origin p99 latency tripled at 09:58',
        claimClass: 'observation',
        // 2026-09-28 readable record: the diagnosis agent is named as the room
        // knows it, not by the display name its claims were staged under.
        by: 'Beacon',
        admittedBy: ['Dana Ops'],
        at: iso(12),
      },
    ]);
    expect(d.summary.startsWith(NO_ROOT_CAUSE_SENTENCE.closed)).toBe(true);
    expect(d.summary).toContain(
      `${NO_ROOT_CAUSE_SENTENCE.closed} One finding was established: "origin p99 latency tripled at 09:58".`,
    );
    expect(d.summary).not.toBe('No incident activity recorded yet.');
    expect(d.summary).not.toContain('leading hypothesis');
  });

  it('an admin override names the admin as the one who admitted it', () => {
    const d = buildPostmortem(INC, [stage(10, 'cache hit ratio fell to 12%'), admit(10, 11, 'human-override', ADMIN)]);
    expect(d.establishedFindings).toHaveLength(1);
    expect(d.establishedFindings[0].admittedBy).toEqual(['Ari Admin']);
    expect(d.establishedFindings[0].at).toBe(iso(11));
  });

  it('never counts the author as their own corroborator, and lists distinct corroborators once', () => {
    const d = buildPostmortem(INC, [
      stage(10, 'deploy 4812 went out at 09:55', 'correlation', DANA),
      corroborate(10, 11, DANA), // the author: recorded, never counted
      corroborate(10, 12, LEE),
      corroborate(10, 13, BOT),
      admit(10, 14),
    ]);
    expect(d.establishedFindings[0]).toMatchObject({
      by: 'Dana Ops',
      claimClass: 'correlation',
      admittedBy: ['Lee Oncall', 'Beacon'],
    });
  });

  it("never names a person author's own agent as a corroborator (2026-09-29)", () => {
    const danasAgent = { humanActorId: DANA.humanActorId, agentInstanceId: 'edge-dana-1', displayName: 'Claude Code', kind: 'agent' as const };
    const d = buildPostmortem(INC, [
      stage(10, 'deploy 4812 went out at 09:55', 'correlation', DANA),
      corroborate(10, 11, danasAgent), // her own agent: on her side, never counted
      corroborate(10, 12, LEE),
      admit(10, 13),
    ]);
    expect(d.establishedFindings[0]).toMatchObject({ by: 'Dana Ops', admittedBy: ['Lee Oncall'] });
  });

  it('excludes staged, withdrawn, quarantined and hypothesis claims', () => {
    const flag = flaggedEvent({ targetSeq: 30, targetKind: 'finding', reason: 'wrong region', actor: DANA }, 't');
    const quarantine = quarantinedEvent(
      { targetSeq: 30, trigger: 'tally', rejectionReason: 'wrong region', actor: DANA },
      't',
    );
    const withdrawn = withdrawnEvent({ claimSeq: 40, actor: BOT }, 't');
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'the rollback regressed the origin', confidence: 0.7 }, 1),
      ...admitHypothesis(1, 5, 6), // admitted, but it is a hypothesis: the headline, not a finding
      stage(20, 'still waiting for a corroborator'),
      stage(30, 'admitted then removed'),
      admit(30, 31),
      { seq: 32, type: flag.type, payload: flag.payload },
      { seq: 33, type: quarantine.type, payload: quarantine.payload },
      stage(40, 'retracted by its author'),
      { seq: 41, type: withdrawn.type, payload: withdrawn.payload },
      stage(50, 'the one that stands'),
      admit(50, 51),
    ]);
    expect(d.rootCause?.statement).toBe('the rollback regressed the origin');
    expect(d.establishedFindings.map((f) => f.seq)).toEqual([50]);
    // with a root cause, the summary keeps its headline and adds no findings sentence
    expect(d.summary).toContain('Likely root cause: the rollback regressed the origin');
    expect(d.summary).not.toContain('finding was established');
  });

  it('several findings: counted, the earliest named, a long statement shortened', () => {
    const long = `${'x'.repeat(200)}.`;
    const d = buildPostmortem(INC, [
      stage(12, 'second, admitted later'),
      stage(10, long),
      admit(12, 13),
      admit(10, 14),
    ]);
    expect(d.establishedFindings.map((f) => f.seq)).toEqual([10, 12]);
    expect(d.summary.startsWith(NO_ROOT_CAUSE_SENTENCE.open)).toBe(true);
    expect(d.summary).toContain(`2 findings were established, starting with "${'x'.repeat(SUMMARY_FINDING_MAX_CHARS - 1)}…".`);
    expect(d.summary).not.toContain('x'.repeat(SUMMARY_FINDING_MAX_CHARS));
    expect(establishedFindingsSentence([])).toBe('');
  });

  it('with an unadmitted hypothesis too: the finding comes first, then the leading hypothesis', () => {
    const d = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'never accepted', confidence: 0.9 }, 1),
      proposeHypothesis(1, 5),
      stage(10, 'error rate crossed 4%'),
      admit(10, 11),
      closed(12),
    ]);
    expect(d.rootCauseEstablished).toBe(false);
    const findingAt = d.summary.indexOf('One finding was established: "error rate crossed 4%".');
    const leadingAt = d.summary.indexOf('The leading hypothesis, "never accepted"');
    expect(findingAt).toBeGreaterThan(0);
    expect(leadingAt).toBeGreaterThan(findingAt);
  });

  it('neither a hypothesis nor a finding admitted: empty list, and the summary is unchanged', () => {
    const d = buildPostmortem(INC, [stage(10, 'nobody vouched for this'), closed(11)]);
    expect(d.establishedFindings).toEqual([]);
    expect(d.summary).not.toContain('finding');
    expect(buildPostmortem(INC, []).establishedFindings).toEqual([]);
  });

  it('gate off: every non-hypothesis claim passed through, with nobody named as admitting it', () => {
    const d = buildPostmortem(INC, [stage(10, 'passes straight through')], undefined, {
      admission: { gateEnabled: false },
    });
    expect(d.establishedFindings).toEqual([
      expect.objectContaining({ seq: 10, admittedBy: [], at: iso(10) }),
    ]);
  });
});

/**
 * Landfall Edge T101 — the denominator snapshot is what keeps a US4 verdict
 * REPRODUCIBLE after the fact, and therefore what keeps `buildPostmortem` a pure
 * fold once US7 (T181) folds a `decisions` section in.
 *
 * ⚠️ THE HAZARD IS SPECIFIC AND IT IS NOT "THE RECORD IS STALE". FR-030's
 * denominator is "currently-joined humans", and it MOVES during a vote: somebody
 * joins, somebody's heartbeat lease expires, and a proposal can go from
 * majority-reached back to pending with NO VOTE CAST. A record that recomputed a
 * verdict against the roster at RENDER time would therefore print a different
 * verdict from the one the room acted on — deterministically wrong, not flaky —
 * and the whole-object `toEqual` determinism assertion above would still pass,
 * because the two runs would agree with each other and disagree with history.
 *
 * So the property asserted here is that the numbers travel WITH the verdict, and
 * that reproducing it consults nothing else.
 */
describe('US4 verdicts stay reproducible after the roster moves (T101)', () => {
  const snapshot = {
    joinedHumanCount: 3,
    required: 2,
    humanFor: 2,
    humanAgainst: 0,
    voterKeys: ['human:u-dana', 'human:u-ravi'],
  };

  function withDecision(): ScribeEvent[] {
    return [
      ev(
        'proposal.opened',
        {
          proposalId: 'p-1',
          statement: 'the origin rollback is what broke the CDN',
          subject: 'cloudfront-origin-rollback',
          humanActorId: 'user-a',
          displayName: 'Dana Ops',
          kind: 'member',
        },
        1,
      ),
      ev(
        'proposal.signal',
        {
          proposalId: 'p-1',
          position: 'support',
          confidence: 0.9,
          examinedArtifacts: ['cloudfront/dist-1'],
          agentInstanceId: 'a1',
          displayName: 'Dana (Claude Code)',
          kind: 'agent',
        },
        2,
      ),
      ev(
        'proposal.voted',
        {
          proposalId: 'p-1',
          position: 'support',
          humanActorId: 'user-a',
          displayName: 'Dana Ops',
          kind: 'member',
          castVia: 'panel',
        },
        3,
      ),
      ev(
        'proposal.voted',
        {
          proposalId: 'p-1',
          position: 'support',
          humanActorId: 'user-b',
          displayName: 'Ravi IC',
          kind: 'member',
          castVia: 'web',
        },
        4,
      ),
      ev('proposal.decided', { proposalId: 'p-1', verdict: 'accepted', snapshot }, 5),
    ];
  }

  it('the verdict is reproducible from the event alone, with no roster read', () => {
    const [entry] = projectProposals(withDecision());
    expect(entry!.state).toBe('accepted');
    expect(entry!.decidedSnapshot).toEqual(snapshot);
    expect(verdictFromSnapshot(entry!.decidedSnapshot!)).toBe('accepted');
  });

  it('recomputing against a roster that has since grown would DISAGREE — which is the point', () => {
    const [entry] = projectProposals(withDecision());
    // Nine humans in the room now; the same two supporters are short of five.
    // Without the snapshot, a record generated at this moment would print
    // "pending" for a decision the room already acted on.
    expect(decideProposal(tallyHumanVotes(entry!), 9).verdict).toBe('pending');
    expect(verdictFromSnapshot(entry!.decidedSnapshot!)).toBe('accepted');
  });

  it('the whole-draft determinism assertion keeps holding over a decision timeline', () => {
    // The same guard as `buildPostmortem keeps its signature and stays
    // deterministic` above, run over the events US4 adds — so the day T181 folds
    // a `decisions` section in, the fold it is folded into is already known to
    // be replayable across these event types (Principle IV).
    expect(buildPostmortem(INC, withDecision())).toEqual(buildPostmortem(INC, withDecision()));
  });

  it('an agent signal never becomes a vote in the record (FR-050, structurally)', () => {
    const [entry] = projectProposals(withDecision());
    expect(entry!.signals).toHaveLength(1);
    expect(entry!.votes.map((v) => v.actor.displayName)).toEqual(['Dana Ops', 'Ravi IC']);
    expect(entry!.votes.every((v) => v.actor.kind !== 'agent')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// US7 — the incident produces its own record (T176/T177/T178).
//
// THE THREE THINGS THIS BLOCK GUARDS ARE EACH A SILENT FAILURE.
//
//   • T176: `buildPostmortem` stops being a pure replayable fold. Nothing looks
//     broken — the record renders — but two people looking at the same closed
//     incident see two different accounts of it, which is the one property a
//     DEFENSIBLE record cannot lose (Principle IV).
//   • T177: a decision reaches the record without a human's name on it, or with
//     an agent's evidence sitting where a human's vote should be. Nothing errors;
//     a reader simply believes more people agreed than did.
//   • T178: a fact true for twenty minutes of a four-hour incident is recorded as
//     if it were true throughout. Also silent, and it is exactly how a postmortem
//     concludes that somebody should have known something they could not have.
// ---------------------------------------------------------------------------
describe('US7 — the post-incident record (T176/T177/T178)', () => {
  const decisionSnapshot = {
    joinedHumanCount: 3,
    required: 2,
    humanFor: 2,
    humanAgainst: 0,
    voterKeys: ['human:u-dana', 'human:u-ravi'],
  };

  /** A complete simulated incident: contributions, a decision, an ownership
   * hand-off, a lease expiry, a rule-out, and a remediation approved by somebody
   * the timeline names elsewhere. */
  function fullIncident(): ScribeEvent[] {
    return [
      ev(
        'edge.finding',
        {
          humanActorId: 'u-dana',
          agentInstanceId: 'a1',
          displayName: 'Dana Ops',
          kind: 'member',
          edgeAgentLabel: 'Claude Code',
          text: 'origin pool unhealthy',
        },
        1,
      ),
      ev(
        'edge.query',
        {
          humanActorId: 'u-ravi',
          agentInstanceId: 'a2',
          displayName: 'Ravi IC',
          kind: 'guest',
          source: 'cloudwatch',
          operation: 'getMetricData',
          resource: 'origin/p99',
        },
        2,
      ),
      ev(
        'line.claimed',
        {
          claimId: 'lc-1',
          lineKey: 'cloudfront/origin',
          label: 'CloudFront origin rollback',
          humanActorId: 'u-dana',
          displayName: 'Dana Ops',
          kind: 'member',
        },
        3,
      ),
      ev(
        'line.claimed',
        {
          claimId: 'lc-2',
          lineKey: 'cdn/cache',
          label: 'CDN cache config',
          humanActorId: 'u-ravi',
          displayName: 'Ravi IC',
          kind: 'guest',
        },
        4,
      ),
      ev(
        'proposal.opened',
        {
          proposalId: 'p-1',
          statement: 'the origin rollback is what broke the CDN',
          subject: 'cloudfront/origin',
          humanActorId: 'u-dana',
          displayName: 'Dana Ops',
          kind: 'member',
        },
        5,
      ),
      ev(
        'proposal.signal',
        {
          proposalId: 'p-1',
          position: 'support',
          confidence: 0.9,
          examinedArtifacts: ['cloudfront/dist-1'],
          agentInstanceId: 'a1',
          displayName: 'Dana (Claude Code)',
          kind: 'agent',
        },
        6,
      ),
      ev(
        'proposal.voted',
        {
          proposalId: 'p-1',
          position: 'support',
          humanActorId: 'u-dana',
          displayName: 'Dana Ops',
          kind: 'member',
          castVia: 'panel',
        },
        7,
      ),
      ev(
        'proposal.voted',
        {
          proposalId: 'p-1',
          position: 'support',
          humanActorId: 'u-ravi',
          displayName: 'Ravi IC',
          kind: 'guest',
          castVia: 'web',
        },
        8,
      ),
      ev(
        'proposal.decided',
        { proposalId: 'p-1', verdict: 'accepted', snapshot: decisionSnapshot },
        9,
      ),
      ev(
        'line.ruled_out',
        {
          lineKey: 'cdn/cache',
          claimId: 'lc-2',
          statement: 'the CDN cache config is not implicated',
          humanActorId: 'u-ravi',
          displayName: 'Ravi IC',
          basis: 'human',
          at: '2026-07-23T10:00:10.000Z',
        },
        10,
      ),
      ev(
        'line.transferred',
        { claimId: 'lc-1', toHumanActorId: 'u-ravi', toDisplayName: 'Ravi IC' },
        11,
      ),
      ev(
        'line.claimed',
        {
          claimId: 'lc-3',
          lineKey: 'cloudfront/origin',
          label: 'CloudFront origin rollback',
          humanActorId: 'u-ravi',
          displayName: 'Ravi IC',
          kind: 'guest',
        },
        12,
      ),
      ev('line.released', { claimId: 'lc-3', reason: 'lease-expired' }, 13),
      ev(
        'remediation.proposed',
        { remediationId: 'rem-1', description: 'roll back origin deploy' },
        14,
      ),
      ev('remediation.approved', { remediationId: 'rem-1', approvedBy: 'u-dana' }, 15),
      ev(
        'remediation.executed',
        { remediationId: 'rem-1', executor: 'u-ravi', simulated: true },
        16,
      ),
    ];
  }

  // ── T176 ────────────────────────────────────────────────────────────────
  it('stays a pure replayable fold with all three new sections folded in', () => {
    // The SAME whole-object assertion the 034 block already makes, extended
    // across the event families US7 adds. It is the guard that keeps
    // `buildPostmortem` reconstructable (Principle IV) — the record's whole
    // claim to being defensible rests on two replays agreeing.
    expect(buildPostmortem(INC, fullIncident())).toEqual(buildPostmortem(INC, fullIncident()));
  });

  it('folds all three sections and states their absence as absence, never as an empty section', () => {
    const d = buildPostmortem(INC, fullIncident());
    expect(d.decisions).toBeDefined();
    expect(d.ruledOut).toBeDefined();
    expect(d.ownership).toBeDefined();
    // An incident with none of those event families gets none of the sections —
    // absence is a fact about the incident, not a rendering default.
    const plain = buildPostmortem(INC, populated());
    expect(plain.decisions).toBeUndefined();
    expect(plain.ruledOut).toBeUndefined();
    expect(plain.ownership).toBeUndefined();
  });

  // ── T177 (US7 AS2 / FR-050) ────────────────────────────────────────────
  it('every decision NAMES the humans who decided', () => {
    const [decision] = buildPostmortem(INC, fullIncident()).decisions!.entries;
    expect(decision.humanVotes.map((v) => v.voter)).toEqual(['Dana Ops', 'Ravi IC']);
    expect(decision.humanVotes.map((v) => v.voterKind)).toEqual(['member', 'guest']);
    expect(decision.verdict).toBe('accepted');
    // The verdict is REPLAYED from the snapshot the room decided against, never
    // recomputed against a roster that has since moved.
    expect(decision.verdictReproduced).toBe('accepted');
    expect(decision.snapshotConsistent).toBe(true);
  });

  it('separates human votes from agent evidence STRUCTURALLY, not by a discriminator field', () => {
    const [decision] = buildPostmortem(INC, fullIncident()).decisions!.entries;
    // Two different shapes, in two different fields. There is no merged list to
    // read, and no `kind` flag a renderer could ignore.
    expect(decision.agentSignals).toHaveLength(1);
    expect(decision.agentSignals[0]).toMatchObject({
      agent: 'Dana (Claude Code)',
      confidence: 0.9,
      examinedArtifacts: ['cloudfront/dist-1'],
    });
    expect(decision.humanVotes.some((v) => v.voter === 'Dana (Claude Code)')).toBe(false);
    expect('confidence' in decision.humanVotes[0]).toBe(false);
    expect(decision.excludedNonHumanVotes).toBe(0);
  });

  it('a vote cast under an AGENT actor is excluded AND counted — never silently dropped', () => {
    const events = [
      ...fullIncident(),
      ev(
        'proposal.voted',
        {
          proposalId: 'p-1',
          position: 'support',
          humanActorId: 'u-dana',
          agentInstanceId: 'a1',
          displayName: 'Dana (Claude Code)',
          kind: 'agent',
        },
        17,
      ),
    ];
    const [decision] = buildPostmortem(INC, events).decisions!.entries;
    expect(decision.humanVotes).toHaveLength(2);
    // An FR-025 violation must be VISIBLE in the artifact somebody reads to find
    // one. Dropping it would make the record agree with the bug.
    expect(decision.excludedNonHumanVotes).toBe(1);
  });

  it('distinguishes a human from an agent AT ENTRY GRANULARITY, not only per participant (T180)', () => {
    const d = buildPostmortem(INC, fullIncident());
    const byKind = Object.fromEntries(d.timeline.map((t) => [t.kind, t.actorKind]));
    expect(byKind['edge-finding']).toBe('member');
    expect(byKind['edge-query']).toBe('guest');
    const agentEntry = buildPostmortem(INC, populated()).timeline.find((t) => t.kind === 'finding');
    expect(agentEntry!.actorKind).toBe('agent');
  });

  it('leaves actorKind UNSET rather than guessing when the timeline never established one', () => {
    // A remediation executed by an id nobody in this timeline ever named. A
    // fabricated `member` on the permanent record is worse than a gap.
    const d = buildPostmortem(INC, [
      ev('remediation.proposed', { remediationId: 'rem-x', description: 'restart' }, 1),
      ev('remediation.executed', { remediationId: 'rem-x', executor: 'u-nobody' }, 2),
    ]);
    const entry = d.timeline.find((t) => t.kind === 'remediation-executed');
    expect(entry!.actorKind).toBeUndefined();
  });

  // ── T186 ────────────────────────────────────────────────────────────────
  it('resolves the remediation ledger to display names, keeping the raw ids beside them', () => {
    const [rem] = buildPostmortem(INC, fullIncident()).remediations;
    expect(rem.approvedBy).toBe('Dana Ops');
    expect(rem.executor).toBe('Ravi IC');
    expect(rem.approvedByActorId).toBe('u-dana');
    expect(rem.executorActorId).toBe('u-ravi');
  });

  it("a suggestion recorded as applied externally is the ledger's terminal state (suggest-only remediation)", () => {
    const d = buildPostmortem(INC, [
      ev(
        'remediation.proposed',
        { remediationId: 'rem-y', description: 'roll back origin', track: 'fast-stabilization' },
        1,
      ),
      ev(
        'remediation.applied-externally',
        {
          remediationId: 'rem-y',
          sourceSeq: 1,
          displayName: 'Dana Ops',
          note: 'via the deploy CLI',
        },
        2,
      ),
    ]);
    expect(d.remediations).toHaveLength(1);
    expect(d.remediations[0]).toMatchObject({
      remediationId: 'rem-y',
      status: 'applied-externally',
      appliedBy: 'Dana Ops',
      track: 'fast-stabilization',
    });
    const entry = d.timeline.find((t) => t.kind === 'remediation-applied-externally');
    expect(entry?.text).toContain('via the deploy CLI');
    expect(entry?.actor).toBe('Dana Ops');
  });

  // ── 2026-09-28: every suggestion can be recorded as applied ─────────────
  describe("suggestions applied outside Landfall, Beacon's and any agent's", () => {
    const agentSuggestion = (seq: number, description = 'drain the connection pool') =>
      ev(
        'edge.action.proposed',
        { humanActorId: 'u-ravi', agentInstanceId: 'r1', displayName: 'Ravi IC', edgeAgentLabel: 'Claude Code', kind: 'member', description },
        seq,
      );
    const applied = (seq: number, payload: Record<string, unknown>, actorId = 'u-dana'): ScribeEvent => ({
      ...ev('remediation.applied-externally', { displayName: 'Dana Ops', ...payload }, seq),
      actorId,
    });

    it("an agent's suggestion is a ledger row, and a record naming only its seq applies it", () => {
      const d = buildPostmortem(INC, [
        agentSuggestion(3),
        applied(5, { sourceSeq: 3, action: 'drained it with kubectl', note: 'pool recovered in a minute' }),
      ]);
      expect(d.remediations).toHaveLength(1);
      expect(d.remediations[0]).toMatchObject({
        remediationId: 'agent-suggestion-3',
        description: 'drain the connection pool',
        status: 'applied-externally',
        sourceSeq: 3,
        origin: 'agent',
        suggestedBy: 'Ravi IC',
        suggestedByAgentLabel: 'Claude Code',
        suggestedByActorId: 'u-ravi',
        suggestedAt: ev('x', {}, 3).occurredAt,
        appliedBy: 'Dana Ops',
        appliedByActorId: 'u-dana',
        appliedAt: ev('x', {}, 5).occurredAt,
        appliedAction: 'drained it with kubectl',
        appliedNote: 'pool recovered in a minute',
      });
      // Readable record: who, what happened, and the suggestion's own words.
      const entry = d.timeline.find((t) => t.kind === 'remediation-applied-externally');
      expect(entry).toMatchObject({
        seq: 5,
        actor: 'Dana Ops',
        actorName: 'Dana Ops',
        description: 'recorded a suggestion as applied outside Landfall',
        text: 'drain the connection pool (drained it with kubectl; pool recovered in a minute)',
      });
      // The suggestion itself stays on the timeline under the agent's owner, in suggest-only words.
      const suggested = d.timeline.find((t) => t.kind === 'edge-action.proposed');
      expect(suggested).toMatchObject({
        actor: 'u-ravi',
        actorName: 'Ravi IC',
        agentLabel: 'Claude Code',
        actorKind: 'member',
        description: 'suggested a fix',
        text: 'drain the connection pool',
      });
      // 2026-09-28 (merge review): the ledger names the suggestion the way
      // its timeline row does, never "Ravi IC's agent" beside
      // "Ravi IC (Claude Code) suggested a fix".
      const ledgerWho = actorLine({ actorName: d.remediations[0].suggestedBy, agentLabel: d.remediations[0].suggestedByAgentLabel });
      expect(ledgerWho).toBe('Ravi IC (Claude Code)');
      expect(ledgerWho).toBe(actorLine(suggested));
    });

    it("a record of Beacon's suggestion that names only its seq still lands on its row", () => {
      const d = buildPostmortem(INC, [
        ev(
          'remediation.proposed',
          { remediationId: 'rem-f', description: 'roll back origin', track: 'fast-stabilization', agentInstanceId: 'diagnosis-agent' },
          2,
        ),
        applied(4, { sourceSeq: 2, action: 'rolled back from the deploy console' }),
      ]);
      expect(d.remediations).toEqual([
        expect.objectContaining({
          remediationId: 'rem-f',
          status: 'applied-externally',
          origin: 'beacon',
          suggestedBy: 'Beacon',
          appliedBy: 'Dana Ops',
          appliedAction: 'rolled back from the deploy console',
        }),
      ]);
      expect(d.timeline.find((t) => t.kind === 'remediation-suggested')).toMatchObject({
        seq: 2,
        actor: 'Beacon',
        actorName: 'Beacon',
        actorKind: 'agent',
        description: 'suggested a fix',
        text: 'roll back origin',
      });
    });

    it('names who suggested it: a member by name, a workflow step as one', () => {
      const d = buildPostmortem(INC, [
        agentSuggestion(1, 'look at the pool'), // teaches the fold u-ravi's name
        ev('remediation.proposed', { remediationId: 'rem-m', description: 'page the DBA', humanActorId: 'u-ravi' }, 2),
        ev('remediation.proposed', { remediationId: 'rem-w', description: 'restart workers', origin: 'workflow' }, 3),
      ]);
      const byId = Object.fromEntries(d.remediations.map((r) => [r.remediationId, r]));
      expect(byId['rem-m']).toMatchObject({ origin: 'member', suggestedBy: 'Ravi IC', suggestedByActorId: 'u-ravi' });
      expect(byId['rem-w']).toMatchObject({ origin: 'workflow', suggestedBy: 'A workflow step' });
      expect(d.timeline.find((t) => t.seq === 2)).toMatchObject({ actor: 'Ravi IC', actorName: 'Ravi IC', text: 'page the DBA' });
      expect(d.timeline.find((t) => t.seq === 3)).toMatchObject({ actorName: 'A workflow step', description: 'suggested a fix' });
    });

    it('the first record for a suggestion wins, the same way the war room folds it', () => {
      const d = buildPostmortem(INC, [
        agentSuggestion(3),
        applied(5, { sourceSeq: 3, action: 'drained it' }),
        applied(6, { sourceSeq: 3, action: 'drained it again' }, 'u-other'),
      ]);
      expect(d.remediations[0]).toMatchObject({ appliedAction: 'drained it', appliedByActorId: 'u-dana' });
      // Both records are real events, so both stay on the timeline, as in the chat.
      expect(d.timeline.filter((t) => t.kind === 'remediation-applied-externally').map((t) => t.seq)).toEqual([5, 6]);
    });

    it('a record naming no known suggestion adds no row, but stays on the timeline', () => {
      const d = buildPostmortem(INC, [agentSuggestion(3), applied(5, { sourceSeq: 99, action: 'x' })]);
      expect(d.remediations.map((r) => r.status)).toEqual(['proposed']);
      // No suggestion's words to name: what was done, alone.
      expect(d.timeline.find((t) => t.kind === 'remediation-applied-externally')).toMatchObject({
        description: 'recorded a suggestion as applied outside Landfall',
        text: 'x',
      });
    });

    // Beacon keeps ONE remediationId per lane for the whole incident; a
    // re-proposal only bumps the version. The record must stay with the
    // version it names.
    const lane = (seq: number, description: string, version: string): ScribeEvent =>
      ev(
        'remediation.proposed',
        { remediationId: 'rem-fast', version, track: 'fast-stabilization', kind: 'action', description, agentInstanceId: 'diagnosis-agent' },
        seq,
      );

    it('a record naming a version Beacon has since replaced stays with that version (an older timeline)', () => {
      const d = buildPostmortem(INC, [
        lane(10, 'Roll the origin back', 'v1'),
        lane(20, 'Scale the affected service out', 'v2'),
        applied(30, { sourceSeq: 10, remediationId: 'rem-fast', action: 'rolled back from CI' }),
      ]);
      // The timeline names the suggestion the record is about, not the lane's current one.
      expect(d.timeline.find((t) => t.kind === 'remediation-applied-externally')?.text).toBe(
        'Roll the origin back (rolled back from CI)',
      );
      // The current version is still only suggested; the applied one is its own row, just before it.
      expect(d.remediations.map((r) => [r.sourceSeq, r.description, r.status])).toEqual([
        [10, 'Roll the origin back', 'applied-externally'],
        [20, 'Scale the affected service out', 'proposed'],
      ]);
      expect(d.remediations[0]).toMatchObject({ suggestedBy: 'Beacon', appliedBy: 'Dana Ops', appliedAction: 'rolled back from CI' });
      expect(d.remediations[1].appliedAction).toBeUndefined();
    });

    it('then recording the current version records it too, on the ledger and the timeline', () => {
      const d = buildPostmortem(INC, [
        lane(10, 'Roll the origin back', 'v1'),
        lane(20, 'Scale the affected service out', 'v2'),
        applied(30, { sourceSeq: 10, remediationId: 'rem-fast', action: 'rolled back from CI' }),
        applied(40, { sourceSeq: 20, remediationId: 'rem-fast', action: 'scaled to 6' }, 'u-ravi'),
      ]);
      expect(d.remediations.map((r) => [r.sourceSeq, r.status, r.appliedAction])).toEqual([
        [10, 'applied-externally', 'rolled back from CI'],
        [20, 'applied-externally', 'scaled to 6'],
      ]);
      expect(d.timeline.filter((t) => t.kind === 'remediation-applied-externally').map((t) => t.text)).toEqual([
        'Roll the origin back (rolled back from CI)',
        'Scale the affected service out (scaled to 6)',
      ]);
      expect(d.summary).toContain('2 fixes were suggested; all were recorded as applied outside Landfall.');
    });

    it('a re-proposal after a version was recorded as applied keeps the applied one in the record', () => {
      const d = buildPostmortem(INC, [
        lane(10, 'Roll the origin back', 'v1'),
        applied(15, { sourceSeq: 10, action: 'rolled back from CI' }),
        lane(20, 'Scale the affected service out', 'v2'),
      ]);
      expect(d.remediations.map((r) => [r.sourceSeq, r.description, r.status])).toEqual([
        [10, 'Roll the origin back', 'applied-externally'],
        [20, 'Scale the affected service out', 'proposed'],
      ]);
      expect(d.remediations[1]).not.toHaveProperty('appliedBy');
      expect(d.summary).toContain('2 fixes were suggested; 1 was recorded as applied outside Landfall.');
    });

    it('an empty Beacon lane suggested nothing, so it is not a row', () => {
      const d = buildPostmortem(INC, [
        ev(
          'remediation.proposed',
          {
            remediationId: 'rem-n',
            track: 'production-mitigation',
            kind: 'none',
            insufficientEvidence: true,
            description: 'Root cause undetermined',
            dryRunPreview: '(no action)',
          },
          1,
        ),
      ]);
      expect(d.remediations).toHaveLength(0);
    });

    it('the summary counts suggestions and what was recorded as applied, never executions', () => {
      const d = buildPostmortem(INC, [
        agentSuggestion(3),
        ev('remediation.proposed', { remediationId: 'rem-f', description: 'roll back origin' }, 4),
        applied(5, { sourceSeq: 3, action: 'drained it' }),
      ]);
      expect(d.summary).toContain('2 fixes were suggested; 1 was recorded as applied outside Landfall.');
      expect(d.summary).not.toMatch(/executed|approved/);
    });

    it('remediationSentence covers none, all and older records', () => {
      const r = (status: string) => ({ remediationId: status, status });
      expect(remediationSentence([r('proposed')])).toBe('One fix was suggested; none was recorded as applied yet.');
      expect(remediationSentence([r('applied-externally')])).toBe('One fix was suggested; it was recorded as applied outside Landfall.');
      expect(remediationSentence([r('applied-externally'), r('applied-externally')])).toBe(
        '2 fixes were suggested; all were recorded as applied outside Landfall.',
      );
      expect(remediationSentence([r('executed'), r('failed')])).toBe('2 fixes were suggested. Older records: 1 executed, 1 failed.');
    });

    // Readable record, merged with the ledger: who suggested a fix and who
    // recorded it are named by the same rules as the timeline's names.
    it('never names a suggester or recorder by a raw id or a full email', () => {
      const d = buildPostmortem(INC, [
        // nothing on this timeline names u-ravi or u-lee
        ev('edge.action.proposed', { humanActorId: 'u-ravi', agentInstanceId: 'r1', kind: 'member', description: 'drain the pool' }, 1),
        ev('remediation.proposed', { remediationId: 'rem-m', description: 'page the DBA', humanActorId: 'u-lee' }, 2),
        // the server stamps a human-only record with `displayName || email`
        { ...ev('remediation.applied-externally', { sourceSeq: 1, displayName: 'dana@acme.com', action: 'drained it' }, 3), actorId: 'u-dana' },
        // a record whose recorder nobody named
        { ...ev('remediation.applied-externally', { sourceSeq: 2, action: 'paged them' }, 4), actorId: 'u-nobody' },
      ]);
      const byId = Object.fromEntries(d.remediations.map((r) => [r.remediationId, r]));
      expect(byId['agent-suggestion-1']).toMatchObject({
        suggestedBy: 'a teammate',
        suggestedByActorId: 'u-ravi',
        appliedBy: 'dana',
        appliedByActorId: 'u-dana',
      });
      expect(byId['rem-m']).toMatchObject({ suggestedBy: 'a teammate', suggestedByActorId: 'u-lee', appliedByActorId: 'u-nobody' });
      expect(byId['rem-m'].appliedBy).toBeUndefined();
      const rows = d.timeline.filter((t) => t.kind === 'remediation-applied-externally');
      expect(rows.map((t) => [t.actorName, t.text])).toEqual([
        ['dana', 'drain the pool (drained it)'],
        [undefined, 'page the DBA (paged them)'],
      ]);
      const printed = JSON.stringify([
        d.remediations.map((r) => [r.suggestedBy, r.appliedBy]),
        d.timeline.map((t) => [t.actorName, t.description, t.text]),
      ]);
      expect(printed).not.toMatch(/u-ravi|u-lee|u-dana|u-nobody|@acme\.com/);
    });

    it("an agent's suggestion is named after the person the timeline names, whenever that name arrives", () => {
      const d = buildPostmortem(INC, [
        ev('edge.action.proposed', { humanActorId: 'u-ravi', agentInstanceId: 'r1', kind: 'member', description: 'drain the pool' }, 1),
        ev('edge.participant.joined', { humanActorId: 'u-ravi', agentInstanceId: 'r1', displayName: 'Ravi IC', kind: 'member' }, 2),
      ]);
      expect(d.remediations[0].suggestedBy).toBe('Ravi IC');
      expect(d.remediations[0].suggestedByAgentLabel).toBeUndefined();
      expect(d.timeline.find((t) => t.kind === 'edge-action.proposed')?.actorName).toBe('Ravi IC');
    });

    it('names the suggestion a record is about even when the record arrives first', () => {
      const events = [
        ev('remediation.proposed', { remediationId: 'rem-f', description: 'roll back origin' }, 1),
        { ...ev('remediation.applied-externally', { remediationId: 'rem-f', displayName: 'Dana Ops', note: 'via CI' }, 2), actorId: 'u-dana' },
      ];
      const forward = buildPostmortem(INC, events).timeline;
      expect(buildPostmortem(INC, [...events].reverse()).timeline).toEqual(forward);
      expect(forward.map((t) => [t.actorName, t.description, t.text])).toEqual([
        ['Beacon', 'suggested a fix', 'roll back origin'],
        ['Dana Ops', 'recorded a suggestion as applied outside Landfall', 'roll back origin (via CI)'],
      ]);
    });
  });

  it('a provider repeat and recovery are timeline entries with the provider as actor (20260904-090804)', () => {
    const d = buildPostmortem(INC, [
      ev(
        'incident.triggered',
        {
          source: 'datadog',
          title: 't',
          entity: { kind: 'service', id: 'checkout' },
          rawSummary: 'x',
          ingest: 'token',
        },
        0,
      ),
      ev(
        'trigger.repeated',
        {
          source: 'datadog',
          kind: 'repeat',
          message: 'p99 still above 2s',
          externalRef: { system: 'datadog', id: 'a', deliveryId: 'b' },
          occurredAt: 'x',
        },
        1,
      ),
      ev(
        'trigger.recovered',
        {
          source: 'datadog',
          message: 'p99 back under 2s',
          externalRef: { system: 'datadog', id: 'a', deliveryId: 'c' },
          occurredAt: 'x',
        },
        2,
      ),
    ]);
    const kinds = d.timeline.map((t) => t.kind);
    expect(kinds).toContain('alert-repeated');
    expect(kinds).toContain('alert-recovered');
    // 2026-09-28 readable record: the provider by the name people know, the
    // verb in the description, and the provider's own message as the text.
    expect(d.timeline.find((t) => t.kind === 'alert-recovered')).toMatchObject({
      actor: 'datadog',
      actorName: 'Datadog',
      description: 'reported the alert recovered',
      text: 'p99 back under 2s',
    });
    expect(d.timeline.find((t) => t.kind === 'alert-repeated')).toMatchObject({
      actorName: 'Datadog',
      description: 'notified again',
      text: 'p99 still above 2s',
    });
  });

  it('keeps the raw id when NOTHING in the timeline ever named that actor', () => {
    // The honest failure. Printing "Participant" for two different approvers
    // would make an approval-gated ledger unable to say who approved what.
    const d = buildPostmortem(INC, [
      ev('remediation.proposed', { remediationId: 'rem-x', description: 'restart' }, 1),
      ev('remediation.approved', { remediationId: 'rem-x', approvedBy: 'u-nobody' }, 2),
    ]);
    expect(d.remediations[0].approvedBy).toBe('u-nobody');
  });

  // ── T178 (US7 AS3 / FR-006) ────────────────────────────────────────────
  it('a line that was live for only part of the incident carries the window in which it held', () => {
    const [ruled] = buildPostmortem(INC, fullIncident()).ruledOut!.entries;
    expect(ruled.lineKey).toBe('cdn/cache');
    // Claimed at #4, ruled out at #10 — the interval during which it was an
    // OPEN line of investigation, which is precisely the fact US7 AS3 is about.
    expect(ruled.pursued).toMatchObject({ fromSeq: 4, toSeq: 10, open: false });
    expect(ruled.pursued!.from).toBeDefined();
    expect(ruled.pursued!.to).toBeDefined();
    // The RULING itself is open-ended and is reported as such rather than being
    // dressed up as bounded: nothing in this codebase retracts a rule-out.
    expect(ruled.ruling).toMatchObject({ fromSeq: 10, open: true });
    expect(ruled.ruling.toSeq).toBeUndefined();
  });

  it('ownership carries one window per holder, and a hand-off is not a lease expiry', () => {
    const { entries, leaseExpiredCount } = buildPostmortem(INC, fullIncident()).ownership!;
    expect(entries.map((o) => [o.holder, o.outcome])).toEqual([
      ['Dana Ops', 'transferred'],
      // Ravi's cdn/cache claim was RULED OUT at #10 and is still `held`.
      // Ruling out a line is not releasing it — `line-claims.ts` states why the
      // separation is deliberate, and the record keeps the two facts apart.
      ['Ravi IC', 'held'],
      ['Ravi IC', 'lease-expired'],
    ]);
    // Dana held cloudfront/origin from #3 until the hand-off at #11.
    expect(entries[0].window).toMatchObject({ fromSeq: 3, toSeq: 11, open: false });
    expect(entries[0].transferredTo).toBe('Ravi IC');
    // "Their laptop slept" is a postmortem finding; "they released it" is not.
    expect(leaseExpiredCount).toBe(1);
  });

  it('a rule-out on a line nobody ever claimed reports NO pursued window rather than inventing one', () => {
    const d = buildPostmortem(INC, [
      ev(
        'line.ruled_out',
        {
          lineKey: 'dns/resolver',
          statement: 'DNS is not implicated',
          displayName: 'Dana Ops',
          basis: 'proposal-rejected',
        },
        1,
      ),
    ]);
    const [ruled] = d.ruledOut!.entries;
    expect(ruled.pursued).toBeUndefined();
    expect(ruled.basis).toBe('proposal-rejected');
  });

  it('an ownership window still OPEN at close says so, rather than closing at the last event', () => {
    const d = buildPostmortem(INC, [
      ev(
        'line.claimed',
        {
          claimId: 'lc-9',
          lineKey: 'db/replica',
          label: 'replica lag',
          humanActorId: 'u-dana',
          displayName: 'Dana Ops',
          kind: 'member',
        },
        1,
      ),
      ev(
        'edge.finding',
        {
          humanActorId: 'u-dana',
          agentInstanceId: 'a1',
          displayName: 'Dana Ops',
          kind: 'member',
          text: 'still looking',
        },
        2,
      ),
    ]);
    expect(d.ownership!.entries[0].window).toMatchObject({ fromSeq: 1, open: true });
    expect(d.ownership!.entries[0].outcome).toBe('held');
  });

  it('never puts a raw actor id into the three new sections (FR-024)', () => {
    const d = buildPostmortem(INC, fullIncident());
    const sections = JSON.stringify({
      decisions: d.decisions,
      ruledOut: d.ruledOut,
      ownership: d.ownership,
    });
    // `voterKeys` on the snapshot is the ONE place a `human:<id>` string is
    // allowed — it is what the server stamped at decision time, and replacing it
    // with names would break `verdictFromSnapshot`'s reproduction.
    const withoutSnapshot = JSON.stringify({ ruledOut: d.ruledOut, ownership: d.ownership });
    expect(withoutSnapshot).not.toContain('u-dana');
    expect(withoutSnapshot).not.toContain('u-ravi');
    expect(sections).toContain('Dana Ops');
  });
});

// ---------------------------------------------------------------------------
// Shared-context governance T069 (FR-026) — the `mainContext` section.
//
// Built by @landfall/vetting's `buildMainContextSection` over the SAME
// `projectGovernance` fold the live governance widget reads, and only folded
// here. What is worth guarding is therefore the folding, not the fold: that the
// section appears exactly when governance events exist, that the gate/roster
// options reach the fold without breaking purity, that no raw actor id rides
// along, and that the whole draft stays replayable with the section in it.
// ---------------------------------------------------------------------------
describe('shared-context governance: mainContext section (T069, FR-026)', () => {
  const dana = {
    humanActorId: 'u-dana',
    agentInstanceId: '',
    displayName: 'Dana Ops',
    kind: 'member' as const,
  };
  const danaAgent = {
    humanActorId: 'u-dana',
    agentInstanceId: 'ag-dana',
    displayName: 'Claude Code',
    edgeAgentLabel: 'Claude Code',
    kind: 'agent' as const,
  };
  const lee = {
    humanActorId: 'u-lee',
    agentInstanceId: '',
    displayName: 'Lee SRE',
    kind: 'member' as const,
  };
  const kim = {
    humanActorId: 'u-kim',
    agentInstanceId: '',
    displayName: 'Kim',
    kind: 'member' as const,
  };
  const T0 = Date.parse('2026-09-03T10:00:00.000Z');
  const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
  const wrap = (
    b: { type: string; payload: Record<string, unknown> },
    seq: number,
  ): ScribeEvent => ({ seq, type: b.type, payload: b.payload });
  const base = (a: {
    humanActorId: string;
    agentInstanceId: string;
    displayName: string;
    edgeAgentLabel?: string;
    kind: string;
  }) => ({
    humanActorId: a.humanActorId,
    agentInstanceId: a.agentInstanceId,
    edgeAgentLabel: a.edgeAgentLabel,
    displayName: a.displayName,
    kind: a.kind,
  });
  const joined = (a: typeof dana | typeof danaAgent, seq: number, min: number): ScribeEvent =>
    ev('edge.participant.joined', { ...base(a), at: at(min) }, seq);
  const pulled = (
    a: typeof danaAgent,
    throughSeq: number,
    seq: number,
    min: number,
    channel = 'agent-session',
  ): ScribeEvent =>
    ev(
      GOVERNANCE_EVENT_TYPES.pulled,
      { ...base(a), channel, route: 'delta', throughSeq, at: at(min) },
      seq,
    );

  /** One finding staged by Dana's agent, corroborated by Lee → admitted (seq 5),
   * pulled by Dana's agent, then flagged by Kim and voted out by Kim + Lee with
   * reasons; plus one claim Kim withdrew. */
  function governed(): ScribeEvent[] {
    return [
      joined(dana, 1, 0),
      joined(lee, 2, 0),
      wrap(
        stagedEvent(
          {
            claimClass: 'observation',
            statement: 'Origin latency doubled at 09:58',
            actor: danaAgent,
            confidence: 0.7,
          },
          at(2),
        ),
        3,
      ),
      wrap(
        positionEvent(
          {
            claimSeq: 3,
            position: 'corroborate',
            reason: 'matches my CloudWatch graph',
            actor: lee,
          },
          at(3),
        ),
        4,
      ),
      wrap(admittedEvent({ claimSeq: 3, trigger: 'bar-met', actor: lee }, at(3)), 5),
      pulled(danaAgent, 5, 6, 4),
      wrap(
        flaggedEvent(
          {
            targetSeq: 3,
            targetKind: 'finding',
            reason: 'that graph was the wrong region',
            actor: kim,
          },
          at(7),
        ),
        7,
      ),
      wrap(
        votedEvent(
          { targetSeq: 3, stance: 'concur', reason: 'confirmed wrong region', actor: kim },
          at(8),
        ),
        8,
      ),
      wrap(votedEvent({ targetSeq: 3, stance: 'concur', reason: 'agree', actor: lee }, at(8)), 9),
      wrap(
        quarantinedEvent(
          {
            targetSeq: 3,
            trigger: 'tally',
            rejectionReason: 'that graph was the wrong region',
            actor: lee,
          },
          at(8),
        ),
        10,
      ),
      wrap(
        stagedEvent(
          { claimClass: 'causal', statement: 'WITHDRAWN-CONTENT gone', actor: kim },
          at(9),
        ),
        11,
      ),
      wrap(withdrawnEvent({ claimSeq: 11, actor: kim }, at(10)), 12),
    ];
  }

  it('carries the entry trail with voter names and reasons', () => {
    const d = buildPostmortem(INC, governed());
    expect(d.mainContext).toBeDefined();
    const f = d.mainContext!.entries.find((e) => e.kind === 'finding')!;
    expect(f).toMatchObject({
      statement: 'Origin latency doubled at 09:58',
      proposedBy: 'Claude Code',
      proposedByKind: 'agent',
    });
    expect(f.entry).toMatchObject({ at: at(3), reason: 'bar-met' });
    expect(f.entry!.votedBy).toEqual([
      { by: 'Lee SRE', kind: 'member', position: 'support', reason: 'matches my CloudWatch graph' },
    ]);
  });

  it('carries the pull list by member display name and channel', () => {
    const f = buildPostmortem(INC, governed()).mainContext!.entries[0];
    expect(f.pulledBy).toEqual([{ by: 'Dana Ops', channel: 'agent-session', at: at(4) }]);
  });

  it('carries the removal trail with the flagger, the vote-out reasons and the final state', () => {
    const f = buildPostmortem(INC, governed()).mainContext!.entries[0];
    expect(f.finalState).toBe('removed');
    expect(f.removals).toHaveLength(1);
    expect(f.removals[0]).toMatchObject({
      flaggedBy: 'Kim',
      reason: 'that graph was the wrong region',
      at: at(8),
    });
    expect(f.removals[0].votedOutBy).toEqual(
      expect.arrayContaining([
        { by: 'Kim', kind: 'member', reason: 'confirmed wrong region' },
        { by: 'Lee SRE', kind: 'member', reason: 'agree' },
      ]),
    );
    expect(f.removals[0].restored).toBeUndefined();
  });

  it('records a restoration on the same removal and returns the item to context', () => {
    const events = [
      ...governed(),
      wrap(restoredEvent({ targetSeq: 3, reason: 'appealed', actor: dana }, at(11)), 13),
    ];
    const f = buildPostmortem(INC, events).mainContext!.entries[0];
    expect(f.finalState).toBe('in-context');
    expect(f.removals[0].restored).toEqual({ by: 'Dana Ops', at: at(11) });
  });

  it('counts withdrawn items and never reproduces their content (FR-012)', () => {
    const d = buildPostmortem(INC, governed());
    expect(d.mainContext!.withdrawnCount).toBe(1);
    expect(d.mainContext!.entries.some((e) => e.statement.includes('WITHDRAWN-CONTENT'))).toBe(
      false,
    );
    expect(JSON.stringify(d.mainContext)).not.toContain('WITHDRAWN-CONTENT');
  });

  it('carries display names only — never a raw actor id (research R9)', () => {
    const text = JSON.stringify(buildPostmortem(INC, governed()).mainContext);
    for (const id of ['u-dana', 'u-lee', 'u-kim', 'ag-dana']) expect(text).not.toContain(id);
  });

  it('is ABSENT when the timeline carried no governance events (mirrors the other optional sections)', () => {
    expect(buildPostmortem(INC, populated()).mainContext).toBeUndefined();
    expect(buildPostmortem(INC, []).mainContext).toBeUndefined();
  });

  it('a context.* vote on something that is NOT a main-context anchor does not produce the section', () => {
    // 029's wrong-context vetting of a chat message: vetting events exist, but
    // nothing was ever proposed for the main context.
    const ravi = {
      humanActorId: 'u-ravi',
      agentInstanceId: '',
      displayName: 'Ravi IC',
      kind: 'member' as const,
    };
    const events: ScribeEvent[] = [
      {
        seq: 1,
        type: 'chat.message',
        payload: {
          text: 'stale log',
          humanActorId: 'u-dana',
          displayName: 'Dana Ops',
          kind: 'member',
        },
      },
      wrap(
        flaggedEvent(
          { targetSeq: 1, targetKind: 'chat.message', reason: 'wrong incident', actor: ravi },
          at(1),
        ),
        2,
      ),
      wrap(votedEvent({ targetSeq: 1, stance: 'concur', actor: ravi }, at(2)), 3),
    ];
    const d = buildPostmortem(INC, events);
    expect(d.wrongContext).toBeDefined();
    expect(d.mainContext).toBeUndefined();
  });

  it('states the empty case in words when items were proposed but none entered', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'still waiting', actor: kim }, at(1)), 1),
    ];
    const d = buildPostmortem(INC, events);
    // A waiting item is listed (its final state says it never entered) — the
    // note is for the case with no entries at all.
    expect(d.mainContext!.entries[0]).toMatchObject({
      statement: 'still waiting',
      finalState: 'waiting',
    });
    expect(d.mainContext!.entries[0].entry).toBeUndefined();
    const withdrawnOnly = [...events, wrap(withdrawnEvent({ claimSeq: 1, actor: kim }, at(2)), 2)];
    expect(buildPostmortem(INC, withdrawnOnly).mainContext).toEqual({
      entries: [],
      withdrawnCount: 1,
      note: 'No item entered the shared context.',
    });
  });

  it('threads the caller-supplied gate through, so a gate-off entry is named as such (FR-028)', () => {
    // No materialized `claim.admitted`: with the gate OFF the staging is the
    // entry, and the record must say so rather than claim the bar was met.
    const events = [
      wrap(
        stagedEvent(
          { claimClass: 'observation', statement: 'entered while the gate was off', actor: dana },
          at(1),
        ),
        1,
      ),
    ];
    const off = buildPostmortem(INC, events, undefined, { governance: { gate: { mode: 'off' } } });
    expect(off.mainContext!.entries[0]).toMatchObject({ finalState: 'in-context' });
    expect(off.mainContext!.entries[0].entry?.reason).toBe('gate-off');
    // The default is the release default, gate ON (FR-027): an uncorroborated
    // claim is still waiting.
    expect(buildPostmortem(INC, events).mainContext!.entries[0].finalState).toBe('waiting');
  });

  it('stays a pure, deterministic fold with the section present (Principle IV)', () => {
    expect(buildPostmortem(INC, governed())).toEqual(buildPostmortem(INC, governed()));
    expect(buildPostmortem(INC, [...governed()].reverse())).toEqual(
      buildPostmortem(INC, governed()),
    );
    const opts = {
      governance: {
        gate: { mode: 'on' as const },
        roster: {
          members: [
            {
              humanActorId: 'u-dana',
              displayName: 'Dana Ops',
              kind: 'member' as const,
              leaseLive: true,
            },
          ],
          joinedHumanCount: 1,
        },
      },
    };
    expect(buildPostmortem(INC, governed(), 'Acme 7', opts)).toEqual(
      buildPostmortem(INC, governed(), 'Acme 7', opts),
    );
  });
});

/**
 * research R15 / feature 20260921-101054-war-room-chat-context: a
 * `chat.reaction {kind: 'pin'}` makes its target a postmortem row, mirroring
 * the live Context-tab fold `libs/warroom-ui/src/governance/pinned.ts`
 * already does — including that fold's own admission-gate leak fix
 * (BLOCKING 2, 2026-09-21 review): a pinned `claim.staged` row that never
 * cleared admission must never contribute its raw text to this record.
 */
describe('scribe postmortem draft: pinned rows (research R15)', () => {
  function pin(targetSeq: number, seq: number, opts: { displayName?: string; remove?: boolean } = {}): ScribeEvent {
    return {
      seq,
      type: 'chat.reaction',
      occurredAt: new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString(),
      actorId: 'u-dana',
      payload: {
        targetSeq,
        kind: 'pin',
        ...(opts.remove ? { remove: true } : {}),
        ...(opts.displayName ? { displayName: opts.displayName } : {}),
      },
    };
  }

  const CHAT_MSG: ScribeEvent = {
    seq: 30,
    type: 'chat.message',
    occurredAt: '2026-07-23T10:05:00Z',
    payload: { text: 'origin pool exhausted, need eyes', displayName: 'Dana Ops' },
  };

  it('a pinned row appears in the record with its text, author, and who pinned it', () => {
    const d = buildPostmortem(INC, [...populated(), CHAT_MSG, pin(30, 31, { displayName: 'Dana Ops' })]);
    expect(d.pinned?.entries).toEqual([
      expect.objectContaining({
        targetSeq: 30,
        text: 'origin pool exhausted, need eyes',
        author: 'Dana Ops',
        pinnedBy: 'Dana Ops',
        gated: false,
      }),
    ]);
  });

  it('an un-pinned row (remove: true) does not appear', () => {
    const events = [
      ...populated(),
      CHAT_MSG,
      pin(30, 31, { displayName: 'Dana Ops' }),
      pin(30, 32, { remove: true }),
    ];
    expect(buildPostmortem(INC, events).pinned).toBeUndefined();
  });

  it('an un-admitted staged claim never contributes its raw text — the gate holds here too', () => {
    const staged = stagedEvent(
      { claimClass: 'causal', statement: 'a claim nobody ever admitted', actor: DANA },
      '2026-07-23T10:10:00Z',
    );
    const stagedEv: ScribeEvent = { seq: 40, type: staged.type, payload: staged.payload };
    const d = buildPostmortem(INC, [...populated(), stagedEv, pin(40, 41, { displayName: 'Dana Ops' })]);
    expect(d.pinned?.entries).toHaveLength(1);
    const entry = d.pinned!.entries[0];
    expect(entry.gated).toBe(true);
    expect(entry.text).toBe(PINNED_GATED_TEXT);
    expect(entry.text).not.toContain('a claim nobody ever admitted');
    expect(entry.author).toBeUndefined();
    // The pinned section itself never carries the raw statement — unlike the
    // segregated, clearly-labeled `consideredNotAdmitted`/`mainContext`
    // appendices, which show unadmitted claim content ON PURPOSE (that is
    // their whole point) but are never mistaken for a finding.
    expect(JSON.stringify(d.pinned)).not.toContain('a claim nobody ever admitted');
  });

  it('a pinned claim that WAS admitted shows its text — the gate only withholds the un-admitted', () => {
    const staged = stagedEvent(
      { claimClass: 'causal', statement: 'origin regression confirmed', actor: DANA },
      '2026-07-23T10:10:00Z',
    );
    const stagedEv: ScribeEvent = { seq: 50, type: staged.type, payload: staged.payload };
    const admitted = admittedEvent({ claimSeq: 50, trigger: 'bar-met', actor: DANA }, '2026-07-23T10:11:00Z');
    const admittedEv: ScribeEvent = { seq: 51, type: admitted.type, payload: admitted.payload };
    const d = buildPostmortem(INC, [
      ...populated(),
      stagedEv,
      admittedEv,
      pin(50, 52, { displayName: 'Dana Ops' }),
    ]);
    const entry = d.pinned!.entries[0];
    expect(entry.gated).toBe(false);
    expect(entry.text).toBe('origin regression confirmed');
    expect(entry.author).toBe('Dana Ops');
  });

  it('no pins at all renders no section', () => {
    expect(buildPostmortem(INC, populated()).pinned).toBeUndefined();
  });
});
