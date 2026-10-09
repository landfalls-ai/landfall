import type { ChartSeries, GeoPoint } from '@landfall/widget-catalog';
import { describeOneSeries, describePlaces, describeSeries } from './describe';

const pts = (vs: number[], startHour = 1): ChartSeries['points'] =>
  vs.map((v, i) => ({ t: `2026-09-21T${String(startHour + i).padStart(2, '0')}:00:00Z`, v }));

const series = (label: string, vs: number[], unit?: string): ChartSeries => ({ label, ...(unit ? { unit } : {}), points: pts(vs) });

describe('describeOneSeries', () => {
  it('gives the range, the peak time and the latest value', () => {
    const d = describeOneSeries(series('5xx', [1, 9, 3], '%'));
    expect(d).toContain('5xx');
    expect(d).toContain('from 1%');
    expect(d).toContain('to 9%');
    expect(d).toContain('latest 3%');
    expect(d).toMatch(/peaking at \d\d:\d\d/);
  });

  it('says a flat series is flat, and does not invent a peak', () => {
    const d = describeOneSeries(series('steady', [4, 4, 4]));
    expect(d).toContain('flat at 4');
    expect(d).not.toContain('peaking');
  });

  it('says there are no points rather than describing an empty range', () => {
    expect(describeOneSeries({ label: 'empty', points: [] })).toBe('empty: no points.');
  });

  it('ignores points that are not finite numbers', () => {
    const s = { label: 'x', points: [...pts([2]), { t: 'z', v: Number.NaN }] } as unknown as ChartSeries;
    expect(describeOneSeries(s)).toContain('flat at 2');
  });
});

describe('describeSeries', () => {
  it('describes a single series directly', () => {
    expect(describeSeries([series('5xx', [1, 2])])).toContain('5xx');
  });

  it('counts the series and describes the first few', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((l) => series(l, [1, 2]));
    const d = describeSeries(many);
    expect(d).toContain('6 series.');
    expect(d).toContain('And 2 more.');
  });

  it('says so plainly when there is nothing, rather than describing an empty range', () => {
    // "from 0 to 0" would be the absence of data dressed up as data.
    expect(describeSeries([])).toBe('No data to describe.');
    expect(describeSeries(undefined)).toBe('No data to describe.');
    expect(describeSeries([{ label: 'x', points: [] }])).toBe('No data to describe.');
  });
});

describe('describePlaces', () => {
  const p = (place: string, tone?: GeoPoint['tone'], value?: number): GeoPoint => ({ place, ...(tone ? { tone } : {}), ...(value === undefined ? {} : { value }) });

  it('names what is affected rather than counting dots', () => {
    const d = describePlaces([p('eu-west-1', 'critical', 12.4), p('us-east-1', 'good', 0.4)], '%');
    expect(d).toContain('1 of 2 places affected');
    expect(d).toContain('eu-west-1 at 12.4%');
    expect(d).not.toContain('us-east-1');
  });

  it('says when nothing is affected', () => {
    expect(describePlaces([p('a', 'good'), p('b')])).toBe('2 places, none affected.');
  });

  it('bounds how many it names', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => p(n, 'warning'));
    expect(describePlaces(many)).toContain('and 2 more');
  });

  it('handles an empty map', () => {
    expect(describePlaces([])).toBe('No places to describe.');
  });
});
