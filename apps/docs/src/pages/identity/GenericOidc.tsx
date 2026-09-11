import React from 'react';

export function GenericOidcDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started · Identity</div>
      <h1>Connecting any other identity provider (generic OIDC + SCIM)</h1>
      <p className="lead">
        Not on Okta, Entra ID, or Google Workspace? Landfall's sign-in and provisioning are both
        implemented against open standards — OpenID Connect discovery for sign-in, SCIM 2.0 (RFC
        7643/7644) for provisioning — so any standards-compliant provider works the same way these
        guides describe for the named three, using the values below instead of a specific console's
        screens.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Your identity provider</div>
          <div className="fn">any OIDC + SCIM 2.0 implementation</div>
        </div>
        <div className="flow-arrow">↔</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Security</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Your provider's OIDC discovery document URL (or its issuer, if discovery is at the standard well-known path).</li>
        <li>The ability to register a confidential OIDC client (one that can hold a client secret) in your provider.</li>
        <li>For provisioning: your provider's own SCIM 2.0 client configuration screen, wherever it lives.</li>
        <li>An admin seat on your Landfall organization.</li>
      </ul>

      <h2>Part 1 — Sign-in (OIDC)</h2>
      <ol className="steps">
        <li>
          <h3>Register a confidential OIDC client for Landfall</h3>
          <p>
            In your provider's own console, register a new application/client as{' '}
            <strong>Authorization Code flow</strong>, confidential (a client secret, not
            public/PKCE-only — Landfall's server holds the secret and exchanges the code
            server-side).
          </p>
        </li>
        <li>
          <h3>Redirect URI</h3>
          <p>
            Open Landfall's <span className="mono">Settings → Security → Single sign-on</span>{' '}
            panel first for the exact value to register:
          </p>
          <pre className="mono">{`https://<your-landfall-domain>/o/<your-org-slug>/auth/sso/callback`}</pre>
        </li>
        <li>
          <h3>Issuer and discovery</h3>
          <p>
            Landfall fetches your provider's configuration from{' '}
            <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span>. If your
            provider publishes discovery at a different path, Landfall's panel accepts an explicit
            discovery URL override alongside the issuer — use it if the standard path 404s.
          </p>
        </li>
        <li>
          <h3>Scopes, client ID and secret, then test and activate</h3>
          <p>
            Request at minimum <span className="mono">openid</span>, <span className="mono">
            email</span>, and <span className="mono">profile</span> (Landfall's default). Paste the
            client ID and secret into Landfall's panel, save, run{' '}
            <strong>a test sign-in</strong> as yourself, then <strong>activate</strong> — required
            before anyone else can sign in through this provider.
          </p>
        </li>
      </ol>

      <h2>Part 2 — User provisioning (SCIM)</h2>
      <ol className="steps">
        <li>
          <h3>Enable SCIM in Landfall first</h3>
          <p>
            In Landfall's <span className="mono">Settings → Security → SCIM provisioning</span>{' '}
            panel, click <strong>Enable SCIM</strong>. Copy the base URL and the one-time bearer
            token.
          </p>
        </li>
        <li>
          <h3>Configure your provider's SCIM client</h3>
          <p>
            In your provider's own SCIM/provisioning configuration, set the base URL to the value
            from Landfall's panel, and configure it to send the bearer token as a standard{' '}
            <span className="mono">Authorization: Bearer &lt;token&gt;</span> header on every
            request — the RFC 7644 §2.1 OAuth Bearer Token authentication scheme, which is what
            Landfall's SCIM endpoint expects (advertised at its own{' '}
            <span className="mono">/ServiceProviderConfig</span> discovery endpoint).
          </p>
        </li>
        <li>
          <h3>Users and Groups</h3>
          <p>
            Landfall implements the SCIM <span className="mono">Users</span> resource (create, read,
            filter by <span className="mono">userName</span>, patch — including the{' '}
            <span className="mono">active:false</span> operation your provider sends to
            deprovision someone) and a minimal <span className="mono">Groups</span> resource used
            only to carry a group's <span className="mono">displayName</span> for role resolution —
            Landfall does not model group membership beyond that.
          </p>
        </li>
        <li>
          <h3>Map a group to a Landfall role (optional)</h3>
          <p>
            A provisioned person's role comes from the group(s) your provider sends on their{' '}
            <span className="mono">User</span> resource. Add a row in Landfall's SCIM panel (group
            display name → role key) for any group you want to grant a specific role; an unmapped
            group falls back to Landfall's default role. This mapping is admin-configured only —
            your provider's own sync traffic can read from it but can never write or change it.
          </p>
        </li>
      </ol>

      <div className="table-wrap">
        <table>
          <tbody>
            <tr>
              <th>Redirect URI</th>
              <td><span className="mono">https://&lt;domain&gt;/o/&lt;slug&gt;/auth/sso/callback</span></td>
            </tr>
            <tr>
              <th>Discovery</th>
              <td><span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span> (override accepted)</td>
            </tr>
            <tr>
              <th>Scopes</th>
              <td><span className="mono">openid email profile</span> (default; customizable)</td>
            </tr>
            <tr>
              <th>SCIM base URL</th>
              <td>Shown in Landfall's SCIM panel once enabled</td>
            </tr>
            <tr>
              <th>SCIM authentication</th>
              <td>OAuth Bearer Token (RFC 7644 §2.1) — <span className="mono">Authorization: Bearer &lt;token&gt;</span></td>
            </tr>
            <tr>
              <th>SCIM resources</th>
              <td>Users (full CRUD + filter + patch), Groups (minimal — displayName only)</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="muted small">
        This guide describes Landfall's own implementation of the OIDC and SCIM 2.0 standards, last
        verified against Landfall's contract for this feature: 2026-09-11.
      </p>
    </div>
  );
}
