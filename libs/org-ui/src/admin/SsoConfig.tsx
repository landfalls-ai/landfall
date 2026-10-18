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
  // #987: this legacy Keycloak-brokering path used to sit ABOVE "Single sign-on"
  // (feature 043's tenant-IdP flow, the actually-current mechanism) with a bold
  // full-width CTA, while the current one had a barely-visible ghost button
  // below it — exactly backwards from what a user should conclude is primary.
  // Collapsed by default so it stops competing for attention; expands
  // automatically once loaded if THIS org already has it enabled, so nobody
  // who depends on it loses visibility into their own configuration.
  const [expanded, setExpanded] = useState(false);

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
      if (result.ssoEnabled) setExpanded(true);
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
    <details
      className="card sso-legacy"
      open={expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      {/* #987: labeled and demoted to a collapsed, opt-in disclosure — "Single
          sign-on" below (feature 043) is the current, recommended path; this
          stays reachable (and auto-expanded) only for orgs that already
          depend on it, not presented as an equally-live alternative. */}
      <summary className="sso-legacy-summary">
        <h1>Enterprise SSO (legacy)</h1>
        <p className="muted">
          The older Keycloak-brokered method. New setups should use{' '}
          <strong>Single sign-on</strong> below — this stays here only so
          organizations already configured this way can still manage it.
        </p>
      </summary>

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

        <button type="submit" disabled={saving || !canSubmit} aria-busy={saving || undefined}>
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
    </details>
  );
}
