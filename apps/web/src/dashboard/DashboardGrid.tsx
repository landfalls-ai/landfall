// DashboardGrid — the per-incident dashboard grid (feature 003, US3). Now a
// thin wrapper over the unified widget library: stream widgets are adapted to
// the shared view-model and rendered with the design's card idiom.
import React from 'react';
import { WidgetCard, fromRenderable } from '@landfall/warroom-ui';
import type { RenderableWidget } from './types';

export function DashboardGrid({ widgets }: { widgets: RenderableWidget[] }): React.ReactElement {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 13, alignContent: 'flex-start' }}>
      {widgets.map((w) => (
        <WidgetCard key={w.id} widget={fromRenderable(w)} />
      ))}
    </div>
  );
}
