// The org dashboard lives in `@landfall/org-ui` (specs/20260914-090029-edge-
// desktop-parity, research R4); this wrapper reads `?tab=` from the address
// the way the page used to, and hands it over as a prop.
import React from 'react';
import { OrgDashboardPage as OrgDashboard, coerceTab } from '@landfall/org-ui';

export function OrgDashboardPage({ slug }: { slug: string }): React.ReactElement {
  const tab = coerceTab(new URLSearchParams(window.location.search).get('tab'));
  return <OrgDashboard slug={slug} tab={tab} />;
}
