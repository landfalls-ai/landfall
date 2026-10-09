import { EMPTY_OVERRIDES, loadOverrides, overridesKey, pruneOverrides, saveOverrides, withOverride, withoutOverride } from './canvasOverrides';

const NOW = Date.parse('2026-09-21T12:00:00Z');
const W1 = { from: '2026-09-21T10:00:00.000Z', to: '2026-09-21T10:15:00.000Z' };
const W2 = { from: '2026-09-21T09:00:00.000Z', to: '2026-09-21T11:00:00.000Z' };

describe('canvasOverrides (R4, data-model §2)', () => {
  it('key is namespaced per slug, incident and scope', () => {
    expect(overridesKey('acme', 'i-1', 'shared')).toBe('landfall.warroom.canvasOverrides.acme.i-1.shared');
  });

  it('round trips through storage', () => {
    const key = overridesKey('acme', 'i-1', 'shared');
    let o = withOverride(EMPTY_OVERRIDES, 'a', W1);
    o = withOverride(o, 'b', W2);
    saveOverrides(key, o);
    expect(loadOverrides(key, NOW)).toEqual({ v: 1, windows: { a: W1, b: W2 } });
    saveOverrides(key, withoutOverride(o, 'a'));
    expect(loadOverrides(key, NOW).windows).toEqual({ b: W2 });
  });

  it('withOverride replaces; withoutOverride removes; both are no-ops when unchanged', () => {
    const o = withOverride(EMPTY_OVERRIDES, 'a', W1);
    expect(withOverride(o, 'a', W1)).toBe(o);
    expect(withOverride(o, 'a', W2).windows.a).toEqual(W2);
    expect(withoutOverride(o, 'zzz')).toBe(o);
    expect(withoutOverride(o, 'a')).toEqual({ v: 1, windows: {} });
    expect(o.windows.a).toEqual(W1);
  });

  it('prune drops ids that are not on the canvas', () => {
    const o = { v: 1 as const, windows: { a: W1, gone: W2, b: W1 } };
    expect(pruneOverrides(o, ['b', 'a', 'c']).windows).toEqual({ a: W1, b: W1 });
    const same = { v: 1 as const, windows: { a: W1 } };
    expect(pruneOverrides(same, ['a'])).toBe(same);
  });

  it('prune against an empty canvas is a no-op (empty = not loaded yet)', () => {
    const o = { v: 1 as const, windows: { a: W1 } };
    expect(pruneOverrides(o, [])).toBe(o);
  });

  it('an invalid window is dropped on load, the valid ones kept', () => {
    const key = overridesKey('acme', 'i-2', 'shared');
    window.localStorage.setItem(
      key,
      JSON.stringify({
        v: 1,
        windows: {
          ok: W1,
          reversed: { from: W1.to, to: W1.from },
          future: { from: '2026-09-21T12:00:00.000Z', to: '2026-09-21T13:00:00.000Z' },
          garbage: { from: 'nope', to: 'nah' },
          shape: { lookback: '15m' },
          notObject: 'x',
        },
      }),
    );
    expect(loadOverrides(key, NOW).windows).toEqual({ ok: W1 });
  });

  it('corrupt JSON, a wrong version or a non-object windows map load as empty', () => {
    const key = overridesKey('acme', 'i-3', 'shared');
    window.localStorage.setItem(key, '{not json');
    expect(loadOverrides(key, NOW)).toEqual({ v: 1, windows: {} });
    window.localStorage.setItem(key, JSON.stringify({ v: 2, windows: { a: W1 } }));
    expect(loadOverrides(key, NOW)).toEqual({ v: 1, windows: {} });
    window.localStorage.setItem(key, JSON.stringify({ v: 1, windows: [W1] }));
    expect(loadOverrides(key, NOW)).toEqual({ v: 1, windows: {} });
    expect(loadOverrides(overridesKey('acme', 'never', 'shared'), NOW)).toEqual({ v: 1, windows: {} });
  });
});
