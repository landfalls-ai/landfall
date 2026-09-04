import React from 'react';

/**
 * Administration — organization settings for admins, personal settings for
 * every member, and the audit log with export (feature 20260904-091743).
 */
export function AdministrationDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Get started</div>
      <h1>Organization and personal settings</h1>
      <p className="lead">
        Landfall keeps two settings areas apart. <strong>Organization settings</strong> belong to
        the organization and are reachable only by its owners and admins. <strong>Your
        settings</strong> belong to you and are reachable by every member. Nothing you can reach
        from one area changes the other.
      </p>

      <h2 id="who-sees-what">Who sees what</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Your role</th>
              <th>In the rail</th>
              <th>Organization Settings</th>
              <th>Your settings</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Owner or admin</td>
              <td>Settings and Your settings</td>
              <td>
                General, Members, Security &amp; SSO, Billing, Governance, Workflows, Beacon,
                Audit log
              </td>
              <td>Profile, Connected assistants, API keys</td>
            </tr>
            <tr>
              <td>Billing admin, responder, viewer</td>
              <td>Your settings only</td>
              <td>
                A page saying the settings are managed by your admins, with their names. No form.
              </td>
              <td>Profile, Connected assistants, API keys</td>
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

      <h2 id="your-settings">Your settings</h2>
      <p>
        Open it from the rail or from your initials at the bottom of the rail. It holds your
        display name and theme, the coding assistants you have connected to Landfall (and how to
        disconnect one), and your own API keys. These are yours: a coding assistant or a key you
        create acts as you, in the organization you are in, and an admin does not see or manage
        them from the organization area.
      </p>

      <h2 id="organization-settings">Organization settings</h2>
      <p>
        Owners and admins configure how the organization signs in (identity provider, domain
        claims, SSO policy), who can join (invitations, guest join), how findings enter the shared
        context (governance and the admission gate), lifecycle workflows, Beacon&apos;s standing
        instructions, integrations and ingest tokens, and billing. A member who opens one of these
        addresses is told who the organization&apos;s admins are.
      </p>

      <h2 id="audit-log">The audit log and its export</h2>
      <p>
        Every security-relevant action in an organization is recorded: sign-in and SSO changes,
        invitations, settings changes, integration changes, trigger deliveries, and refused
        attempts that go through a service check (for example a member asking for the audit log).
        Settings → Audit log lists the entries newest first with the actor&apos;s name, the
        action, the target and the outcome, and can be filtered by time range, actor, outcome and
        incident. The filter is part of the page address, so a view can be shared with another
        admin.
      </p>
      <p>
        <strong>Export</strong> produces a CSV or JSON file of the filtered entries, up to 10,000
        per export; the page says when that cap was hit so you can narrow the filter. The export
        itself is recorded in the audit log, with the format, the filter and the number of entries,
        so reading the record is part of the record.
      </p>
      <p className="muted">
        CSV columns: <span className="mono">occurredAt, actorType, actorId, actorDisplayName,
        action, targetType, targetId, outcome, incidentId</span>.
      </p>
    </div>
  );
}
