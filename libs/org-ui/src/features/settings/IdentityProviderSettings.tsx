// IdentityProviderSettings — feature 043, task T054.
//
// Configure → test → activate, in that order and no other. The ordering is not
// UI politeness: FR-005 says a provider becomes usable by everyone else ONLY
// after an administrator has personally completed a real sign-in round trip
// through it, and this screen is where that gate is visible.
//
// Two guardrails hold throughout:
//   • the client secret is write-only. It is typed once, sent once, and never
//     read back — there is no field on the view type to render (FR-004), so
//     this component could not display one if it tried.
//   • no raw identifier reaches a human (024/031). "Tested by" is a display
//     name; the subject the provider asserted lives only in the audit log.

import { orgHost } from '../../host';
import React, { useEffect, useState } from 'react';
import {
  activateProvider,
  deleteProvider,
  disableProvider,
  getIdentityProvider,
  revalidateProvider,
  rotateProviderSecret,
  setIdentityProvider,
  startProviderTest,
  type TenantIdpView,
} from '../../api';
// Feature 048 (task 8): no raw API error code ever reaches this screen —
// specific server validation messages (e.g. an issuer mismatch) still pass
// through unchanged, since only bare enum-shaped codes get mapped.
import { humanizeApiError } from '../org/apiErrors';

interface Props {
  slug: string;
}

const STATUS_COPY: Record<TenantIdpView['status'], string> = {
  draft: 'Saved, not yet validated. Nobody can sign in with it.',
  verified: 'Validated. Complete a test sign-in to make it usable by your team.',
  active: 'Active. Your team signs in through this provider.',
  disabled: 'Disabled. Your team falls back to whatever else is available to them.',
};

