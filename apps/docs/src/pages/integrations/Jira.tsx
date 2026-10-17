import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function JiraDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Ticketing</div>
        <h1>Connecting Jira to Landfall</h1>
        <p className="lead">
          Jira lets a person turn a follow-up from an incident into a Jira ticket with one click,
          and lets the room see how that ticket is going. Landfall creates a ticket only when a
          person asks for it, and it never edits a ticket afterwards.
        </p>
        <ul>
          <li>
            <strong>Create (optional)</strong>: on the postmortem page, a follow-up has a{' '}
            <strong>Create in Jira</strong> button. Each click is one person approving one ticket.
            There is no automatic creation, no rule that creates tickets for you and no standing
            approval.
          </li>
          <li>
            <strong>Status comes back</strong>: Landfall checks the ticket every ten minutes and
            shows Jira&apos;s status next to the follow-up. When Jira marks the ticket done, the
            follow-up is marked done. Status flows from Jira to Landfall only.
          </li>
          <li>
            <strong>Read by agents</strong>: not through the signal catalog. Beacon and joined
            agents do not query Jira. They see the follow-ups themselves, and the next similar
            incident shows which of them are still open.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Postmortem</div>
            <div className="fn">Follow-up · Create in Jira</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Jira</div>
            <div className="fn">One ticket per click</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Status read back</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>A Jira Cloud site, and a Jira account that can create issues in one project.</li>
          <li>An admin on your Landfall organization.</li>
          <li>
            Nothing to open on your network: Landfall calls your Jira site from its own servers.
          </li>
        </ul>

        <h2 id="token">1. Create an API token in Atlassian</h2>
        <ol className="steps">
          <li>
            <h3>id.atlassian.com → Security → API tokens</h3>
            <p>
              Sign in to <span className="mono">id.atlassian.com</span> as the account Landfall
              should act as, open <strong>Security</strong>, then <strong>API tokens</strong>.
            </p>
          </li>
          <li>
            <h3>Create API token</h3>
            <p>
              Give it a name you will recognise, for example{' '}
              <span className="mono">landfall-follow-ups</span>, and copy the token. Atlassian shows
              it once. Tickets Landfall creates appear as created by this account.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Connect Jira in Landfall</h2>
        <p>
          In Landfall, open <strong>Integrations</strong>, choose <strong>Jira</strong> and fill in:
        </p>
        <ul>
          <li>
            <strong>Site URL</strong>: your site&apos;s address, for example{' '}
            <span className="mono">https://yourcompany.atlassian.net</span>. Just the address, with
            no path and no query.
          </li>
          <li>
            <strong>Email</strong>: the email of the account that owns the token.
          </li>
          <li>
            <strong>API token</strong>: the token from step 1. It is stored in Landfall&apos;s
            secret store and never shown again.
          </li>
          <li>
            <strong>Project key</strong>: the project tickets go into, for example{' '}
            <span className="mono">OPS</span>. Landfall checks that the project exists before it
            saves.
          </li>
          <li>
            <strong>Issue type</strong>: defaults to Task. It must exist in that project.
          </li>
        </ul>
        <p>
          Landfall checks the sign-in and the project when you save, so a mistyped key or token is
          reported then, not later in an incident.
        </p>

        <h2 id="enabling-writes">3. Turn on creating tickets</h2>
        <p>
          Creating tickets is off until an admin turns on <strong>Allow creating tickets</strong> on
          the connection. Saving the setting is an admin action and is recorded in the audit log.
          Until then the button on the postmortem page is disabled and says why. The button is also
          disabled in demo rooms, which never create real tickets, and if your Landfall operator has
          switched Jira creation off for the whole deployment.
        </p>

        <h2 id="what-landfall-sends">What Landfall sends</h2>
        <p>Each click creates one issue with:</p>
        <ul>
          <li>
            a <strong>summary</strong> and <strong>description</strong> taken from the follow-up,
            with a link back to the incident;
          </li>
          <li>
            the <strong>project</strong> and <strong>issue type</strong> from the connection;
          </li>
          <li>
            a label that ties the ticket to its follow-up, so a retry after a crash finds the
            ticket instead of making a second one.
          </li>
        </ul>
        <div className="callout warn">
          <span className="callout-label">The owner&apos;s name goes to Jira</span>
          <p style={{ margin: 0 }}>
            If the follow-up has an owner, that person&apos;s display name is written into the Jira
            description. It is a name, not an email address or a Jira account assignment. Your Jira
            site holds it under your own retention rules, and removing a person from Landfall does
            not remove a name already written into a ticket. Leave the owner empty on a follow-up
            if its ticket should not carry a name.
          </p>
        </div>

        <h2 id="status">How status comes back</h2>
        <p>
          Every ten minutes Landfall reads the status of tickets it created whose follow-up is still
          open or in progress. A change shows on the follow-up (&quot;Jira: In Progress, checked
          14:05&quot;) and as one line in the room. A ticket in a done status marks the follow-up
          done. A follow-up someone dropped stays dropped, and a person can reopen a done one.
        </p>
        <p>
          If Jira stops answering for a ticket (it was deleted, or the token lost access), the
          follow-up keeps its last known status and says <em>ticket unavailable</em>. Landfall
          never changes, transitions, comments on or deletes a Jira issue.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Nothing through the signal catalog. Jira has no operations in{' '}
          <span className="mono">get_signal_catalog</span> or{' '}
          <span className="mono">query_signals</span>. Follow-ups reach the next incident
          differently: when a room opens and a similar past incident had follow-ups still open, the
          &quot;We have seen this before&quot; card lists them with their owner, status and Jira
          link.
        </p>

        <h2 id="trigger">Opening incidents from Jira</h2>
        <p>
          Not supported. Jira is a place follow-ups are tracked, not a source of incidents. To open
          a war room from an alert or a page, see the{' '}
          <a href="/triggering/pagerduty">PagerDuty</a> or{' '}
          <a href="/triggering/datadog">Datadog</a> pages.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">The button says Jira is not connected?</span>
          <p style={{ margin: 0 }}>
            Save the Jira connection under Integrations first. If you did, open it and run{' '}
            <strong>Test connection</strong>.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">The button says creating tickets is switched off?</span>
          <p style={{ margin: 0 }}>
            An admin needs to turn on <strong>Allow creating tickets</strong> on the Jira
            connection.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">Saving fails on the project key?</span>
          <p style={{ margin: 0 }}>
            The account behind the token cannot see that project, or the key is mistyped. Keys are
            upper case, for example <span className="mono">OPS</span>.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">A ticket shows as unavailable?</span>
          <p style={{ margin: 0 }}>
            The ticket was deleted, moved to a project the token cannot read, or the token was
            revoked. Create a new token and save it on the connection.
          </p>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Site URL</td>
                <td>Required. https, address only (no path, no query).</td>
              </tr>
              <tr>
                <td>Email and API token</td>
                <td>Required. The token is a secret, stored per organization, never displayed back.</td>
              </tr>
              <tr>
                <td>Project key</td>
                <td>Required. Checked against Jira on save.</td>
              </tr>
              <tr>
                <td>Issue type</td>
                <td>Optional. Defaults to Task.</td>
              </tr>
              <tr>
                <td>Allow creating tickets</td>
                <td>Off by default. Admin only, audited.</td>
              </tr>
              <tr>
                <td>Calls Landfall makes</td>
                <td className="mono">
                  GET /rest/api/3/myself · GET /rest/api/3/project/&#123;key&#125; · POST
                  /rest/api/3/issue · GET /rest/api/3/search (by label) · GET
                  /rest/api/3/issue/&#123;key&#125;
                </td>
              </tr>
              <tr>
                <td>Writes</td>
                <td>
                  Only <span className="mono">POST /rest/api/3/issue</span>, once per person&apos;s
                  click. No updates, transitions, comments or deletes.
                </td>
              </tr>
              <tr>
                <td>Status check</td>
                <td>Every ten minutes, for tickets whose follow-up is open or in progress.</td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete the API token under Security → API tokens at id.atlassian.com, and remove
                  the connection in Landfall. Tickets already created stay in Jira.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          integration shares this connector shape.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
