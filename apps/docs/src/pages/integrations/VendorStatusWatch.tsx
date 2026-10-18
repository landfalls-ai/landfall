// specs/20260825-vendor-status-watch (epic #2029, constitution Integration DoD item 1). Setup
// guide for watching a third party's own published status and matching it against your
// Architecture Map.
//
// 2026-10-06 (docs structure pass): Integration page template, feature variant. The watch tab
// is the only picture that exists; the notified inbox is described in text until it has one.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function VendorStatusWatchDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Vendor status</div>
        <h1>Vendor Status Watch</h1>
        <p className="lead">
          Watch the published status feeds of Cloudflare, Datadog, GitHub and Stripe. When a
          disruption touches something your Architecture Map says you depend on, Landfall tells
          you, names the affected dependency rather than only the vendor, and links to the
          vendor's own advisory.
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: Beacon and every joined agent can read the current
            status of each provider you watch. It takes no credential, because the feeds are
            public.
          </li>
          <li>
            <strong>As a trigger</strong>: per provider, a match can open an incident on its own
            once you choose <span className="mono">Open incident automatically</span>. It takes no
            credential either.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Status page</div>
            <div className="fn">the vendor publishes a disruption</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">5-minute poll</div>
            <div className="fn">matched against your Architecture Map</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Landfall</div>
            <div className="fn">notifies you, or opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Vendor Status Watch is a background poll. Landfall reads each vendor's
          public status page every 5 minutes. There is nothing to configure on the vendor's side:
          no webhook and no API key, because the feeds are public. What you configure is which
          providers to watch and how to respond.
        </p>
        <p>
          A published disruption is raised to you only where it touches an external dependency on
          your <a href="/integrations/architecture-map">Architecture Map</a>. An organization with
          no external dependency on its map gets no alerts from this feature, however many
          advisories are published. An advisory is matched only when it names at least one affected
          component and its impact is above <span className="mono">none</span>. Landfall then looks
          for the provider's own aliases (such as <span className="mono">cloudflare</span> or{' '}
          <span className="mono">cdn</span>) and the advisory's component names in each
          dependency's key, title and summary.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            An Architecture Map with at least one external dependency on it (a Cloudflare CDN, your
            Datadog agent, and so on).
          </li>
          <li>An admin on your Landfall organization, to choose providers and responses.</li>
          <li>
            Vendor Status Watch enabled for your organization. Every member can open the card
            either way. Where the feature is not enabled it shows a short notice, and the
            switches stay locked. They are locked for a member who is not an admin as well.
          </li>
        </ul>

        <h2 id="connect">1. Configure a watch</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Vendor Status Watch</h3>
            <p>
              In the left menu, open <strong>Integrations</strong>, then choose the{' '}
              <strong>Vendor Status Watch</strong> card. Switch a provider on to watch it. Once it
              is on, its response is <span className="mono">Notify only</span> (the default) or{' '}
              <span className="mono">Open incident</span> at a severity threshold:{' '}
              <span className="mono">critical</span>, <span className="mono">major and above</span>{' '}
              or <span className="mono">minor and above</span>. The choice saves as you make it.
              Nothing opens automatically until you choose an Open incident response; the safe
              behavior is the default.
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
                  alt="The Vendor Status Watch panel in the Integrations catalog: rows for Cloudflare, Datadog, GitHub and Stripe, each with a Last read or Blind since line and a Watch switch. Datadog is switched on and its response is set to Open incident: critical; Stripe reads Blind since 9/13/2026."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Datadog is switched on with <strong>Open incident: critical</strong>. The other three
                rows are off, and a provider you switch on starts at Notify only. Each row's
                health line reads <strong>Last read</strong> with the time of the last good read,
                or <strong>Blind since</strong> in red, as Cloudflare and Stripe do here, when
                Landfall cannot read that feed.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Notify only: one action to declare</h3>
            <p>
              A match under <span className="mono">Notify only</span> appears in a{' '}
              <strong>Needs attention</strong> list at the top of the Vendor Status Watch card's
              detail, above the vendor rows. The list is hidden while there is nothing to act on,
              and its count shows as a badge on the card in the catalog. Each match names your
              affected dependency and the provider, the advisory's title and impact, a link to the
              provider's own advisory, whether the dependency is confirmed or inferred, and why it
              matched. It has a single <strong>Declare incident</strong> button, and nothing opens
              until a person clicks it.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">A watch that has gone blind never looks healthy</span>
          <p style={{ margin: 0 }}>
            If Landfall fails to read a provider's status feed three polls in a row (about 15
            minutes), the row shows it. A blind watch is reported, never hidden behind a stale
            "healthy" indicator.
          </p>
        </div>

        <h2 id="result">What it looks like</h2>
        <p>
          A match opened automatically, or declared from the inbox, becomes an incident titled{' '}
          <span className="mono">
            External dependency disruption: &lt;your dependency&gt; (&lt;provider&gt;: &lt;advisory
            title&gt;)
          </span>
          , so the room starts from your own name for what broke and the vendor's headline beside
          it.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Once your organization has saved at least one watch, the{' '}
          <span className="mono">vendor-status</span> source is in the signal catalog. Its reads
          come from Landfall's own cached copy of the feeds, never from the vendor at query time.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th>What comes back</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">listWatchedProviders</span>
                </td>
                <td>The providers your organization watches, with each response level and whether it is enabled</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">getProviderStatus</span>
                </td>
                <td>One watched provider's open advisories, verbatim from its own status feed</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">listOpenAdvisories</span>
                </td>
                <td>Open advisories across every provider you watch</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          These operations reach Beacon and every joined agent through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>, with no vendor-specific agent tooling, so an
          agent can ask whether a watched provider such as Cloudflare is reporting an incident
          during any investigation. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Vendor Status Watch</h2>
        <p>
          Choosing <span className="mono">Open incident automatically</span> in step 1 is the whole
          configuration. See{' '}
          <a href="/triggering/vendor-status-watch">Triggering integrations → Vendor Status Watch</a>{' '}
          for how that trigger reaches the incident pipeline, and what repeats and recoveries do.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Can't save a watch?</span>
          <ul style={{ margin: 0 }}>
            <li>Only an organization admin can save or stop a watch.</li>
            <li>
              The row shows a notice instead of its controls: Vendor Status Watch is not enabled
              for your organization.
            </li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Watching, but nothing is ever raised?</span>
          <ul style={{ margin: 0 }}>
            <li>
              Your Architecture Map has no active <strong>External dependency</strong> that names
              the vendor or the product (a service or component does not count).
            </li>
            <li>
              The advisory names no affected component, or its impact is{' '}
              <span className="mono">none</span> (informational or maintenance). Those never match.
            </li>
            <li>
              The provider's row reads <strong>Blind since</strong>, so Landfall has no fresh copy
              of its feed.
            </li>
          </ul>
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
                <td>Where</td>
                <td>Integrations in the left menu, then the Vendor Status Watch card</td>
              </tr>
              <tr>
                <td>Providers</td>
                <td>
                  Cloudflare, Datadog, GitHub and Stripe, all on the shared Statuspage.io schema.
                  AWS is not on this schema and is not supported yet.
                </td>
              </tr>
              <tr>
                <td>Poll interval</td>
                <td>Every 5 minutes</td>
              </tr>
              <tr>
                <td>Response levels</td>
                <td>
                  <span className="mono">Notify only</span> (default) or{' '}
                  <span className="mono">Open incident automatically</span> at or above a
                  threshold of critical, major or minor. Below the threshold, a match is a
                  notification
                </td>
              </tr>
              <tr>
                <td>Matching</td>
                <td>
                  Deterministic alias and keyword matching against your map's external
                  dependencies: explainable, never a similarity score
                </td>
              </tr>
              <tr>
                <td>Blind watch</td>
                <td>Three failed polls in a row (about 15 minutes)</td>
              </tr>
              <tr>
                <td>Credential</td>
                <td>None. Every supported provider's status feed is public</td>
              </tr>
              <tr>
                <td>Access</td>
                <td>Read-only. Landfall only reads the public feeds and writes nothing to any vendor</td>
              </tr>
              <tr>
                <td>Who can configure</td>
                <td>Organization admins. Any member can see the panel and declare from a notification</td>
              </tr>
              <tr>
                <td>How to stop</td>
                <td>
                  Switch the provider off in its row
                </td>
              </tr>
              <tr>
                <td>Trigger</td>
                <td>
                  Internal poller, no inbound route; see{' '}
                  <a href="/triggering/vendor-status-watch">the triggering page</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
