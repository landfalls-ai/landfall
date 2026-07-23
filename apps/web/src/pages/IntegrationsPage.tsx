// IntegrationsPage — the provider catalog (master) + a config detail aside,
// per the design's Integrations mockup. Providers come from the framework
// (GET /o/:slug/integrations); the form is rendered from each provider's
// declared configSchema.
import React, { useState } from 'react';
import { Brand, StatusDot } from '../ds';
import type { Provider } from '../api';
import { useIntegrations } from '../features/integrations/useIntegrations';
import { ProviderDetail, capabilityLabel } from '../features/integrations/ProviderDetail';
import '../features/integrations/integrations.css';

function CatalogCard({
  provider,
  selected,
  onSelect,
}: {
  provider: Provider;
  selected: boolean;
  onSelect: () => void;
}): React.ReactElement {
  const connected = !!provider.configured;
  return (
    <button
      type="button"
      className={`integ-card${selected ? ' integ-card--selected' : ''}`}
      onClick={onSelect}
    >
      <div className="integ-card-top">
        <span className="integ-logo">{provider.name.charAt(0)}</span>
        <div style={{ minWidth: 0 }}>
          <div className="integ-name">{provider.name}</div>
          <div className="integ-kind">{provider.capabilities.map(capabilityLabel).join(' · ')}</div>
        </div>
      </div>
      <div className="integ-card-bottom">
        <span className={`integ-status${connected ? ' integ-status--on' : ''}`}>
          <StatusDot tone={connected ? 'success' : 'neutral'} />
          {connected ? 'Configured' : 'Not configured'}
        </span>
        {provider.lastHealthStatus && (
          <span style={{ marginLeft: 'auto' }}>
            {provider.lastHealthStatus === 'connected' ? '✓ healthy' : '✗ failing'}
          </span>
        )}
      </div>
    </button>
  );
}

export function IntegrationsPage({ slug }: { slug: string }): React.ReactElement {
  const { providers, test, save, saving } = useIntegrations(slug);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = providers.find((p) => p.id === selectedId) ?? providers[0] ?? null;
  const configured = providers.filter((p) => p.configured).length;

  return (
    <div className="integ-root">
      <header className="integ-header">
        <Brand />
        <span className="ds-divider-v" />
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14 }}>
          Integrations
        </span>
        <span className="integ-counter">
          <b>{configured} configured</b> · {providers.length} available · {slug}
        </span>
      </header>
      <div className="integ-body">
        <div className="integ-catalog">
          <div className="integ-catalog-inner">
            <div className="integ-title">Integrations</div>
            <p className="integ-desc">
              Connect the systems your agents investigate with. Reads are credential-walled;
              writes stay approval-gated.
            </p>
            {providers.length === 0 ? (
              <div className="integ-placeholder">No integrations available.</div>
            ) : (
              <div className="integ-grid">
                {providers.map((p) => (
                  <CatalogCard
                    key={p.id}
                    provider={p}
                    selected={selected?.id === p.id}
                    onSelect={() => setSelectedId(p.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        {selected && (
          <ProviderDetail
            provider={selected}
            onTest={(config) => test(selected.id, config)}
            onSave={(config) => save(selected.id, config)}
            saving={saving}
          />
        )}
      </div>
    </div>
  );
}
