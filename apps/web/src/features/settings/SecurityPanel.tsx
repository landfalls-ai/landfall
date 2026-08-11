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
import { ConnectedAssistants } from './ConnectedAssistants';
import { ApiKeys } from './ApiKeys';

export function SecurityPanel({ slug }: { slug: string }): React.ReactElement {
  return (
    <>
      <IdentityProviderSettings slug={slug} />
      <DomainClaims slug={slug} />
      {/* Feature 042 — the hosted connector: where to find its URL, and how to
          cut a connection without needing the assistant app. */}
      <ConnectedAssistants slug={slug} />
      {/* Feature 102 — same personal-credential shape as ConnectedAssistants
          above: reachable by any member, not admin-gated. */}
      <ApiKeys slug={slug} />
      <SsoConfig slug={slug} />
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
