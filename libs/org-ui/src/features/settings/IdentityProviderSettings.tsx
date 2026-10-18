// IdentityProviderSettings: feature 043, task T054; reworked by
// specs/20261018-ui-overhaul (T062).
//
// Connect, Test, Activate, in that order and no other. The ordering is not UI
// politeness: FR-005 says a provider becomes usable by everyone else ONLY after an
// administrator has personally completed a real sign-in round trip through it,
// and this screen is where that gate is visible. The header shows the three steps
// and only the next one carries the primary button (`idpSteps`).
//
// Two guardrails hold throughout:
//   - the client secret is write-only. It is typed once, sent once, and never
//     read back: there is no field on the view type to render (FR-004), so this
//     component could not display one if it tried.
//   - no raw identifier reaches a human (024/031). "Tested by" is a display
//     name; the subject the provider asserted lives only in the audit log.
//
// What moved: the five actions that used to sit in one row (Re-validate, Rotate,
// Disable, Remove, plus Replace) are one menu with Remove last; the paragraph that
// opened the card and the one above the form are an InfoTip and a visible redirect
// URI to copy. What stays visible: the redirect URI, "Stored in the secret manager.
// Never shown again." under the secret field, and every error.
import { orgHost } from '../../host';
import React, { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Field,
  InfoTip,
  Menu,
  Modal,
  Notice,
  type MenuItemSpec,
} from '@landfall/warroom-ui';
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
import { SectionHeader } from '../shared/SectionHeader';
import { CopyCode } from './CopyCode';
import { Disclosure, useDisclosureState } from './Disclosure';
import { enterRuns } from './formKeys';
import { connectIsNext, idpStatusBadge, idpSteps, type IdpStepId } from './idpSteps';
import './settings.css';

interface Props {
  slug: string;
  /** Render with this provider (or none) and skip the first read. For string-render tests. */
  initialProvider?: TenantIdpView | null;
  /** Render as if a test sign-in had just been opened. For string-render tests. */
  initialTestStarted?: boolean;
}

export const SECRET_HINT = 'Stored in the secret manager. Never shown again.';

const STATUS_COPY: Record<TenantIdpView['status'], string> = {
  draft: 'Saved, not yet validated. Nobody can sign in with it.',
  verified: 'Validated. Complete a test sign-in to make it usable by your team.',
  active: 'Active. Your team signs in through this provider.',
  disabled: 'Disabled. Your team falls back to whatever else is available to them.',
};

type Confirming = 'disable' | 'remove' | null;

/**
 * What to tell the administrator after the provider is read again once a test sign-in was opened.
 * `done` is true when the server has recorded the test, which is what makes Activate available.
 * A background read (the window regained focus) says nothing until the test is done; a read the
 * person asked for always answers.
 */
export function testReadOutcome(found: Pick<TenantIdpView, 'testedAt'>, manual: boolean): { done: boolean; notice: string | null } {
  if (found.testedAt) return { done: true, notice: 'Test sign-in completed. You can activate the provider now.' };
  return { done: false, notice: manual ? 'No completed test sign-in yet. Finish it in the other tab, then check again.' : null };
}