export function IdentityProviderSettings({ slug }: Props): React.ReactElement {
  const [provider, setProvider] = useState<TenantIdpView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [issuer, setIssuer] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await getIdentityProvider(slug);
        if (!cancelled) setProvider(found);
      } catch {
        // 404 — no provider yet. Not an error; it is the starting state.
        if (!cancelled) setProvider(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  async function run(label: string, action: () => Promise<unknown>): Promise<void> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await action();
      if (result && typeof result === 'object' && 'status' in result) {
        setProvider(result as TenantIdpView);
      }
      setNotice(label);
    } catch (err) {
      // Validation failures ARE specific here, and deliberately so: the caller
      // is an authenticated organization administrator, and telling them
      // "your provider's discovery document declares a different issuer" helps
      // them far more than it helps anyone else (contract §PUT, step 2-5).
      setError(humanizeApiError(err, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p>Loading…</p>;

  return (
    <section className="card">
      <h2>Single sign-on</h2>
      <p>
        Connect your organization&apos;s own identity provider. Your people sign in where they
        already do, and nobody has a password in a Landfall-operated system.
      </p>

      {provider && (
        <div className="idp-status">
          <p>
            <strong>{provider.displayName}</strong> — {STATUS_COPY[provider.status]}
          </p>
          <dl>
            <dt>Issuer</dt>
            <dd>{provider.issuer}</dd>
            <dt>Client ID</dt>
            <dd>{provider.clientId}</dd>
            <dt>Last validated</dt>
            <dd>{provider.lastVerifiedAt ? new Date(provider.lastVerifiedAt).toLocaleString() : '—'}</dd>
            <dt>Test sign-in</dt>
            <dd>
              {provider.testedAt
                ? `Completed by ${provider.testedBy ?? 'an administrator'} on ${new Date(provider.testedAt).toLocaleString()}`
                : 'Not yet completed'}
            </dd>
          </dl>
        </div>
      )}

      <h3>{provider ? 'Replace the configuration' : 'Connect a provider'}</h3>
      <p className="hint">
        Register Landfall as an application in your provider, then paste its details here. The
        redirect URI to register is{' '}
        <code>{`${orgHost().appOrigin().replace(/\/$/, '')}/o/${slug}/auth/sso/callback`}</code>.
      </p>
      <label htmlFor="idp-name">Provider name</label>
      <input
        id="idp-name"
        placeholder="Okta"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
      />
      <label htmlFor="idp-issuer">Issuer URL</label>
      <input
        id="idp-issuer"
        placeholder="https://your-company.okta.com"
        value={issuer}
        onChange={(e) => setIssuer(e.target.value)}
      />
      <label htmlFor="idp-client-id">Client ID</label>
      <input id="idp-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} />
      <label htmlFor="idp-client-secret">Client secret</label>
      <input
        id="idp-client-secret"
        type="password"
        autoComplete="off"
        value={clientSecret}
        onChange={(e) => setClientSecret(e.target.value)}
      />
      <p className="hint">
        The secret is stored in Landfall&apos;s secret manager and is never shown again, here or on
        any other screen.
      </p>

      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}

      {/* #988: every action below used to be a bare `<button type="button">`
          with no class — none of it matched the `button[type='submit']`
          primary-pill rule, so all six fell through to raw, unstyled browser
          defaults instead of any intentional design (indistinguishable from
          the "Validate and save" bug this issue reported). `.button` /
          `.button-secondary` are now applied by actual semantic weight:
          the one action that saves the form is primary, everything else
          (test/re-validate/rotate/disable) is secondary, and removal is the
          secondary shape with the danger color, matching how Invitations'
          "Revoke" and this same file's other destructive actions read
          elsewhere in Settings. */}
      <div className="button-row">
        <button
          type="button"
          className="button"
          disabled={busy || !displayName.trim() || !issuer.trim() || !clientId.trim() || !clientSecret} aria-busy={busy || undefined}
          onClick={() =>
            void run('Provider validated and saved.', async () => {
              const saved = await setIdentityProvider(
                slug,
                {
                  displayName: displayName.trim(),
                  issuer: issuer.trim(),
                  clientId: clientId.trim(),
                  clientSecret,
                },
                Boolean(provider),
              );
              // Drop the secret from component state the moment it is sent.
              setClientSecret('');
              return saved;
            })
          }
        >
          {provider ? 'Replace and validate' : 'Validate and save'}
        </button>

        {provider && provider.status !== 'draft' && (
          <button
            type="button"
            className="button-secondary"
            disabled={busy}
            onClick={() =>
              void run('Opening a test sign-in…', async () => {
                const { redirectUrl } = await startProviderTest(slug);
                orgHost().openExternal(redirectUrl);
                return undefined;
              })
            }
          >
            Run a test sign-in
          </button>
        )}

        {provider?.status === 'verified' && (
          <button
            type="button"
            className="button"
            // FR-005/FR-042: activation is impossible until a test sign-in has
            // been completed — and, server-side, by THIS administrator.
            disabled={busy || !provider.testedAt} aria-busy={busy || undefined}
            title={
              provider.testedAt
                ? undefined
                : 'Complete a test sign-in through this provider first.'
            }
            onClick={() => void run('Provider activated.', () => activateProvider(slug))}
          >
            Activate for everyone
          </button>
        )}

        {provider && (
          <>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => void run('Re-validated against your provider.', () => revalidateProvider(slug))}
            >
              Re-validate
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busy || !clientSecret}
              onClick={() =>
                void run('Secret rotated.', async () => {
                  await rotateProviderSecret(slug, clientSecret);
                  setClientSecret('');
                  return undefined;
                })
              }
            >
              Rotate secret
            </button>
            {provider.status === 'active' && (
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => void run('Provider disabled.', () => disableProvider(slug))}
              >
                Disable
              </button>
            )}
            <button
              type="button"
              className="button-secondary danger"
              disabled={busy}
              onClick={() =>
                void run('Provider removed.', async () => {
                  await deleteProvider(slug);
                  setProvider(null);
                  return undefined;
                })
              }
            >
              Remove
            </button>
          </>
        )}
      </div>
    </section>
  );
}
