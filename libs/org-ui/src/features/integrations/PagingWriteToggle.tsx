// PagingWriteToggle.tsx (195-paging-sync) — admin enable/disable of PagerDuty/
// Opsgenie write-back, the BuzzConnectionView.tsx precedent. Admin-only (the
// backing route is admin-gated); a war-room member's own read of write-enable
// status uses the separate member-readable endpoint (S2), not this component.
import React from 'react';
import { pagingApi } from '@landfall/warroom-ui';

export interface PagingWriteToggleProps {
  slug: string;
  provider: 'pagerduty' | 'opsgenie';
  /** The provider's own display name, for copy. */
  label: string;
}

export function PagingWriteToggle({ slug, provider, label }: PagingWriteToggleProps): React.ReactElement {
  const [status, setStatus] = React.useState<pagingApi.PagingWriteStatus | null>(null);
  const [writeAsEmail, setWriteAsEmail] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    void pagingApi.getPagingWriteStatus(slug).then(setStatus).catch((e: Error) => setError(e.message));
  }, [slug]);

  const providerStatus = status ? status[provider === 'pagerduty' ? 'pagerDuty' : 'opsgenie'] : undefined;
  const enabled = Boolean(providerStatus?.writeEnabled);

  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      const body: pagingApi.PagingWriteEnableBody = { enabled: next };
      if (provider === 'pagerduty' && next) {
        if (!writeAsEmail.trim()) {
          setError('A PagerDuty requester email is required to enable writes.');
          setBusy(false);
          return;
        }
        body.writeAsEmail = writeAsEmail.trim();
      }
      const updated = await pagingApi.setPagingWriteEnabled(slug, provider, body);
      setStatus(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!providerStatus?.configured) {
    // Read-only functionality (on-call reads, triggers) is unaffected either
    // way (SC-004) — this control simply has nothing to offer until the
    // provider itself is connected.
    return <p>Connect {label} above to enable acknowledge/resolve write-back.</p>;
  }

  return (
    <div>
      <p>
        {label} writes: <strong>{enabled ? 'enabled' : 'disabled'}</strong>
      </p>
      {provider === 'pagerduty' && !enabled ? (
        <input
          type="email"
          placeholder="responder@example.com"
          value={writeAsEmail}
          onChange={(e) => setWriteAsEmail(e.target.value)}
          aria-label="PagerDuty write-back requester email"
        />
      ) : null}
      <button type="button" disabled={busy} onClick={() => void toggle(!enabled)}>
        {enabled ? `Disable ${label} writes` : `Enable ${label} writes`}
      </button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
