// WorldMap — feature 20260904-130050 (FR-007). The geo widget: the design's
// dotted world (land rasterized from the bundled simplified outline), one point
// per place, a pulsing ring on critical points, labels, and a legend row that
// lists EVERY point with its value — placed or "unplaced". Places resolve
// client-side too (data-only widgets from edge agents carry names, not
// coordinates). Static markup renders fully; the pulse is an SVG <animate>.
//
// Only AFFECTED places are highlighted. A place whose tone is good (or none) is
// a small quiet marker: the map answers "where is the incident", and a healthy
// region drawn in saturated green reads as a highlight it is not (operator
// review, 2026-09-04). Warning, serious and critical places get the full color,
// a larger marker and a label; the legend still names every place.
import React from 'react';
import { landDots, project, resolveGeoPlaces, type GeoData, type GeoPoint } from '@landfall/widget-catalog';
import { toneColor } from './palette';
import { useMeasure } from './useMeasure';

export interface WorldMapProps {
  data: GeoData;
  height?: number;
}

const MAX_LABELS = 60;

function fmt(v: number | undefined, unit: string | undefined): string {
  if (v === undefined) return '';
  const s = Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2);
  return unit ? `${s}${unit.length <= 2 ? unit : ` ${unit}`}` : s;
}

export function WorldMap({ data, height = 200 }: WorldMapProps): React.ReactElement {
  const [ref, width] = useMeasure<HTMLDivElement>(560);
  const w = Math.max(200, width);
  const h = height;
  const resolved = React.useMemo(() => resolveGeoPlaces(data), [data]);
  const dots = React.useMemo(() => landDots(w, h, Math.max(6, w / 68)), [w, h]);
  const points = resolved.points as GeoPoint[];
  const placed = points.filter((p) => typeof p.lat === 'number' && typeof p.lon === 'number');
  const unplaced = points.filter((p) => !(typeof p.lat === 'number' && typeof p.lon === 'number'));
  let labels = 0;
  // Labels never pile up: a point whose label would sit within ~90px of an
  // already-labeled point stays unlabeled on the map (the legend still names it).
  const labeledAt: Array<[number, number]> = [];
  const affected = (p: GeoPoint): boolean => p.tone === 'warning' || p.tone === 'serious' || p.tone === 'critical';
  // Affected places draw last (on top) and are listed first.
  const drawOrder = [...placed].sort((a, b) => Number(affected(a)) - Number(affected(b)));
  const legendOrder = [...points].sort((a, b) => Number(affected(b)) - Number(affected(a)));
  const fmtPoint = (p: GeoPoint): string => (p.value !== undefined ? `${p.place} · ${fmt(p.value, p.unit ?? resolved.unit)}` : p.place);
  return (
    <div className="wg-geo">
      <div ref={ref} className="wg-geo-map" style={{ height: h }}>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`world map with ${placed.length} placed points`} style={{ display: 'block' }}>
          <g className="wg-geo-land">
            {dots.map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={1.4} />
            ))}
          </g>
          {drawOrder.map((p, i) => {
            const [x, y] = project(p.lon as number, p.lat as number, w, h);
            const hot = affected(p);
            const color = hot ? toneColor(p.tone) : 'var(--viz-map-quiet)';
            const crowded = labeledAt.some(([lx, ly]) => Math.abs(lx - x) < 90 && Math.abs(ly - y) < 16);
            // An affected place is labeled with its value even when the author gave no label;
            // a recovered place with an elevated peak is labeled with the peak.
            const wasHot = !hot && p.peakTone !== undefined && p.peakTone !== 'good' && p.peakTone !== 'neutral';
            const label = p.label ?? (hot ? fmtPoint(p) : wasHot && p.detail ? `${p.place} · ${p.detail}` : undefined);
            const showLabel = Boolean(label) && labels < MAX_LABELS && !crowded;
            if (showLabel) {
              labels += 1;
              labeledAt.push([x, y]);
            }
            const flip = x > w - 130;
            return (
              <g key={p.id ?? `${p.place}-${i}`} className={`wg-geo-point${hot ? ' wg-geo-point--affected' : ''}`} data-place={p.place} data-affected={hot ? 'true' : undefined}>
                {p.pulse && (
                  <circle cx={x} cy={y} r={6} fill="none" stroke={color} strokeWidth={1.5} className="wg-geo-pulse">
                    <animate attributeName="r" values="5;20" dur="1.8s" repeatCount="indefinite" />
                    <animate attributeName="stroke-opacity" values="0.6;0" dur="1.8s" repeatCount="indefinite" />
                  </circle>
                )}
                {p.pulse && <circle cx={x} cy={y} r={8} fill={color} fillOpacity={0.18} />}
                {!hot && p.peakTone && p.peakTone !== 'good' && p.peakTone !== 'neutral' && (
                  // "was affected in this window": a dashed ring in the peak's tone, never a filled marker
                  <circle cx={x} cy={y} r={7} fill="none" stroke={toneColor(p.peakTone)} strokeWidth={1.5} strokeDasharray="3 2" className="wg-geo-peak" data-peak-tone={p.peakTone} />
                )}
                <circle cx={x} cy={y} r={p.pulse ? 4.5 : hot ? 3.5 : 2.2} fill={color}>
                  <title>{`${p.place}${p.value !== undefined ? ` · ${fmt(p.value, p.unit ?? resolved.unit)}` : ''}${p.detail ? ` · ${p.detail}` : ''}`}</title>
                </circle>
                {showLabel && (
                  <text x={flip ? x - 10 : x + 10} y={y - 8} textAnchor={flip ? 'end' : 'start'} className="wg-geo-label" fill={hot ? color : wasHot ? toneColor(p.peakTone) : 'var(--t2)'}>
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="wg-geo-legend">
        {legendOrder.map((p, i) => {
          const isPlaced = typeof p.lat === 'number' && typeof p.lon === 'number';
          return (
            <span key={p.id ?? `${p.place}-${i}`} className={`wg-geo-legend-item${affected(p) ? ' wg-geo-legend-item--affected' : ''}`} title={p.detail}>
              <span className="wg-geo-legend-dot" style={affected(p) ? { background: toneColor(p.tone) } : p.peakTone && p.peakTone !== 'good' && p.peakTone !== 'neutral' ? { background: 'transparent', border: `2px dashed ${toneColor(p.peakTone)}` } : { background: 'var(--viz-map-quiet)' }} />
              <code>{p.place}</code>
              {p.value !== undefined && <b style={{ color: affected(p) ? toneColor(p.tone) : 'var(--t2)' }}>{fmt(p.value, p.unit ?? resolved.unit)}</b>}
              {p.detail && <span className="wg-geo-detail">{p.detail}</span>}
              {!isPlaced && <span className="wg-geo-unplaced">unplaced</span>}
            </span>
          );
        })}
        {unplaced.length > 0 && placed.length === 0 && <span className="wg-empty">No place could be located.</span>}
        {resolved.legend && <span className="wg-geo-legend-note">{resolved.legend}</span>}
      </div>
    </div>
  );
}
