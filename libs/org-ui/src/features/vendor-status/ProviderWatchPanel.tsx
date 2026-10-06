// ProviderWatchPanel — specs/20260825-vendor-status-watch (epic #2029), T036.
//
// FR-002/FR-010: which providers are watched and at what response level. FR-011: the form
// defaults to 'notify', never a silently-applied server default — a row is written only once an
// admin actually submits, matching contracts/http-api.md's own wording ("absent configuration
// means no row exists at all"). S5: the health indicator surfaces a blind watch rather than
// hiding it.
import React, { useState } from 'react';
import { StatusDot } from '@landfall/warroom-ui';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useVendorStatusProviders } from './useVendorStatus';
import type { VendorStatusProvider, VendorStatusProviderView } from '../../api';

function HealthBadge({ health }: { health: VendorStatusProviderView['health'] }): React.ReactElement {
  // FR-003: a watch that has gone blind MUST NOT appear healthy.
  if (health.blindSince) {
    return (
      <span>
        <StatusDot tone="danger" /> Blind since {new Date(health.blindSince).toLocaleString()}
      </span>
    );
  }
  if (!health.lastSuccessAt) {
    return (
      <span>
        <StatusDot tone="neutral" /> Not yet polled
      </span>
    );
  }
  return (
    <span>
      <StatusDot tone="success" /> Last read {new Date(health.lastSuccessAt).toLocaleString()}
    </span>
  );
}

function ProviderRow({
  view,
  onSave,
  onUnsubscribe,
  saving,
}: {
  view: VendorStatusProviderView;
  onSave: (input: { responseLevel: 'notify' | 'auto-incident'; severityThreshold?: string; enabled?: boolean }) => Promise<void>;
  onUnsubscribe: () => Promise<void>;
  saving: boolean;
}): React.ReactElement {
  // FR-011: the form's own default is 'notify' — never applied until submitted.
  const [responseLevel, setResponseLevel] = useState<'notify' | 'auto-incident'>(view.subscription?.responseLevel ?? 'notify');
  const [severityThreshold, setSeverityThreshold] = useState(view.subscription?.severityThreshold ?? 'major');

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '12px 0', borderBottom: '1px solid var(--border, #e5e5e5)' }}>
      <div style={{ minWidth: 140 }}>
        <div style={{ fontWeight: 600 }}>{view.displayName}</div>
        <HealthBadge health={view.health} />
      </div>
      {!view.entitled ? (
        <span style={{ color: 'var(--muted, #888)' }}>Upgrade your plan to enable this watch.</span>
      ) : (
        <>
          <select value={responseLevel} onChange={(e) => setResponseLevel(e.target.value as 'notify' | 'auto-incident')}>
            <option value="notify">Notify only</option>
            <option value="auto-incident">Open incident automatically</option>
          </select>
          {responseLevel === 'auto-incident' && (
            <select value={severityThreshold} onChange={(e) => setSeverityThreshold(e.target.value)}>
              <option value="critical">critical and above</option>
              <option value="major">major and above</option>
              <option value="minor">minor and above</option>
            </select>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => onSave({ responseLevel, ...(responseLevel === 'auto-incident' ? { severityThreshold } : {}), enabled: true })}
          >
            {view.subscription ? 'Update' : 'Watch'}
          </button>
          {view.subscription?.enabled && (
            <button type="button" disabled={saving} onClick={() => onUnsubscribe()}>
              Stop watching
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function ProviderWatchPanel({ slug }: { slug: string }): React.ReactElement {
  const { providers, isLoading, error, save, saving, unsubscribe } = useVendorStatusProviders(slug);

  if (error) {
    return <ApiErrorNotice error={error} fallback="Could not load the vendor status watch." what="the vendor status watch" />;
  }

  return (
    <div>
      <p style={{ marginBottom: 12 }}>
        Watch a third party's own published status and, when it intersects something your Architecture Map says you
        depend on, tell you, naming the affected dependency and never just the vendor's name.
      </p>
      {isLoading ? (
        <SkeletonLines count={4} />
      ) : (
        providers.map((view) => (
          <ProviderRow
            key={view.provider}
            view={view}
            saving={saving}
            onSave={(input) => save(view.provider as VendorStatusProvider, input)}
            onUnsubscribe={() => unsubscribe(view.provider as VendorStatusProvider)}
          />
        ))
      )}
    </div>
  );
}
