// ContextPage — the incident's Context tab (Main-Context Governance, feature
// 20260903-101046): the vertical timeline of everything that was proposed to,
// entered, or left the main context, who has it, and where to propose more.
// Sits beside Canvas / Postmortem / Comms / Status in the same shell and tab
// strip; subscribes to the room's realtime push like the war room does so a
// vote cast elsewhere lands here without a refresh.
import React from 'react';
import { ContextView, useLiveRoom } from '@landfall/warroom-ui';
import { getAccessToken } from '../api';
import { DocShell } from '../features/shared/DocShell';
import { tokenSubject } from '../lib/tokenSubject';

export function ContextPage({ slug, incident }: { slug: string; incident: string }): React.ReactElement {
  useLiveRoom(slug, incident);
  const viewerHumanActorId = React.useMemo(() => tokenSubject(getAccessToken()) ?? undefined, []);
  return (
    <DocShell slug={slug} incident={incident} tab="context" width={1040}>
      <ContextView slug={slug} incident={incident} viewerHumanActorId={viewerHumanActorId} />
    </DocShell>
  );
}