export function IdentityProviderSettings({ slug, initialProvider, initialTestStarted }: Props): React.ReactElement {
  const seeded = initialProvider !== undefined;
  const [provider, setProvider] = useState<TenantIdpView | null>(initialProvider ?? null);
  const [loading, setLoading] = useState(!seeded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState('');
  const [issuer, setIssuer] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  const [replaceOpen, setReplaceOpen] = useDisclosureState(false);
  const [rotating, setRotating] = useState(false);
  const [newSecret, setNewSecret] = useState('');
  const [confirming, setConfirming] = useState<Confirming>(null);
  // Set once a test sign-in has been opened in another tab and cleared when the server has recorded it.
  const [testStarted, setTestStarted] = useState(initialTestStarted ?? false);

  useEffect(() => {
    if (seeded) return undefined;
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
  }, [slug, seeded]);

  /**
   * Reads the provider again after a test sign-in was started: the callback records `testedAt`
   * server-side in another tab, and nothing here would otherwise learn of it, so Activate would
   * not appear without a reload. A background read stays quiet on failure; a read the person asked for
   * ("Check again") reports it.
   */
  const recheck = React.useCallback(
    async (manual: boolean): Promise<void> => {
      if (manual) {
        setError(null);
        setNotice(null);
        setBusy(true);
      }
      try {
        const found = await getIdentityProvider(slug);
        setProvider(found);
        const outcome = testReadOutcome(found, manual);
        if (outcome.done) setTestStarted(false);
        if (outcome.notice) setNotice(outcome.notice);
      } catch (err) {
        if (manual) setError(humanizeApiError(err, 'Something went wrong.'));
      } finally {
        if (manual) setBusy(false);
      }
    },
    [slug],
  );

  // Once a test is under way, read the provider again whenever the person comes back to this tab.
  useEffect(() => {
    if (!testStarted) return undefined;
    const onBack = (): void => {
      if (document.visibilityState === 'hidden') return;
      void recheck(false);
    };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [testStarted, recheck]);

  /** Runs one call. True when it succeeded, so a dialog can close itself. */
  async function run(label: string, action: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await action();
      if (result && typeof result === 'object' && 'status' in result) {
        setProvider(result as TenantIdpView);
      }
      setNotice(label);
      return true;
    } catch (err) {
      // Validation failures ARE specific here, and deliberately so: the caller
      // is an authenticated organization administrator, and telling them
      // "your provider's discovery document declares a different issuer" helps
      // them far more than it helps anyone else (contract §PUT, step 2-5).
      setError(humanizeApiError(err, 'Something went wrong.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="st-block" data-testid="idp-panel">
        <p className="st-note">Loading…</p>
      </section>
    );
  }

  const redirectUri = `${orgHost().appOrigin().replace(/\/$/, '')}/o/${slug}/auth/sso/callback`;
  const steps = idpSteps(provider);
  const connectNext = connectIsNext(provider);
  const canSubmit = displayName.trim() !== '' && issuer.trim() !== '' && clientId.trim() !== '' && clientSecret !== '';

  const saveConfiguration = (): Promise<boolean> =>
    run('Provider validated and saved.', async () => {
      const saved = await setIdentityProvider(
        slug,
        { displayName: displayName.trim(), issuer: issuer.trim(), clientId: clientId.trim(), clientSecret },
        Boolean(provider),
      );
      // Drop the secret from component state the moment it is sent.
      setClientSecret('');
      return saved;
    });

  const closeRotate = (): void => {
    setRotating(false);
    setNewSecret('');
  };

  const rotate = (): void => {
    if (!newSecret || busy) return;
    void run('Secret rotated.', async () => {
      await rotateProviderSecret(slug, newSecret);
      return undefined;
    }).then((ok) => {
      if (ok) closeRotate();
    });
  };

  const menuItems: MenuItemSpec[] = provider
    ? [
        // `disabled` hides the item while a request runs (the Menu lists enabled items only), and the
        // guard covers a press that lands before the next render.
        {
          id: 'revalidate',
          label: 'Re-validate',
          disabled: busy,
          onSelect: () => {
            if (busy) return;
            void run('Re-validated against your provider.', () => revalidateProvider(slug));
          },
        },
        { id: 'rotate', label: 'Rotate secret', onSelect: () => setRotating(true) },
        ...(provider.status === 'active' ? [{ id: 'disable', label: 'Disable', onSelect: () => setConfirming('disable' as const) }] : []),
        { id: 'remove', label: 'Remove', separatorBefore: true, onSelect: () => setConfirming('remove' as const) },
      ]
    : [];

  const stepAction = (id: IdpStepId): React.ReactNode => {
    if (!provider) return null;
    if (id === 'test') {
      return (
        <>
          <Button
            variant="primary"
            small
            busy={busy}
            onClick={() =>
              void run('Opening a test sign-in…', async () => {
                const { redirectUrl } = await startProviderTest(slug);
                orgHost().openExternal(redirectUrl);
                setTestStarted(true);
                return undefined;
              })
            }
          >
            Run a test sign-in
          </Button>
          {testStarted && (
            <Button variant="outline" small busy={busy} onClick={() => void recheck(true)}>
              Check again
            </Button>
          )}
        </>
      );
    }
    if (id === 'activate') {
      return (
        <Button
          variant="primary"
          small
          // FR-005/FR-042: activation is impossible until a test sign-in has
          // been completed, and, server-side, by THIS administrator.
          disabled={!provider.testedAt}
          busy={busy}
          onClick={() => void run('Provider activated.', () => activateProvider(slug))}
        >
          Activate for everyone
        </Button>
      );
    }
    return null;
  };

  const connectForm = (primary: boolean): React.ReactElement => (
    <>
      <div className="st-uri">
        <span className="st-filter-label">Redirect URI to register</span>
        <CopyCode value={redirectUri} what="redirect URI" />
      </div>
      <form
        className="st-form"
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={enterRuns(() => {
          if (canSubmit && !busy) void saveConfiguration();
        })}
      >
        <Field label="Provider name">
          <input placeholder="Okta" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        <Field label="Issuer URL">
          <input placeholder="https://your-company.okta.com" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
        </Field>
        <Field label="Client ID">
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} />
        </Field>
        <Field label="Client secret" hint={SECRET_HINT}>
          <input type="password" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
        </Field>
        <div className="st-form-actions">
          <Button variant={primary ? 'primary' : 'outline'} disabled={!canSubmit} busy={busy} onClick={() => void saveConfiguration()}>
            {provider ? 'Replace and validate' : 'Validate and save'}
          </Button>
        </div>
      </form>
    </>
  );

  const badge = provider ? idpStatusBadge(provider.status) : null;

  return (
    <section className="st-block" data-testid="idp-panel">
      <SectionHeader
        title="Single sign-on"
        info={<InfoTip label="About single sign-on">Your people sign in through your own identity provider, so nobody needs a password here.</InfoTip>}
        action={provider ? <Menu label="Provider actions" items={menuItems} /> : null}
      />

      {provider && badge && (
        <div className="st-status">
          <span className="st-status-name">{provider.displayName}</span>
          <Badge small tone={badge.tone}>
            {badge.label}
          </Badge>
          <p className="st-status-copy">{STATUS_COPY[provider.status]}</p>
        </div>
      )}

      <ol className="st-steps" aria-label="Single sign-on steps">
        {steps.map((step, i) => (
          <li key={step.id} className={`st-step st-step--${step.state}`} aria-current={step.state === 'next' ? 'step' : undefined} data-step={step.id}>
            <span className="st-step-marker" aria-hidden="true">
              {step.state === 'done' ? '✓' : i + 1}
            </span>
            <span>{step.label}</span>
            <span className="st-sr">{step.state === 'done' ? ', done' : step.state === 'next' ? ', next' : ', later'}</span>
            {step.state === 'next' && stepAction(step.id)}
          </li>
        ))}
      </ol>

      {provider && (
        <dl className="st-facts">
          <dt>Issuer</dt>
          <dd>{provider.issuer}</dd>
          <dt>Client ID</dt>
          <dd>{provider.clientId}</dd>
          <dt>Last validated</dt>
          <dd>{provider.lastVerifiedAt ? new Date(provider.lastVerifiedAt).toLocaleString() : 'Not yet'}</dd>
          <dt>Test sign-in</dt>
          <dd>
            {provider.testedAt
              ? `Completed by ${provider.testedBy ?? 'an administrator'} on ${new Date(provider.testedAt).toLocaleString()}`
              : 'Not yet completed'}
          </dd>
        </dl>
      )}

      {connectNext ? (
        connectForm(true)
      ) : (
        <Disclosure title="Replace the configuration" headingLevel={3} open={replaceOpen} onToggle={setReplaceOpen} testId="idp-replace">
          {connectForm(false)}
        </Disclosure>
      )}

      {(error || notice) && (
        <div className="st-alerts">
          {error && <Notice tone="danger">{error}</Notice>}
          {notice && !error && (
            <p className="st-note" role="status">
              {notice}
            </p>
          )}
        </div>
      )}

      {rotating && (
        <Modal title="Rotate the client secret" onClose={closeRotate} width={420}>
          <form className="st-form" onSubmit={(e) => e.preventDefault()} onKeyDown={enterRuns(rotate)}>
            <Field label="New client secret" hint={SECRET_HINT}>
              <input type="password" autoComplete="off" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} />
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            <div className="st-confirm-actions">
              <Button variant="outline" onClick={closeRotate} disabled={busy}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!newSecret} busy={busy} onClick={rotate}>
                {busy ? 'Rotating…' : 'Rotate secret'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {confirming && provider && (
        <Modal title={confirming === 'remove' ? 'Remove the identity provider' : 'Disable the identity provider'} onClose={() => setConfirming(null)} width={420}>
          <p className="st-confirm-text">
            {confirming === 'remove'
              ? `${provider.displayName} is removed and your team falls back to the other ways to sign in.`
              : `${provider.displayName} is switched off and your team falls back to the other ways to sign in.`}
          </p>
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="st-confirm-actions">
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              busy={busy}
              onClick={() => {
                const which = confirming;
                void (which === 'remove'
                  ? run('Provider removed.', async () => {
                      await deleteProvider(slug);
                      setProvider(null);
                      return undefined;
                    })
                  : run('Provider disabled.', () => disableProvider(slug))
                ).then((ok) => {
                  if (ok) setConfirming(null);
                });
              }}
            >
              {confirming === 'remove' ? 'Remove provider' : 'Disable provider'}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
