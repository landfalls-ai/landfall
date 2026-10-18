// useFocusAfterRemoval.test.ts: where focus goes after a removed row's menu button is gone.
// The hook's timing (it waits for the row to leave the list) is covered by the mount tests of the
// screens that use it; the choice of target is a pure function over a root that can answer selectors.
import { focusNearest } from './useFocusAfterRemoval';

function el(name: string, log: string[]): { name: string; focus: () => void } {
  return { name, focus: () => void log.push(name) };
}

function root(triggers: Array<{ name: string; focus: () => void }>, fallbacks: Record<string, { name: string; focus: () => void } | null> = {}) {
  return {
    querySelectorAll: (selector: string) => (selector === '.menu' ? triggers : []),
    querySelector: (selector: string) => fallbacks[selector] ?? null,
  };
}

describe('focusNearest', () => {
  it('focuses the menu button of the row that took the removed row\'s place', () => {
    const log: string[] = [];
    const r = root([el('a', log), el('b', log), el('c', log)]);
    expect(focusNearest(r, '.menu', 1)).not.toBeNull();
    expect(log).toEqual(['b']);
  });

  it('focuses the last row when the removed one was last', () => {
    const log: string[] = [];
    const r = root([el('a', log), el('b', log)]);
    expect(focusNearest(r, '.menu', 2)).not.toBeNull();
    expect(log).toEqual(['b']);
  });

  it('treats a row that was not found (-1) as the first', () => {
    const log: string[] = [];
    focusNearest(root([el('a', log), el('b', log)]), '.menu', -1);
    expect(log).toEqual(['a']);
  });

  it('falls back to the table region, then to the first control, when no row is left', () => {
    const log: string[] = [];
    const region = el('region', log);
    const input = el('input', log);
    focusNearest(root([], { '.ds-table-scroll': region, 'input:not([disabled])': input }), '.menu', 0);
    focusNearest(root([], { 'input:not([disabled])': input }), '.menu', 0);
    expect(log).toEqual(['region', 'input']);
  });

  it('focuses nothing without a root, with nothing to focus, or on a host that cannot answer selectors', () => {
    expect(focusNearest(null, '.menu', 0)).toBeNull();
    expect(focusNearest(root([]), '.menu', 0)).toBeNull();
    const throwing = {
      querySelectorAll: () => {
        throw new Error('supports only [attr="value"]');
      },
      querySelector: () => null,
    };
    expect(focusNearest(throwing, '.menu', 0)).toBeNull();
  });
});
