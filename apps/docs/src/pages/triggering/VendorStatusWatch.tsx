// specs/20260825-vendor-status-watch (epic #2029, constitution Integration DoD item 3). How
// Vendor Status Watch opens an incident — a FIRST for this docs area: the trigger is
// poller-originated, not webhook-originated, so there is no payload to paste into a third
// party. Documented explicitly rather than silently deviating from every other page here.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function VendorStatusWatchTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Vendor Status Watch</div>
        <h1>Opening a war room from a vendor's own status</h1>
        <p className="lead">
          Unlike every other page in this section, there is no webhook payload to configure on a
          third party's side. Vendor Status Watch is a background poll <em>inside</em> Landfall —
          the "signal" originates from Landfall reading a public status feed, not from an external
          caller reaching in.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Cloudflare/Datadog/GitHub/Stripe</div>
            <div className="fn">publish a disruption on their own status page</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall's own poll</div>
            <div className="fn">every 5 minutes, matched against your Architecture Map</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Set a provider's response level to <span className="mono">Open incident automatically</span>{' '}
          on the <a href="/integrations/vendor-status-watch">Vendor Status Watch</a> settings page —
          that is the whole configuration. There is no route to POST to, no secret to issue, no
          payload shape to match. Once configured, the very next poll cycle that finds a genuine
          match opens (or attaches to) an incident automatically, exactly like every other
          automated source's trigger — reusing the same underlying open/attach/repeat/recovery
          mechanism (see{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>) —
          it just never crosses an HTTP boundary to get there.
        </p>
        <p>
          A response level of <span className="mono">Notify only</span> (the default) never opens
          automatically; a human's explicit <strong>Declare incident</strong> click on the
          resulting notification is what calls the same mechanism, on demand, instead.
        </p>

        <h2 id="dedup">Deduplication and recovery</h2>
        <p>
          A provider's own advisory id is the attach identity: repeated polls of the same
          still-open disruption attach to the one incident rather than opening another, and a
          provider's own "resolved" update is recorded on the incident (never silently swallowed)
          without closing it — recovery of your own systems stays a human decision, the same rule
          every paging-tool integration in this product already follows.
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
                <td>Internal (Landfall's own poller) — not a webhook, no inbound route</td>
              </tr>
              <tr>
                <td>Configuration</td>
                <td>Response level <span className="mono">auto-incident</span> on the watch settings page, per provider</td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>The provider's own advisory id</td>
              </tr>
              <tr>
                <td>Replay identity</td>
                <td>The advisory id plus the provider's own last-updated timestamp — an unchanged re-poll is a true no-op</td>
              </tr>
              <tr>
                <td>Recovery</td>
                <td>Recorded on the incident; never auto-resolves it</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
