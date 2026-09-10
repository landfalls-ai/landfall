// IntegrationsTabs — the Integrations area's two tabs: the connection catalog
// (`IntegrationsPanel`) and the data source Marketplace
// (20260906-204144-data-source-sdk, US5). The org dashboard mounts this where
// it used to mount `IntegrationsPanel` directly; the choice is carried in
// `?section=` the same way the Settings tab carries its section, so a link
// into the marketplace (`?tab=integrations&section=marketplace`) resolves.
import React, { useState } from 'react';
import { IntegrationsPanel } from './IntegrationsPanel';
import { MarketplacePanel } from '../marketplace/MarketplacePanel';
// specs/20260825-vendor-status-watch (epic #2029): a third section, same tab pattern.
import { ProviderWatchPanel } from '../vendor-status/ProviderWatchPanel';
import { NotifiedMatchesInbox } from '../vendor-status/NotifiedMatchesInbox';
import '../org/org.css';

export type IntegrationsSection = 'catalog' | 'marketplace' | 'vendor-status';

const SECTIONS: Array<{ id: IntegrationsSection; label: string }> = [
  { id: 'catalog', label: 'Integrations' },
  { id: 'marketplace', label: 'Marketplace' },
  { id: 'vendor-status', label: 'Vendor Status Watch' },
];

export function readIntegrationsSection(search: string): IntegrationsSection {
  const requested = new URLSearchParams(search).get('section');
  if (requested === 'marketplace') return 'marketplace';
  if (requested === 'vendor-status') return 'vendor-status';
  return 'catalog';
}

function writeSectionToUrl(section: IntegrationsSection): void {
  const p = new URLSearchParams(window.location.search);
  if (section === 'catalog') p.delete('section');
  else p.set('section', section);
  window.history.replaceState(window.history.state, '', `${window.location.pathname}?${p.toString()}`);
}

export function IntegrationsTabs({ slug }: { slug: string }): React.ReactElement {
  const [section, setSectionState] = useState<IntegrationsSection>(() =>
    readIntegrationsSection(typeof window === 'undefined' ? '' : window.location.search),
  );
  const setSection = (s: IntegrationsSection): void => {
    writeSectionToUrl(s);
    setSectionState(s);
  };

  return (
    <>
      <nav className="od-tabs" style={{ marginBottom: 16 }} aria-label="Integrations sections">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            className={`od-tab${section === s.id ? ' od-tab--active' : ''}`}
            onClick={() => setSection(s.id)}
          >
            {s.label}
          </button>
        ))}
      </nav>
      {section === 'catalog' ? (
        <IntegrationsPanel slug={slug} />
      ) : section === 'marketplace' ? (
        <MarketplacePanel slug={slug} />
      ) : (
        <>
          <NotifiedMatchesInbox slug={slug} />
          <ProviderWatchPanel slug={slug} />
        </>
      )}
    </>
  );
}
