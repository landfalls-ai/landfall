// IntegrationsPanel — feature 048 (task 6): the catalog + config-detail body
// that used to be `pages/IntegrationsPage.tsx`'s whole page, extracted so it
// can be mounted directly inside the org dashboard's own Integrations tab.
//
// Before this there were two surfaces for one concept: the dashboard tab
// showed a lede, a button out to `?integrations=1`, and a partial
// (configured-only) provider list, while the real catalog + config form lived
// on that separate page. Now the dashboard tab IS the real surface — this
// component — and `pages/IntegrationsPage.tsx` (`?integrations=1`) redirects
// into it rather than rendering a second copy, so an email or in-app deep
// link that predates this change still resolves.
import React, { useState } from 'react';
import { StatusDot } from '@landfall/warroom-ui';
import type { Provider } from '../../api';
import { useIntegrations } from './useIntegrations';
import { ProviderDetail, capabilityLabel } from './ProviderDetail';
import { GitHubConnection } from './GitHubConnection';
import { BuzzConnection } from './BuzzConnection';
import { KubernetesConnection } from './KubernetesConnection';
import { AwsProviderDetail } from './AwsProviderDetail';
import { groupIntegrations } from './integrationGroups';
import { ProviderLogo } from './ProviderLogo';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import './integrations.css';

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
        <ProviderLogo id={provider.id} name={provider.name} />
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

export function IntegrationsPanel({ slug }: { slug: string }): React.ReactElement {
  const { providers, isLoading, error, test, save, saving } = useIntegrations(slug);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // specs/20261018-ui-overhaul (R6): nothing is selected until a provider is
  // chosen. The old `?? providers[0]` fallback opened a setup form nobody asked
  // for on every visit, and on a phone it covered the catalog.
  const selected = providers.find((p) => p.id === selectedId) ?? null;
  const configured = providers.filter((p) => p.configured).length;

  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load your integrations." what="your integrations" />;
  }

  return (
    <div className="integ-root integ-root--embedded">
      {!isLoading && (
        <p className="integ-counter" style={{ marginBottom: 12 }}>
          <b>{configured} configured</b> · {providers.length} available
        </p>
      )}
      <div className="integ-body">
        <div className="integ-catalog">
          <div className="integ-catalog-inner">
            <p className="integ-desc">
              Connect the systems your agents investigate with. Reads go through the credential
              wall, Landfall never changes your infrastructure, and nothing is sent out without a
              person&apos;s approval.
            </p>
            {isLoading ? (
              <SkeletonLines count={4} />
            ) : providers.length === 0 ? (
              <div className="integ-placeholder">No integrations available.</div>
            ) : (
              // Feature 20260818 (US1): grouped by capability shape instead of
              // one flat grid, so an admin can tell at a glance what each
              // connected system is for. Not a "data source vs trigger" split
              // — no Capability value means "can open an incident" (see
              // integrationGroups.ts's header comment) — so this groups by
              // what the provider's capabilities actually say about it.
              groupIntegrations(providers).map((group) => (
                <div key={group.key} className="integ-group">
                  <h2 className="integ-group-label">{group.label}</h2>
                  <div className="integ-grid">
                    {group.providers.map((p) => (
                      <CatalogCard
                        key={p.id}
                        provider={p}
                        selected={selected?.id === p.id}
                        onSelect={() => setSelectedId((cur) => (cur === p.id ? null : p.id))}
                      />
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        {selected && selected.id === 'github' ? (
          // GitHub has no key/secret to type into the generic form — it's a
          // real GitHub-hosted install redirect (T013), so it gets its own
          // detail pane rather than the schema-driven ProviderDetail every
          // other provider uses (feature 20260818, T016).
          <GitHubConnection provider={selected} slug={slug} />
        ) : selected && selected.id === 'buzz' ? (
          // Buzz (feature 20260905-104436-buzz-acp-integration): no credential is
          // typed in — the bot identity is generated server-side — so the pane shows
          // the public key, the Buzz-side admission commands and the standing approval.
          <BuzzConnection slug={slug} />
        ) : selected && selected.id === 'kubernetes' ? (
          // Kubernetes (specs/20261003-020000-k8s-cluster-agent): no credential is typed in.
          // The pane names clusters, mints the agent token and shows the install command once,
          // and lists each cluster's agent state.
          <KubernetesConnection slug={slug} />
        ) : selected && selected.id === 'mysql' ? (
          // MySQL (specs/20261003-030000-mysql-signals): the standalone MySQL agent, the same
          // pane shape as a cluster: name it, mint its token, copy the run command; each
          // database's state comes from the agent's heartbeat.
          <KubernetesConnection slug={slug} kind="mysql" />
        ) : selected && selected.id === 'aws' ? (
          // AWS (604-aws-iam-onboarding): owns its own keys/role auth-mode
          // picker and the guided IAM-role wizard — ProviderDetail itself
          // stays untouched (FR-020) and still renders AWS's keys-mode path.
          <AwsProviderDetail
            slug={slug}
            provider={selected}
            onTest={(config) => test(selected.id, config)}
            onSave={(config) => save(selected.id, config)}
            saving={saving}
          />
        ) : (
          selected && (
            <ProviderDetail
              provider={selected}
              onTest={(config) => test(selected.id, config)}
              onSave={(config) => save(selected.id, config)}
              saving={saving}
            />
          )
        )}
      </div>
    </div>
  );
}
