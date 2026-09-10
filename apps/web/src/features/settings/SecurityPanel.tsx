// SecurityPanel — feature 048 (task 7): the shared body for "Security & SSO",
// extracted so it can be mounted both from the standalone `?security=1` page
// (`pages/SecuritySettingsPage.tsx`) and from the org dashboard's
// Settings > Security & SSO sub-section — two entrances, one component, so
// there is nowhere for them to drift apart.
//
// Before this, `SecuritySettingsPage` (SSO, domain claims, identity provider)
// was a built, working screen with NO LINK TO IT anywhere in the navigation —
// reachable only by typing the URL. `SsoConfig` (the older, still-live
// Keycloak-brokering config) had the same problem: it was reachable for
// exactly one screen, right after creating an organization
// (`pages/OnboardingFlow.tsx`'s 'workspace' step), and nowhere again after
// that. Both get a permanent home here.
//
// Order: the 043 tenant-IdP panels (`IdentityProviderSettings` then
// `DomainClaims` — provider-before-domain-claim, since a provider is useless
// without a domain claim and a domain claim is meaningless without a
// provider) come FIRST, as the current, recommended path. `SsoConfig`
// (legacy Keycloak brokering, still live — see feature 043's header note
// that Keycloak narrows but is not yet removed) renders LAST and collapsed
// (#987) — before this fix it sat first with a bold full-width CTA while the
// actually-current panel below it had a barely-visible button, exactly
// backwards from what a user should conclude is primary.
import React from 'react';
import { SsoConfig } from '../../admin/SsoConfig';
import { IdentityProviderSettings } from './IdentityProviderSettings';
import { DomainClaims } from './DomainClaims';
import { ScimSettings } from './ScimSettings';
import { href } from '../../app/routes';
import { useQuery } from '@tanstack/react-query';
import { getOrgAuthMethods } from '../../api/orgSignin';

export function SecurityPanel({ slug }: { slug: string }): React.ReactElement {
  // Customer federation (identity provider + domain claims) is mounted only
  // when the deployment sets TENANT_IDP_ENABLED; without it those routes answer
  // a routing 404 and the form used to render anyway, then fail on save
  // (2026-09-03 error sweep on dev). The anonymous methods view carries the flag.
  const methods = useQuery({ queryKey: ['org-auth-methods', slug], queryFn: () => getOrgAuthMethods(slug), staleTime: 60_000 });
  const federation = methods.data?.federationAvailable;
  return (
    <>
      {federation === false && (
        <section className="card" data-testid="federation-unavailable">
          <h2>Single sign-on</h2>
          <p className="muted small">
            Customer federation (your own identity provider and verified email domains) is not enabled on
            this Landfall deployment. The Enterprise SSO configuration below still applies.
          </p>
        </section>
      )}
      {federation === true && (
        <>
          <IdentityProviderSettings slug={slug} />
          <DomainClaims slug={slug} />
        </>
      )}
      {/* 594-scim-onboarding (R15/S6): mounted UNCONDITIONALLY. SCIM works
          regardless of TENANT_IDP_ENABLED — nesting it inside the `federation
          === true` branch above would hide it on any deployment that hasn't
          turned on customer OIDC federation, even though SCIM has nothing to
          do with that flag. */}
      <ScimSettings slug={slug} />
      <SsoConfig slug={slug} />
      {/* Feature 20260904-091743: connected assistants and API keys are
          personal credentials, managed under Your settings, not here. */}
      <p className="muted small">
        Your own connected assistants and API keys live under{' '}
        <a href={href.me(slug, 'assistants')}>Your settings</a>.
      </p>
      <section className="card">
        <h2>Break-glass access</h2>
        {/* FR-043, surfaced in the organization's security settings exactly as
            the requirement asks. An admin about to require SSO needs to know,
            at that moment, that they have not locked the organization out. */}
        <p>
          The organization owner always keeps a password sign-in, even when SSO is required. It
          cannot be turned off, and every use of it is recorded in the audit log. This is what
          makes a misconfigured identity provider recoverable without contacting Landfall.
        </p>
      </section>
    </>
  );
}
