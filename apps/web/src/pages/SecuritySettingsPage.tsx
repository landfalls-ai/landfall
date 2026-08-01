// SecuritySettingsPage — feature 043. Where an organization configures how its
// people sign in.
//
// The two panels are in this order deliberately: a provider is useless without
// a domain claim if you want email routing or auto-linking, but a domain claim
// is meaningless without a provider. Provider first is the order the setup
// actually happens in, and it is the order SC-001's fifteen minutes assumes.

import React from 'react';
import { Brand } from '../ds';
import { IdentityProviderSettings } from '../features/settings/IdentityProviderSettings';
import { DomainClaims } from '../features/settings/DomainClaims';
import { ConnectedAssistants } from '../features/settings/ConnectedAssistants';

export function SecuritySettingsPage({ slug }: { slug: string }): React.ReactElement {
  return (
    <main className="app">
      <div className="brand">
        <Brand size={22} />
      </div>
      <h1>Security</h1>
      <IdentityProviderSettings slug={slug} />
      <DomainClaims slug={slug} />
      {/* Feature 042 — the hosted connector: where to find its URL, and how to
          cut a connection without needing the assistant app. */}
      <ConnectedAssistants slug={slug} />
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
    </main>
  );
}
