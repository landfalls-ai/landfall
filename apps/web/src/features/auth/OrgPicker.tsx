// OrgPicker.tsx — feature 045, US2 / US3.
//
// The first screen a SIGNED-OUT person sees: which organization are you signing
// in to? No credential is asked for here, because which credential to ask for
// is not yet known.
//
// ── Why it only ever shows a slug ─────────────────────────────────────────
// The pre-auth lookup returns the authentication METHODS and nothing else — no
// organization name, no id, no provider name, no issuer (FR-008). So a typed
// slug is displayed as typed. A RECALLED organization may show a friendlier
// name, because that name came from a previous AUTHENTICATED session
// (`GET /me` → `sessionOrganization.name`), never from the anonymous lookup.
//
// ── Who reaches this screen ───────────────────────────────────────────────
// Only people with no valid session. FR-023 is emphatic that a returning person
// who is still signed in goes straight into their organization and never sees
// this at all; signing out is what brings them back here (FR-024). The
// precedence is enforced in `OnboardingFlow`, not here.

import React, { useState } from 'react';
import { Button } from '../../ds';
import { forgetOrg, listRecalledOrgs, type RecalledOrg } from './orgRecall';

interface OrgPickerProps {
  /** Called with the chosen slug. The branch is resolved AFTER this, fresh. */
  onChoose: (slug: string) => void;
  onCreateOrganization: () => void;
  /**
   * Set when a sign-in round trip came back unhappy — a cancelled or failed
   * authentication at the provider lands here with a plain sentence rather
   * than a raw callback error (spec, Edge Cases).
   */
  notice?: string | null;
}

export function OrgPicker({
  onChoose,
  onCreateOrganization,
  notice,
}: OrgPickerProps): React.ReactElement {
  const [slug, setSlug] = useState('');
  // Read once per mount. Expiry is applied inside `listRecalledOrgs`, so an
  // entry older than 90 days is already gone by the time it gets here.
  const [recalled, setRecalled] = useState<RecalledOrg[]>(() => listRecalledOrgs());

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    const value = slug.trim().toLowerCase();
    if (value) onChoose(value);
  }

  function remove(target: string): void {
    forgetOrg(target);
    setRecalled(listRecalledOrgs());
  }

  return (
    <>
      <div className="card">
        <h1>Sign in to Landfall</h1>
        <p className="muted">Which organization are you signing in to?</p>
        {notice && <p className="error">{notice}</p>}

        {recalled.length > 0 && (
          <ul className="org-recall">
            {recalled.map((entry) => (
              <li key={entry.slug}>
                {/* Selecting a recalled organization resolves its branch
                    FRESH from the server, exactly as typing the slug does —
                    the stored copy is never consulted for that (FR-014). */}
                <button type="button" className="link" onClick={() => onChoose(entry.slug)}>
                  {entry.displayName || entry.slug}
                </button>
                <button
                  type="button"
                  className="link"
                  aria-label={`Forget ${entry.displayName || entry.slug}`}
                  onClick={() => remove(entry.slug)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Always present, never a dead end — a fresh browser with an empty
            recall list still has the typed-slug path (US2 scenario 3). */}
        <form onSubmit={submit}>
          <label htmlFor="org-slug">Organization</label>
          <input
            id="org-slug"
            type="text"
            required
            autoFocus
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="acme"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
          />
          <button type="submit" disabled={!slug.trim()}>
            Continue
          </button>
        </form>
      </div>

      {/* US3 — both journeys already exist; this surfaces them at the new
          entry point rather than rebuilding them. A newly created organization
          defaults to password sign-in: `is_internal` is operator-set via SQL
          only, and a fresh org has no provider. */}
      <div className="card">
        <Button variant="outline" onClick={onCreateOrganization}>
          Create an organization
        </Button>
        <p className="muted small">
          Been invited? Open the invitation link from your email to join.
        </p>
      </div>
    </>
  );
}
