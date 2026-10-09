import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function CoralogixDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Coralogix to Landfall</h1>
        <p className="lead">
          Connect Coralogix so Beacon, the room's AI agent, can query your logs while it works an
          incident. A Coralogix alert can also open the incident, and you set that up separately.
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: Beacon reads your Coralogix logs. It takes one Team API
            key with the <span className="mono">Actions</span> and{' '}
            <span className="mono">DataQuerying</span> role presets.
          </li>
          <li>
            <strong>As a trigger</strong>: an alert opens a Landfall incident through a Coralogix
            outbound webhook. It takes your organization's trigger ingest token. See{' '}
            <a href="/triggering/coralogix">Opening a war room from a Coralogix alert</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Coralogix</div>
            <div className="fn">Team API key</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Coralogix</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Beacon</div>
            <div className="fn">queries your logs</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A Coralogix account, and the region domain your team signs in with. The panel offers{' '}
            <span className="mono">coralogix.com</span>, <span className="mono">eu2.coralogix.com</span>,{' '}
            <span className="mono">coralogix.us</span>, <span className="mono">cx498.coralogix.com</span>,{' '}
            <span className="mono">coralogix.in</span>, <span className="mono">coralogixsg.com</span> and{' '}
            <span className="mono">ap3.coralogix.com</span>.
          </li>
          <li>Access to Settings → API Keys in Coralogix, to create a team key.</li>
          <li>
            Nothing to open on your network. Landfall calls{' '}
            <span className="mono">https://api.&lt;your domain&gt;</span> from its own servers.
          </li>
          <li>An admin of your Landfall organization. The Integrations page is admin-only.</li>
        </ul>

        <h2 id="create-key">1. Create a Team API key in Coralogix</h2>
        <p>
          Landfall only reads from Coralogix. Give it a Team key with two role presets:{' '}
          <span className="mono">Actions</span>, which the connection test uses, and{' '}
          <span className="mono">DataQuerying</span>, which Beacon's log queries need. A broader
          admin key is not needed.
        </p>
        <ol className="steps">
          <li>
            <h3>Settings → API Keys</h3>
            <p>
              Open Settings, then API Keys, and click <span className="mono">Add key</span>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">coralogix.com · Settings · API Keys</div>
                </div>
                <img
                  src="/images/coralogix/api-keys-list.jpg"
                  alt="Coralogix API Keys page listing two active keys, with the Add key button at the top right."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Add key sits at the top right of the keys list. Creator names, key values, one key
                name and the team name are blurred in this picture.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Key type: Team Key · Role Presets: Actions and DataQuerying</h3>
            <p>
              Name the key so you will recognize it later, for example{' '}
              <span className="mono">landfall-integration</span>. Pick{' '}
              <strong>Team Key</strong>, then check both <strong>Actions</strong> and{' '}
              <strong>DataQuerying</strong> in Role Presets and click Create. Neither preset is
              enough on its own.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">coralogix.com · Settings · API Keys · Create a new team key</div>
                </div>
                <img
                  src="/images/coralogix/create-key-configured.jpg"
                  alt="Coralogix Create a new team key dialog with Team Key selected, the key name landfall-integration, and the Role Presets list open with Actions checked."
                  loading="lazy"
                />
              </div>
              <figcaption>
                This picture shows only Actions checked. Check DataQuerying in the same list as
                well before you click Create.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Copy the value</h3>
            <p>
              Coralogix shows the value once. Copy it now; you paste it into Landfall in the next
              step.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">coralogix.com · Settings · API Keys · Create a new team key</div>
                </div>
                <img
                  src="/images/coralogix/create-key-reveal.jpg"
                  alt="Coralogix dialog after the key was created, showing the landfall-integration Value field with Download and Done buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The value field is blurred in this picture, and so are the creator names and key
                values in the table behind it. Copy your value before you click Done.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Coralogix</h3>
            <p>
              In Landfall's left menu, open Integrations. Under Context sources, click the
              Coralogix tile. Paste the key into <strong>API key</strong> and pick your{' '}
              <strong>Region domain</strong>.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Coralogix</div>
                </div>
                <img
                  src="/images/coralogix/connect-panel.jpg"
                  alt="Landfall Coralogix panel reading Not configured, with the API key masked, Region domain set to coralogix.com, the telemetry scope, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel has two fields, API key and Region domain. The key in this picture is
                masked, and Landfall never displays a saved secret back.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls Coralogix's List Actions API with the key. A good key prints{' '}
              <span className="mono">Coralogix API key valid (eu2.coralogix.com)</span>, with your
              own domain in the brackets.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Coralogix</div>
                </div>
                <img
                  src="/images/coralogix/test-connection-ok.jpg"
                  alt="Landfall Integrations page with the Coralogix panel after Test connection: the key masked, Region domain eu2.coralogix.com, a green connected badge and the line Coralogix API key valid (eu2.coralogix.com)."
                  loading="lazy"
                />
              </div>
              <figcaption>
                A passing test shows a green connected badge and the result line. The test needs
                only the Actions preset, so it passes even without DataQuerying. The key is masked,
                and the organization mark at the top left is blurred.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Click Save integration. Save runs the same check first and stores nothing if the key
              fails it. The panel and the Coralogix tile now read Configured.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations</div>
                </div>
                <img
                  src="/images/coralogix/saved-configured.jpg"
                  alt="Landfall Integrations page after saving: the Coralogix panel and its tile in the grid both read Configured, with connected beside the buttons and saved below them."
                  loading="lazy"
                />
              </div>
              <figcaption>
                After saving, the Coralogix tile in the grid reads Configured. The organization mark
                at the top left is blurred.
              </figcaption>
            </figure>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          In the war room, each read Beacon makes shows as a line naming the source and the
          operation, such as <span className="mono">Investigating &lt;resource&gt; via coralogix/query</span>.
          A read outside the incident's scope shows as a denied line instead; see{' '}
          <a href="#troubleshooting">Troubleshooting</a>.
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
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
                <td className="mono">discover</td>
                <td>
                  Recent log activity grouped by application and subsystem, with a count for each,
                  over the last 60 minutes unless asked for another window. Landfall writes this
                  DataPrime query itself.
                </td>
              </tr>
              <tr>
                <td className="mono">query</td>
                <td>
                  The result of a DataPrime or Lucene query, over a start and end time (the last 60
                  minutes by default), optionally from the archive or frequent-search tier.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Both run against Coralogix's DataPrime query API and come back as Coralogix's own JSON.
          They need the <span className="mono">DataQuerying</span> preset on the key. The
          operations reach Beacon and every agent that joins the room through{' '}
          <span className="mono">get_signal_catalog</span> and{' '}
          <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Coralogix</h2>
        <p>
          A Coralogix outbound webhook can open a Landfall incident when an alert fires. It
          authenticates with your organization's trigger ingest token, a separate credential from
          this API key, and works with or without the source connection. The steps are on{' '}
          <a href="/triggering/coralogix">Opening a war room from a Coralogix alert</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              <span className="mono">Coralogix: API key rejected (401/403)</span>: check the region
              domain first. It must match the domain you sign in to Coralogix with, and a mismatch
              is the most common cause. Then check that the key is still enabled and was not deleted
              or replaced.
            </li>
            <li>
              The test calls the Actions API, so the key needs the{' '}
              <span className="mono">Actions</span> preset. A Send Your Data key is rejected.
            </li>
            <li>
              <span className="mono">Coralogix HTTP &lt;status&gt;</span>: Coralogix answered with
              an error other than 401 or 403, and the status code says which.
            </li>
          </ul>
        </div>

        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              The key is probably missing <span className="mono">DataQuerying</span>. The connection
              test does not run a log query, so the integration still reads Configured. In a live
              test, Coralogix answered an Actions-only key's query with 404 (no matching
              datasets), and Beacon's read failed with{' '}
              <span className="mono">Coralogix HTTP 404</span>.
            </li>
            <li>
              Edit the key in Coralogix (Settings → API Keys) and add the{' '}
              <span className="mono">DataQuerying</span> preset. The key value stays the same, so
              nothing changes in Landfall.
            </li>
          </ul>
        </div>

        <div className="callout warn">
          <span className="callout-label">Seeing denied lines in Beacon's activity?</span>
          <p style={{ margin: 0 }}>
            A denied line names a read outside the incident's scope. That scope is your
            organization's connected sources, narrowed to the ones the room was scoped to. If the
            line names <span className="mono">coralogix</span>, check that this integration is
            saved and that the room is not scoped to other sources only. An incident a Coralogix
            alert opened is still investigable once the connection is saved.
          </p>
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
                <td>API key</td>
                <td>
                  Required. A Coralogix Team API key, sent as{' '}
                  <span className="mono">Authorization: Bearer</span>.
                </td>
              </tr>
              <tr>
                <td>Region domain</td>
                <td className="mono">
                  coralogix.com · eu2.coralogix.com · coralogix.us · cx498.coralogix.com ·
                  coralogix.in · coralogixsg.com · ap3.coralogix.com
                </td>
              </tr>
              <tr>
                <td>Role presets</td>
                <td>
                  <span className="mono">Actions</span> (connection test) and{' '}
                  <span className="mono">DataQuerying</span> (log queries)
                </td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">discover</span>, <span className="mono">query</span>
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only. The test calls{' '}
                  <span className="mono">GET /mgmt/openapi/latest/v2/actions</span> and reads call{' '}
                  <span className="mono">POST /api/v1/dataprime/query</span>, both on{' '}
                  <span className="mono">https://api.&lt;your domain&gt;</span>. Nothing else.
                </td>
              </tr>
              <tr>
                <td>Credential cache</td>
                <td>
                  Up to 60 seconds in memory, so the secret store is not read on every request. A
                  key you replace or remove in Landfall stops being used within that minute.
                </td>
              </tr>
              <tr>
                <td>Secret storage</td>
                <td>
                  Landfall's integration secrets backend (AWS Secrets Manager by default), for your
                  organization only. The panel never displays a saved key back.
                </td>
              </tr>
              <tr>
                <td>Revocation</td>
                <td>
                  Delete or disable the key in Coralogix (Settings → API Keys), and the next read
                  fails. The panel has no remove button yet. An admin removes the connection with{' '}
                  <span className="mono">DELETE /o/&lt;your-org&gt;/integrations/coralogix/connections/default</span>.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST https://api.landfalls.ai/triggers</span> with your
                  ingest token. See{' '}
                  <a href="/triggering/coralogix">Opening a war room from a Coralogix alert</a>.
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
