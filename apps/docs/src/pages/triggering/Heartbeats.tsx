// specs/067-heartbeat-sweep (epic #199, story #226, constitution Integration DoD item 3). How a
// silent heartbeat opens a war room — like Vendor Status Watch, an internal, poller-originated
// trigger, not a webhook: there is no payload to configure on a third party's side, because the
// "third party" is your own scheduled job that simply stopped pinging.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function HeartbeatsTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Heartbeats</div>
        <h1>Opening a war room from a silent heartbeat</h1>
        <p className="lead">
          Like Vendor Status Watch, there is no webhook payload to configure here. A heartbeat's
          silence is detected by a background sweep <em>inside</em> Landfall, reading state your
          own registered heartbeat already carries — see{' '}
          <a href="/reference/heartbeats">Heartbeats</a> for how to register one and ping it.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your scheduled job</div>
            <div className="fn">stops pinging its heartbeat</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall's own sweep</div>
            <div className="fn">every 5 minutes, checks every registered heartbeat's last-seen time</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens (or attaches to) an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          A heartbeat is considered silent once its last-seen time (or, if never pinged, its
          registration time) is older than its configured expected interval plus grace period. The
          very next sweep pass that finds it silent opens an incident naming which heartbeat went
          quiet and for how long — reusing the same underlying open/attach/repeat/recovery
          mechanism every other automated source in this product uses (see{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>) —
          there is no separate, heartbeat-specific incident type.
        </p>
        <p>
          There is nothing to opt into beyond registering the heartbeat itself
          (<a href="/reference/heartbeats">Heartbeats</a>) — a silent, registered heartbeat always
          opens an incident; there is no notify-only mode for this source.
        </p>

        <h2 id="dedup">One continuous episode, one incident</h2>
        <p>
          A heartbeat's own silence-start time is the attach identity: repeated sweep passes over
          the same still-silent heartbeat attach to the one incident (in fact, an unchanged silence
          window is a true no-op — nothing new is appended at all) rather than opening another. A
          resumed ping is recorded on the incident as a recovery the moment it arrives, without
          waiting for the next sweep and without closing the incident — deciding the underlying
          problem is actually fixed stays a human's call, exactly like every other automated
          source. Closing the incident while the heartbeat is still silent is treated as ending
          that episode: the very next sweep pass opens a genuinely new incident, by design — a
          dead-man's-switch that could be silenced without being fixed would defeat its own point.
        </p>

        <h2 id="coverage">Knowing the sweep itself is healthy</h2>
        <p>
          <span className="mono">GET /o/:slug/heartbeat-sweep/coverage</span> reports when the
          sweep last ran and whether that is recent enough to trust — silence in your incident list
          is never allowed to look the same as "the sweep stopped running."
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
                <td>Trigger origin</td>
                <td>Internal (Landfall's own sweep) — not a webhook, no inbound route</td>
              </tr>
              <tr>
                <td>Configuration</td>
                <td>None beyond registering the heartbeat — always opens an incident when silent</td>
              </tr>
              <tr>
                <td>Sweep interval</td>
                <td>Every 5 minutes</td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>The heartbeat's own silence-start anchor (last-seen time, or registration time if never pinged)</td>
              </tr>
              <tr>
                <td>Recovery</td>
                <td>Recorded on the incident the moment a ping arrives; never auto-resolves it</td>
              </tr>
              <tr>
                <td>Coverage</td>
                <td><span className="mono">GET /o/:slug/heartbeat-sweep/coverage</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
