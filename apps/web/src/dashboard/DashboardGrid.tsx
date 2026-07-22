// DashboardGrid.tsx — the hybrid canvas grid (feature 003, US3: T039).
//
// Renders a per-incident dashboard: a grid of typed widget shells, each showing
// contract-validated data plus its provenance (the signed module + the plugin
// calls that produced it — no unsourced widgets) and a stale/error badge (US4).
// A widget whose type is unknown is shown as an error, never rendered blindly.
import type { ChartData, LogViewData, RenderableWidget, StatData, TableData, TimelineData } from './types';
import { ChartWidget, LogViewWidget, StatWidget, TableWidget, TimelineWidget } from './widgets';

function WidgetBody({ widget }: { widget: RenderableWidget }) {
  switch (widget.type) {
    case 'stat':
      return <StatWidget data={widget.data as StatData} />;
    case 'chart':
      return <ChartWidget data={widget.data as ChartData} />;
    case 'table':
      return <TableWidget data={widget.data as TableData} />;
    case 'logView':
      return <LogViewWidget data={widget.data as LogViewData} />;
    case 'timeline':
      return <TimelineWidget data={widget.data as TimelineData} />;
    default:
      return <div className="widget-error">unknown widget type</div>;
  }
}

export function DashboardGrid({ widgets }: { widgets: RenderableWidget[] }) {
  return (
    <div className="dashboard-grid">
      {widgets.map((w) => (
        <section key={w.id} className={`dashboard-cell${w.stale ? ' stale' : ''}`}>
          <header className="cell-header">
            <span className="cell-title">{w.title}</span>
            {w.stale ? <span className="cell-badge stale-badge" title={w.error}>stale</span> : null}
          </header>
          <WidgetBody widget={w} />
          <footer className="cell-provenance" title={`module ${w.provenance.moduleId} · ${w.provenance.hash}`}>
            {w.provenance.pluginCalls.map((c, i) => (
              <span key={i} className="prov-src">
                {c.source}/{c.operation}
                {c.partial ? ' (partial)' : ''}
              </span>
            ))}
          </footer>
        </section>
      ))}
    </div>
  );
}
