import { loadSeen, markerFor, saveSeen, seenStorageKey, unseenSince, unseenText } from './seen';
import { view } from './fixtures';

class MemoryStorage {
  private readonly m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, v);
  }
}

describe('seen marker (per-viewer notification state)', () => {
  it('a first visit reports nothing unseen; the waiting count is the standing signal', () => {
    expect(unseenSince(view, null)).toEqual({ entered: 0, removed: 0, waiting: 0, total: 0 });
  });

  it('after marking the current view seen, nothing is unseen', () => {
    expect(unseenSince(view, markerFor(view)).total).toBe(0);
  });

  it('a change after the marker counts: entries, removals and new waiting items', () => {
    const marker = { changeSeq: 0, waitingKeys: [] };
    const u = unseenSince(view, marker);
    expect(u.entered).toBe(
      view.transitions.filter((t) => t.kind === 'entered' || t.kind === 'restored').length,
    );
    expect(u.removed).toBe(view.transitions.filter((t) => t.kind === 'removed').length);
    expect(u.waiting).toBe(view.items.filter((i) => i.state === 'waiting').length);
    expect(u.total).toBe(u.entered + u.removed + u.waiting);
    expect(unseenText(u)).toContain('waiting for a vote');
    expect(unseenText(u)).toContain('accepted into the shared context');
  });

  it('with an actionable set, a waiting finding the viewer cannot act on is not unseen (2026-09-13)', () => {
    const marker = { changeSeq: 0, waitingKeys: [] };
    const all = unseenSince(view, marker).waiting;
    const waitingFindings = view.items.filter(
      (i) => i.state === 'waiting' && i.ref.kind === 'finding',
    ).length;
    const none = unseenSince(view, marker, { actionableFindingSeqs: new Set<number>() });
    expect(none.waiting).toBe(all - waitingFindings);
    const one = view.items.find((i) => i.state === 'waiting' && i.ref.kind === 'finding')!;
    const seq = one.ref.kind === 'finding' ? one.ref.seq : -1;
    expect(unseenSince(view, marker, { actionableFindingSeqs: new Set([seq]) }).waiting).toBe(
      all - waitingFindings + 1,
    );
  });

  it('round-trips through storage and tolerates garbage', () => {
    const s = new MemoryStorage();
    saveSeen('acme', 'inc-1', markerFor(view), s);
    expect(loadSeen('acme', 'inc-1', s)).toEqual(markerFor(view));
    s.setItem(seenStorageKey('acme', 'inc-2'), '{not json');
    expect(loadSeen('acme', 'inc-2', s)).toBeNull();
    expect(loadSeen('acme', 'inc-3', s)).toBeNull();
  });
});
