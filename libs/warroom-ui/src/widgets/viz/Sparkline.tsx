// Sparkline — feature 20260904-130050. The stat tile's small trend line: an
// aspect-correct SVG (measured width, fixed height) with a 1.6px stroke in the
// tile's tone color and a faint area fill, exactly the design's KPI tile.
import React from 'react';
import { useMeasure } from './useMeasure';

interface SparklineProps {
  values: number[];
  color: string;
  height?: number;
}

export function sparkPath(values: number[], w: number, h: number): { line: string; area: string } {
  const n = values.length;
  if (n < 2) return { line: '', area: '' };
  const mn = Math.min(...values);
  const mx = Math.max(...values);
  const sp = mx - mn || 1;
  const X = (i: number): number => (i / (n - 1)) * w;
  const Y = (v: number): number => 2 + (h - 4) - ((v - mn) / sp) * (h - 4);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' ');
  return { line, area: `${line} L${w.toFixed(1)},${h} L0,${h} Z` };
}

export function Sparkline({ values, color, height = 28 }: SparklineProps): React.ReactElement | null {
  const [ref, width] = useMeasure<HTMLDivElement>(180);
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < 2) return null;
  const { line, area } = sparkPath(clean, width, height);
  return (
    <div ref={ref} className="wg-spark" style={{ height }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ display: 'block' }}>
        <path d={area} fill={color} opacity={0.12} />
        <path d={line} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}
