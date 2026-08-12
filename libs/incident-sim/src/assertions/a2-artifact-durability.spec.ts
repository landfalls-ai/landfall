import { assertArtifactDurability } from './a2-artifact-durability';
import { incident27RedRun } from './fixtures';

describe('A2 — artifact durability (FR-009)', () => {
  it('FAILS against incident #27\'s real shape: an errored upload_artifact call, no artifact.shared event, no durable record', () => {
    const result = assertArtifactDurability(incident27RedRun());
    expect(result.verdict).toBe('fail');
    expect(result.shortfall).toContain('no durable record of this upload exists anywhere');
  });

  it('PASSes when the upload succeeded and a matching artifact.shared event exists', () => {
    const run = incident27RedRun();
    const call = run.toolCallLog.find((c) => c.tool === 'upload_artifact')!;
    call.result = { text: 'shared' };
    run.events.push({ seq: 60, type: 'artifact.shared', payload: { artifactId: 'a1' }, occurredAt: '2026-08-11T22:45:00.000Z' });

    const result = assertArtifactDurability(run);
    expect(result.verdict).toBe('pass');
  });

  it('FAILS when the call looks successful but no artifact.shared event was appended (count mismatch)', () => {
    const run = incident27RedRun();
    const call = run.toolCallLog.find((c) => c.tool === 'upload_artifact')!;
    call.result = { text: 'shared' }; // claims success...
    // ...but no artifact.shared event pushed — durable record still missing.
    const result = assertArtifactDurability(run);
    expect(result.verdict).toBe('fail');
    expect(result.shortfall).toContain('durable record is missing');
  });
});
