import { REMEDIATION_WIDGET_ID } from '../suggestions';
import { STATUS_WIDGET_ID } from '../../widgets/statusOverlay';
import { EMPTY_HIDDEN, NEVER_HIDDEN, hiddenKey, loadHidden, pruneHidden, saveHidden, withHidden, withoutHidden } from './canvasHidden';

describe('canvasHidden (R5, data-model §3)', () => {
  it('key is namespaced per slug, incident and scope', () => {
    expect(hiddenKey('acme', 'i-1', 'shared')).toBe('landfall.warroom.canvasHidden.acme.i-1.shared');
  });
  it('round trips through storage', () => {
    const key = hiddenKey('acme', 'i-1', 'shared');
    let h = withHidden(EMPTY_HIDDEN, 'a');
    h = withHidden(h, 'b');
    h = withHidden(h, 'a');
    saveHidden(key, h);
    expect(loadHidden(key)).toEqual({ v: 1, ids: ['a', 'b'] });
    saveHidden(key, withoutHidden(h, 'a'));
    expect(loadHidden(key).ids).toEqual(['b']);
  });
  it('prune drops ids that are not on the canvas', () => {
    const h = { v: 1 as const, ids: ['a', 'gone', 'b'] };
    expect(pruneHidden(h, ['b', 'a', 'c']).ids).toEqual(['a', 'b']);
  });
  it('the status and remediation cards are never hidden', () => {
    expect(NEVER_HIDDEN).toEqual([STATUS_WIDGET_ID, REMEDIATION_WIDGET_ID]);
    expect(withHidden(EMPTY_HIDDEN, STATUS_WIDGET_ID)).toBe(EMPTY_HIDDEN);
    const key = hiddenKey('acme', 'i-2', 'shared');
    saveHidden(key, { v: 1, ids: [STATUS_WIDGET_ID, 'a', REMEDIATION_WIDGET_ID] });
    expect(JSON.parse(window.localStorage.getItem(key) as string)).toEqual({ v: 1, ids: ['a'] });
    window.localStorage.setItem(key, JSON.stringify({ v: 1, ids: [REMEDIATION_WIDGET_ID, 'a'] }));
    expect(loadHidden(key).ids).toEqual(['a']);
    expect(pruneHidden({ v: 1, ids: [STATUS_WIDGET_ID, 'a'] }, [STATUS_WIDGET_ID, 'a']).ids).toEqual(['a']);
  });
  it('corrupt or wrong-version values load as empty', () => {
    window.localStorage.setItem('k', '{not json');
    expect(loadHidden('k')).toEqual({ v: 1, ids: [] });
    window.localStorage.setItem('k', JSON.stringify({ v: 2, ids: ['a'] }));
    expect(loadHidden('k').ids).toEqual([]);
    window.localStorage.setItem('k', JSON.stringify({ v: 1, ids: 'a' }));
    expect(loadHidden('k').ids).toEqual([]);
    window.localStorage.setItem('k', JSON.stringify({ v: 1, ids: ['a', 3, null] }));
    expect(loadHidden('k').ids).toEqual(['a']);
    expect(loadHidden('missing').ids).toEqual([]);
  });
});
