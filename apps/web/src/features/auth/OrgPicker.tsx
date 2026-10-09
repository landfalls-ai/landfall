// OrgPicker.tsx — feature 045, US2 / US3. Rewritten by feature 048 for the
// person it is actually for.
//
// This screen is now ONLY ever reached by a returning member (the marketing
// site's "Create your organization" CTA carries `?start=create`, which
// `OnboardingFlow` reads to skip straight to `RegisterForm` — see that
// file's header). So it reads as a sign-in screen, not a fork between two
// unrelated jobs: "Sign in to your organization" / "Enter your
// organization's Landfall address", with the returning member's own recalled organizations leading
// the screen the moment there are any, and the slug field demoted to a
// "Use a different team" link beneath them. No credential is asked for here,
// because which credential to ask for is not yet known.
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
import { Button } from '@landfall/warroom-ui';
import { forgetOrg, listRecalledOrgs, type RecalledOrg } from './orgRecall';

/**
 * The address prefix shown before the slug field, so it reads as the URL it
 * genuinely is: `{host}/o/acme` IS this organization's dashboard address
 * (`parseRoute` serves it, `Organization.workspaceUrl` mints it). The
 * previous copy showed `acme` + `.landfalls.ai` — a subdomain that has never
 * resolved — and CreateOrg showed a third, equally fictional scheme
 * (`landfall.app/acme`); a sign-in screen must not promise an address the
 * product doesn't answer at. Derived from `window.location.host` so it is
 * correct on every deployment (dev, prod, local) by construction.
 */
function orgAddressPrefix(): string {
  try {
    return `${window.location.host}/o/`;
  } catch {
    return 'app.landfalls.ai/o/';
  }
}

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
  // The slug field is collapsed behind "Use a different team" whenever there
  // is a recall list to lead with instead. Forgetting the last recalled
  // organization drops `recalled` to empty and this recomputes to `true` on
  // its own — the field is never a dead end (US2 scenario 3).
  const [fieldRevealed, setFieldRevealed] = useState(false);
  const showSlugField = recalled.length === 0 || fieldRevealed;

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
        <h1>Sign in to your organization</h1>
        <p className="muted">Enter your organization&apos;s Landfall address.</p>
        {notice && <p className="error">{notice}</p>}

        {recalled.length > 0 && (
          <>
            <ul className="org-recall-list">
              {recalled.map((entry) => (
                <li key={entry.slug} className="org-recall-row">
                  {/* Selecting a recalled organization resolves its branch
                      FRESH from the server, exactly as typing the slug does —
                      the stored copy is never consulted for that (FR-014). */}
                  <button
                    type="button"
                    className="org-recall-item"
                    onClick={() => onChoose(entry.slug)}
                  >
                    {entry.displayName || entry.slug}
                  </button>
                  <button
                    type="button"
                    className="org-recall-remove"
                    aria-label={`Forget ${entry.displayName || entry.slug}`}
                    onClick={() => remove(entry.slug)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <hr className="org-recall-divider" />
          </>
        )}

        {showSlugField ? (
          <form onSubmit={submit}>
            <label htmlFor="org-slug">Organization</label>
            <div className="org-slug-row">
              <span className="org-slug-prefix">{orgAddressPrefix()}</span>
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
            </div>
            <button type="submit" disabled={!slug.trim()}>
              Continue
            </button>
          </form>
        ) : (
          <button type="button" className="link" onClick={() => setFieldRevealed(true)}>
            Use a different organization
          </button>
        )}
      </div>

      {/* US3 — both journeys already exist; this surfaces them at the new
          entry point rather than rebuilding them. A newly created organization
          defaults to password sign-in: `is_internal` is operator-set via SQL
          only, and a fresh org has no provider. It no longer needs to compete
          for attention here — the marketing site's CTA sends a first-time
          visitor straight past this screen to account creation, so anyone who
          still lands on this button chose to. */}
      <div className="card">
        <Button variant="outline" onClick={onCreateOrganization}>
          Create an organization
        </Button>
        <p className="muted small">
          Invited to an organization? Use the join link in your invitation email.
        </p>
      </div>
    </>
  );
}
