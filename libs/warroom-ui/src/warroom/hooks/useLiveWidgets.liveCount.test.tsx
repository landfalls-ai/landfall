// The toolbar draws nothing at `liveCount` zero, so turning Live off must not zero the count:
// the chip that turns Live back on, picks a window and refreshes would vanish with it.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLiveWidgets } from './useLiveWidgets';
import type { ProjWidget } from '../../widgets';
import type { CanvasView } from '../state/canvasView';

const projected: ProjWidget[] = [
  { widgetId: 'w-a', type: 'chart', title: 'A', status: 'rendered', moduleId: 'mod-a', data: { series: [] } },
  { widgetId: 'w-b', type: 'chart', title: 'B', status: 'rendered', moduleId: 'mod-b', data: { series: [] } },
  { widgetId: 'w-status', type: 'logView', title: 'Status', status: 'rendered', data: { lines: [] } },
];

function countFor(view: CanvasView, widgets: ProjWidget[] = projected): number {
  let count = -1;
  function Probe(): React.ReactElement {
    count = useLiveWidgets('acme', 'inc-1', widgets, view).liveCount;
    return <i />;
  }
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <Probe />
    </QueryClientProvider>,
  );
  return count;
}

describe('useLiveWidgets liveCount', () => {
  const live: CanvasView = { v: 1, window: 'incident', live: true, intervalMs: 15000 };

  it('counts the query-backed widgets, and not a data-only one', () => {
    expect(countFor(live)).toBe(2);
  });

  it('still counts them with Live off, so the toolbar stays to turn it back on', () => {
    expect(countFor({ ...live, live: false })).toBe(2);
  });

  it('is zero when no widget is query-backed, so a canvas with nothing to refresh shows no toolbar', () => {
    expect(countFor(live, [projected[2]])).toBe(0);
    expect(countFor({ ...live, live: false }, [])).toBe(0);
  });
});
