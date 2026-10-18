import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function OktaDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started · Identity</div>
        <h1>Connecting Okta to Landfall</h1>
        <p className="lead">
          Okta connects to Landfall in two independent ways, both set up under{' '}
          <span className="mono">Settings → Sign-in and SSO</span>. Sign-in (OIDC) lets your
          team sign in through Okta. Provisioning (SCIM) makes Okta the source of truth for who is
          on your team. Set up either one alone, or both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Okta</div>
            <div className="fn">OIDC app + SCIM integration</div>
          </div>
          <div className="flow-arrow">↔</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Settings → Sign-in and SSO</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Okta admin access (Super Admin, or an admin role that can create apps).</li>
          <li>
            An owner or admin role in your Landfall organization. Settings appears in the left menu
            only for those roles.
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
        <ol className="steps">
          <li>
            <h3>In Landfall, copy the redirect URI</h3>
            <p>
              Open Settings in Landfall's left menu, then Sign-in and SSO. Under Single sign-on,
              the Connect a provider form shows the redirect URI to register in Okta. It has this
              form:
            </p>
            <CodeBlock title="Redirect URI">
              {`https://<your-landfall-address>/o/<your-org-slug>/auth/sso/callback`}
            </CodeBlock>
            <p>
              Landfall's API receives this callback. If Okta later refuses a sign-in over the
              redirect URI, <a href="#troubleshooting">Troubleshooting</a> shows how to read the
              exact value Landfall sends.
            </p>
          </li>
          <li>
            <h3>Okta Admin Console → Applications → Create App Integration</h3>
            <p>
              Choose <strong>OIDC - OpenID Connect</strong> as the sign-in method, and{' '}
              <strong>Web Application</strong> as the application type.
            </p>
          </li>
          <li>
            <h3>Add the redirect URI</h3>
            <p>
              Paste the redirect URI from step 1 into Okta's{' '}
              <span className="mono">Sign-in redirect URIs</span> field, then save the app.
            </p>
          </li>
          <li>
            <h3>Paste the credentials into Landfall, then click Validate and save</h3>
            <p>
              After saving, Okta shows a <span className="mono">Client ID</span> and{' '}
              <span className="mono">Client secret</span> under the app's{' '}
              <span className="mono">General</span> tab. In Landfall's Connect a provider form, fill
              in <strong>Provider name</strong> (for example Okta), <strong>Issuer URL</strong>{' '}
              (<span className="mono">https://yourorg.okta.com</span>), <strong>Client ID</strong>{' '}
              and <strong>Client secret</strong>, then click <strong>Validate and save</strong>.
              Your team sees the provider name on the sign-in screen.
            </p>
            <p>
              Before it saves anything, Landfall reads Okta's discovery document and signing keys. If
              either check fails, nothing is saved and the panel says why. The secret is write-only:
              Landfall never shows it again once saved.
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
                  src="/images/identity/sso-okta.jpg"
                  alt="Landfall's Single sign-on card on its Connect step, filled in for Okta: the Redirect URI to register, then Provider name Okta, Issuer URL https://acme.okta.com, Client ID 0oa1example2client3id, a masked Client secret, the note that the secret is stored in the secret manager and never shown again, and the Validate and save button."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The single sign-on form filled in for Okta, ready for Validate and save. The issuer
                and client ID are example values and the secret is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Run a test sign-in, then activate</h3>
            <p>
              Landfall links your Okta sign-in to your existing Landfall account only when Okta
              reports your email as verified and your email domain is verified in Landfall. Before
              the test, type your domain under <strong>Email domains</strong> (just
              below Single sign-on) and click <strong>Claim this domain</strong>.
              Publish the TXT record it shows, then click{' '}
              <strong>Verify now</strong>.
            </p>
            <p>
              Then click <strong>Run a test sign-in</strong> and sign in to Okta as yourself.
              Landfall answers with <span className="mono">Test sign-in succeeded. You can now
              activate this provider.</span> Go back to Settings → Sign-in and SSO, check that{' '}
              <strong>Test sign-in</strong> says Completed by your name, and click{' '}
              <strong>Activate for everyone</strong>. The admin who activates must be the one who
              ran the test sign-in.
            </p>
          </li>
        </ol>

        <h2 id="provisioning">Part 2: User provisioning (SCIM)</h2>
        <p>
          Okta's guide adds SCIM provisioning to a SAML or SWA app integration, so provisioning
          uses a second app integration in Okta, apart from the OIDC app in Part 1. Create a SAML
          or SWA app integration for Landfall in the App Integration Wizard, then follow these
          steps on that app.
        </p>
        <ol className="steps">
          <li>
            <h3>Enable SCIM in Landfall</h3>
            <p>
              Under Settings → Sign-in and SSO, find <strong>SCIM provisioning</strong> and click{' '}
              <strong>Enable SCIM</strong>. A window titled{' '}
              <span className="mono">Your SCIM bearer token</span> shows the token, and the panel
              shows the <span className="mono">SCIM base URL</span>. Copy the base URL shown, and
              copy the bearer token now: it is shown only once.
            </p>
          </li>
          <li>
            <h3>Okta provisioning app → General → App Settings</h3>
            <p>
              Click <strong>Edit</strong>, select <strong>SCIM</strong> in the{' '}
              <span className="mono">Provisioning</span> field, then click <strong>Save</strong>.
            </p>
          </li>
          <li>
            <h3>Paste the base URL and token, then test the connection</h3>
            <p>
              Open the <span className="mono">Provisioning</span> tab and, under{' '}
              <span className="mono">Settings → Integration</span>, click <strong>Edit</strong>. Set{' '}
              <span className="mono">SCIM connector base URL</span> to the base URL Landfall showed
              you, and the unique identifier field for users to{' '}
              <span className="mono">userName</span>. Under{' '}
              <span className="mono">Supported provisioning actions</span>, choose{' '}
              <strong>Push New Users</strong>. Set <span className="mono">Authentication Mode</span>{' '}
              to <strong>HTTP Header</strong> and paste the token as the bearer token in the{' '}
              <span className="mono">Authorization</span> field. Okta then sends{' '}
              <span className="mono">Authorization: Bearer &lt;token&gt;</span>. Test the
              connection from this screen, then click <strong>Save</strong>.
            </p>
          </li>
          <li>
            <h3>Choose who is provisioned</h3>
            <p>
              Under <span className="mono">To App</span>, enable <strong>Create Users</strong> and{' '}
              <strong>Deactivate Users</strong>. Leave <strong>Update User Attributes</strong> off:
              Okta sends profile updates as PUT requests, and Landfall's SCIM endpoint has no PUT.
              Assign people or groups to the app to start provisioning them. Landfall makes each
              person Okta sends an active member. A deactivation ends their membership and revokes
              their sessions in your organization at once.
            </p>
          </li>
          <li>
            <h3>Map a group to a Landfall role (optional)</h3>
            <p>
              This does not work with Okta today. Landfall takes a role from the groups listed on a
              person's SCIM user record, and Okta sends group membership separately, through Push
              Groups, which Landfall does not store. Leave Push Groups off. Everyone Okta
              provisions gets the <span className="mono">responder</span> role, and that includes
              someone who is already a member with another role, so keep Landfall's admins out of
              the app's assignments.
            </p>
          </li>
        </ol>

        <h2 id="verify">Check it worked</h2>
        <ul>
          <li>
            Sign out. On the sign-in screen, type your work email and move to the next field.
            Landfall shows <strong>Continue with Okta</strong> (the provider name you entered).
            Click <strong>Continue to Okta</strong>, sign in, and you land back in Landfall.
          </li>
          <li>
            Open Settings → <a href="/administration#audit-log">Audit log</a>. You should see{' '}
            <span className="mono">tenant_idp.activated</span> for the activation,{' '}
            <span className="mono">auth.sso_signin</span> for each sign-in through Okta, and{' '}
            <span className="mono">scim.provisioned</span> for each person Okta created.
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
                  The issuer in Okta's discovery document must equal the Issuer URL you typed
                  character for character, so a trailing slash counts. Copy the{' '}
                  <span className="mono">issuer</span> value from{' '}
                  <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span>.
                </td>
              </tr>
              <tr>
                <td>Validate and save says it could not fetch the discovery document</td>
                <td>
                  Landfall could not read{' '}
                  <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span> over
                  https. Check the Issuer URL.
                </td>
              </tr>
              <tr>
                <td>Okta says the redirect URI is not allowed</td>
                <td>
                  Landfall sends the redirect URI in the <span className="mono">redirect_uri</span>{' '}
                  parameter of the sign-in request, the address your browser opens at Okta when a
                  sign-in starts. The panel builds the value it shows from the address of the Landfall
                  page you are on, while Landfall sends one built from its API's public address. Where
                  the two differ, only the value in the sign-in request works.
                  Register exactly that value in Sign-in redirect URIs.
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
                  <span className="mono">domain_unclaimed</span> or{' '}
                  <span className="mono">email_unverified</span> means the email domain is not
                  verified under Email domains, or Okta did not report the email as verified.{' '}
                  <span className="mono">no_membership</span> means the person is not a member yet:
                  provision them through SCIM, or invite them under Settings → Members.
                </td>
              </tr>
              <tr>
                <td>SCIM requests fail with 401 after Rotate token</td>
                <td>
                  Rotating issues a new token, and the previous one stops working at once. Paste the
                  new token into the Authorization field under Provisioning → Settings → Integration
                  in Okta.
                </td>
              </tr>
              <tr>
                <td>Okta reports an error each time it pushes a profile change</td>
                <td>
                  Update User Attributes is on. Okta sends profile updates as PUT requests, which
                  Landfall's SCIM endpoint does not accept. Turn it off under To App.
                </td>
              </tr>
              <tr>
                <td>Someone never appears in Landfall</td>
                <td>
                  Okta provisions only people assigned to the app. Assign the person, or a group they
                  belong to, to the provisioning app in Okta.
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
                <th>Sign-in redirect URI</th>
                <td>
                  <span className="mono">https://&lt;domain&gt;/o/&lt;slug&gt;/auth/sso/callback</span>{' '}
                  (copy the exact value from the Single sign-on panel)
                </td>
              </tr>
              <tr>
                <th>Issuer URL</th>
                <td><span className="mono">https://yourorg.okta.com</span></td>
              </tr>
              <tr>
                <th>Scopes Landfall requests</th>
                <td><span className="mono">openid email profile</span></td>
              </tr>
              <tr>
                <th>SCIM base URL</th>
                <td>
                  Shown in Landfall's SCIM panel once enabled. It ends in{' '}
                  <span className="mono">/scim/v2/&lt;slug&gt;</span>.
                </td>
              </tr>
              <tr>
                <th>SCIM auth header</th>
                <td><span className="mono">Authorization: Bearer &lt;token&gt;</span></td>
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
                <th>Okta provisioning location</th>
                <td>SAML or SWA app → Provisioning → Settings → Integration</td>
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
          Okta sign-in steps last checked against Okta's own documentation on 2026-09-11, and Okta
          provisioning steps on 2026-10-06. Landfall steps last checked against Landfall's source
          on 2026-10-06.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
