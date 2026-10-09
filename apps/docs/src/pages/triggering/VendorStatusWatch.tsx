// specs/20260825-vendor-status-watch (epic #2029, constitution Integration DoD item 3). How
// Vendor Status Watch opens an incident. The trigger is poller-originated, not
// webhook-originated, so there is no payload to paste into a third party.
//
// 2026-10-06 (docs structure pass): Triggering page template, internal-poller variant
// (1. Turn it on, 2. Test it, Repeats and recovery, Troubleshooting, Reference).
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function VendorStatusWatchTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Vendor Status Watch</div>
        <h1>Opening a war room from a vendor status advisory</h1>
        <p className="lead">
          A room opens when a vendor's own status page reports a disruption that touches an
          external dependency on your Architecture Map, and that vendor's watch is set to open
          incidents. This page is not about reading vendor status; see{' '}
          <a href="/integrations/vendor-status-watch">Vendor Status Watch</a>. A watch on Notify
          only makes the status readable without ever opening anything.
        </p>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Cloudflare, Datadog, GitHub, Stripe</div>
            <div className="fn">publish a disruption on their status page</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall's own poll</div>
            <div className="fn">every 5 minutes, matched against your map</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Vendor Status Watch is a background poll inside Landfall. The signal comes from Landfall
          reading a public status feed, not from an outside caller reaching in, so there is no
          route to call, no secret to issue and no payload to match. Every 5 minutes Landfall reads
          each provider's Statuspage.io feed. An open advisory that names at least one affected
          component, with an impact above <span className="mono">none</span>, is matched against
          the active external dependencies on your map: Landfall looks for the provider's own
          aliases (such as <span className="mono">cdn</span> for Cloudflare) and the advisory's
          component names in each dependency's key, title and summary. A match on a
          watch set to <span className="mono">Open incident automatically</span>, at or above its
          severity threshold, opens or attaches to an incident, using the same open, attach, repeat
          and recovery mechanism as every other automated source (see{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>).
          It just never crosses an HTTP boundary. The attach identity is the provider plus its own
          advisory id.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization, to change a watch.</li>
          <li>
            Vendor Status Watch enabled for your organization. Without it, saving a watch is
            refused (the API answers <span className="mono">402</span>) and no match is made for
            your organization.
          </li>
          <li>
            An Architecture Map with an active external dependency that names the vendor or one of
            its products.
          </li>
        </ul>

        <h2 id="turn-it-on">1. Turn it on</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Vendor Status Watch</h3>
            <p>
              In the left menu, open <strong>Integrations</strong>, then the{' '}
              <strong>Vendor Status Watch</strong> tab. On the provider's row, set the response to{' '}
              <span className="mono">Open incident automatically</span>, choose a threshold (
              <span className="mono">critical and above</span>,{' '}
              <span className="mono">major and above</span> or{' '}
              <span className="mono">minor and above</span>), and click <strong>Watch</strong> (or{' '}
              <strong>Update</strong>). That is the whole configuration.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Vendor Status Watch</div>
                </div>
                <img
                  src="/images/vendor-status-watch/connect-panel.jpg"
                  alt="The Vendor Status Watch tab: rows for Cloudflare, Datadog, GitHub and Stripe, each with a health line, a response select and a Watch button. Datadog is set to Open incident automatically with a major and above threshold."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Datadog set to <strong>Open incident automatically</strong> at{' '}
                <strong>major and above</strong>, ready to save with <strong>Watch</strong>. The
                other three rows show the default, Notify only, and none of the four is saved
                yet.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Or leave it on Notify only</h3>
            <p>
              <span className="mono">Notify only</span> is the default and never opens anything by
              itself. A match lands in the notifications above the provider rows, and a person's{' '}
              <strong>Declare incident</strong> click calls the same mechanism on demand. A match
              below an automatic watch's threshold is treated the same way.
            </p>
          </li>
        </ol>

        <h2 id="test-it">2. Test it</h2>
        <p>
          There is no way to send Landfall a test advisory: the feeds belong to the vendors. To
          check the setup before a real disruption, confirm the provider's row reads{' '}
          <strong>Last read</strong> with a recent time and that your map has an external
          dependency for it.
        </p>
        <p>
          The next poll that finds a real open advisory matching that dependency, at or above the
          watch's threshold, opens an incident titled{' '}
          <span className="mono">
            External dependency disruption: &lt;your dependency&gt; (&lt;provider&gt;: &lt;advisory
            title&gt;)
          </span>
          . It appears in your Incidents list with its source recorded as{' '}
          <span className="mono">vendor-status</span>, and the advisory's link is kept on the
          incident.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: the provider and its advisory id. While the incident
            is open, every poll of the same advisory attaches to that incident.
          </li>
          <li>
            <strong>Repeats</strong>: an unchanged re-poll is a true no-op. When the vendor
            updates the advisory, the update is recorded on the incident as a repeat.
          </li>
          <li>
            <strong>Recovery</strong>: the provider's own resolved update is recorded on the
            incident without closing it. Recovery of your own systems stays a human decision, the
            same rule every paging integration follows.
          </li>
          <li>
            <strong>After you close the room</strong>: if the vendor still reports the advisory as
            open, the next poll opens a new incident.
          </li>
          <li>
            <strong>Maintenance windows</strong>: an active maintenance window that covers the
            match keeps the poll from opening an incident. A person's{' '}
            <strong>Declare incident</strong> click is never suppressed.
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
                <td>A match in the notifications, but no incident</td>
                <td>
                  The watch is still on Notify only, or the advisory's impact is below the
                  threshold. Change the response and save, or click Declare incident.
                </td>
              </tr>
              <tr>
                <td>No match at all during a vendor outage</td>
                <td>
                  No active external dependency on your map has the provider's aliases or the
                  advisory's component names in its key, title or summary. Or the advisory names
                  no affected component, or its impact is <span className="mono">none</span>.
                </td>
              </tr>
              <tr>
                <td>The row reads Blind since</td>
                <td>
                  Landfall failed to read that provider's feed three polls in a row (about 15
                  minutes). New advisories from it are not seen until a read succeeds.
                </td>
              </tr>
              <tr>
                <td>
                  Saving fails with <span className="mono">402</span>, or the row shows a notice
                  instead of its controls
                </td>
                <td>Vendor Status Watch is not enabled for your organization.</td>
              </tr>
              <tr>
                <td>A match during a maintenance window opened nothing</td>
                <td>The window suppressed it, as it does for every automated source.</td>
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
                <td>Internal (Landfall's own poller): not a webhook, no inbound route</td>
              </tr>
              <tr>
                <td>Endpoint</td>
                <td>None</td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>None. Landfall reads public feeds</td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td>Nothing to issue</td>
              </tr>
              <tr>
                <td>Configuration</td>
                <td>
                  Response <span className="mono">Open incident automatically</span> and a
                  threshold, per provider, on the Vendor Status Watch tab
                </td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>
                  An open advisory on the provider's Statuspage.io feed that names an affected
                  component, has an impact above <span className="mono">none</span>, and matches an
                  active external dependency on your map by the provider's aliases or its component
                  names
                </td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>The provider and its advisory id</td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  The advisory id plus the provider's last-updated timestamp; an unchanged re-poll
                  is a true no-op
                </td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>Not applicable: nothing is sent to Landfall</td>
              </tr>
              <tr>
                <td>Recovery</td>
                <td>Recorded on the incident; never auto-resolves it</td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>
                  The incident's source is recorded as <span className="mono">vendor-status</span>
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
