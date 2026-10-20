// OnCallPanel (story #212/#213, epic #193 P0-3) — current + next on-call for the
// org's configured escalation policy, plus a "hands off in NN minutes" warning
// when a shift boundary falls inside this open incident's window.
//
// Mirrors the (retired) StagingPanel's degrade-to-null shape: an org with no PagerDuty
// schedule data configured (integration not connected, or no default
// escalation policy set — FR-012) makes this surface not exist at all, exactly
// as the room looked before this feature (US1 AC3, FR-008). The actual
// rendering lives in `OnCallPanelBody.tsx` (a separate file — see its header).
import React from 'react';
import { useOnCallSchedule } from './hooks/useOnCallSchedule';
import { OnCallPanelBody } from './OnCallPanelBody';

/** `readOnly`: a viewer reads the schedule and does not trigger the live resolve that refreshes it. */
export function OnCallPanel({
  slug,
  incident,
  readOnly = false,
}: {
  slug: string;
  incident: string;
  readOnly?: boolean;
}): React.ReactElement | null {
  const { view } = useOnCallSchedule(slug, incident, { readOnly });
  return <OnCallPanelBody view={view} nowMs={Date.now()} />;
}
