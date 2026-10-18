import React from 'react';
import { OnThisPage } from '../components/OnThisPage';

/**
 * Administration: organization settings for admins, personal settings for
 * every member, and the audit log with export (feature 20260904-091743).
 */
export function AdministrationDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>Organization and personal settings</h1>
        <p className="lead">
          Landfall keeps two settings areas apart. <strong>Organization settings</strong> belong to
          the organization and are reachable only by its owners and admins. <strong>Your
          settings</strong> belong to you and are reachable by every member. Nothing you can reach
          from one area changes the other.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>A member account in your Landfall organization, for Your settings.</li>
          <li>The owner or admin role, for Organization settings and the audit log.</li>
        </ul>

        <h2 id="who-sees-what">Who sees what</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Your role</th>
                <th>In the left menu</th>
                <th>Organization settings</th>
                <th>Your settings</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Owner or admin</td>
                <td>Settings and Your settings</td>
                <td>
                  Members, Sign-in and SSO, Workflows, Maintenance windows, Governance, Agent
                  instructions, Audit log
                </td>
                <td>Profile, Contact, Connected assistants, API keys</td>
              </tr>
              <tr>
                <td>Billing admin, responder, viewer</td>
                <td>Your settings only</td>
                <td>
                  A page saying the settings are managed by your admins, with their names. No form.
                  They can read the Agent instructions.
                </td>
                <td>Profile, Contact, Connected assistants, API keys</td>
              </tr>
              <tr>
                <td>Guest or coding-agent session</td>
                <td>Neither</td>
                <td>Not reachable</td>
                <td>Not reachable</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          The server enforces the same line regardless of what the app shows: every organization
          setting is refused for a session that is not an owner or admin. The app hides what cannot
          be used so nobody lands on a form they cannot save.
        </p>

        <h2 id="your-settings">1. Manage your own settings</h2>
        <p>
          Open <strong>Your settings</strong> from the left menu. It has four tabs. These are
          yours: a coding assistant or a key you create acts as you, in the organization you are
          in, and an admin does not see or manage them from the organization area.
        </p>
        <h3 id="profile">Profile</h3>
        <p>
          Your display name, your email, and a switch between the light and dark theme.
        </p>
        <h3 id="contact">Contact</h3>
        <p>
          How Landfall should reach you when you are on call: a mobile number (start it with{' '}
          <span className="mono">+</span> and your country code), your time zone, an optional
          second email, and the order to try Slack, email and phone. Only you and your
          organization&apos;s admins can see your phone number. It never appears in an incident,
          to an agent, or in a log, and it is deleted if you leave the organization.
        </p>
        <p>
          A second email is used like your account email: when a page goes to it, the address is
          recorded as the destination. Calls and texts are not sent yet, so a page follows the next
          method in your list. If you have not set anything, pages behave as they always did. New
          members are asked once, on the invitation page, and see a reminder until they either save
          or choose <strong>Not now</strong>.
        </p>
        <h3 id="connected-assistants">Connected assistants</h3>
        <p>
          The address to add to Claude, or another assistant that supports remote MCP connectors,
          for a read-only view of your incidents, with a <strong>Copy</strong> control. Each assistant you connected is
          listed by the name the app gave itself, with what it can do and when it was last used.{' '}
          <strong>Revoke</strong> disconnects it.
        </p>
        <h3 id="api-keys">API keys</h3>
        <p>
          A personal, long-lived credential for scripts, CI jobs, or any headless use of the CLI,
          for when there is no browser around to sign in with.
        </p>
        <ol className="steps">
          <li>
            <h3>Name the key, then click New key</h3>
            <p>
              Use a name that says where it will run, for example{' '}
              <span className="mono">ci-nightly-report</span>. You can have up to 10 active keys
              per organization.
            </p>
          </li>
          <li>
            <h3>Copy it from Your new API key</h3>
            <p>
              The full key, starting <span className="mono">lf_key_</span>, is shown once, in this
              dialog. Click <strong>Copy</strong>, store it wherever your script or CI system keeps
              secrets, then click <strong>Done</strong>. The list afterwards shows only its last
              four characters.
            </p>
          </li>
          <li>
            <h3>Revoke it when it is no longer needed</h3>
            <p>
              Click <strong>Revoke</strong> beside the key. It stops working on the very next
              request. A key also stops working once its owner is no longer an active member of
              the organization.
            </p>
          </li>
        </ol>
        <p>
          How to present a key to the API is on the <a href="/cli#authenticating">CLI reference</a>.
        </p>

        <h2 id="organization-settings">2. Configure the organization</h2>
        <p>
          Open <strong>Settings</strong> from the left menu. The sections are listed in a navigation
          beside the page, in four groups: People and access (Members, Sign-in and SSO), Incidents
          (Workflows, Maintenance windows, Governance), Agents (Agent instructions) and Records
          (Audit log). When the window is narrow the navigation becomes a menu button above the
          section. The open section is part of the page address.
        </p>
        <h3 id="members">Members</h3>
        <p>
          <strong>Invite your team</strong> by email with a role, and see pending and recent
          invitations. Until the guided demo is finished, this section first offers to start the
          tour or skip it.
        </p>
        <h3 id="security">Sign-in and SSO</h3>
        <p>
          The <strong>Guest access</strong> switch: when it is on, people without a Landfall
          account can join a war room as named guests through a share link; when it is off, only
          signed-in members can join. The same section holds your own identity provider and verified email domains (where this Landfall deployment
          has customer federation turned on), SCIM provisioning, and the older Enterprise SSO
          setup for organizations that still use it. The owner always keeps a password sign-in,
          even when SSO is required, and every use of it is recorded in the audit log. Setup
          guides:{' '}
          <a href="/identity/okta">Okta</a>, <a href="/identity/azure-ad">Azure AD / Entra ID</a>,{' '}
          <a href="/identity/google-workspace">Google Workspace</a>, and{' '}
          <a href="/identity/generic-oidc">any other OIDC and SCIM provider</a>.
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
            The Single sign-on card under Sign-in and SSO, on its Connect step, filled in for Okta.
            The issuer and client ID are example values and the secret is masked.
          </figcaption>
        </figure>
        <h3 id="maintenance-windows">Maintenance windows</h3>
        <p>
          Silence automated alerts for a set time and scope, such as a nightly staging deploy,
          without disabling a whole integration. A person declaring an incident is never
          suppressed. The section also keeps a suppression history.
        </p>
        <h3 id="governance">Governance</h3>
        <p>
          How findings enter the shared context: the admission gate, whether admins may admit an
          item directly with a recorded reason, how retractions are delivered, and what happens to
          questions nobody answers. See <a href="/architecture/shared-context">Shared context</a>.
        </p>
        <h3 id="workflows">Workflows</h3>
        <p>
          What happens automatically at each lifecycle stage of an incident (Triggered, Converge,
          Mitigate, Landfall): which connected integrations are queried, optionally scoped to how
          the incident was triggered.
        </p>
        <h3 id="agent-instructions">Agent instructions</h3>
        <p>
          Your organization&apos;s guidance for the agents. It covers Beacon, Landfall&apos;s
          investigating agent, shown beside its default instructions and its fixed security
          rules, and the standing guidance every agent receives on every investigation, with
          per-component sections that reach an agent only while that component is pinned to the
          room. It controls tone and guidance only; it cannot grant an agent new tools or data.
          Each save is a new version and is audited. See{' '}
          <a href="/architecture/investigation-context">What the investigation knows</a>.
        </p>

        <h2 id="audit-log">3. Review and export the audit log</h2>
        <p>
          Every security-relevant action in an organization is recorded: sign-in and SSO changes,
          invitations, settings changes, integration changes, trigger deliveries, and refused
          attempts that go through a service check (for example a member asking for the audit log).
          The <strong>Audit log</strong> section of Settings lists the entries newest first with
          when, the actor&apos;s name, the action, the target and the outcome.
        </p>
        <ol className="steps">
          <li>
            <h3>Filter the log</h3>
            <p>
              Set any of <strong>From</strong>, <strong>To</strong>, <strong>Actor id</strong>,{' '}
              <strong>Outcome</strong> (allowed or denied) and <strong>Incident id</strong>, then
              click <strong>Apply</strong>. The filter is part of the page address, so a view can
              be shared with another admin.
            </p>
          </li>
          <li>
            <h3>Export CSV or JSON</h3>
            <p>
              <strong>Export CSV</strong> and <strong>Export JSON</strong> produce a file of the
              filtered entries, up to 10,000 per export; the page says when that cap was hit so you
              can narrow the filter. The export itself is recorded in the audit log, with the
              format, the filter and the number of entries, so reading the record is part of the
              record.
            </p>
            <p className="muted">
              CSV columns: <span className="mono">occurredAt, actorType, actorId, actorDisplayName,
              action, targetType, targetId, outcome, incidentId</span>.
            </p>
          </li>
        </ol>

        <h2 id="check-it-worked">Check it worked</h2>
        <p>
          Changes to sign-in, governance, maintenance windows and the Agent instructions
          are recorded in the audit log, so after you save one, the newest entry names you, the
          action and its outcome.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">If something is off</span>
          <ul>
            <li>
              <strong>Settings says the organization settings are managed by your admins.</strong>{' '}
              Your role is not owner or admin. The page names the admins to ask.
            </li>
            <li>
              <strong>New key is refused.</strong> You already have 10 active keys in this
              organization. Revoke one first.
            </li>
            <li>
              <strong>An export says it hit its cap.</strong> It holds the newest 10,000 entries.
              Narrow the time range and export again for the rest.
            </li>
          </ul>
        </div>

        <h2 id="whats-next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/identity/okta">
            <div className="dc-cap">Identity</div>
            <div className="dc-title">Connect Okta</div>
            <div className="dc-desc">Single sign-on and SCIM provisioning for your team.</div>
          </a>
          <a className="doc-card" href="/architecture/shared-context">
            <div className="dc-cap">Architecture</div>
            <div className="dc-title">Shared context</div>
            <div className="dc-desc">What the Governance settings control.</div>
          </a>
          <a className="doc-card" href="/cli">
            <div className="dc-cap">Reference</div>
            <div className="dc-title">landfall CLI</div>
            <div className="dc-desc">Use an API key from a script or CI job.</div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
