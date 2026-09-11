// specs/066-tenant-heartbeats (epic #199, story #224, FR-013, senior design review S10). Setup
// guide for registering a heartbeat and pinging it from your own scheduled job — the classic
// dead-man's-switch pattern. A native Landfall primitive, not a third-party connector, so this
// lives under Reference rather than Integrations (constitution DoD items 2/4 are N/A here — see
// plan.md's Constitution Check). Screenshots of the registration flow are captured in the
// deployed walkthrough.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function HeartbeatsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Reference · Dead-man's switch</div>
        <h1>Heartbeats</h1>
        <p className="lead">
          Register a heartbeat for any scheduled job, cron, or batch pipeline outside Landfall —
          your own job pings a URL every time it runs, and if the ping ever stops arriving,
          Landfall opens a real incident naming which heartbeat went silent and for how long.
        </p>

        <h2 id="what-it-is">What it is, and what it is not</h2>
        <p>
          A heartbeat is ordinary tenant configuration — a name, an expected interval, and a grace
          period — plus one fact Landfall tracks for you: when it was last pinged. It is not a
          monitoring agent installed on your infrastructure and it does not run your job for you;
          it only watches for the ping your own job sends.
        </p>
        <p>
          Silence detection and incident-opening (the sibling half of this feature,{' '}
          <a href="/triggering/heartbeats">Triggering Integrations → Heartbeats</a>) run on a
          5-minute sweep — a heartbeat that goes silent is caught within one sweep interval of
          crossing its configured interval + grace deadline, not instantly.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to register the heartbeat.</li>
          <li>Your organization's trigger ingest token (the same token <span className="mono">POST /triggers</span> already uses) — issue one from Settings → Integrations if you don't have one yet.</li>
          <li>The ability to add one HTTP call to the end of your scheduled job, cron, or pipeline step.</li>
        </ul>

        <h2 id="register">Registering a heartbeat</h2>
        <ol className="steps">
          <li>
            <h3>Choose a name, an expected interval, and a grace period</h3>
            <p>
              The name identifies the heartbeat in incident titles and the heartbeat list — pick
              something a human recognizes, like <span className="mono">nightly-backup</span> or{' '}
              <span className="mono">hourly-reconcile</span>. The expected interval is how often
              your job normally runs; the grace period is extra tolerance on top of that before a
              missed run is treated as silence (a job that runs "every hour, give or take 10
              minutes" is <span className="mono">expectedIntervalSeconds: 3600</span>,{' '}
              <span className="mono">graceSeconds: 600</span>).
            </p>
            <pre className="codeblock">{`POST /o/:slug/heartbeats
Authorization: Bearer <your session token>
Content-Type: application/json

{
  "name": "nightly-backup",
  "expectedIntervalSeconds": 86400,
  "graceSeconds": 1800
}`}</pre>
          </li>
          <li>
            <h3>Ping it from the end of your job</h3>
            <p>
              Add one HTTP call as the last step of your job — after the real work succeeds, not
              before. The ping is authenticated with your organization's trigger ingest token, the
              same credential <span className="mono">POST /triggers</span> uses; it is not a new
              secret to provision.
            </p>
            <pre className="codeblock">{`POST /o/:slug/heartbeats/nightly-backup/ping
Authorization: Bearer <your organization's trigger ingest token>`}</pre>
            <p>
              A successful ping returns <span className="mono">204 No Content</span>. Repeated
              pings are always safe — only the most recent one is kept, never a growing history.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">The failure response never reveals why</span>
          <p style={{ margin: 0 }}>
            A missing token, a token that belongs to a different organization, and a heartbeat name
            that doesn't exist all produce the exact same rejection. If a ping is failing, check
            your token and your heartbeat name together — the response deliberately cannot tell you
            which one is wrong.
          </p>
        </div>

        <h2 id="managing">Managing heartbeats</h2>
        <p>
          <span className="mono">GET /o/:slug/heartbeats</span> lists every registered heartbeat
          for your organization, including its last-seen time. Any member can read the list;
          registering, updating the interval/grace, or deleting a heartbeat is admin-gated. A
          heartbeat's name is fixed once created — renaming is delete and re-register.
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
                <td>Ping</td>
                <td><span className="mono">POST /o/:slug/heartbeats/:name/ping</span>, authenticated with your organization's trigger ingest token</td>
              </tr>
              <tr>
                <td>Silence sweep interval</td>
                <td>Every 5 minutes — see <a href="/triggering/heartbeats">Triggering Integrations → Heartbeats</a>.</td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>Your organization's existing trigger ingest token — no new secret to provision.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
