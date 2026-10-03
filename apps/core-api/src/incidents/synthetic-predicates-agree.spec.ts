// Two features ask "did this incident never really happen?" from two libraries that
// must not depend on each other: `isSyntheticIncident` (@landfall/org-metrics, used by
// metrics, analytics, the incident list, comms, similar incidents and every Demo
// sandbox gate) and `isSyntheticRoom` (@landfall/org-memory, used by the learning
// pass, the room-open offer and Beacon's citation write). If they ever disagree, a demo
// room is either counted as real or learned from. This test holds them together.
import { isSyntheticIncident } from '@landfall/org-metrics';
import { isSyntheticRoom } from '@landfall/org-memory';

import { isSyntheticTimeline } from './incident-events';

type Ev = { seq: number; type: string; payload: Record<string, unknown> };
const tl = (...events: Array<[string, Record<string, unknown>]>): Ev[] => events.map(([type, payload], seq) => ({ seq, type, payload }));

const CASES: Array<[string, Ev[], boolean]> = [
  ['a real incident opened by a person', tl(['incident.opened', { title: 'Checkout 5xx' }]), false],
  ['a real incident opened by an alert', tl(['incident.triggered', { title: 'Checkout 5xx' }], ['severity.proposed', {}]), false],
  ['a real alert that says synthetic: false', tl(['incident.triggered', { synthetic: false }]), false],
  ['the first-run guided demo', tl(['incident.opened', { title: 'demo' }], ['demo.marked', { synthetic: true }]), true],
  ['a Demo sandbox room, marker landed', tl(['incident.triggered', { synthetic: true }], ['demo.marked', { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'r' } }]), true],
  ['a Demo sandbox room before its marker lands', tl(['incident.triggered', { synthetic: true, practice: { runId: 'r' } }]), true],
  ['a demo.marked that does not say synthetic', tl(['incident.opened', {}], ['demo.marked', { synthetic: false }]), false],
  ['an unrelated event carrying a synthetic field', tl(['incident.opened', {}], ['chat.message', { synthetic: true }]), false],
  ['an empty timeline', [], false],
];

describe('the synthetic-room predicates agree', () => {
  it.each(CASES)('%s', (_name, events, expected) => {
    expect(isSyntheticIncident(events)).toBe(expected);
    expect(isSyntheticRoom(events)).toBe(expected);
    expect(isSyntheticTimeline(events)).toBe(expected);
  });
});
