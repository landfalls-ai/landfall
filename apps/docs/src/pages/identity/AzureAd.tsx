import React from 'react';

export function AzureAdDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started · Identity</div>
      <h1>Connecting Azure AD / Entra ID to Landfall</h1>
      <p className="lead">
        Two independent connections, both configured from Landfall's <span className="mono">
        Settings → Security</span> screen: Entra ID as your organization's sign-in provider (OIDC),
        and Entra ID as the source of truth for who's on your team (SCIM, via an{' '}
        <span className="mono">Enterprise Application</span>'s provisioning feature).
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Microsoft Entra ID</div>
          <div className="fn">app registration + enterprise app</div>
        </div>
        <div className="flow-arrow">↔</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Security</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>An Entra ID role that can register applications (Application Administrator or Global Administrator).</li>
        <li>An admin seat on your Landfall organization.</li>
        <li>Entra ID P1/P2 (or equivalent) for the automatic SCIM provisioning feature — a free tenant can still be used for manual sign-in only.</li>
      </ul>

      <h2>Part 1 — Sign-in (OIDC)</h2>
      <ol className="steps">
        <li>
          <h3>Entra admin center → App registrations → New registration</h3>
          <p>
            Name it "Landfall". Under <span className="mono">Supported account types</span>, choose
            single tenant unless you specifically want to allow sign-in from other Entra tenants too.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">entra.microsoft.com/.../App registrations/RegisterApp</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">Entra ID's "Register an application" form.</span>
              </div>
            </div>
            <figcaption>Entra ID's Register an application form with the name Landfall and single tenant chosen under Supported account types.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Redirect URI (platform: Web)</h3>
          <p>
            Open Landfall's <span className="mono">Settings → Security → Single sign-on</span>{' '}
            panel first for the exact value to paste as the Web redirect URI:
          </p>
          <pre className="mono">{`https://<your-landfall-domain>/o/<your-org-slug>/auth/sso/callback`}</pre>
        </li>
        <li>
          <h3>Create a client secret, copy the tenant/client IDs</h3>
          <p>
            Under <span className="mono">Certificates &amp; secrets</span>, create a new client
            secret and copy its value immediately — Entra never shows it again either. The issuer
            Landfall needs is:
          </p>
          <pre className="mono">{`https://login.microsoftonline.com/<tenant-id>/v2.0`}</pre>
          <p>
            Paste the display name, issuer, the app's <span className="mono">Application (client)
            ID</span>, and the client secret into Landfall's Single sign-on panel and save.
          </p>
        </li>
        <li>
          <h3>Run a test sign-in, then activate</h3>
          <p>
            Click <strong>Run a test sign-in</strong>, complete it as yourself, then{' '}
            <strong>Activate for everyone</strong> — required before any teammate can sign in
            through this provider.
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
          <h3>Entra admin center → Enterprise applications → New application → Create your own application</h3>
          <p>
            Choose <strong>"Integrate any other application you don't find in the gallery
            (Non-gallery)"</strong>. This is a separate object from the app registration in Part 1,
            even though it can share the same name.
          </p>
        </li>
        <li>
          <h3>Provisioning tab → Automatic</h3>
          <p>
            Open the new enterprise application's <span className="mono">Provisioning</span> tab,
            set mode to <strong>Automatic</strong>, and expand <span className="mono">Admin
            Credentials</span>.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">entra.microsoft.com/.../Provisioning/Overview</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">
                  Entra ID's Provisioning "Admin Credentials" panel with Tenant URL and Secret Token
                  fields, plus the "Test Connection" button.
                </span>
              </div>
            </div>
            <figcaption>Entra ID's Provisioning tab in Automatic mode with the Admin Credentials panel expanded: Tenant URL, Secret Token and the Test Connection button.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Paste the base URL and token, test the connection</h3>
          <p>
            Set <span className="mono">Tenant URL</span> to the base URL from Landfall's panel and{' '}
            <span className="mono">Secret Token</span> to the bearer token — Entra sends it as{' '}
            <span className="mono">Authorization: Bearer &lt;token&gt;</span>. Click{' '}
            <strong>Test Connection</strong>, save, then set{' '}
            <span className="mono">Provisioning Status</span> to <strong>On</strong>.
          </p>
        </li>
        <li>
          <h3>Assign users or groups, and map a group to a Landfall role (optional)</h3>
          <p>
            Under the enterprise application's <span className="mono">Users and groups</span>, assign
            who should be provisioned — Entra provisions only assigned users/groups, unlike some
            other providers' "sync everyone" default. To grant a specific role, add a matching row
            in Landfall's SCIM panel (group name → role key); an unmapped group falls back to
            Landfall's default role.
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
              <th>Issuer</th>
              <td><span className="mono">https://login.microsoftonline.com/&lt;tenant-id&gt;/v2.0</span></td>
            </tr>
            <tr>
              <th>SCIM Tenant URL</th>
              <td>Shown in Landfall's SCIM panel once enabled</td>
            </tr>
            <tr>
              <th>SCIM Secret Token</th>
              <td><span className="mono">Authorization: Bearer &lt;token&gt;</span></td>
            </tr>
            <tr>
              <th>Entra provisioning location</th>
              <td>Enterprise applications → (your app) → Provisioning</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="muted small">
        Entra ID console steps last verified against Microsoft's own documentation: 2026-09-11.
      </p>
    </div>
  );
}
