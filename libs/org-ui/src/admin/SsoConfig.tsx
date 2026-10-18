// SsoConfig: the older, Keycloak-brokered enterprise SSO. Since #987 it has been
// the demoted path; since specs/20261018-ui-overhaul (T062) it lives under the
// "Advanced" disclosure of Sign-in and SSO (`SecurityPanel`) instead of being its
// own collapsed card, and tells the page when it is in use so Advanced can open
// itself: an organization that already depends on it must never lose sight of its
// own configuration.
import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Field, InfoTip, Notice } from '@landfall/warroom-ui';
import { getSsoConfig, setSsoConfig, type SsoConfig as SsoConfigData } from '../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen.
import { humanizeApiError } from '../features/org/apiErrors';
import { enterRuns } from '../features/settings/formKeys';
import '../features/settings/settings.css';

interface SsoConfigProps {
  slug: string;
  /** Called once the configuration is read, with whether legacy SSO is switched on. */
  onLoaded?: (enabled: boolean) => void;
  /** Render with this configuration and skip the first read. For string-render tests. */
  initialConfig?: SsoConfigData;
}

export const LEGACY_SECRET_HINT = 'Stored in the secret manager. Re-enter it to update.';

export function SsoConfig({ slug, onLoaded, initialConfig }: SsoConfigProps): React.ReactElement {
  const seeded = initialConfig !== undefined;
  const [config, setConfig] = useState<SsoConfigData | null>(initialConfig ?? null);
  const [loading, setLoading] = useState(!seeded);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [issuer, setIssuer] = useState(initialConfig?.issuer ?? '');
  const [clientId, setClientId] = useState(initialConfig?.clientId ?? '');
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
      onLoaded?.(Boolean(result.ssoEnabled));
    } catch (err) {
      setLoadError(humanizeApiError(err, 'Could not load SSO configuration.'));
    } finally {
      setLoading(false);
    }
  }, [slug, onLoaded]);

  useEffect(() => {
    if (!seeded) void load();
    // `load` changes with `onLoaded`; the read is per organization, not per render.
  }, [slug, seeded]);

  async function save(): Promise<void> {
    setSaveError(null);
    setSaved(false);
    setSaving(true);
    try {
      const result = await setSsoConfig(slug, { issuer: issuer.trim(), clientId: clientId.trim(), clientSecret });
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

  const canSubmit = issuer.trim() !== '' && clientId.trim() !== '' && clientSecret !== '';

  return (
    <div data-testid="sso-legacy">
      <div className="st-subhead">
        <h3 className="st-subhead-title">Enterprise SSO (legacy)</h3>
        <InfoTip label="About legacy SSO">The older Keycloak method. New setups should use single sign-on above.</InfoTip>
        {!loading && !loadError && (
          <Badge small tone={config?.ssoEnabled ? 'success' : 'neutral'}>
            {config?.ssoEnabled ? 'SSO enabled' : 'SSO not configured'}
          </Badge>
        )}
      </div>

      {loading && <p className="st-note">Loading SSO configuration…</p>}
      {loadError && <Notice tone="danger">{loadError}</Notice>}
      <form
        className="st-form"
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={enterRuns(() => {
          if (canSubmit && !saving) void save();
        })}
      >
        <Field label="Issuer URL">
          <input type="url" required placeholder="https://idp.example.com" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
        </Field>
        <Field label="Client ID">
          <input type="text" required placeholder="your-oidc-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} />
        </Field>
        <Field label="Client secret" hint={LEGACY_SECRET_HINT}>
          <input
            type="password"
            required
            autoComplete="new-password"
            placeholder="Enter a new client secret"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
          />
        </Field>

        {saveError && <Notice tone="danger">{saveError}</Notice>}
        {saved && !saveError && (
          <p className="st-note" role="status">
            SSO configuration saved.
          </p>
        )}

        <div className="st-form-actions">
          <Button variant="outline" disabled={!canSubmit} busy={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : config?.ssoEnabled ? 'Update SSO' : 'Enable SSO'}
          </Button>
        </div>
      </form>
    </div>
  );
}
