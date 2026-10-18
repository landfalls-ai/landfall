// SecurityPanel: feature 048 (task 7), the shared body for "Sign-in and SSO",
// extracted so it can be mounted both from the standalone `?security=1` page
// (`pages/SecuritySettingsPage.tsx`) and from the org dashboard's Settings, People
// and access, Sign-in and SSO section. Two entrances, one component, so there is
// nowhere for them to drift apart.
//
// specs/20261018-ui-overhaul (T062) reshaped it from five open cards that each
// opened with a paragraph into one short column:
//   1. Single sign-on: a status header with the Connect, Test, Activate steps.
//   2. Email domains and SCIM provisioning: collapsed rows, open once in use.
//   3. Guest access: the one switch that used to be the "General" tab.
//   4. Advanced: the legacy Keycloak method, closed unless it is already in use.
//   5. The break-glass line, always visible.
//
// One primary button at a time (FR-013): the identity provider's next step (Connect, Test or
// Activate). "Claim this domain" and "Enable SCIM" are outline buttons, since they sit in rows that
// open themselves once in use and would otherwise put three primaries on one view.
//
// Order of 1 and 2: the 043 tenant-IdP panels come FIRST, as the current,
// recommended path, and the provider before the domain claim, since a provider is
// useless without a domain claim and a domain claim is meaningless without a
// provider. The legacy method renders LAST and collapsed (#987): before that fix
// it sat first with a bold full-width CTA while the actually-current panel below
// it had a barely-visible button, exactly backwards from what a reader should
// conclude is primary.
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { InfoTip, Notice } from '@landfall/warroom-ui';
import { SsoConfig } from '../../admin/SsoConfig';
import { GuestJoinConfig } from '../../admin/GuestJoinConfig';
import { getOrgAuthMethods } from '../../api/orgAuth';
import { Disclosure, useDisclosureState } from './Disclosure';
import { IdentityProviderSettings } from './IdentityProviderSettings';
import { DomainClaims } from './DomainClaims';
import { ScimSettings } from './ScimSettings';
import './settings.css';

/** The break-glass line. It must stay visible: an admin about to require SSO has to know, at that moment, that they have not locked the organization out (FR-043). */
export const BREAK_GLASS_LINE = 'The organization owner always keeps a password sign-in, even when SSO is required.';

export function SecurityPanel({ slug }: { slug: string }): React.ReactElement {
  // Customer federation (identity provider + domain claims) is mounted only
  // when the deployment sets TENANT_IDP_ENABLED; without it those routes answer
  // a routing 404 and the form used to render anyway, then fail on save
  // (2026-09-03 error sweep on dev). The anonymous methods view carries the flag.
  const methods = useQuery({ queryKey: ['org-auth-methods', slug], queryFn: () => getOrgAuthMethods(slug), staleTime: 60_000 });
  const federation = methods.data?.federationAvailable;
  // The legacy method opens itself when this organization already uses it.
  const [legacyInUse, setLegacyInUse] = React.useState(false);
  const [advancedOpen, setAdvancedOpen] = useDisclosureState(legacyInUse);
  const onLegacyLoaded = React.useCallback((enabled: boolean) => setLegacyInUse(enabled), []);

  return (
    <div className="st-section" data-testid="security-panel">
      {federation === false && (
        <div data-testid="federation-unavailable">
          <Notice tone="info">
            Your own identity provider and verified email domains are not enabled on this Landfall deployment.
          </Notice>
        </div>
      )}
      {federation === true && (
        <>
          <IdentityProviderSettings slug={slug} />
          <DomainClaims slug={slug} />
        </>
      )}
      {/* 594-scim-onboarding (R15/S6): mounted UNCONDITIONALLY. SCIM works
          regardless of TENANT_IDP_ENABLED: nesting it inside the `federation
          === true` branch above would hide it on any deployment that hasn't
          turned on customer OIDC federation, even though SCIM has nothing to
          do with that flag. */}
      <ScimSettings slug={slug} />
      <GuestJoinConfig slug={slug} />
      <Disclosure
        title="Advanced"
        info={<InfoTip label="About advanced sign-in">Older methods that stay here for organizations already using them.</InfoTip>}
        open={advancedOpen}
        onToggle={setAdvancedOpen}
        testId="advanced-panel"
      >
        <SsoConfig slug={slug} onLoaded={onLegacyLoaded} />
      </Disclosure>
      <Notice tone="info">
        {BREAK_GLASS_LINE}{' '}
        <InfoTip label="About break-glass access">
          It cannot be turned off. Every use is recorded in the audit log, so a bad provider setup can be fixed without Landfall.
        </InfoTip>
      </Notice>
    </div>
  );
}
