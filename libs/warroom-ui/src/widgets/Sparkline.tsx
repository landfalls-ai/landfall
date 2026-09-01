import React from 'react';

export interface SparkSeries {
  values: number[];
  /** CSS color for the stroke; the primary series' area fill uses it at low opacity. */
  color: string;
  dashed?: boolean;
}

interface SparklineProps {
  series: SparkSeries[];
  height?: number;
  /** Fill the area under the first series (the design's chart idiom). */
  area?: boolean;
}

/** Inline SVG sparkline; supports multiple series on a shared y-domain. */
export function Sparkline({ series, height = 92, area = true }: SparklineProps): React.ReactElement {
  const drawable = series.filter((s) => s.values.length >= 2);
  if (drawable.length === 0) {
    const only = series[0]?.values;
    return <div className="wg-empty">{only && only.length === 1 ? only[0] : '—'}</div>;
  }
  const w = 420;
  const h = height;
  const pl = 6;
  const pt = 12;
  const iw = w - 12;
  const ih = h - 18;
  const all = drawable.flatMap((s) => s.values);
  const mn = Math.min(...all);
  const mx = Math.max(...all);
  const sp = mx - mn || 1;
  const path = (values: number[]): string => {
    const X = (i: number): number => pl + (i / (values.length - 1)) * iw;
    const Y = (v: number): number => pt + ih - ((v - mn) / sp) * ih;
    return values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  };
  const first = drawable[0];
  const firstLine = path(first.values);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      style={{ display: 'block', width: '100%', height: '100%' }}
    >
      {area && (
        <path
          d={`${firstLine} L${(pl + iw).toFixed(1)},${pt + ih} L${pl},${pt + ih} Z`}
          fill={first.color}
          opacity={0.14}
        />
      )}
      {drawable.map((s, i) => (
        <path
          key={i}
          d={path(s.values)}
          fill="none"
          stroke={s.color}
          strokeWidth={i === 0 ? 1.8 : 1.4}
          strokeDasharray={s.dashed ? '4 3' : undefined}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
