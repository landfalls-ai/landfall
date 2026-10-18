import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function DatadogDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Context sources</div>
        <h1>Connecting Datadog to Landfall</h1>
        <p className="lead">
          Connect Datadog so Beacon, the room's AI agent, can query your metrics and logs while it
          works an incident. A Datadog monitor can also open the incident, and you set that up
          separately.
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: Beacon reads your Datadog metrics and logs. It takes a
            Datadog API key, an application key and your Datadog site.
          </li>
          <li>
            <strong>As a trigger</strong>: a monitor opens a Landfall incident through a Datadog
            webhook. It takes your organization's trigger ingest token. See{' '}
            <a href="/triggering/datadog">Opening a war room from a Datadog monitor</a>.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Datadog</div>
            <div className="fn">API key and application key</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Datadog</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Beacon</div>
            <div className="fn">queries metrics and logs</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            Your Datadog <strong>site</strong>. It is fixed when the account is created, and you
            can see it in Datadog's address bar and under Organization Settings.
          </li>
          <li>
            Access in Datadog to create an API key and an application key, ideally under a service
            account.
          </li>
          <li>
            Nothing to open on your network. Landfall calls{' '}
            <span className="mono">https://api.&lt;your site&gt;</span> from its own servers.
          </li>
          <li>An admin of your Landfall organization. The Integrations page is admin-only.</li>
        </ul>

        <h2 id="create-keys">1. Create an API key and an application key in Datadog</h2>
        <p>
          Landfall reads Datadog with two keys. The API key identifies your Datadog organization,
          and the application key authorizes reads. Landfall's connection test uses only the API
          key, so it passes without the application key, yet every read needs both.
        </p>
        <ol className="steps">
          <li>
            <h3>Organization Settings → API Keys</h3>
            <p>
              Click <span className="mono">New Key</span> and name it, for example{' '}
              <span className="mono">landfall</span>. Copy the value now. The list shows only the
              last four characters afterwards.
            </p>
          </li>
          <li>
            <h3>Organization Settings → Application Keys</h3>
            <p>
              Click <span className="mono">New Key</span> here too and copy the value. An
              application key belongs to the user who creates it and can do only what that user
              can do. If that account is deactivated, the key stops working and Landfall's reads
              fail. For a connection that should outlive one person, create the key under a service
              account (Organization Settings → Service Accounts).
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Context sources → Datadog</h3>
            <p>
              In Landfall's left menu, open Integrations. Under Context sources, click the Datadog
              tile. Paste the <strong>API key</strong> and the <strong>Application key</strong>,
              and pick your <strong>Site</strong>. Leave <strong>API base override</strong> blank.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · Datadog</div>
                </div>
                <img
                  src="/images/datadog/connect-panel.jpg"
                  alt="Landfall's Datadog panel, Not connected, with the API key and Application key filled in and shown as dots, Site set to datadoghq.com, API base override empty, a note under each secret that it is stored in the vault and never shown again, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The panel before a test. The keys in this picture are masked, and Landfall never
                displays a saved secret back.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls Datadog's validate API on your site with the API key. A good key
              prints <span className="mono">Datadog API key valid (datadoghq.com)</span>, with your
              own site in the brackets.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Click Save integration. Save runs the same check first and stores nothing if the API
              key fails it. The panel and the Datadog tile now read Configured.
            </p>
          </li>
        </ol>

        <h2 id="result">What it looks like</h2>
        <p>
          In the war room, each read Beacon makes shows as a line naming the source and the
          operation, such as <span className="mono">Investigating &lt;resource&gt; via datadog/queryMetrics</span>.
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
                <td className="mono">listMetrics</td>
                <td>
                  The metric names active since a given time (one hour ago by default), optionally
                  filtered by host or by a tag such as <span className="mono">env:prod</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">queryMetrics</td>
                <td>
                  Timeseries points for a metric query such as{' '}
                  <span className="mono">avg:aws.cloudfront.5xx_error_rate{'{*}'}</span>, between
                  a start and an end time.
                </td>
              </tr>
              <tr>
                <td className="mono">listLogIndexes</td>
                <td>The log indexes that exist in your Datadog organization.</td>
              </tr>
              <tr>
                <td className="mono">listLogs</td>
                <td>Log events matching a search query between a start and an end time, up to an optional limit.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Each comes back as Datadog's own API response, unchanged. The operations reach Beacon and
          every agent that joins the room through <span className="mono">get_signal_catalog</span>{' '}
          and <span className="mono">query_signals</span>. See{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>

        <h2 id="trigger">Opening incidents from Datadog</h2>
        <p>
          A Datadog webhook can open a Landfall incident when a monitor alerts, and later
          notifications for the same alert land in that room. It authenticates with your
          organization's trigger ingest token, a separate credential from these keys, and works
          with or without the source connection. The steps are on{' '}
          <a href="/triggering/datadog">Opening a war room from a Datadog monitor</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>
              Check the site first. A key from a <span className="mono">datadoghq.eu</span> account
              tested against <span className="mono">datadoghq.com</span> is rejected, which reads
              like a bad key. This is the most common cause.
            </li>
            <li>
              The test reads only the API key field. Make sure the API key is there, and not in the
              Application key field.
            </li>
            <li>
              <span className="mono">Datadog: API key invalid</span> or{' '}
              <span className="mono">Datadog validate HTTP &lt;status&gt;</span>: confirm the key
              was not revoked or rotated since you copied it.
            </li>
          </ul>
        </div>

        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <p style={{ margin: 0 }}>
            Datadog has two kinds of key and they are not interchangeable. The API key alone passes
            the connection test, and then every metric and log read fails, so the integration shows
            Configured while Beacon gets nothing back. Enter both keys again, each in its own
            field, and save. The panel never shows a saved key, and Save needs the API key every
            time. If the application key was made by a person whose account was later
            deactivated, create a new one under a service account.
          </p>
        </div>

        <div className="callout warn">
          <span className="callout-label">Seeing denied lines in Beacon's activity?</span>
          <p style={{ margin: 0 }}>
            A denied line names a read outside the incident's scope. That scope is your
            organization's connected sources, narrowed to the ones the room was scoped to. If the
            line names <span className="mono">datadog</span>, check that this integration is saved
            and that the room is not scoped to other sources only. An incident a Datadog monitor
            opened is still investigable once the connection is saved.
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
                  Required. Sent as <span className="mono">DD-API-KEY</span>.
                </td>
              </tr>
              <tr>
                <td>Application key</td>
                <td>
                  Optional to save, needed for every read. Sent as{' '}
                  <span className="mono">DD-APPLICATION-KEY</span>.
                </td>
              </tr>
              <tr>
                <td>Site</td>
                <td>
                  <span className="mono">
                    datadoghq.com · datadoghq.eu · us3.datadoghq.com · us5.datadoghq.com ·
                    ap1.datadoghq.com · ddog-gov.com
                  </span>
                  . Defaults to <span className="mono">datadoghq.com</span>.
                </td>
              </tr>
              <tr>
                <td>API base override</td>
                <td>
                  Leave blank. It exists only to point a test environment at a Datadog-compatible
                  endpoint.
                </td>
              </tr>
              <tr>
                <td>Connections</td>
                <td>One Datadog connection per organization.</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td>
                  <span className="mono">listMetrics</span>, <span className="mono">queryMetrics</span>,{' '}
                  <span className="mono">listLogIndexes</span>, <span className="mono">listLogs</span>
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Read-only. The test calls <span className="mono">GET /api/v1/validate</span>, and
                  reads use Datadog's metrics, log index and log search APIs. Landfall has no code
                  path that writes to, mutes or deletes anything in Datadog.
                </td>
              </tr>
              <tr>
                <td>Credential cache</td>
                <td>
                  A resolved credential is cached in memory for up to 60 seconds so the secret
                  store is not read on every request. Keys you replace or remove in Landfall stop
                  being used within that minute.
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
                  Delete either key in Datadog, and the next read is refused. The panel has no
                  remove button yet. An admin removes the connection with{' '}
                  <span className="mono">DELETE /o/&lt;your-org&gt;/integrations/datadog/connections/default</span>.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td>
                  <span className="mono">POST https://api.landfalls.ai/triggers</span> with your
                  ingest token. See{' '}
                  <a href="/triggering/datadog">Opening a war room from a Datadog monitor</a>.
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
