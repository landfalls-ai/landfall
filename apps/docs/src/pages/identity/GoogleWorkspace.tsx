import React from 'react';

export function GoogleWorkspaceDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started · Identity</div>
      <h1>Connecting Google Workspace to Landfall</h1>
      <p className="lead">
        Two independent connections, both configured from Landfall's <span className="mono">
        Settings → Security</span> screen: Google as your organization's sign-in provider (OIDC via
        Google Cloud), and Google as the source of truth for who's on your team — Google Workspace's
        provisioning is delivered through third-party SCIM apps installed from the Google Workspace
        Marketplace, since Workspace has no built-in generic outbound SCIM connector the way Okta or
        Entra ID do.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Google Workspace</div>
          <div className="fn">OAuth client + a SCIM bridge app</div>
        </div>
        <div className="flow-arrow">↔</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Security</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Google Cloud project linked to your Workspace domain (or the ability to create one).</li>
        <li>Google Workspace super admin access, to install a Marketplace app for SCIM.</li>
        <li>An admin seat on your Landfall organization.</li>
      </ul>

      <h2>Part 1 — Sign-in (OIDC)</h2>
      <ol className="steps">
        <li>
          <h3>Google Cloud Console → APIs &amp; Services → OAuth consent screen</h3>
          <p>
            Configure the consent screen for your organization (Internal, if you only want your own
            Workspace domain to sign in) before creating credentials.
          </p>
        </li>
        <li>
          <h3>APIs &amp; Services → Credentials → Create Credentials → OAuth client ID</h3>
          <p>
            Choose <strong>Web application</strong>. Open Landfall's{' '}
            <span className="mono">Settings → Security → Single sign-on</span> panel first for the
            exact redirect URI to add under <span className="mono">Authorized redirect URIs</span>:
          </p>
          <pre className="mono">{`https://<your-landfall-domain>/o/<your-org-slug>/auth/sso/callback`}</pre>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">console.cloud.google.com/apis/credentials</div>
              </div>
              <div className="screenshot-pending">
                <span className="icon">🖼</span>
                <span className="label">
                  Google Cloud Console's "Create OAuth client ID" form with the redirect URI field.
                </span>
              </div>
            </div>
            <figcaption>Google Cloud Console's Create OAuth client ID form with Web application chosen and Landfall's SSO callback added under Authorized redirect URIs.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the client ID and secret, paste them into Landfall</h3>
          <p>
            Google's issuer is fixed: <span className="mono">https://accounts.google.com</span>. Fill
            in Landfall's panel with a display name (e.g. "Google Workspace"), that issuer, the
            client ID, and the client secret, then save.
          </p>
        </li>
        <li>
          <h3>Run a test sign-in, then activate</h3>
          <p>
            Click <strong>Run a test sign-in</strong>, complete it as yourself with a Workspace
            account, then <strong>Activate for everyone</strong>.
          </p>
        </li>
      </ol>

      <h2>Part 2 — User provisioning (SCIM)</h2>
      <p className="lead">
        Google Workspace does not ship a generic "point this at any SCIM base URL" screen the way
        Okta and Entra ID do. Reach Landfall's SCIM endpoint through a Marketplace SCIM bridge app
        (several are published specifically for connecting Workspace's directory to a third-party
        SCIM 2.0 endpoint), which relays Workspace's own directory sync to Landfall.
      </p>
      <ol className="steps">
        <li>
          <h3>Enable SCIM in Landfall first</h3>
          <p>
            In Landfall's <span className="mono">Settings → Security → SCIM provisioning</span>{' '}
            panel, click <strong>Enable SCIM</strong>. Copy the base URL and the one-time bearer
            token — every SCIM bridge app asks for exactly these two values.
          </p>
        </li>
        <li>
          <h3>Google Workspace Admin console → Apps → Google Workspace Marketplace apps</h3>
          <p>
            Install a SCIM bridge app for your domain and authorize it to read your directory
            (users and groups) — the specific consent screen depends on which bridge app you choose.
          </p>
        </li>
        <li>
          <h3>Point the bridge app at Landfall</h3>
          <p>
            In the bridge app's own configuration (not a Google admin console screen — this step
            happens inside the app you just installed), set the target SCIM base URL to the value
            from Landfall's panel, and set its bearer token field to Landfall's token. It will send
            <span className="mono"> Authorization: Bearer &lt;token&gt;</span> on every request.
          </p>
        </li>
        <li>
          <h3>Choose which Workspace groups sync, and map one to a Landfall role (optional)</h3>
          <p>
            Most bridge apps let you scope sync to specific Google Groups rather than the whole
            directory. To grant a specific role to a synced group, add a matching row in Landfall's
            SCIM panel (group name → role key); an unmapped group falls back to Landfall's default
            role, and nothing Google syncs can silently change a mapping you've set — only your own
            edits in this panel can.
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
              <td><span className="mono">https://accounts.google.com</span></td>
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
              <th>SCIM path</th>
              <td>Via a Workspace Marketplace SCIM bridge app — no native Workspace connector</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="muted small">
        Google Cloud Console / Workspace admin console steps last verified against Google's own
        documentation: 2026-09-11.
      </p>
    </div>
  );
}
