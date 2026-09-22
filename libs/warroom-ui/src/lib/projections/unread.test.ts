import type { IncidentEvent } from '../../api/incidents';
import { firstUnreadSeq, lastSeenKey, readLastSeen, writeLastSeen } from './unread';

const ev = (seq: number): IncidentEvent => ({ seq, type: 'chat.message', payload: {} });

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
}

const g = globalThis as { localStorage?: unknown };

describe('lastSeenKey', () => {
  it('is namespaced per incident', () => {
    expect(lastSeenKey('inc-1')).toBe('landfall.warroom.lastSeen.inc-1');
  });
});

describe('readLastSeen / writeLastSeen', () => {
  const original = g.localStorage;
  afterEach(() => {
    if (original === undefined) delete g.localStorage;
    else g.localStorage = original;
  });

  it('round-trips through storage and never lowers the value', () => {
    g.localStorage = new MemoryStorage();
    expect(readLastSeen('a')).toBeNull();
    writeLastSeen('a', 12);
    expect(readLastSeen('a')).toBe(12);
    writeLastSeen('a', 7);
    expect(readLastSeen('a')).toBe(12);
    writeLastSeen('a', 30);
    expect(readLastSeen('a')).toBe(30);
    expect(readLastSeen('b')).toBeNull();
  });

  it('ignores a malformed stored value and a bad seq', () => {
    const s = new MemoryStorage();
    s.setItem(lastSeenKey('a'), 'nope');
    g.localStorage = s;
    expect(readLastSeen('a')).toBeNull();
    writeLastSeen('a', Number.NaN);
    writeLastSeen('a', -1);
    expect(readLastSeen('a')).toBeNull();
  });

  it('is a silent no-op when storage is absent', () => {
    delete g.localStorage;
    expect(readLastSeen('a')).toBeNull();
    expect(() => writeLastSeen('a', 1)).not.toThrow();
  });

  it('is a silent no-op when storage throws', () => {
    Object.defineProperty(g, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    expect(readLastSeen('a')).toBeNull();
    expect(() => writeLastSeen('a', 1)).not.toThrow();
    delete g.localStorage;
  });
});

describe('firstUnreadSeq', () => {
  const events = [ev(1), ev(2), ev(5), ev(9)];
  it('returns the first seq newer than lastSeen', () => {
    expect(firstUnreadSeq(events, 2)).toBe(5);
    expect(firstUnreadSeq(events, 0)).toBe(1);
    expect(firstUnreadSeq(events, 4)).toBe(5);
  });
  it('is null when everything was seen or there is no last-seen value', () => {
    expect(firstUnreadSeq(events, 9)).toBeNull();
    expect(firstUnreadSeq(events, 100)).toBeNull();
    expect(firstUnreadSeq(events, null)).toBeNull();
    expect(firstUnreadSeq([], 1)).toBeNull();
  });
  it('does not depend on input order and skips rows without a seq', () => {
    expect(firstUnreadSeq([ev(9), { type: 'x', payload: {} }, ev(5), ev(1)], 2)).toBe(5);
  });
});
