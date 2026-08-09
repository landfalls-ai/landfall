// state-machine.spec.ts — walks every transition in data-model.md's diagram
// and asserts no other transition is reachable (tasks.md T010).
import { nextStatus } from '../src/state-machine';
import type { MemoryEntryStatus, MemoryEventType } from '../src/types';

const ALL_STATUSES: (MemoryEntryStatus | null)[] = [null, 'active', 'conflicted', 'downgraded', 'deleted'];
const ALL_EVENTS: MemoryEventType[] = [
  'memory.entry.created',
  'memory.entry.revised',
  'memory.entry.conflict_flagged',
  'memory.entry.downgraded',
  'memory.entry.corrected',
  'memory.entry.deleted',
];

describe('nextStatus — the valid transitions', () => {
  it('created: only from no entry (null) to active', () => {
    expect(nextStatus(null, 'memory.entry.created')).toBe('active');
    for (const s of ALL_STATUSES.filter((s) => s !== null)) {
      expect(nextStatus(s, 'memory.entry.created')).toBeNull();
    }
  });

  it('revised: only active stays active', () => {
    expect(nextStatus('active', 'memory.entry.revised')).toBe('active');
    for (const s of ALL_STATUSES.filter((s) => s !== 'active')) {
      expect(nextStatus(s, 'memory.entry.revised')).toBeNull();
    }
  });

  it('conflict_flagged: only active becomes conflicted', () => {
    expect(nextStatus('active', 'memory.entry.conflict_flagged')).toBe('conflicted');
    for (const s of ALL_STATUSES.filter((s) => s !== 'active')) {
      expect(nextStatus(s, 'memory.entry.conflict_flagged')).toBeNull();
    }
  });

  it('downgraded: from active or conflicted, never reversible from downgraded itself', () => {
    expect(nextStatus('active', 'memory.entry.downgraded')).toBe('downgraded');
    expect(nextStatus('conflicted', 'memory.entry.downgraded')).toBe('downgraded');
    expect(nextStatus('downgraded', 'memory.entry.downgraded')).toBeNull();
    expect(nextStatus('deleted', 'memory.entry.downgraded')).toBeNull();
    expect(nextStatus(null, 'memory.entry.downgraded')).toBeNull();
  });

  it('corrected: resolves active/conflicted back to active; never revives downgraded/deleted', () => {
    expect(nextStatus('active', 'memory.entry.corrected')).toBe('active');
    expect(nextStatus('conflicted', 'memory.entry.corrected')).toBe('active');
    expect(nextStatus('downgraded', 'memory.entry.corrected')).toBeNull();
    expect(nextStatus('deleted', 'memory.entry.corrected')).toBeNull();
  });

  it('deleted: from anything that exists and is not already deleted', () => {
    for (const s of ['active', 'conflicted', 'downgraded'] as MemoryEntryStatus[]) {
      expect(nextStatus(s, 'memory.entry.deleted')).toBe('deleted');
    }
    expect(nextStatus('deleted', 'memory.entry.deleted')).toBeNull();
    expect(nextStatus(null, 'memory.entry.deleted')).toBeNull();
  });

  it('exhaustively: every (status, event) pair either matches the diagram or is null — no undocumented transition sneaks through', () => {
    const allowed = new Set([
      'null->memory.entry.created->active',
      'active->memory.entry.revised->active',
      'active->memory.entry.conflict_flagged->conflicted',
      'active->memory.entry.downgraded->downgraded',
      'conflicted->memory.entry.downgraded->downgraded',
      'active->memory.entry.corrected->active',
      'conflicted->memory.entry.corrected->active',
      'active->memory.entry.deleted->deleted',
      'conflicted->memory.entry.deleted->deleted',
      'downgraded->memory.entry.deleted->deleted',
    ]);
    for (const from of ALL_STATUSES) {
      for (const ev of ALL_EVENTS) {
        const to = nextStatus(from, ev);
        const key = `${from}->${ev}->${to}`;
        if (to === null) continue;
        expect(allowed.has(key)).toBe(true);
      }
    }
  });
});
