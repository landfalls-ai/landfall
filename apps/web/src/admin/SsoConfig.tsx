import React, { useCallback, useEffect, useState } from 'react';
import {
  getSsoConfig,
  setSsoConfig,
  type SsoConfig as SsoConfigData,
} from '../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';

interface SsoConfigProps {
  slug: string;
}

export function SsoConfig({ slug }: SsoConfigProps): React.ReactElement {
  const [config, setConfig] = useState<SsoConfigData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [issuer, setIssuer] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getSsoConfig(slug);
      setConfig(result);
      setIssuer(result.issuer ?? '');
      setClientId(result.clientId ?? '');
    } catch (err) {
      setLoadError(humanizeApiError(err, 'Could not load SSO configuration.'));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      const result = await setSsoConfig(slug, {
        issuer: issuer.trim(),
        clientId: clientId.trim(),
        clientSecret,
      });
      setConfig(result);
      setIssuer(result.issuer ?? '');
      setClientId(result.clientId ?? '');
      setClientSecret('');
      setSaved(true);
    } catch (err) {
      setSaveError(humanizeApiError(err, 'Could not save SSO configuration.'));
    } finally {
      setSaving(false);
    }
  }

  const canSubmit =
    issuer.trim() !== '' && clientId.trim() !== '' && clientSecret !== '';

  return (
    <div className="card">
      <h1>Enterprise SSO</h1>
      <p className="muted">
        Configure single sign-on for everyone in this organization.
      </p>

      <div className="sso-status">
        {loading ? (
          <p className="muted small">Loading SSO configuration…</p>
        ) : loadError ? (
          <p className="error">{loadError}</p>
        ) : config?.ssoEnabled ? (
          <>
            <span className="status status-accepted">SSO enabled</span>
            <dl className="sso-details">
              <div className="sso-detail">
                <dt>Issuer</dt>
                <dd>{config.issuer ?? '—'}</dd>
              </div>
              <div className="sso-detail">
                <dt>Client ID</dt>
                <dd>{config.clientId ?? '—'}</dd>
              </div>
            </dl>
          </>
        ) : (
          <span className="status status-revoked">SSO not configured</span>
        )}
      </div>

      <form onSubmit={(e) => void onSubmit(e)}>
        <h2 className="section-title">
          {config?.ssoEnabled ? 'Update configuration' : 'Enable SSO'}
        </h2>

        <label htmlFor="sso-issuer">Issuer URL</label>
        <input
          id="sso-issuer"
          type="url"
          required
          placeholder="https://idp.example.com"
          value={issuer}
          onChange={(e) => setIssuer(e.target.value)}
        />

        <label htmlFor="sso-client-id">Client ID</label>
        <input
          id="sso-client-id"
          type="text"
          required
          placeholder="your-oidc-client-id"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
        />

        <label htmlFor="sso-client-secret">Client secret</label>
        <input
          id="sso-client-secret"
          type="password"
          required
          autoComplete="new-password"
          placeholder="Enter a new client secret"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
        />
        <p className="muted small">
          The client secret is write-only — it is stored securely and never
          shown back. Leave nothing else assumed: re-enter it whenever you
          update this configuration.
        </p>

        {saveError && <p className="error">{saveError}</p>}
        {saved && !saveError && (
          <p className="success">SSO configuration saved.</p>
        )}

        <button type="submit" disabled={saving || !canSubmit}>
          {saving
            ? 'Saving…'
            : config?.ssoEnabled
              ? 'Update SSO'
              : 'Enable SSO'}
        </button>
      </form>

      <p className="muted small">
        This configures enterprise OIDC brokering for the organization.
      </p>
    </div>
  );
}
