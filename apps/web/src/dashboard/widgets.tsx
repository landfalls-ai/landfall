// widgets.tsx — the typed widget library render shells (feature 003, US3: T038).
//
// These are the ONLY components that turn widget data into DOM. Every value is
// rendered as TEXT (JSX escapes it; no dangerouslySetInnerHTML anywhere), so a
// module — which produces data only — has no path to inject markup/script. Each
// shell renders exactly one contract-validated WidgetType.
import type { ChartData, LogViewData, StatData, TableData, TimelineData } from './types';

export function StatWidget({ data }: { data: StatData }) {
  const decimals = data.decimals ?? 0;
  return (
    <div className="widget widget-stat">
      <div className="stat-value">
        {data.value.toFixed(decimals)}
        {data.unit ? <span className="stat-unit"> {data.unit}</span> : null}
      </div>
      {data.trend ? <div className={`stat-trend trend-${data.trend}`}>{data.trend}</div> : null}
    </div>
  );
}

export function ChartWidget({ data }: { data: ChartData }) {
  // A dependency-free inline SVG sparkline. Values are finite numbers (validated
  // server-side); no user string is ever interpreted as markup.
  const series = data.series[0];
  const points = series?.points ?? [];
  const w = 240;
  const h = 60;
  const xs = points.map((_, i) => (points.length > 1 ? (i / (points.length - 1)) * w : 0));
  const vals = points.map((p) => p.v);
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 1);
  const y = (v: number) => h - ((v - min) / (max - min || 1)) * h;
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xs[i].toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  return (
    <div className="widget widget-chart">
      <svg width={w} height={h} role="img" aria-label={series?.label ?? 'chart'}>
        <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} />
      </svg>
    </div>
  );
}

export function TableWidget({ data }: { data: TableData }) {
  return (
    <table className="widget widget-table">
      <thead>
        <tr>
          {data.columns.map((c) => (
            <th key={c.key}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.rows.map((row, i) => (
          <tr key={i}>
            {data.columns.map((c) => (
              <td key={c.key}>{String(row[c.key] ?? '')}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LogViewWidget({ data }: { data: LogViewData }) {
  return (
    <div className="widget widget-logview">
      {data.lines.map((line, i) => (
        <div key={i} className={`log-line level-${line.level ?? 'info'}`}>
          {line.t ? <span className="log-t">{line.t} </span> : null}
          <span className="log-msg">{line.message}</span>
        </div>
      ))}
      {data.truncated ? <div className="log-truncated">… truncated</div> : null}
    </div>
  );
}

export function TimelineWidget({ data }: { data: TimelineData }) {
  return (
    <ul className="widget widget-timeline">
      {data.events.map((ev, i) => (
        <li key={i}>
          <span className="tl-t">{ev.t}</span> <span className="tl-label">{ev.label}</span>
          {ev.detail ? <span className="tl-detail"> — {ev.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}
