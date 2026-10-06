import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function GithubTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · GitHub</div>
        <h1>Opening a war room from a GitHub alert or failed deploy</h1>
        <p className="lead">
          Four kinds of GitHub event can open a Landfall incident: a code scanning alert, a secret
          scanning alert, a Dependabot alert, and a failed run of a workflow you mark deploy-critical.
          This page is about opening incidents. Reading code is on{' '}
          <a href="/integrations/github">Connecting GitHub</a>, and triggering needs that connection
          first, because both use the same GitHub App.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">GitHub</div>
            <div className="fn">alert or failed run</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">App webhook</div>
            <div className="fn">signed, X-Hub-Signature-256</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          The <span className="mono">Landfalls Incident Response</span> App has one webhook URL and
          one signing secret, set once by Landfall, so there is no webhook for you to create. GitHub
          sends the App&apos;s events to <span className="mono">POST {API_URL}/triggers/github</span>,
          signed with <span className="mono">X-Hub-Signature-256</span>. Landfall checks the signature
          first, then finds your organization from the installation ID in the body.
        </p>
        <p>
          A bad signature and a valid signature for an installation no Landfall organization holds
          get the same 401, so the endpoint cannot be used to find out which organizations are
          connected.
        </p>
        <p>
          After that, Landfall acts only on the event types you turned on. For an alert, only
          GitHub&apos;s <span className="mono">created</span> and <span className="mono">reopened</span>{' '}
          actions count. For a workflow run, only a completed run that failed, of a workflow on your
          deploy-critical list. Everything else gets a 200 and is dropped, so GitHub never
          retries it. Each alert or run opens at most one incident: a repeat of the same one is
          recognized and opens nothing.
        </p>

        <h2 id="what-youll-need">What you&apos;ll need</h2>
        <ul>
          <li>
            GitHub connected to your Landfall organization; see{' '}
            <a href="/integrations/github">Connecting GitHub</a>.
          </li>
          <li>An admin on your Landfall organization, to turn events on and save them.</li>
          <li>
            For the alert events, the GitHub feature that raises the alert turned on for the
            repository: code scanning, secret scanning or Dependabot alerts.
          </li>
        </ul>

        <h2 id="turn-on-events">1. Turn on the events you want</h2>
        <p>
          In Landfall, open <strong>Integrations → Source control → GitHub</strong>. The{' '}
          <strong>Incident triggering</strong> section has one switch per event, and all four start
          off, so nothing opens an incident until you turn one on. Turn on the ones you want, then
          click <strong>Save mapping &amp; triggers</strong>.
        </p>

        <h3 id="events">What each event does</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Switch in Landfall</th>
                <th>GitHub event</th>
                <th>What it does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Code scanning alert</td>
                <td className="mono">code_scanning_alert</td>
                <td>
                  Opens an incident for a new or reopened alert. Severity comes from the rule&apos;s
                  security severity, or from its severity when there is none.
                </td>
              </tr>
              <tr id="secret-scanning">
                <td>Secret scanning alert</td>
                <td className="mono">secret_scanning_alert</td>
                <td>
                  Opens an incident for a new or reopened alert, at sev1, because these alerts carry
                  no severity of their own. Landfall keeps the secret type, the repository and a link
                  to the alert, and removes where the secret was found before the event reaches a
                  timeline every room participant can read.
                </td>
              </tr>
              <tr>
                <td>Dependabot alert</td>
                <td className="mono">dependabot_alert</td>
                <td>Opens an incident for a new or reopened alert, with the advisory&apos;s severity.</td>
              </tr>
              <tr>
                <td>Deploy-critical workflow failure</td>
                <td className="mono">workflow_run</td>
                <td>
                  Opens an incident, at sev2, for a completed run that failed, of a workflow on your
                  deploy-critical list (step 2). Other failed runs open nothing.
                </td>
              </tr>
              <tr>
                <td>None</td>
                <td className="mono">installation, installation_repositories</td>
                <td>
                  Never opens an incident. Each of these events, including repositories added, makes
                  Landfall drop its cached token and record the GitHub connection as failed.
                </td>
              </tr>
              <tr>
                <td>None</td>
                <td>Everything else</td>
                <td>Answered with a 200 and dropped.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          There is no severity threshold: every new or reopened alert of a type you turned on opens
          an incident. The incident takes its severity from GitHub, with{' '}
          <span className="mono">critical</span> as sev1, <span className="mono">high</span> or{' '}
          <span className="mono">error</span> as sev2, and <span className="mono">medium</span>,{' '}
          <span className="mono">warning</span>, <span className="mono">low</span>,{' '}
          <span className="mono">note</span> or any other value as sev3. An alert that carries no
          severity at all is sev2.
        </p>

        <h3 id="mapping">What GitHub&apos;s fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>GitHub field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">repository.full_name</td>
                <td>
                  The start of the title, for example{' '}
                  <span className="mono">acme-demo/shop: Dependabot alert (high)</span>. Also the
                  affected service, unless you mapped the repository to a service name.
                </td>
              </tr>
              <tr>
                <td className="mono">workflow_run.name</td>
                <td>
                  The title of a workflow incident:{' '}
                  <span className="mono">acme-demo/shop: deploy-critical workflow &quot;deploy&quot; failed</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">alert.created_at, workflow_run.updated_at</td>
                <td>When the incident says the problem started.</td>
              </tr>
              <tr>
                <td className="mono">alert.html_url, workflow_run.html_url</td>
                <td>A link back to the alert or run on GitHub, kept on the incident.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="deploy-critical">2. Mark deploy-critical workflows</h2>
        <p>
          A failed Actions run is common and usually not an incident: a flaky test, a lint failure on
          a draft pull request. So Landfall reacts only to runs of workflows you name. Turn on{' '}
          <strong>Deploy-critical workflow failure</strong>, and the{' '}
          <strong>Deploy-critical workflows</strong> list appears under it. Click{' '}
          <strong>+ Add workflow</strong> and enter the owner, the repository and the workflow&apos;s
          full path, for example <span className="mono">.github/workflows/deploy.yml</span>. Then
          click <strong>Save mapping &amp; triggers</strong>.
        </p>
        <p>
          Landfall matches all three exactly as GitHub reports them, so a workflow with the same file
          name in another folder does not count.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>
          The quickest real test is a deploy-critical workflow that fails on purpose. In a repository
          the App can see, add this file on the default branch, add it to the deploy-critical list in
          step 2, and run it from the repository&apos;s Actions tab.
        </p>
        <CodeBlock title=".github/workflows/landfall-test.yml">
          {`name: landfall-test
on: workflow_dispatch
jobs:
  fail:
    runs-on: ubuntu-latest
    steps:
      - run: exit 1`}
        </CodeBlock>
        <p>
          When the run fails, a new incident appears in Incidents, titled{' '}
          <span className="mono">&lt;owner&gt;/&lt;repo&gt;: deploy-critical workflow &quot;landfall-test&quot; failed</span>,
          at sev2. Each run opens one incident at most, so running the workflow again opens a second
          incident for the new run. Remove the test workflow from the list when you are done.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          Landfall identifies an alert by its event type, repository and alert number, and a workflow
          run by its run ID. Before opening anything, it looks for an incident it already opened for
          that identity. If there is one, the delivery is acknowledged and nothing new is added to the
          timeline. That covers GitHub&apos;s own redeliveries and an alert reopened later, even after
          the first incident was resolved.
        </p>
        <p>
          A fixed, dismissed or resolved alert records nothing. Landfall never closes an incident
          because of a GitHub event; resolving it is your call.
        </p>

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
                <td>An alert opens nothing</td>
                <td>
                  Its switch is off or was not saved, or the delivery was not a new or reopened alert.
                  An alert that already opened an incident never opens a second one.
                </td>
              </tr>
              <tr>
                <td>A failed workflow opens nothing</td>
                <td>
                  The owner, repository or path on the deploy-critical list does not match exactly,
                  or the run did not end in failure (a cancelled run does not count).
                </td>
              </tr>
              <tr>
                <td>The incident names the repository instead of a service</td>
                <td>
                  The repository has no service mapping. Add one; see{' '}
                  <a href="/integrations/github#repo-mapping">Map repositories to services</a>.
                </td>
              </tr>
              <tr>
                <td>Nothing opens at all, and the GitHub connection shows as failing</td>
                <td>
                  The App was uninstalled or lost the repository. In the GitHub panel, click{' '}
                  <strong>Disconnect</strong>, then <strong>Connect GitHub</strong>.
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
                <th>Endpoint</th>
                <td className="mono">POST {API_URL}/triggers/github</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>
                  <span className="mono">X-Hub-Signature-256</span>, an HMAC-SHA256 of the body keyed
                  with the App&apos;s one webhook secret. The organization comes from the body&apos;s
                  installation ID.
                </td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td>Nothing to issue. Landfall holds the App&apos;s webhook secret.</td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td>
                  The <span className="mono">X-GitHub-Event</span> header, then your switches and,
                  for workflow runs, your deploy-critical list
                </td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td>Event type, repository and alert number for an alert; the run ID for a workflow run</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>
                  Opens one incident, or is acknowledged as a repeat. An active{' '}
                  <a href="/administration#maintenance-windows">maintenance window</a> that covers it
                  opens nothing. Never closes an incident.
                </td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>
                  A bad signature or an unknown installation is a uniform 401. Events you did not turn
                  on get a 200 and are dropped.
                </td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td>
                  <span className="mono">github</span>, the raw source name, until the Incidents list
                  has a label for it
                </td>
              </tr>
              <tr>
                <th>Access</th>
                <td>Read-only. Landfall never dismisses an alert, comments on a run, or writes anything back to GitHub.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          GitHub uses the same trigger pipeline as every other source; see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
