import {
  candidateDismissedEvent,
  createdEvent,
  deriveCandidates,
  followUpLabel,
  isCandidateKey,
  JIRA_ISSUE_KEY_RE,
  jiraPushKey,
  normaliseText,
  type FollowUpEvent,
} from '../src';

const proposed = (seq: number, remediationId: string, description: string): FollowUpEvent => ({
  seq,
  type: 'remediation.proposed',
  payload: { remediationId, description, version: `v${seq}`, actionType: 'scale' },
});
const applied = (seq: number, remediationId: string, sourceSeq?: number): FollowUpEvent => ({
  seq,
  type: 'remediation.applied-externally',
  actorType: 'human',
  payload: { remediationId, ...(sourceSeq !== undefined ? { sourceSeq } : {}) },
});
const IMP = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const IMP2 = '0192a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';

describe('deriveCandidates', () => {
  it('offers unapplied suggestions and open improvements, with their keys', () => {
    const c = deriveCandidates(
      [proposed(3, 'r1', 'Raise the pool size'), proposed(5, 'r2', 'Roll back the deploy'), applied(6, 'r2', 5)],
      [
        { id: IMP, title: 'Alert on pool saturation', status: 'open' },
        { id: IMP2, title: 'Already done', status: 'done' },
      ],
    );
    expect(c).toEqual([
      { candidateKey: 'suggestion:3', text: 'Raise the pool size', source: { kind: 'suggestion', ref: 'suggestion:3' } },
      { candidateKey: `improvement:${IMP}`, text: 'Alert on pool saturation', source: { kind: 'improvement', ref: `improvement:${IMP}` } },
    ]);
  });

  it('offers one candidate per suggestion: the newest version, keyed by its seq', () => {
    const c = deriveCandidates([proposed(3, 'r1', 'Raise pool to 50'), proposed(7, 'r1', 'Raise pool to 80')], []);
    expect(c).toEqual([expect.objectContaining({ candidateKey: 'suggestion:7', text: 'Raise pool to 80' })]);
  });

  it('a re-proposal after an applied record of an earlier version is offered again', () => {
    const c = deriveCandidates([proposed(3, 'r1', 'A'), applied(4, 'r1', 3), proposed(8, 'r1', 'B')], []);
    expect(c.map((x) => x.candidateKey)).toEqual(['suggestion:8']);
  });

  it('drops accepted, dismissed and text-duplicate candidates', () => {
    const events: FollowUpEvent[] = [
      proposed(1, 'r1', 'Raise the pool size'),
      proposed(2, 'r2', 'Roll back the deploy'),
      proposed(3, 'r3', '  ADD   a canary ') ,
      { seq: 4, type: 'followup.created', payload: createdEvent({ followUpId: 'f1', description: 'whatever', source: { kind: 'suggestion', ref: 'suggestion:1' } }).payload },
      { seq: 5, type: 'followup.candidate.dismissed', payload: candidateDismissedEvent('suggestion:2').payload },
      { seq: 6, type: 'followup.created', payload: createdEvent({ followUpId: 'f2', description: 'Add a canary', source: { kind: 'manual' } }).payload },
    ];
    expect(deriveCandidates(events, [{ id: IMP, title: 'Roll back the deploy', status: 'open' }])).toEqual([
      // the improvement's text matches only a DISMISSED candidate, not a follow-up, so it stays
      expect.objectContaining({ candidateKey: `improvement:${IMP}` }),
    ]);
  });

  it('offers the same text once even when both sources say it', () => {
    const c = deriveCandidates([proposed(1, 'r1', 'Alert on pool saturation')], [{ id: IMP, title: 'alert on pool  saturation', status: 'open' }]);
    expect(c).toHaveLength(1);
  });

  it('ignores proposals with no description or id', () => {
    expect(deriveCandidates([{ seq: 1, type: 'remediation.proposed', payload: { remediationId: 'r1' } }], [])).toEqual([]);
  });
});

describe('helpers', () => {
  it('normalises case and whitespace', () => {
    expect(normaliseText('  A\n b\tC ')).toBe('a b c');
  });
  it('recognises candidate keys by shape only', () => {
    expect(isCandidateKey('suggestion:12')).toBe(true);
    expect(isCandidateKey(`improvement:${IMP}`)).toBe(true);
    expect(isCandidateKey('suggestion:x')).toBe(false);
    expect(isCandidateKey('anything')).toBe(false);
  });
  it('builds the label and attempt keys', () => {
    expect(followUpLabel('abc')).toBe('landfall-fu-abc');
    expect(jiraPushKey('abc', 2)).toBe('followup:abc:jira:2');
  });
  it('accepts only Jira-shaped issue keys', () => {
    expect(JIRA_ISSUE_KEY_RE.test('OPS-123')).toBe(true);
    expect(JIRA_ISSUE_KEY_RE.test('A_B2-1')).toBe(true);
    expect(JIRA_ISSUE_KEY_RE.test('ops-1')).toBe(false);
    expect(JIRA_ISSUE_KEY_RE.test('OPS-1 <script>')).toBe(false);
    expect(JIRA_ISSUE_KEY_RE.test('https://evil/OPS-1')).toBe(false);
  });
});
