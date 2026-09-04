// ContextPage — the incident's Context tab (Main-Context Governance, feature
// 20260903-101046). Design revision 2026-09-03: it is the war room with the
// timeline in place of the canvas — same header, same chat panel beside it —
// so switching tabs is a content swap, not a change of chrome. `WarRoomPage`
// owns the shell; `ContextView` (libs/warroom-ui) is the tab's content.
import React from 'react';
import { WarRoomPage } from './WarRoomPage';

export function ContextPage({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  return <WarRoomPage slug={slug} incident={incident} view="context" />;
}
