// synthetic.ts: the one predicate for "this room is not a real incident"
// (specs/20261002-second-brain-learning-cycle, FR-007).
//
// A synthetic room's findings are scripted, so nothing about the organization
// memory may rest on one: it is not learned from, no belief is offered to it,
// and nothing it "consults" is recorded as a use. Three callers ask this
// question (the learning pass, the room-open offer, Beacon's citation write)
// and they must never disagree, so they all ask it here.
//
// Two markers, either is enough:
//   - `demo.marked { synthetic: true }`: the first-run guided demo and the
//     Demo sandbox (which reuses the marker, with its own `practice` payload).
//   - the opening `incident.triggered { synthetic: true }` at seq 0: the Demo
//     sandbox creates its room before its marker lands, and a reactor that
//     runs in between must already see the room for what it is.
export function isSyntheticRoom(events: ReadonlyArray<{ seq?: number; type?: string; payload?: unknown }>): boolean {
  return events.some((e) => {
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    if (e.type === 'demo.marked') return payload['synthetic'] === true;
    if (e.type === 'incident.triggered') return (e.seq === undefined || e.seq === 0) && payload['synthetic'] === true;
    return false;
  });
}
