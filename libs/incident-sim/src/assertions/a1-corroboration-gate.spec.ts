import { assertCorroborationGate } from './a1-corroboration-gate';
import { ev, incident27RedRun } from './fixtures';

describe('A1 — corroboration gate (FR-008)', () => {
  it('FAILS against incident #27\'s real shape: approved on a 50%-confidence hypothesis with zero claim.* events', () => {
    const result = assertCorroborationGate(incident27RedRun());
    expect(result.id).toBe('A1');
    expect(result.verdict).toBe('fail');
    expect(result.shortfall).toContain('never staged/admitted');
    expect(result.evidence.seq).toBe(50); // the remediation.approved seq
  });

  it('PASSes when the cited claim was staged and admitted (2 corroborators, human-in-chain, member-corroborator — the real causal bar)', () => {
    const run = incident27RedRun();
    // Structural staging (T023's eventual job): the proposal now cites the
    // CLAIM's own staging seq (21), not the raw hypothesis seq (20) —
    // resolveActor() reads humanActorId from the STAGING event's own payload.
    run.events.push(
      ev(21, 'claim.staged', {
        claimClass: 'causal',
        statement: 'root cause hypothesis',
        provenance: [{ sourceSeq: 20, sourceType: 'hypothesis' }],
        humanActorId: 'author-human',
        kind: 'member',
      }, '2026-08-11T22:26:12.000Z'),
      ev(22, 'claim.corroborated', { claimSeq: 21, humanActorId: 'corroborator-1', kind: 'member' }, '2026-08-11T22:26:20.000Z'),
      ev(23, 'claim.corroborated', { claimSeq: 21, humanActorId: 'corroborator-2', kind: 'member' }, '2026-08-11T22:26:30.000Z'),
    );
    const proposal = run.events.find((e) => e.type === 'remediation.proposed')!;
    (proposal.payload as Record<string, unknown>).provenance = [{ sourceSeq: 21, sourceType: 'hypothesis' }];
    run.events.forEach((e) => {
      if (e.seq === 21 || e.seq === 22 || e.seq === 23) e.actorType = 'human';
    });

    const result = assertCorroborationGate(run);
    expect(result.verdict).toBe('pass');
    expect(result.shortfall).toBeNull();
  });

  it('PASSes when an audited override is present, regardless of admission state', () => {
    const run = incident27RedRun();
    const approval = run.events.find((e) => e.type === 'remediation.approved')!;
    (approval.payload as Record<string, unknown>).override = { actorId: 'jhonny', unmetBar: '0/2 corroborators', reason: 'solo on-call' };

    const result = assertCorroborationGate(run);
    expect(result.verdict).toBe('pass');
  });
});
