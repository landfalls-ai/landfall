// IntegrationsTabs: the Integrations area's entry point. It used to render a
// three-tab row (Integrations, Marketplace, Vendor Status Watch) over three
// separate lists of mostly the same providers. specs/20261018-ui-overhaul
// (T055, FR-023) folds them into ONE catalog, so there is no tab row and
// `?section=` only chooses how the catalog opens:
//   - none, or `marketplace`: the catalog with no filter and nothing open (the
//     Marketplace's install switch is now "Use in investigations" inside each
//     provider's detail);
//   - `vendor-status`: the catalog with the Vendor Status Watch provider open.
// The org dashboard mounts this where it always did, and the old
// `?tab=integrations&section=marketplace` links keep resolving.
import React, { useState } from 'react';
import { orgHost, setSection } from '../../host';
import { IntegrationsPanel } from './IntegrationsPanel';
import { VENDOR_STATUS_ID } from './catalogFilters';
import '../org/org.css';

export type IntegrationsSection = 'catalog' | 'marketplace' | 'vendor-status';

/** The provider id the `vendor-status` section opens. */
export const VENDOR_STATUS_PROVIDER_ID = VENDOR_STATUS_ID;

export function readIntegrationsSection(search: string): IntegrationsSection {
  const requested = new URLSearchParams(search).get('section');
  if (requested === 'marketplace') return 'marketplace';
  if (requested === 'vendor-status') return 'vendor-status';
  return 'catalog';
}

/** The provider a section opens, or null for the unselected catalog. */
export function providerForSection(section: IntegrationsSection): string | null {
  return section === 'vendor-status' ? VENDOR_STATUS_PROVIDER_ID : null;
}

export function IntegrationsTabs({ slug }: { slug: string }): React.ReactElement {
  const [initial] = useState(() => providerForSection(readIntegrationsSection(orgHost().readSearch())));
  return (
    <IntegrationsPanel
      slug={slug}
      initialSelectedId={initial}
      // Choosing another provider (or closing this one) leaves the address
      // naming a section that no longer describes the page; the host owns the
      // address (P3b), so ask it to drop the key.
      onSelectionChange={() => {
        if (readIntegrationsSection(orgHost().readSearch()) !== 'catalog') setSection(undefined);
      }}
    />
  );
}
