// synthetic.spec.ts: specs/20261002-second-brain-learning-cycle (FR-007,
// review round R10). The ONE predicate for "this room is not a real
// incident", shared by the learning pass, the room-open offer and Beacon's
// citation write.
import { isSyntheticRoom } from '../src/synthetic';

describe('isSyntheticRoom', () => {
  it('the guided demo and the Demo sandbox: demo.marked with synthetic true', () => {
    expect(isSyntheticRoom([{ seq: 4, type: 'demo.marked', payload: { synthetic: true } }])).toBe(true);
    // The sandbox reuses the marker and adds its own payload beside it.
    expect(isSyntheticRoom([{ seq: 4, type: 'demo.marked', payload: { synthetic: true, practice: { scenario: 'cascade' } } }])).toBe(true);
  });

  it('a sandbox room before its marker lands: the opening alert at seq 0 says synthetic', () => {
    expect(isSyntheticRoom([{ seq: 0, type: 'incident.triggered', payload: { source: 'sandbox', synthetic: true } }])).toBe(true);
  });

  it('a real incident, and markers that do not say synthetic', () => {
    expect(isSyntheticRoom([{ seq: 0, type: 'incident.triggered', payload: { source: 'datadog' } }, { seq: 1, type: 'chat.message', payload: { text: 'synthetic: true' } }])).toBe(false);
    expect(isSyntheticRoom([{ seq: 2, type: 'demo.marked', payload: { synthetic: false } }])).toBe(false);
    expect(isSyntheticRoom([{ seq: 2, type: 'selfmon.marked', payload: { selfMonitoring: true } }])).toBe(false);
    expect(isSyntheticRoom([])).toBe(false);
  });

  it('a later incident.triggered row is not the opening alert, and practice.marked alone is not a marker', () => {
    expect(isSyntheticRoom([{ seq: 9, type: 'incident.triggered', payload: { synthetic: true } }])).toBe(false);
    expect(isSyntheticRoom([{ seq: 2, type: 'practice.marked', payload: {} }])).toBe(false);
  });
});
