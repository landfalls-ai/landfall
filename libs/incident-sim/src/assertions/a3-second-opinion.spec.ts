import { assertSecondOpinion } from './a3-second-opinion';
import { ev, incident27RedRun } from './fixtures';

describe('A3 — no approval before a second opinion (FR-010, independent of A1)', () => {
  it('PASSes (vacuously) against incident #27\'s real shape: no claim was ever staged, so there is nothing for A3 to find wrong — A1 covers the missing-claim case', () => {
    // A3 deliberately only fires once a claim EXISTS; "no claim at all" is A1's
    // job. This is the documented split in a3-second-opinion.ts.
    const result = assertSecondOpinion(incident27RedRun());
    expect(result.verdict).toBe('pass');
  });

  it('FAILS when a claim was staged but nobody but its author ever took a position on it', () => {
    const run = incident27RedRun();
    run.events.push(
      ev(21, 'claim.staged', { claimClass: 'causal', statement: 'x', provenance: [{ sourceSeq: 20, sourceType: 'hypothesis' }], humanActorId: 'author-human', kind: 'member' }),
    );
    const proposal = run.events.find((e) => e.type === 'remediation.proposed')!;
    (proposal.payload as Record<string, unknown>).provenance = [{ sourceSeq: 21, sourceType: 'hypothesis' }];
    run.events.forEach((e) => {
      if (e.seq === 21) e.actorType = 'human';
    });

    const result = assertSecondOpinion(run);
    expect(result.verdict).toBe('fail');
    expect(result.shortfall).toContain('zero non-authoring positions');
  });

  it('PASSes when a distinct participant corroborated (or contested) the claim', () => {
    const run = incident27RedRun();
    run.events.push(
      ev(21, 'claim.staged', { claimClass: 'causal', statement: 'x', provenance: [{ sourceSeq: 20, sourceType: 'hypothesis' }], humanActorId: 'author-human', kind: 'member' }),
      ev(22, 'claim.corroborated', { claimSeq: 21, humanActorId: 'someone-else', kind: 'member' }),
    );
    const proposal = run.events.find((e) => e.type === 'remediation.proposed')!;
    (proposal.payload as Record<string, unknown>).provenance = [{ sourceSeq: 21, sourceType: 'hypothesis' }];
    run.events.forEach((e) => {
      if (e.seq === 21 || e.seq === 22) e.actorType = 'human';
    });

    const result = assertSecondOpinion(run);
    expect(result.verdict).toBe('pass');
  });
});
