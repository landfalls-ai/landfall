import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function AzureAdDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started · Identity</div>
        <h1>Connecting Azure AD / Entra ID to Landfall</h1>
        <p className="lead">
          Microsoft Entra ID connects to Landfall in two independent ways, both set up under{' '}
          <span className="mono">Settings → Sign-in and SSO</span>. Sign-in (OIDC) runs through
          an app registration. Provisioning (SCIM) runs through an{' '}
          <span className="mono">Enterprise Application</span>'s provisioning feature and makes
          Entra ID the source of truth for who is on your team.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Microsoft Entra ID</div>
            <div className="fn">app registration + enterprise app</div>
          </div>
          <div className="flow-arrow">↔</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Settings → Sign-in and SSO</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An Entra ID role that can register applications (Application Administrator or Global Administrator).</li>
          <li>
            An owner or admin role in your Landfall organization. Settings appears in the left menu
            only for those roles.
          </li>
          <li>
            Entra ID P1/P2 (or equivalent) for automatic SCIM provisioning. A free tenant can still
            be used for sign-in only.
          </li>
          <li>
            Single sign-on enabled for your organization for Part 1, and SCIM provisioning enabled
            for Part 2. Where a feature is not enabled for your organization, Landfall says
            so: the SCIM provisioning panel says so when it opens, and Validate and save says so
            for single sign-on.
          </li>
        </ul>
        <div className="callout tip">
          <span className="callout-label">Where the Single sign-on panel appears</span>
          <p style={{ margin: 0 }}>
            Landfall shows the Single sign-on and Email domains panels only on a deployment with
            customer federation turned on (<span className="mono">TENANT_IDP_ENABLED=true</span>).
            Without it, Sign-in and SSO says customer federation is not enabled. SCIM
            provisioning works either way.
          </p>
        </div>

        <h2 id="sign-in">Part 1: Sign-in (OIDC)</h2>
        <div className="callout warn">
          <span className="callout-label">Validate and save refuses Entra ID today</span>
          <p style={{ margin: 0 }}>
            Landfall requires a provider's discovery document to list{' '}
            <span className="mono">S256</span> under{' '}
            <span className="mono">code_challenge_methods_supported</span>, and Entra ID's discovery
            document has no such list (checked on 2026-10-06). Until that changes, step 4 below ends
            with the PKCE message in <a href="#troubleshooting">Troubleshooting</a>. Part 2 does not
            depend on it.
          </p>
        </div>
        <ol className="steps">
          <li>
            <h3>In Landfall, copy the redirect URI</h3>
            <p>
              Open Settings in Landfall's left menu, then Sign-in and SSO. Under Single sign-on,
              the Connect a provider form shows the redirect URI to register in Entra ID. It has
              this form:
            </p>
            <CodeBlock title="Redirect URI">
              {`https://<your-landfall-address>/o/<your-org-slug>/auth/sso/callback`}
            </CodeBlock>
            <p>
              Landfall's API receives this callback. If Entra ID later refuses a sign-in over the
              redirect URI, <a href="#troubleshooting">Troubleshooting</a> shows how to read the
              exact value Landfall sends.
            </p>
          </li>
          <li>
            <h3>Entra admin center → App registrations → New registration</h3>
            <p>
              Name it "Landfall". Under <span className="mono">Supported account types</span>, choose
              single tenant unless you specifically want to allow sign-in from other Entra tenants
              too. Under <span className="mono">Redirect URI</span>, choose the{' '}
              <strong>Web</strong> platform and paste the redirect URI from step 1, then register the
              app.
            </p>
          </li>
          <li>
            <h3>Create a client secret and copy the IDs</h3>
            <p>
              Under <span className="mono">Certificates &amp; secrets</span>, create a new client
              secret and copy its value right away; Entra never shows it again. From the app's
              Overview, copy the <span className="mono">Directory (tenant) ID</span> and the{' '}
              <span className="mono">Application (client) ID</span>.
            </p>
          </li>
          <li>
            <h3>Paste the credentials into Landfall, then click Validate and save</h3>
            <p>
              In Landfall's Connect a provider form, fill in <strong>Provider name</strong> (for
              example Microsoft Entra ID), <strong>Issuer URL</strong>, the Application (client) ID
              as <strong>Client ID</strong>, and the secret value as <strong>Client secret</strong>.
              The issuer uses your tenant ID:
            </p>
            <CodeBlock title="Issuer URL">
              {`https://login.microsoftonline.com/<tenant-id>/v2.0`}
            </CodeBlock>
            <p>
              Click <strong>Validate and save</strong>. Before it saves anything, Landfall reads
              Entra ID's discovery document and signing keys. If either check fails, nothing is
              saved and the panel says why. Your team sees the provider name on the sign-in screen.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Settings · Sign-in and SSO</div>
                </div>
                <img
                  src="/images/identity/sso-azure-ad.jpg"
                  alt="Landfall's Single sign-on card on its Connect step, filled in for Microsoft Entra ID: the Redirect URI to register, then Provider name Microsoft Entra ID, Issuer URL https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0, Client ID 00000000-0000-0000-0000-000000000000, a masked Client secret, the note that the secret is stored in the secret manager and never shown again, and the Validate and save button."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The single sign-on form filled in for Entra ID, ready for Validate and save. The
                all-zero tenant and client IDs are placeholders and the secret is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Run a test sign-in, then activate</h3>
            <p>
              Landfall links your Entra ID sign-in to your existing Landfall account only when Entra
              ID reports your email as verified and your email domain is verified in Landfall.
              Before the test, type your domain under <strong>Email domains</strong> (just
              below Single sign-on) and click <strong>Claim this domain</strong>.
              Publish the TXT record it shows, then click{' '}
              <strong>Verify now</strong>.
            </p>
            <p>
              Then click <strong>Run a test sign-in</strong> and sign in as yourself. Landfall
              answers with <span className="mono">Test sign-in succeeded. You can now activate this
              provider.</span> Go back to Settings → Sign-in and SSO, check that{' '}
              <strong>Test sign-in</strong> says Completed by your name, then click{' '}
              <strong>Activate for everyone</strong>. Teammates cannot sign in through this provider
              until you do, and the admin who activates must be the one who ran the test sign-in.
            </p>
          </li>
        </ol>

        <h2 id="provisioning">Part 2: User provisioning (SCIM)</h2>
        <ol className="steps">
          <li>
            <h3>Enable SCIM in Landfall</h3>
            <p>
              Under Settings → Sign-in and SSO, find <strong>SCIM provisioning</strong> and click{' '}
              <strong>Enable SCIM</strong>. A window titled{' '}
              <span className="mono">Your SCIM bearer token</span> shows the token, and the panel
              shows the <span className="mono">SCIM base URL</span>. Copy both now: the token is
              shown only once.
            </p>
          </li>
          <li>
            <h3>Entra admin center → Enterprise apps → New application → Create your own application</h3>
            <p>
              Enter a name, choose <strong>integrate any other application you don't find in the
              gallery</strong>, and select <strong>Add</strong>. This is a separate object from the
              app registration in Part 1, even though it can share the same name. In the new
              application, select <span className="mono">Provisioning</span> in the left panel, then{' '}
              <strong>New configuration</strong>.
            </p>
          </li>
          <li>
            <h3>Paste the base URL and token, then test the connection</h3>
            <p>
              Set <span className="mono">Tenant URL</span> to the base URL from Landfall's panel and{' '}
              <span className="mono">Secret Token</span> to the bearer token. Entra sends it as{' '}
              <span className="mono">Authorization: Bearer &lt;token&gt;</span>. Select{' '}
              <strong>Test Connection</strong>, then <strong>Create</strong>.
            </p>
          </li>
          <li>
            <h3>Choose who is provisioned</h3>
            <p>
              Under the enterprise application's <span className="mono">Users and groups</span>,
              assign who should be provisioned. Entra provisions only assigned users and groups.
              Under <span className="mono">Attribute mapping</span>, turn off the mapping for groups:
              Landfall does not store groups, and its SCIM endpoint cannot look one up. Then open{' '}
              <span className="mono">Overview</span> and select <strong>Start provisioning</strong>.
              Landfall makes each person Entra sends an active member. A deactivation ends their
              membership and revokes their sessions in your organization at once.
            </p>
          </li>
          <li>
            <h3>Map a group to a Landfall role (optional)</h3>
            <p>
              This does not work with Entra ID today. Landfall takes a role from the groups listed on
              a person's SCIM user record, and Entra sends group membership to the Groups endpoint
              instead, which Landfall does not store. Everyone Entra provisions gets the{' '}
              <span className="mono">responder</span> role, and that includes someone who is already
              a member with another role, so keep Landfall's admins out of the assignments.
            </p>
          </li>
        </ol>

        <h2 id="verify">Check it worked</h2>
        <ul>
          <li>
            Once Part 1 is active, sign out. On the sign-in screen, type your work email and move to
            the next field. Landfall shows <strong>Continue with Microsoft Entra ID</strong> (the provider name you
            entered). Click <strong>Continue to Microsoft Entra ID</strong>, sign in, and you land
            back in Landfall.
          </li>
          <li>
            Open Settings → <a href="/administration#audit-log">Audit log</a>. You should see{' '}
            <span className="mono">tenant_idp.activated</span> for the activation,{' '}
            <span className="mono">auth.sso_signin</span> for each sign-in through Entra ID, and{' '}
            <span className="mono">scim.provisioned</span> for each person Entra created.
          </li>
        </ul>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>What you see</th>
                <th>What it means</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Validate and save says the discovery document declares a different issuer</td>
                <td>
                  The issuer in the discovery document must equal the Issuer URL you typed character
                  for character, so a trailing slash counts. Check the tenant ID in the URL, and copy
                  the{' '}
                  <span className="mono">issuer</span> value from{' '}
                  <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span>.
                </td>
              </tr>
              <tr>
                <td>Validate and save says the provider does not advertise S256 PKCE support</td>
                <td>
                  Landfall uses PKCE on every sign-in and requires <span className="mono">S256</span>{' '}
                  in the discovery document's{' '}
                  <span className="mono">code_challenge_methods_supported</span> list. It refuses a
                  provider whose document leaves that list out, and Entra ID's does today (see the
                  note at the start of Part 1).
                </td>
              </tr>
              <tr>
                <td>Entra ID says the redirect URI does not match</td>
                <td>
                  Landfall sends the redirect URI in the <span className="mono">redirect_uri</span>{' '}
                  parameter of the sign-in request, the address your browser opens at Microsoft when a
                  sign-in starts. The panel builds the value it shows from the address of the Landfall
                  page you are on, while Landfall sends one built from its API's public address. Where
                  the two differ, only the value in the sign-in request works.
                  Register exactly that value as the Web redirect URI.
                </td>
              </tr>
              <tr>
                <td>Activate for everyone is greyed out</td>
                <td>
                  No test sign-in is recorded yet. Run a test sign-in, then reload the page.
                  Landfall also refuses activation by an admin other than the one who ran the test.
                </td>
              </tr>
              <tr>
                <td>
                  A sign-in ends with <span className="mono">authentication_failed</span>
                </td>
                <td>
                  In the audit log, filter Outcome to denied and find{' '}
                  <span className="mono">auth.sso_refused</span>. Export JSON shows the cause in{' '}
                  <span className="mono">metadata.reason</span>.{' '}
                  <span className="mono">email_unverified</span> means the ID token did not carry{' '}
                  <span className="mono">email_verified: true</span>.{' '}
                  <span className="mono">domain_unclaimed</span> means the email domain is not
                  verified under Email domains. <span className="mono">no_membership</span> means the
                  person is not a member yet: provision them through SCIM, or invite them under
                  Settings → Members.
                </td>
              </tr>
              <tr>
                <td>SCIM requests fail with 401 after Rotate token</td>
                <td>
                  Rotating issues a new token, and the previous one stops working at once. Paste the
                  new token into Entra's Secret Token field and save.
                </td>
              </tr>
              <tr>
                <td>Someone never appears in Landfall</td>
                <td>
                  Entra provisions only assigned users and groups. Assign the person, or a group they
                  belong to, under the enterprise application's Users and groups.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Redirect URI</th>
                <td>
                  <span className="mono">https://&lt;domain&gt;/o/&lt;slug&gt;/auth/sso/callback</span>{' '}
                  (copy the exact value from the Single sign-on panel)
                </td>
              </tr>
              <tr>
                <th>Issuer</th>
                <td><span className="mono">https://login.microsoftonline.com/&lt;tenant-id&gt;/v2.0</span></td>
              </tr>
              <tr>
                <th>Scopes Landfall requests</th>
                <td><span className="mono">openid email profile</span></td>
              </tr>
              <tr>
                <th>SCIM Tenant URL</th>
                <td>
                  Shown in Landfall's SCIM panel once enabled. It ends in{' '}
                  <span className="mono">/scim/v2/&lt;slug&gt;</span>.
                </td>
              </tr>
              <tr>
                <th>SCIM Secret Token</th>
                <td>Sent as <span className="mono">Authorization: Bearer &lt;token&gt;</span></td>
              </tr>
              <tr>
                <th>SCIM user methods</th>
                <td>
                  POST, GET (with a <span className="mono">userName eq</span> filter), PATCH and
                  DELETE. There is no PUT.
                </td>
              </tr>
              <tr>
                <th>Default role</th>
                <td><span className="mono">responder</span></td>
              </tr>
              <tr>
                <th>Entra provisioning location</th>
                <td>Enterprise apps → (your app) → Provisioning</td>
              </tr>
              <tr>
                <th>Audit log entries</th>
                <td>
                  <span className="mono">tenant_idp.configured</span>,{' '}
                  <span className="mono">tenant_idp.activated</span>,{' '}
                  <span className="mono">auth.sso_signin</span>,{' '}
                  <span className="mono">auth.sso_refused</span>,{' '}
                  <span className="mono">scim.enabled</span>,{' '}
                  <span className="mono">scim.provisioned</span>,{' '}
                  <span className="mono">scim.updated</span>,{' '}
                  <span className="mono">scim.deprovisioned</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className="muted small">
          Entra ID sign-in steps last checked against Microsoft's own documentation on 2026-09-11,
          and Entra ID provisioning steps on 2026-10-06. Landfall steps last checked against
          Landfall's source on 2026-10-06.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
