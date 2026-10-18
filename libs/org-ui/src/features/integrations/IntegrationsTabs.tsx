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
//
// The provider that is open is kept in the address as `provider=<id>` (and dropped when it is
// closed), so a reload, a shared link and the back button land on the same detail, as the old
// Marketplace and Vendor Status tabs did. `provider` wins over `section` when both are present.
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

/** The provider the address names with `provider=<id>`, or null. */
export function readIntegrationsProvider(search: string): string | null {
  return new URLSearchParams(search).get('provider') || null;
}

/** The provider to open on load: one named outright, else the one a section stands for. */
export function initialProviderFor(search: string): string | null {
  return readIntegrationsProvider(search) ?? providerForSection(readIntegrationsSection(search));
}

export function IntegrationsTabs({ slug }: { slug: string }): React.ReactElement {
  const [initial] = useState(() => initialProviderFor(orgHost().readSearch()));
  return (
    <IntegrationsPanel
      slug={slug}
      initialSelectedId={initial}
      // The address follows the open provider. Choosing another one (or closing this
      // one) also leaves a `section` that no longer describes the page; the host owns
      // the address (P3b), so ask it to drop that key too.
      onSelectionChange={(id) => {
        if (readIntegrationsSection(orgHost().readSearch()) !== 'catalog') setSection(undefined);
        orgHost().writeQuery({ provider: id ?? undefined });
      }}
    />
  );
}
