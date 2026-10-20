// BusinessImpactPanel (specs/20261017-business-process-impact) — which business processes this
// incident touches, for people who cannot read the technical findings. Renders nothing at all when
// the feature is off or the organization has not mapped any process, so the room looks exactly as it
// did before this feature. The rendering lives in `BusinessImpactPanelBody.tsx` (see its header).
import React from 'react';
import { useBusinessImpact } from './hooks/useBusinessImpact';
import { BusinessImpactPanelBody } from './BusinessImpactPanelBody';

/** `readOnly`: a viewer who may not write sees which processes are affected and why, and no way to report one. */
export function BusinessImpactPanel({
  slug,
  incident,
  readOnly = false,
}: {
  slug: string;
  incident: string;
  readOnly?: boolean;
}): React.ReactElement | null {
  const { data, report, busy } = useBusinessImpact(slug, incident);
  return <BusinessImpactPanelBody data={data} busy={busy} onReport={report} readOnly={readOnly} />;
}
