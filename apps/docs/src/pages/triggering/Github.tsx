import React from 'react';

export function GithubTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Triggering integrations · GitHub</div>
      <h1>GitHub opens a war room</h1>
      <p className="lead">
        Once your organization is connected (see{' '}
        <a href="/integrations/github">Connecting GitHub</a>), GitHub can open a Landfall
        incident directly from four event types — no separate setup per repository, and no
        webhook for you to create: it rides the same platform-level App from the connection step.
      </p>

      <div className="callout warn">
        <span className="callout-label">One platform-wide webhook, not one per tenant</span>
        <p style={{ margin: 0 }}>
          Every other Landfall trigger integration (PagerDuty, Datadog, Coralogix, CloudWatch)
          asks you to create your own webhook subscription. GitHub is different: the{' '}
          <span className="mono">Landfalls Incident Response</span> App has exactly one webhook
          URL and one signing secret, configured once by Landfall itself. There is nothing for
          you to set up here beyond connecting the App — the moment it's installed, its events
          reach Landfall.
        </p>
      </div>

      <h2 id="events">Which events open an incident</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>GitHub event</th>
              <th>In Landfall</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">code_scanning_alert</td>
              <td>
                Opens an incident when a new or reopened alert meets your severity floor (default:
                critical/high). Severity comes straight from the alert's own rule severity.
              </td>
            </tr>
            <tr id="secret-scanning">
              <td className="mono">secret_scanning_alert</td>
              <td>
                Opens an incident on a new or reopened alert. The secret's <em>type</em>, the
                repository, and a link to the alert are kept; the leaked value's exact
                location/fragment is stripped before the event ever lands on a timeline every
                room participant can read.
              </td>
            </tr>
            <tr>
              <td className="mono">dependabot_alert</td>
              <td>
                Opens an incident when a new or reopened advisory meets your severity floor, using
                the advisory's own severity rating.
              </td>
            </tr>
            <tr>
              <td className="mono">workflow_run</td>
              <td>
                Opens an incident on a <strong>failed</strong> run of a workflow you've marked
                deploy-critical (below) — not on every failed run in the repository.
              </td>
            </tr>
            <tr>
              <td className="mono">installation.deleted / installation_repositories.removed</td>
              <td>
                Never opens an incident. Transitions the connection to disconnected and drops any
                cached access token immediately, rather than waiting for the next scheduled health
                check to notice.
              </td>
            </tr>
            <tr>
              <td>Everything else</td>
              <td>
                Acknowledged and dropped. GitHub sends many event types this App doesn't act on;
                each still gets a <span className="mono">200</span> so GitHub never retries it as
                a failed delivery.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 id="deploy-critical">The deploy-critical-workflow opt-in</h2>
      <p>
        A failed GitHub Actions run is common and usually not incident-worthy on its own — a flaky
        test, a lint failure on a draft PR. Rather than trigger on every workflow failure across
        every repository, Landfall only reacts to a run that <strong>you've explicitly named</strong>{' '}
        as deploy-critical: an <span className="mono">(owner, repo, workflow file)</span> triple,
        set alongside your service→repository mapping in{' '}
        <span className="mono">Settings → Integrations → GitHub</span>. A workflow not on that list
        can fail as often as it likes without opening a war room.
      </p>

      <h2 id="dedup">Redeliveries don't create duplicate incidents</h2>
      <p>
        Every routed delivery is stamped with GitHub's own delivery id and the alert or run id it
        carries. Before creating anything, Landfall checks whether an incident already exists for
        that exact identifier — a delivery GitHub retries (its own reliability mechanism, not
        something you configure) is acknowledged and ignored the second time, never a second
        incident.
      </p>

      <h2 id="verification">Every delivery is verified</h2>
      <p>
        Every delivery is checked against the App's signing secret before anything else runs.
        Two different rejections — a bad signature and a signature that's valid but names an
        installation that isn't connected to any Landfall organization anymore — get the exact
        same refusal. Nothing distinguishes them from the outside, matching the same
        anti-enumeration principle Landfall's other trigger webhooks (PagerDuty, Opsgenie) use, so
        the endpoint can never be used to probe which organizations are connected.
      </p>

      <h2 id="read-only">Still strictly read-only</h2>
      <p>
        None of this involves Landfall writing back to GitHub. The webhook only receives what
        GitHub already pushed — it never polls, never acknowledges or dismisses an alert on
        GitHub's side, and never comments on a run or a PR. Turning on triggering does not change
        what the App can do; the App's permissions were already read-only from the moment it was
        installed (see <a href="/integrations/github#permissions-detail">the full permission set</a>).
      </p>

      <h2 id="architecture">How this fits the platform</h2>
      <p>
        GitHub's incident-triggering model is the same shared pipeline every other trigger source
        uses — signature verification, normalization, entity/severity resolution,{' '}
        <span className="mono">externalRef</span> dedup — with only the event-specific mapping
        above being GitHub's own. See{' '}
        <a href="/architecture/integrations">Integrations Architecture</a> for the full shared
        model.
      </p>
    </div>
  );
}
