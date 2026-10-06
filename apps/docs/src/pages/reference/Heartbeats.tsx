// specs/066-tenant-heartbeats (epic #199, story #224, FR-013, senior design review S10). Setup
// guide for registering a heartbeat and pinging it from your own scheduled job, the classic
// dead-man's-switch pattern. A native Landfall primitive, not a third-party connector, so this
// lives under Reference rather than Integrations (constitution DoD items 2/4 are N/A here; see
// plan.md's Constitution Check). Heartbeats have no screen in the web app, so every step is an
// API call.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function HeartbeatsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Reference</div>
        <h1>Heartbeats</h1>
        <p className="lead">
          Register a heartbeat for any scheduled job, cron or batch pipeline outside Landfall. Your
          job pings a URL every time it runs, and if the pings stop, Landfall opens an incident
          naming the silent heartbeat.
        </p>
        <p>
          A heartbeat is ordinary organization configuration (a name, an expected interval and a
          grace period) plus one fact Landfall tracks: when it was last pinged. It is not an agent
          on your infrastructure and it does not run your job; it only watches for the ping your job
          sends. Heartbeats have no screen in the web app yet, so every step below is an API call.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to register, change or delete a heartbeat.</li>
          <li>
            A personal API key for that admin, from <span className="mono">Your settings · API keys</span>{' '}
            (<span className="mono">New key</span>). It starts with{' '}
            <span className="mono">lf_key_</span> and is shown once.
          </li>
          <li>
            Your organization&apos;s trigger ingest token (the token{' '}
            <span className="mono">POST /triggers</span> uses), for the ping. If you do not have one,
            step 1 mints it.
          </li>
          <li>The ability to add one HTTP call to the end of your scheduled job, cron or pipeline step.</li>
        </ul>

        <h2 id="register">1. Register and ping a heartbeat</h2>
        <ol className="steps">
          <li>
            <h3>Mint an ingest token with POST /o/&lt;your-org&gt;/triggers/ingest-token</h3>
            <p>
              Skip this step if your organization already has an ingest token: the same token works
              for every source that posts to <span className="mono">POST /triggers</span>. Minting
              a new one replaces the old one, and every sender still using the old token is refused
              until you update it. The token is shown once, in the response.
            </p>
            <CodeBlock title="Terminal">
              {`curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer <your API key>"`}
            </CodeBlock>
            <p>
              The triggering pages show the same request made with a session instead of an API key;
              see <a href="/triggering/remote-source#ingest-token">Mint a trigger ingest token</a>.
            </p>
          </li>
          <li>
            <h3>Register it with POST /o/&lt;your-org&gt;/heartbeats</h3>
            <p>
              The name identifies the heartbeat in incident titles and the heartbeat list, so pick
              something a person recognizes, like <span className="mono">nightly-backup</span> or{' '}
              <span className="mono">hourly-reconcile</span>. The expected interval is how often
              your job normally runs; the grace period is extra tolerance on top of that before a
              missed run counts as silence. A job that runs every hour, give or take 10 minutes, is{' '}
              <span className="mono">expectedIntervalSeconds: 3600</span> and{' '}
              <span className="mono">graceSeconds: 600</span>.
            </p>
            <CodeBlock title="Terminal">
              {`curl -X POST ${API_URL}/o/<your-org>/heartbeats \\
  -H "Authorization: Bearer <your API key>" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"nightly-backup","expectedIntervalSeconds":86400,"graceSeconds":1800}'`}
            </CodeBlock>
            <p>
              Landfall answers <span className="mono">201 Created</span> with the heartbeat,
              including <span className="mono">{'"lastSeenAt": null'}</span> until the first ping.
            </p>
          </li>
          <li>
            <h3>Ping it with POST /o/&lt;your-org&gt;/heartbeats/&lt;name&gt;/ping</h3>
            <p>
              Add one HTTP call as the last step of your job, after the real work succeeds, not
              before. The ping takes your organization&apos;s trigger ingest token, not your API
              key.
            </p>
            <CodeBlock title="Terminal">
              {`./run-backup.sh && curl -fsS -X POST ${API_URL}/o/<your-org>/heartbeats/nightly-backup/ping \\
  -H "Authorization: Bearer <your ingest token>"`}
            </CodeBlock>
            <p>
              A successful ping returns <span className="mono">204 No Content</span>. Repeated pings
              are always safe: only the most recent one is kept.
            </p>
          </li>
        </ol>

        <h2 id="check">Check it worked</h2>
        <p>
          List your heartbeats with any member&apos;s API key. Each one shows its interval, its
          grace period and <span className="mono">lastSeenAt</span>, the time of the last ping.
        </p>
        <CodeBlock title="Terminal">
          {`curl ${API_URL}/o/<your-org>/heartbeats \\
  -H "Authorization: Bearer <your API key>"`}
        </CodeBlock>
        <p>
          <span className="mono">GET /o/&lt;your-org&gt;/heartbeats/&lt;name&gt;</span> returns one
          heartbeat.
        </p>

        <h2 id="silent">What happens when it goes silent</h2>
        <p>
          Landfall checks every registered heartbeat on a 5-minute sweep. A heartbeat is silent once
          its last ping (or, if it was never pinged, the time it was registered) is older than its
          interval plus its grace period. A silent heartbeat is caught within one sweep, not
          instantly, and opens an incident titled{' '}
          <span className="mono">Heartbeat silent: &lt;name&gt;</span>. Its trigger entry says how
          long the heartbeat has been quiet. Later sweeps over the same silence add nothing and open no
          second incident. A ping that arrives after the silence records a recovery on the incident
          and does not close it.
          Repeats, recovery and the sweep&apos;s own health are on{' '}
          <a href="/triggering/heartbeats">Opening a war room from a silent heartbeat</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">What you see and what it means</span>
          <ul style={{ margin: 0 }}>
            <li>
              <span className="mono">401</span> with <span className="mono">{'{"error":"unauthorized"}'}</span>{' '}
              on a ping: a missing or unknown token, a token that belongs to a different
              organization, or a heartbeat name that does not exist. All of them get the same
              answer, so check your token and your heartbeat name together; the response
              deliberately does not say which one is wrong. A token minted again since your job was set up has replaced the one it
              sends.
            </li>
            <li>
              <span className="mono">401</span> on register or list: the API key is missing,
              revoked, or belongs to someone who is no longer an active member.
            </li>
            <li>
              <span className="mono">403</span> on register, change or delete: the API key&apos;s
              owner is not an admin of the organization.
            </li>
            <li>
              <span className="mono">409</span> on register: a heartbeat with that name already
              exists.
            </li>
            <li>
              <span className="mono">429</span> on a ping: your organization sent more than 60 pings
              in a minute.
            </li>
            <li>
              No incident although your job stopped: wait for the next 5-minute sweep after the
              interval plus grace has passed, then check that the sweep itself is running with{' '}
              <span className="mono">GET /o/&lt;your-org&gt;/heartbeat-sweep/coverage</span>.
            </li>
          </ul>
        </div>

        <h2 id="remove">Remove it</h2>
        <p>
          Delete a heartbeat with an admin&apos;s API key. Landfall answers{' '}
          <span className="mono">204 No Content</span>.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X DELETE ${API_URL}/o/<your-org>/heartbeats/nightly-backup \\
  -H "Authorization: Bearer <your API key>"`}
        </CodeBlock>
        <p>
          To change the interval or the grace period instead, send{' '}
          <span className="mono">PATCH /o/&lt;your-org&gt;/heartbeats/&lt;name&gt;</span> with{' '}
          <span className="mono">expectedIntervalSeconds</span>,{' '}
          <span className="mono">graceSeconds</span> or both. A heartbeat&apos;s name is fixed once
          created. To rename one, delete it and register it again.
        </p>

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
                <td>Register / list / read / update / delete</td>
                <td><span className="mono">POST</span> / <span className="mono">GET</span> / <span className="mono">GET :name</span> / <span className="mono">PATCH :name</span> / <span className="mono">DELETE :name</span> at <span className="mono">/o/:slug/heartbeats</span></td>
              </tr>
              <tr>
                <td>Who can</td>
                <td>Any member can list and read; registering, changing and deleting need an admin</td>
              </tr>
              <tr>
                <td>Ping</td>
                <td><span className="mono">POST /o/:slug/heartbeats/:name/ping</span>, authenticated with your organization&apos;s trigger ingest token</td>
              </tr>
              <tr>
                <td>Ping rate limit</td>
                <td>60 pings per minute per organization, by default</td>
              </tr>
              <tr>
                <td>Silence rule</td>
                <td>Last ping (or registration time) older than the interval plus the grace period</td>
              </tr>
              <tr>
                <td>Silence sweep interval</td>
                <td>Every 5 minutes (see <a href="/triggering/heartbeats">Triggering integrations · Heartbeats</a>)</td>
              </tr>
              <tr>
                <td>Incident title</td>
                <td><span className="mono">Heartbeat silent: &lt;name&gt;</span></td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>Your organization&apos;s existing trigger ingest token; there is no new secret to set up</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="next">What&apos;s next</h2>
        <div className="card-grid">
          <a className="doc-card" href="/triggering/heartbeats">
            <div className="dc-cap">Triggering</div>
            <div className="dc-title">A silent heartbeat</div>
            <div className="dc-desc">
              How the sweep opens and attaches incidents, what a recovery records, and how to check
              the sweep is healthy.
            </div>
          </a>
          <a className="doc-card" href="/architecture/integrations">
            <div className="dc-cap">Architecture</div>
            <div className="dc-title">Integrations architecture</div>
            <div className="dc-desc">
              The one pipeline every automated trigger, heartbeats included, uses to open or attach
              an incident.
            </div>
          </a>
          <a className="doc-card" href="/concepts">
            <div className="dc-cap">Get started</div>
            <div className="dc-title">How a war room works</div>
            <div className="dc-desc">
              What the incident a heartbeat opens looks like, and who works in it.
            </div>
          </a>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
