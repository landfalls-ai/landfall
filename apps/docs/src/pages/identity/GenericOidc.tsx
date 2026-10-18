import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function GenericOidcDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started · Identity</div>
        <h1>Connecting any OIDC and SCIM provider to Landfall</h1>
        <p className="lead">
          Not on Okta, Entra ID, or Google Workspace? Landfall's sign-in and provisioning both
          follow open standards (OpenID Connect discovery for sign-in, SCIM 2.0 under RFC 7643 and
          7644 for provisioning), so any standards-compliant provider works the way these guides
          describe, using the values below. Both connections are set up under{' '}
          <span className="mono">Settings → Sign-in and SSO</span>, and either one works alone.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your identity provider</div>
            <div className="fn">any OIDC + SCIM 2.0 implementation</div>
          </div>
          <div className="flow-arrow">↔</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Settings → Sign-in and SSO</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>Your provider's issuer, with its OIDC discovery document at the standard well-known path (or its discovery document URL, if it lives elsewhere).</li>
          <li>The ability to register a confidential OIDC client (one that can hold a client secret) in your provider.</li>
          <li>For provisioning: your provider's own SCIM 2.0 client configuration screen, wherever it lives.</li>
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
              the Connect a provider form shows the redirect URI to register. It has this form:
            </p>
            <CodeBlock title="Redirect URI">
              {`https://<your-landfall-address>/o/<your-org-slug>/auth/sso/callback`}
            </CodeBlock>
            <p>
              Landfall's API receives this callback. If your provider later refuses a sign-in over the
              redirect URI, <a href="#troubleshooting">Troubleshooting</a> shows how to read the
              exact value Landfall sends.
            </p>
          </li>
          <li>
            <h3>Register a confidential OIDC client for Landfall</h3>
            <p>
              In your provider's own console, register a new application or client for the{' '}
              <strong>Authorization Code flow</strong>, confidential (a client secret, not public or
              PKCE-only: Landfall's server holds the secret and exchanges the code server-side). Add
              the redirect URI from step 1. Landfall also sends a PKCE challenge with{' '}
              <span className="mono">S256</span> on every sign-in, so the client must accept PKCE.
            </p>
          </li>
          <li>
            <h3>Check the issuer and discovery</h3>
            <p>
              Landfall fetches your provider's configuration from{' '}
              <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span> and
              refuses the provider unless the document:
            </p>
            <ul>
              <li>declares an <span className="mono">issuer</span> exactly equal to the one you enter, with no trailing-slash or case difference;</li>
              <li>lists an authorization endpoint, a token endpoint and a <span className="mono">jwks_uri</span>, and these, plus any userinfo or end-session endpoint it lists, use https;</li>
              <li>includes <span className="mono">S256</span> in <span className="mono">code_challenge_methods_supported</span>;</li>
              <li>supports the <span className="mono">code</span> response type, if it lists response types at all;</li>
              <li>signs ID tokens with an asymmetric algorithm its key set can produce: RS256, RS384, RS512, PS256, PS384, PS512, ES256, ES384, ES512 or EdDSA (RS256 is assumed when it lists none).</li>
            </ul>
            <p>
              If your provider publishes discovery at a different path, set the discovery URL
              override through the API; the panel has no field for it. Use it when the standard path
              returns 404. Send it as <span className="mono">discoveryUrl</span> in a{' '}
              <span className="mono">PUT /o/&lt;org-slug&gt;/identity-provider</span> request to the
              Landfall API (see <a href="#reference">Reference</a>), in place of the form in step 4:
              saving the form clears the override and resets the scopes.
            </p>
          </li>
          <li>
            <h3>Paste the credentials into Landfall, then click Validate and save</h3>
            <p>
              In Landfall's Connect a provider form, fill in <strong>Provider name</strong>,{' '}
              <strong>Issuer URL</strong>, <strong>Client ID</strong> and{' '}
              <strong>Client secret</strong>, then click <strong>Validate and save</strong>. Landfall
              runs the discovery and signing-key checks above before it saves anything. Your team
              sees the provider name on the sign-in screen.
            </p>
            <p>
              Landfall requests the scopes <span className="mono">openid email profile</span>. The
              panel has no scopes field. The same API call accepts a{' '}
              <span className="mono">scopes</span> list.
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
                  src="/images/identity/sso-generic-oidc.jpg"
                  alt="Landfall's Single sign-on card on its Connect step, filled in for Acme SSO: the Redirect URI to register, then Provider name Acme SSO, Issuer URL https://auth.acme.example.com, Client ID landfall-example-client, a masked Client secret, the note that the secret is stored in the secret manager and never shown again, and the Validate and save button."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The single sign-on form filled in for a generic provider, ready for Validate and
                save. The issuer and client ID are example values and the secret is masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Run a test sign-in, then activate</h3>
            <p>
              Landfall links your sign-in to your existing Landfall account only when the ID token
              carries your email with <span className="mono">email_verified: true</span> and your
              email domain is verified in Landfall. Before the test, type your domain under{' '}
              <strong>Email domains</strong> (just below Single sign-on) and click{' '}
              <strong>Claim this domain</strong>. Publish the TXT record it shows, then click{' '}
              <strong>Verify now</strong>.
            </p>
            <p>
              Then click <strong>Run a test sign-in</strong> and sign in as yourself. Landfall
              answers with <span className="mono">Test sign-in succeeded. You can now activate this
              provider.</span> Go back to Settings → Sign-in and SSO, check that{' '}
              <strong>Test sign-in</strong> says Completed by your name, then click{' '}
              <strong>Activate for everyone</strong>. Nobody else can sign in through this provider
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
              shows the <span className="mono">SCIM base URL</span>. Copy the base URL and the
              one-time bearer token.
            </p>
          </li>
          <li>
            <h3>Configure your provider's SCIM client</h3>
            <p>
              In your provider's own SCIM or provisioning configuration, set the base URL to the
              value from Landfall's panel, and configure it to send the bearer token as an{' '}
              <span className="mono">Authorization: Bearer &lt;token&gt;</span> header on every
              request. That is the RFC 7644 §2.1 OAuth Bearer Token scheme Landfall's SCIM endpoint
              expects (advertised at <span className="mono">/ServiceProviderConfig</span>).
            </p>
          </li>
          <li>
            <h3>Test the connection</h3>
            <p>
              Use your provider's connection test if it has one. You can also call the discovery
              endpoint yourself with the token. The response lists{' '}
              <span className="mono">oauthbearertoken</span> under{' '}
              <span className="mono">authenticationSchemes</span>.
            </p>
            <CodeBlock title="Terminal">
              {`curl -H "Authorization: Bearer $SCIM_TOKEN" \\
  "<scim-base-url>/ServiceProviderConfig"`}
            </CodeBlock>
          </li>
          <li>
            <h3>Choose who is provisioned</h3>
            <p>
              Your provider decides who it sends. Landfall makes each user it receives an active
              member, taking the email from <span className="mono">userName</span> when that is an
              email address, otherwise from the primary (or else the first) entry in{' '}
              <span className="mono">emails</span>. Sending <span className="mono">active:false</span>{' '}
              (or deleting the user) ends their membership and revokes their sessions in your
              organization at once.
            </p>
          </li>
          <li>
            <h3>Map a group to a Landfall role (optional)</h3>
            <p>
              A provisioned person's role comes from the groups your provider lists on their{' '}
              <span className="mono">User</span> resource. For each group, an admin mapping wins,
              then a group named exactly like a Landfall role (<span className="mono">owner</span>,{' '}
              <span className="mono">admin</span>, <span className="mono">billing_admin</span>,{' '}
              <span className="mono">responder</span>, <span className="mono">viewer</span>). With no
              match, the person gets <span className="mono">responder</span>. The same rule sets the
              role of someone who is already a member when your provider sends them. Group
              membership sent to the Groups endpoint does not count (see{' '}
              <a href="#reference">Reference</a>).
            </p>
            <p>
              To add a mapping, open <strong>Group→role mappings</strong> in the SCIM provisioning
              panel, type the group display name and a role key, and click{' '}
              <strong>Add mapping</strong>. Group names match regardless of case. Only an admin can
              configure this mapping. Your provider's sync uses it but never changes it.
            </p>
          </li>
        </ol>

        <h2 id="verify">Check it worked</h2>
        <ul>
          <li>
            Sign out. On the sign-in screen, type your work email and move to the next field.
            Landfall shows <strong>Continue with &lt;provider name&gt;</strong>, using the provider
            name you entered. Click <strong>Continue to &lt;provider name&gt;</strong>, sign in, and
            you land back in Landfall.
          </li>
          <li>
            Open Settings → <a href="/administration#audit-log">Audit log</a>. You should see{' '}
            <span className="mono">tenant_idp.activated</span> for the activation,{' '}
            <span className="mono">auth.sso_signin</span> for each sign-in through your provider,
            and <span className="mono">scim.provisioned</span> for each person it created.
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
                  The comparison is exact. Copy the <span className="mono">issuer</span> value from
                  the discovery document into Issuer URL character for character.
                </td>
              </tr>
              <tr>
                <td>Validate and save says it could not fetch the discovery document</td>
                <td>
                  Landfall could not read{' '}
                  <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span> over
                  https. If discovery lives elsewhere, set the <span className="mono">discoveryUrl</span>{' '}
                  override through the API.
                </td>
              </tr>
              <tr>
                <td>Validate and save says the provider does not advertise S256 PKCE support</td>
                <td>
                  The discovery document has no <span className="mono">S256</span> in{' '}
                  <span className="mono">code_challenge_methods_supported</span>. Landfall refuses a
                  provider that leaves it out.
                </td>
              </tr>
              <tr>
                <td>Validate and save says an endpoint is not https, or that no acceptable signing algorithm is advertised</td>
                <td>
                  The authorization, token, JWKS, userinfo and end-session endpoints must use https,
                  and ID tokens must be signed with one of the asymmetric algorithms listed in Part 1
                  step 3. Symmetric and unsigned algorithms are refused.
                </td>
              </tr>
              <tr>
                <td>Your provider says the redirect URI does not match</td>
                <td>
                  Landfall sends the redirect URI in the <span className="mono">redirect_uri</span>{' '}
                  parameter of the sign-in request, the address your browser opens at your provider when a
                  sign-in starts. The panel builds the value it shows from the address of the Landfall
                  page you are on, while Landfall sends one built from its API's public address. Where
                  the two differ, only the value in the sign-in request works.
                  Register exactly that value.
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
                <td>
                  SCIM requests fail with 401 <span className="mono">Invalid SCIM bearer token</span>
                </td>
                <td>
                  The token does not match. After <strong>Rotate token</strong>, the previous token
                  stops working at once, so paste the new one into your provider.{' '}
                  <span className="mono">SCIM is not enabled for this organization</span> means SCIM
                  is off, or the slug in the base URL is wrong.
                </td>
              </tr>
              <tr>
                <td>
                  A user lookup fails with 400 <span className="mono">Unsupported filter</span>
                </td>
                <td>
                  Landfall supports only <span className="mono">userName eq "…"</span> as a filter.
                </td>
              </tr>
              <tr>
                <td>Someone never appears in Landfall</td>
                <td>
                  Landfall only receives the people your provider sends. Check the person is in the
                  provider's provisioning scope for the Landfall app.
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
                <th>Discovery</th>
                <td>
                  <span className="mono">&lt;issuer&gt;/.well-known/openid-configuration</span>, or the{' '}
                  <span className="mono">discoveryUrl</span> override (API only)
                </td>
              </tr>
              <tr>
                <th>Scopes</th>
                <td>
                  <span className="mono">openid email profile</span> by default; a{' '}
                  <span className="mono">scopes</span> list can be set through the API only
                </td>
              </tr>
              <tr>
                <th>Configuration API</th>
                <td>
                  <span className="mono">PUT /o/&lt;slug&gt;/identity-provider</span> with{' '}
                  <span className="mono">displayName</span>, <span className="mono">issuer</span>,{' '}
                  <span className="mono">clientId</span>, <span className="mono">clientSecret</span>,
                  and optional <span className="mono">discoveryUrl</span> and{' '}
                  <span className="mono">scopes</span>. Add <span className="mono">?replace=true</span>{' '}
                  when a provider is already active. Send it to Landfall's API, the address your SCIM
                  base URL starts with, as an owner or admin: an API key from Your settings → API keys
                  works as <span className="mono">Authorization: Bearer &lt;key&gt;</span>.
                </td>
              </tr>
              <tr>
                <th>SCIM base URL</th>
                <td>
                  Shown in Landfall's SCIM panel once enabled. It ends in{' '}
                  <span className="mono">/scim/v2/&lt;slug&gt;</span>.
                </td>
              </tr>
              <tr>
                <th>SCIM authentication</th>
                <td>
                  OAuth Bearer Token (RFC 7644 §2.1):{' '}
                  <span className="mono">Authorization: Bearer &lt;token&gt;</span>
                </td>
              </tr>
              <tr>
                <th>SCIM Users</th>
                <td>
                  Create, read, filter by <span className="mono">userName</span> and patch, including
                  the <span className="mono">active:false</span> operation used to deprovision
                  someone, plus DELETE. There is no PUT.
                </td>
              </tr>
              <tr>
                <th>SCIM Groups</th>
                <td>
                  <span className="mono">POST /Groups</span> and{' '}
                  <span className="mono">PATCH /Groups/&lt;id&gt;</span> are accepted and echoed back,
                  and nothing is stored. There is no group lookup. Roles come only from the{' '}
                  <span className="mono">groups</span> on a User.
                </td>
              </tr>
              <tr>
                <th>externalId</th>
                <td>
                  When an identity provider is already configured and a SCIM user carries an{' '}
                  <span className="mono">externalId</span>, Landfall records it as that person's OIDC
                  subject, so their sign-in matches by subject.
                </td>
              </tr>
              <tr>
                <th>Default role</th>
                <td><span className="mono">responder</span></td>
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
          This guide describes Landfall's own implementation of the OIDC and SCIM 2.0 standards,
          last checked against Landfall's source on 2026-10-06.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
