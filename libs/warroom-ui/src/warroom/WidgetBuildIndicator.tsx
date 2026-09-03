// WidgetBuildIndicator — the chat's one line about widget building (feature
// 20260903-223324, US2; contracts/chat-feed.md). Not an event, no `data-seq`,
// never flagged or quarantined; renders nothing when there is nothing to say.
import React from 'react';
import type { IncidentEvent } from '../api/incidents';
import { AGENT_NAME } from '../lib/format';
import { useWarroomStore } from './state/warroomStore';
import { deriveWidgetBuild, widgetBuildText } from './widgetBuild';

export interface WidgetBuildIndicatorProps {
  events: readonly IncidentEvent[];
  subTab: string;
  /**
   * Host override for "show". The default flashes the card through the store,
   * which is enough while the canvas is on screen; a host whose Context tab
   * unmounts the canvas passes a handler that returns to the canvas first.
   */
  onShow?: (widgetId: string) => void;
}

export function WidgetBuildIndicator({ events, subTab, onShow }: WidgetBuildIndicatorProps): React.ReactElement | null {
  const flashWidget = useWarroomStore((s) => s.flashWidget);
  const build = deriveWidgetBuild(events, subTab);
  const line = widgetBuildText(build, AGENT_NAME);
  if (!line) return null;
  const show = onShow ?? flashWidget;
  return (
    <div className="wr-build-indicator" data-testid="widget-build-indicator" aria-live="polite">
      <span className={build.building > 0 ? 'wr-build-indicator__mark wr-build-indicator__mark--busy' : 'wr-build-indicator__mark'} aria-hidden="true">
        ✦
      </span>
      <span>{line.text}</span>
      {line.showable && build.newest && (
        <>
          <span aria-hidden="true"> · </span>
          <button type="button" className="wr-build-indicator__show" onClick={() => show(build.newest as string)} title="Show the newest widget on the canvas">
            show
          </button>
        </>
      )}
    </div>
  );
}
