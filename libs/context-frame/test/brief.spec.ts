// brief.spec.ts — feature 116, US1. assembleFrame() composes existing
// judgments (projectVetting/projectClaims/classifyClaims/projectTracks)
// correctly, including the gate-off trap classifyClaims itself documents.
import { stagedEvent, positionEvent, type ActorRef } from '@landfall/vetting';
import { buildFastStabilization, trackProposedEvent } from '@landfall/dual-track';
import { assembleFrame, type AssembleFrameOptions } from '../src/brief';
import type { FrameEvent, FrameIncidentSummary, FrameParticipant } from '../src/types';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): FrameEvent {
  return { seq: seq++, type: b.type, payload: b.payload };
}
const T = (m: number): string => new Date(Date.UTC(2026, 7, 15, 9, m, 0)).toISOString();

beforeEach(() => {
  seq = 0;
});

const summary: FrameIncidentSummary = {
  title: '[core-api] Log volume above expected on dev',
  severity: 'sev2',
  status: 'open',
  alertSource: 'datadog',
  alertEntity: { kind: 'service', id: 'core-api' },
};
const noParticipants: FrameParticipant[] = [];
const baseOpts = (gateEnabled: boolean): AssembleFrameOptions => ({
  gate: { gateEnabled },
  incident: summary,
  incidentOpen: true,
  nowIso: T(20),
  freshnessMs: 3_000,
  version: 1,
  asOfSeq: seq,
});

describe('assembleFrame — incident summary (US1)', () => {
  it('carries the recorded title/severity/status/alertSource through untouched', () => {
    const frame = assembleFrame([], noParticipants, baseOpts(false));
    expect(frame.incident).toEqual(summary);
  });

  it('a manually-declared incident with no alert produces nulls, not a fabricated value', () => {
    const bare: FrameIncidentSummary = { title: null, severity: null, status: 'open', alertSource: null, alertEntity: null };
    const frame = assembleFrame([], noParticipants, { ...baseOpts(false), incident: bare });
    expect(frame.incident.title).toBeNull();
    expect(frame.incident.severity).toBeNull();
  });

  it('a zero-finding incident produces an honestly-empty brief', () => {
    const frame = assembleFrame([], noParticipants, baseOpts(true));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toEqual([]);
    expect(frame.brief.open).toEqual([]);
  });
});

describe('assembleFrame — established vs open (US1, research.md D7)', () => {
  it('an admitted claim (gate on) is established, attributed to its author', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established).toHaveLength(1);
    expect(frame.brief.established[0]).toMatchObject({ seq: 0, by: 'Dana Ops', statement: 'origin pool unhealthy on 3 hosts' });
    expect(frame.brief.workingTheory).toEqual([]);
  });

  it('THE GATE-OFF TRAP: with the gate off (the shipped default), the same staged claim is NOT established', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy on 3 hosts', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(false));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toHaveLength(1);
    expect(frame.brief.workingTheory[0]).toMatchObject({ seq: 0, basis: 'gate-disabled' });
  });

  it('an under-corroborated staged claim (gate on) is working-theory, not established', () => {
    const events: FrameEvent[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused the 5xx spike', actor: dana }, T(5))),
    ];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.established).toEqual([]);
    expect(frame.brief.workingTheory).toHaveLength(1);
  });
});

describe('assembleFrame — open remediation (US1, projectTracks reuse)', () => {
  it('an open fast-stabilization proposal appears in brief.open, attributed and citable', () => {
    const proposal = buildFastStabilization({
      remediationId: 'r1',
      actionType: 'deploy.rollback',
      description: 'Roll back the origin deploy to the last known-good revision.',
      dryRunPreview: 'aws deploy rollback --dry-run',
      blastRadius: 'origin fleet only',
      undo: 'redeploy the current revision',
    });
    const events: FrameEvent[] = [wrap(trackProposedEvent('r1', proposal, T(5)))];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.open).toHaveLength(1);
    expect(frame.brief.open[0]).toMatchObject({
      seq: 0,
      statement: 'Roll back the origin deploy to the last known-good revision.',
    });
  });

  it('an honest "no safe action" proposal (kind: none) does NOT appear as an open item', () => {
    const proposal = buildFastStabilization({ remediationId: 'r1', kind: 'none' });
    const events: FrameEvent[] = [wrap(trackProposedEvent('r1', proposal, T(5)))];
    const frame = assembleFrame(events, noParticipants, baseOpts(true));
    expect(frame.brief.open).toEqual([]);
  });
});

describe('assembleFrame — `disproved`, the gap T083 closed', () => {
  const ruledOut = (lineKey: string, statement: string): FrameEvent =>
    wrap({
      type: 'line.ruled_out',
      payload: {
        claimId: `claim-${lineKey}`,
        lineKey,
        statement,
        humanActorId: 'u-ravi',
        displayName: 'Ravi IC',
        basis: 'human',
      },
    });

  it('folds `line.ruled_out` into `disproved`, with the words and the name', () => {
    // Until this event existed, `disproved` was ALWAYS `[]` and this file's own
    // header said so — which made FR-019's `own-line-ruled-out` interrupt and
    // ALL of FR-023's exclusionary-first ordering inert.
    const frame = assembleFrame(
      [ruledOut('origin-rollback', 'the 5xx predates the rollback by 11 minutes')],
      noParticipants,
      baseOpts(true),
    );
    expect(frame.brief.disproved).toHaveLength(1);
    expect(frame.brief.disproved[0]).toMatchObject({
      statement: 'the 5xx predates the rollback by 11 minutes',
      by: 'Ravi IC',
      basis: 'ruled-out-human',
    });
  });

  it('a WITHDRAWN claim is still not smuggled in — that decision stands', () => {
    // A withdrawn claim is its author changing their mind; an unadmitted one is
    // merely uncorroborated. Neither is the room saying "we checked, it is not
    // this", which is the only thing a reader may safely stop re-deriving.
    const staged = wrap(
      stagedEvent({ claimClass: 'causal', statement: 'the CDN rollback caused it', actor: dana }, T(1)),
    );
    const frame = assembleFrame([staged], noParticipants, baseOpts(true));
    expect(frame.brief.disproved).toEqual([]);
    expect(frame.brief.workingTheory.length + frame.brief.established.length).toBe(1);
  });

  it('is unaffected by the admission gate — a disproof is a recorded fact, not a corroborated claim', () => {
    const events = [ruledOut('dns', 'resolvers were healthy throughout')];
    for (const gateEnabled of [true, false]) {
      expect(assembleFrame(events, noParticipants, baseOpts(gateEnabled)).brief.disproved).toHaveLength(1);
    }
  });
});
