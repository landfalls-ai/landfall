import { WIDGET_TYPES, validateWidgetData, WIDGET_CATALOG, catalogSelfCheck, WIDGET_LIMITS } from '../src';

describe('widget data validators (closed contracts)', () => {
  it('every catalog example validates against its own type', () => {
    expect(catalogSelfCheck()).toEqual([]);
  });

  it('rejects unknown widget types and lists the known ones', () => {
    const r = validateWidgetData('gauge', {});
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain('geo');
  });

  it.each(WIDGET_TYPES)('%s: rejects an unexpected top-level key', (type) => {
    const data = { ...WIDGET_CATALOG[type].example, __html: '<script>' };
    const r = validateWidgetData(type, data);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toContain('unexpected key "__html"');
  });

  it('chart: rejects a point with a non-finite value and a series beyond the cap', () => {
    expect(validateWidgetData('chart', { series: [{ label: 'a', points: [{ t: 'x', v: NaN }] }] }).ok).toBe(false);
    const many = { series: Array.from({ length: WIDGET_LIMITS.MAX_SERIES + 1 }, (_, i) => ({ label: String(i), points: [] })) };
    expect(validateWidgetData('chart', many).errors[0]).toContain('cap');
  });

  it('table: accepts primitive and toned cells, rejects other objects', () => {
    const cols = [{ key: 'a', label: 'A', type: 'status' }];
    expect(validateWidgetData('table', { columns: cols, rows: [{ a: 502 }, { a: { v: 'ok', tone: 'good' } }] }).ok).toBe(true);
    expect(validateWidgetData('table', { columns: cols, rows: [{ a: { html: 'x' } }] }).ok).toBe(false);
    expect(validateWidgetData('table', { columns: [{ key: 'a', label: 'A', type: 'html' }], rows: [] }).ok).toBe(false);
  });

  it('geo: place is required, coordinates are range-checked, tone is closed', () => {
    expect(validateWidgetData('geo', { points: [{ place: 'eu-west-1' }] }).ok).toBe(true);
    expect(validateWidgetData('geo', { points: [{ place: '' }] }).ok).toBe(false);
    expect(validateWidgetData('geo', { points: [{ place: 'x', lat: 91 }] }).ok).toBe(false);
    expect(validateWidgetData('geo', { points: [{ place: 'x', tone: 'purple' }] }).ok).toBe(false);
  });

  it('codeFinding: is a first-class validated type (it used to be renderer-only)', () => {
    expect(validateWidgetData('codeFinding', WIDGET_CATALOG.codeFinding.example).ok).toBe(true);
    expect(validateWidgetData('codeFinding', { codeRef: { owner: 'a', repo: 'b', ref: 'c', permalink: 'javascript:alert(1)' }, snippet: { lines: [], startLine: 1 } }).ok).toBe(false);
  });

  it('stat: legacy minimal payload still validates', () => {
    expect(validateWidgetData('stat', { value: 1 }).ok).toBe(true);
    expect(validateWidgetData('stat', { value: 1, trend: 'sideways' }).ok).toBe(false);
  });
});
