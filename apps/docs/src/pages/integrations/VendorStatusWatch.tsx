// specs/20260825-vendor-status-watch (epic #2029, constitution Integration DoD item 1). Setup
// guide for watching a third-party's own published status and matching it against your
// Architecture Map. Screenshots under apps/docs/public/images/vendor-status-watch/ are captured
// in the deployed walkthrough.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function VendorStatusWatchDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Telemetry</div>
        <h1>Vendor Status Watch</h1>
        <p className="lead">
          Watch Cloudflare, Datadog, GitHub, and Stripe's own published status feeds. When a
          disruption intersects something your Architecture Map says you depend on, Landfall tells
          you — naming the affected dependency, never just the vendor's name — and links straight
          to the vendor's own advisory.
        </p>

        <h2 id="what-it-is">What it is, and what it is not</h2>
        <p>
          A background watch, not a webhook: Landfall polls each vendor's own public status page
          every 5 minutes. There is nothing to configure on the vendor's side — no webhook, no API
          key, because the feeds are public. What you configure is which providers to watch and
          how aggressively to respond.
        </p>
        <p>
          A published disruption is raised to you only where it intersects your{' '}
          <a href="/integrations/architecture-map">Architecture Map</a>. An org with no map content
          receives no alerts from this feature, under any advisory volume — this is a precision
          tool, not a firehose of every vendor's every incident.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An Architecture Map with at least one external dependency mapped (Cloudflare CDN, your Datadog agent, and so on).</li>
          <li>An admin on your Landfall organization, to choose which providers to watch and configure the response.</li>
          <li>A plan that includes the Vendor Status Watch entitlement — visible and explained even if yours does not.</li>
        </ul>

        <h2 id="connect">Configuring a watch</h2>
        <ol className="steps">
          <li>
            <h3>Settings → Integrations → Vendor Status Watch</h3>
            <p>
              For each provider, choose <span className="mono">Notify only</span> (the default) or{' '}
              <span className="mono">Open incident automatically</span> above a severity threshold.
              Nothing opens automatically until you explicitly choose that response — the safe
              behavior is the default.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Settings → Integrations → Vendor Status Watch</div>
                </div>
                <img
                  src="/images/vendor-status-watch/connect-panel.jpg"
                  alt="Landfall's Vendor Status Watch panel: Cloudflare, Datadog, GitHub and Stripe each with a response-level selector (Notify only / Open incident automatically) and a severity-threshold selector, plus a health indicator per provider."
                />
              </div>
            </figure>
          </li>
          <li>
            <h3>Notify-only: one action to declare</h3>
            <p>
              A match under <span className="mono">Notify only</span> appears in your organization's
              "notified" inbox with the affected dependency, its confidence (confirmed or inferred),
              the vendor's own advisory link, and a single <strong>Declare incident</strong> button.
              Nothing opens until a person clicks it.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">A watch that has gone blind never appears healthy</span>
          <p style={{ margin: 0 }}>
            If Landfall cannot read a provider's status feed for roughly 15 minutes, the panel shows
            it — a blind watch is reported, never hidden behind a stale "healthy" indicator.
          </p>
        </div>

        <h2 id="what-beacon-sees">What Beacon sees once a watch is configured</h2>
        <p>
          Once your organization has at least one watch configured, the current status of every
          watched provider is reachable by Beacon through the same dynamic signal catalog every
          other source uses — no vendor-specific agent tooling. An agent can ask "is Cloudflare
          currently reporting an incident?" during any investigation, not only one this feature
          opened.
        </p>

        <h2 id="triggering-heading">Opening an incident automatically</h2>
        <p>
          Choosing <span className="mono">Open incident automatically</span> above (rather than
          Notify only) is the whole configuration — see{' '}
          <a href="/triggering/vendor-status-watch">Triggering Integrations → Vendor Status Watch</a>{' '}
          for how that trigger actually reaches the incident pipeline.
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
                <td>Providers (v1)</td>
                <td>Cloudflare, Datadog, GitHub, Stripe — all on the shared Statuspage.io schema. AWS is not on this schema and is not yet supported.</td>
              </tr>
              <tr>
                <td>Poll interval</td>
                <td>Every 5 minutes; worst-case alert latency ~10 minutes.</td>
              </tr>
              <tr>
                <td>Response levels</td>
                <td><span className="mono">notify</span> (default) or <span className="mono">auto-incident</span> above a stated severity threshold.</td>
              </tr>
              <tr>
                <td>Matching</td>
                <td>Deterministic alias/keyword matching against your Architecture Map's external dependencies — explainable, never a similarity score.</td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>None — every v1 provider's status feed is public.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
