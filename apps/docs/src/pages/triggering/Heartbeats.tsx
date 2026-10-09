// specs/067-heartbeat-sweep (epic #199, story #226, constitution Integration DoD item 3). How a
// silent heartbeat opens a war room. Like Vendor Status Watch, an internal, poller-originated
// trigger, not a webhook: there is no payload to configure on a third party's side, because the
// "third party" is your own scheduled job that stopped pinging.
//
// 2026-10-06 (docs structure pass): Triggering page template, internal-poller variant. There is
// no heartbeat screen in the app, so every step is an API call in a terminal block.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function HeartbeatsTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Heartbeats</div>
        <h1>Opening a war room from a silent heartbeat</h1>
        <p className="lead">
          A room opens when a heartbeat you registered goes silent past its expected interval plus
          its grace period. Registering a heartbeat and pinging it from your job is covered on{' '}
          <a href="/reference/heartbeats">Heartbeats</a>; this page is about what the silence
          does.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your scheduled job</div>
            <div className="fn">stops pinging its heartbeat</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall's own sweep</div>
            <div className="fn">every 5 minutes, checks each heartbeat's last ping</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          A background sweep inside Landfall detects a heartbeat's silence from state your
          registered heartbeat already carries, so there is no webhook and no payload to
          configure. A heartbeat is silent once its last ping (or, if it was never pinged, its
          registration time) is older than its expected interval plus its grace period. The next
          sweep that finds it silent opens an incident titled{' '}
          <span className="mono">Heartbeat silent: &lt;name&gt;</span>, whose summary says how
          long the heartbeat has been quiet. It uses the same open, attach, repeat and recovery
          mechanism as every other automated source (see{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>).
          There is no separate heartbeat incident type.
        </p>
        <p>
          The sweep itself needs no credential. The pings that keep a heartbeat alive are
          authenticated with your organization's trigger ingest token. The attach identity is the
          heartbeat.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            An organization admin, to register the heartbeat, with a session token or an API key
            from <strong>Your settings → API keys</strong>.
          </li>
          <li>
            Your organization's trigger ingest token, for the pings. An admin issues it with{' '}
            <span className="mono">POST /o/:slug/triggers/ingest-token</span>. It is shown once;
            issuing it again replaces it, so every sender that uses it must be updated.
          </li>
          <li>A job, cron or pipeline step that can make one HTTP call when it finishes.</li>
        </ul>

        <h2 id="register">1. Register a heartbeat</h2>
        <p>
          Heartbeats are managed through the API; there is no screen for them. Choose a name, how
          often the job normally runs (<span className="mono">expectedIntervalSeconds</span>) and
          how much lateness to tolerate (<span className="mono">graceSeconds</span>). There is
          nothing else to turn on: a silent, registered heartbeat always opens an incident, and
          this source has no notify-only mode. See <a href="/reference/heartbeats">Heartbeats</a>{' '}
          for the full API. In these examples, <span className="mono">$ADMIN_TOKEN</span> is the
          admin's session token or API key and <span className="mono">$INGEST_TOKEN</span> is the
          trigger ingest token.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST https://api.landfalls.ai/o/<your-org>/heartbeats \\
  -H "Authorization: Bearer $ADMIN_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"nightly-backup","expectedIntervalSeconds":86400,"graceSeconds":1800}'`}
        </CodeBlock>
        <p>
          A new heartbeat answers <span className="mono">201</span> with the heartbeat, its{' '}
          <span className="mono">lastSeenAt</span> still <span className="mono">null</span>. Then
          add the ping to the end of your job:
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST https://api.landfalls.ai/o/<your-org>/heartbeats/nightly-backup/ping \\
  -H "Authorization: Bearer $INGEST_TOKEN"`}
        </CodeBlock>

        <h2 id="test-it">2. Test it</h2>
        <p>
          Register a throwaway heartbeat with a short interval and no grace, and do not ping it. A
          never-pinged heartbeat is silent from its registration time plus its interval and grace.
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`# A heartbeat that expects a ping every minute, with no grace
curl -X POST https://api.landfalls.ai/o/<your-org>/heartbeats \\
  -H "Authorization: Bearer $ADMIN_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"docs-test","expectedIntervalSeconds":60,"graceSeconds":0}'

# Wait until the incident opens (the sweep runs every 5 minutes), then ping once
curl -X POST https://api.landfalls.ai/o/<your-org>/heartbeats/docs-test/ping \\
  -H "Authorization: Bearer $INGEST_TOKEN"

# Remove it when you are done
curl -X DELETE https://api.landfalls.ai/o/<your-org>/heartbeats/docs-test \\
  -H "Authorization: Bearer $ADMIN_TOKEN"`}
        </CodeBlock>
        <p>
          Within five minutes of the deadline, an incident titled{' '}
          <span className="mono">Heartbeat silent: docs-test</span> appears in your Incidents list,
          with its source recorded as <span className="mono">heartbeat</span>. Its trigger summary
          reads{' '}
          <span className="mono">
            docs-test has not been pinged in &lt;time&gt;, past its configured 60s interval + 0s
            grace
          </span>
          . The ping records <span className="mono">docs-test resumed pinging</span> on the same
          incident at once, and the incident stays open.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: the heartbeat. While its incident is open, a sweep
            that finds the same heartbeat silent attaches to that incident.
          </li>
          <li>
            <strong>Repeats</strong>: the same silence is one episode. Each sweep over a heartbeat
            that is still silent since the same last ping is a true no-op: nothing new is
            appended.
          </li>
          <li>
            <strong>Recovery</strong>: a resumed ping is recorded on the incident the moment it
            arrives, without waiting for the next sweep and without closing the incident. Deciding
            the problem is fixed stays a person's call. A heartbeat that flaps can record more than
            one recovery.
          </li>
          <li>
            <strong>After you close the room</strong>: closing the incident while the heartbeat is
            still silent ends that episode, and the next sweep opens a new incident. That is by
            design: a dead-man's switch that could be silenced without being fixed would defeat its
            purpose.
          </li>
          <li>
            <strong>Maintenance windows</strong>: an active maintenance window that covers the
            heartbeat keeps the sweep from opening an incident.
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
                <td>A heartbeat is silent, but no incident opened</td>
                <td>
                  Check that the sweep is running: <span className="mono">GET /o/:slug/heartbeat-sweep/coverage</span>{' '}
                  reports when it last completed, and <span className="mono">sweepStale: true</span>{' '}
                  means no full pass finished in the last two intervals (10 minutes). A quiet
                  incident list never looks the same as a stopped sweep. If the sweep is fresh, an
                  active maintenance window may be covering the heartbeat.
                </td>
              </tr>
              <tr>
                <td>
                  A ping answers <span className="mono">401</span>
                </td>
                <td>
                  The token is missing or wrong, it belongs to another organization than the one
                  in the URL, or no heartbeat has that name. All three give the same answer, so
                  check the token, the organization and the name together.
                </td>
              </tr>
              <tr>
                <td>An incident opened soon after registering</td>
                <td>
                  A never-pinged heartbeat is silent from its registration time. Send the first
                  ping before the interval and grace run out.
                </td>
              </tr>
              <tr>
                <td>Your other webhooks stopped opening incidents</td>
                <td>
                  The ingest token was issued again, which replaced the old one. Update every
                  sender that uses it.
                </td>
              </tr>
            </tbody>
          </table>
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
                <td>Trigger origin</td>
                <td>Internal (Landfall's own sweep): not a webhook, no inbound route</td>
              </tr>
              <tr>
                <td>Endpoint</td>
                <td>
                  None for the trigger. Pings go to{' '}
                  <span className="mono">POST /o/:slug/heartbeats/:name/ping</span>
                </td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>
                  The sweep needs none. Pings use the organization's trigger ingest token as a
                  bearer token; registering, changing and deleting a heartbeat needs an
                  organization admin
                </td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td>
                  <span className="mono">POST /o/:slug/triggers/ingest-token</span> (admin); shown
                  once, and issuing again replaces it
                </td>
              </tr>
              <tr>
                <td>Configuration</td>
                <td>None beyond registering the heartbeat; it always opens an incident when silent</td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>Last ping (or registration time) older than the expected interval plus grace</td>
              </tr>
              <tr>
                <td>Sweep interval</td>
                <td>Every 5 minutes</td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>The heartbeat</td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  The heartbeat plus its silence anchor (last ping, or registration time if never
                  pinged); an unchanged silence is a true no-op
                </td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>
                  A ping with a bad token, the wrong organization or an unknown name gets the same{' '}
                  <span className="mono">401</span>
                </td>
              </tr>
              <tr>
                <td>Recovery</td>
                <td>Recorded on the incident the moment a ping arrives; never auto-resolves it</td>
              </tr>
              <tr>
                <td>Coverage</td>
                <td>
                  <span className="mono">GET /o/:slug/heartbeat-sweep/coverage</span>
                </td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>
                  The incident's source is recorded as <span className="mono">heartbeat</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          For the shared open, attach and recovery model, see{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
