import { assertTemplatedDisclosure } from './a7-templated-disclosure';
import { ev, incident27RedRun } from './fixtures';

describe('A7 — templated-content disclosure (FR-014)', () => {
  it('FAILS against incident #27\'s real (post-T004) shape: the seq-70 chat reply is synthesized:false with no disclosure marker', () => {
    const result = assertTemplatedDisclosure(incident27RedRun());
    expect(result.verdict).toBe('fail');
    expect(result.evidence.seq).toBe(70);
    expect(result.shortfall).toContain('no disclosedAsTemplated marker');
  });

  it('PASSes (vacuously) when no synthesized:false events exist at all', () => {
    const run = incident27RedRun();
    run.events = run.events.filter((e) => e.type !== 'agent.message');
    const result = assertTemplatedDisclosure(run);
    expect(result.verdict).toBe('pass');
  });

  it('PASSes once the disclosure marker is present (Phase 5/US3\'s eventual fix, T034/T050a)', () => {
    const run = incident27RedRun();
    const msg = run.events.find((e) => e.type === 'agent.message')!;
    (msg.payload as Record<string, unknown>).disclosedAsTemplated = true;
    const result = assertTemplatedDisclosure(run);
    expect(result.verdict).toBe('pass');
  });

  it('a genuinely synthesized event (synthesized:true, or the field absent) is never flagged', () => {
    const run = incident27RedRun();
    const msg = run.events.find((e) => e.type === 'agent.message')!;
    delete (msg.payload as Record<string, unknown>).synthesized;
    const result = assertTemplatedDisclosure(run);
    expect(result.verdict).toBe('pass');
  });
});
