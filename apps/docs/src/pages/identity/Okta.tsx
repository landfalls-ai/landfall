import React from 'react';

export function OktaDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started · Identity</div>
      <h1>Connecting Okta to Landfall</h1>
      <p className="lead">
        Two independent connections, both configured from Landfall's own <span className="mono">
        Settings → Security</span> screen: Okta as your organization's sign-in provider (OIDC), and
        Okta as the source of truth for who's on your team (SCIM). Set up either one alone, or both
        together.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Okta</div>
          <div className="fn">OIDC app + SCIM integration</div>
        </div>
        <div className="flow-arrow">↔</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Security</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>Okta admin access (Super Admin, or an admin role that can create apps).</li>
        <li>An admin seat on your Landfall organization.</li>
        <li>For the SSO half: Landfall's SSO plan entitlement. For the SCIM half: Landfall's SCIM plan entitlement.</li>
      </ul>

      <h2>Part 1 — Sign-in (OIDC)</h2>
      <ol className="steps">
        <li>
          <h3>Okta Admin Console → Applications → Create App Integration</h3>
          <p>
            Choose <strong>OIDC — OpenID Connect</strong> as the sign-in method, and{' '}
            <strong>Web Application</strong> as the application type.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourorg.okta.com/admin/apps/add-app</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">
                  Okta's "Create a new app integration" dialog with OIDC / Web Application selected.
                </span>
              </div>
            </div>
            <figcaption>Okta's Create a new app integration dialog with OIDC and Web Application selected.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Sign-in redirect URI</h3>
          <p>
            In Landfall, open <span className="mono">Settings → Security → Single sign-on</span>{' '}
            first — the exact callback URL to paste into Okta's{' '}
            <span className="mono">Sign-in redirect URIs</span> field is shown right there:
          </p>
          <pre className="mono">{`https://<your-landfall-domain>/o/<your-org-slug>/auth/sso/callback`}</pre>
        </li>
        <li>
          <h3>Copy the client credentials, paste them into Landfall</h3>
          <p>
            After saving, Okta shows a <span className="mono">Client ID</span> and{' '}
            <span className="mono">Client secret</span> under the app's <span className="mono">
            General</span> tab. In Landfall's Single sign-on panel, fill in a display name (e.g.
            "Okta"), the issuer (<span className="mono">https://yourorg.okta.com</span>), the client
            ID, and the client secret, then save. The secret is write-only — Landfall never shows it
            back once saved.
          </p>
        </li>
        <li>
          <h3>Run a test sign-in, then activate</h3>
          <p>
            Landfall requires a real test sign-in through the provider before anyone else can use it
            — click <strong>Run a test sign-in</strong>, complete it as yourself, then{' '}
            <strong>Activate for everyone</strong>.
          </p>
        </li>
      </ol>

      <h2>Part 2 — User provisioning (SCIM)</h2>
      <p className="lead">
        Okta's App Integration Wizard supports SCIM provisioning directly on the same app you
        created above (or a separate one, if you'd rather keep sign-in and provisioning apart).
      </p>
      <ol className="steps">
        <li>
          <h3>Enable SCIM in Landfall first</h3>
          <p>
            In Landfall's <span className="mono">Settings → Security → SCIM provisioning</span>{' '}
            panel, click <strong>Enable SCIM</strong>. Copy the base URL shown, and copy the bearer
            token — it is shown exactly once.
          </p>
        </li>
        <li>
          <h3>Okta app → General → App Settings → Provisioning</h3>
          <p>
            Edit the app, check <strong>Enable SCIM provisioning</strong>, then open the new{' '}
            <span className="mono">Provisioning</span> tab and choose{' '}
            <strong>Configure API Integration</strong>.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourorg.okta.com/admin/app/.../instance/.../provisioning</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">
                  Okta's Provisioning tab, "Configure API Integration" panel with SCIM connector base
                  URL and API token fields.
                </span>
              </div>
            </div>
            <figcaption>Okta's Provisioning tab with the Configure API Integration panel showing the SCIM connector base URL and API token fields.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Paste the base URL and token</h3>
          <p>
            Set <span className="mono">SCIM connector base URL</span> to the base URL Landfall
            showed you, and <span className="mono">API Token</span> (Okta's field for the bearer
            credential) to the token — Okta sends it as{' '}
            <span className="mono">Authorization: Bearer &lt;token&gt;</span>. Click{' '}
            <strong>Test API Credentials</strong> to confirm Okta can reach Landfall.
          </p>
        </li>
        <li>
          <h3>Turn on the provisioning features you want</h3>
          <p>
            Under <span className="mono">To App</span>, enable <strong>Create Users</strong>,{' '}
            <strong>Update User Attributes</strong>, and <strong>Deactivate Users</strong>. Assign
            people or groups to the app to start provisioning them.
          </p>
        </li>
        <li>
          <h3>Map a group to a Landfall role (optional)</h3>
          <p>
            By default, a provisioned person with no matching group gets Landfall's default role.
            To grant a specific role to an Okta group, push that group to the app (Okta's{' '}
            <span className="mono">Push Groups</span> tab), then add a matching row in Landfall's
            SCIM panel — group name to role key. Landfall never invents this mapping on its own from
            an Okta sync; you set it explicitly, once, and it survives every future sync unchanged.
          </p>
        </li>
      </ol>

      <div className="table-wrap">
        <table>
          <tbody>
            <tr>
              <th>Sign-in redirect URI</th>
              <td><span className="mono">https://&lt;domain&gt;/o/&lt;slug&gt;/auth/sso/callback</span></td>
            </tr>
            <tr>
              <th>SCIM base URL</th>
              <td>Shown in Landfall's SCIM panel once enabled</td>
            </tr>
            <tr>
              <th>SCIM auth header</th>
              <td><span className="mono">Authorization: Bearer &lt;token&gt;</span></td>
            </tr>
            <tr>
              <th>Okta provisioning location</th>
              <td>App → General → App Settings → Provisioning → Configure API Integration</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="muted small">Okta console steps last verified against Okta's own documentation: 2026-09-11.</p>
    </div>
  );
}
