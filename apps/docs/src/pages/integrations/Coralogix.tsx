import React from 'react';

export function CoralogixDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting Coralogix to Landfall</h1>
      <p className="lead">
        Coralogix plugs into Landfall in two independent directions, and you can do either one
        first:
      </p>
      <ul>
        <li>
          <strong>As a source</strong>: Beacon, Landfall's diagnosis agent, queries your Coralogix
          logs while it works an incident. One API key.
        </li>
        <li>
          <strong>As a trigger</strong>: a Coralogix alert opens a Landfall incident the moment it
          fires. One webhook.
        </li>
      </ul>
      <p>
        They are worth doing together. An alert that opens an incident but no source connection
        gives the agent an alert it cannot investigate; a source connection with no trigger means
        somebody still has to notice the alert and open the room by hand.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Coralogix</div>
          <div className="fn">alert fires</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">incident opens</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Coralogix</div>
          <div className="fn">agent queries back</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>A Coralogix account, and to know which region domain your team logs in with (shown at sign-in: <span className="mono">eu1</span>/<span className="mono">eu2</span>/<span className="mono">us1</span>/<span className="mono">us2</span>/<span className="mono">ap1</span>/<span className="mono">ap2</span>/<span className="mono">ap3</span>).</li>
        <li>An admin on your Landfall organization, to save the connection under <span className="mono">Settings → Integrations</span>.</li>
      </ul>

      <h2>1. Coralogix as a source</h2>
      <p className="lead">
        Landfall only ever <em>reads</em> from Coralogix: it verifies the key is alive and then
        queries your logs when an incident is being investigated. Give it a key scoped to match: a{' '}
        <strong>Team</strong> key with the <strong>Actions</strong> and <strong>DataQuerying</strong>{' '}
        role presets, not a broader admin key. <span className="mono">Actions</span> alone is
        enough for the connection test below to pass, but the investigator agent needs{' '}
        <span className="mono">DataQuerying</span> too. Without it, log queries fail with a
        permissions error even though the integration shows as connected.
      </p>
      <ol className="steps">
        <li>
          <h3>Coralogix → Settings → API Keys</h3>
          <p>Open the API Keys page and click <span className="mono">Add key</span>.</p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys</div>
              </div>
              <img
                src="/images/coralogix/api-keys-list.jpg"
                alt="Coralogix's API Keys settings page, listing existing keys with their type, role preset, and masked key value."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Key type: Team · Role presets: Actions + DataQuerying</h3>
          <p>
            Name it something you'll recognize later (e.g. <span className="mono">landfall-integration</span>), set{' '}
            <span className="mono">Key type</span> to <strong>Team Key</strong>, and pick{' '}
            <strong>both</strong> <strong>Actions</strong> <em>and</em> <strong>DataQuerying</strong> from
            Role Presets, the narrowest combination that covers Landfall's connection check and its
            actual log queries. Neither preset alone is sufficient.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys · Add key</div>
              </div>
              <img
                src="/images/coralogix/create-key-configured.jpg"
                alt="Coralogix's Add key dialog with Team Key selected and a key name entered. Role Presets is a multi-select: pick Actions and DataQuerying here, not just one."
              />
            </div>
            <figcaption>Role Presets accepts more than one: select Actions, then add DataQuerying the same way.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the value</h3>
          <p>
            Coralogix shows the raw key exactly once. Copy it now: you'll paste it straight into
            Landfall in the next step, and it won't be shown again.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">coralogix.com/settings/api-keys</div>
              </div>
              <img
                src="/images/coralogix/create-key-reveal.jpg"
                alt="Coralogix showing a newly created API key's raw value, shown once, with a copy-to-clipboard button."
              />
            </div>
          </figure>
        </li>
      </ol>

      <h2>2. Add it to Landfall</h2>
      <p className="lead">
        In Landfall, open <span className="mono">Settings → Integrations → Coralogix</span> for
        your organization. It asks for exactly two things: the key you just created, and your
        region domain.
      </p>
      <ol className="steps">
        <li>
          <h3>Paste the key, select your region domain, and Test connection</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations → Coralogix</div>
              </div>
              <img
                src="/images/coralogix/test-connection-ok.jpg"
                alt="Landfall's Coralogix integration panel showing a green connected status and the message Coralogix API key valid."
              />
            </div>
            <figcaption>A successful test reads "Coralogix API key valid (&lt;your-domain&gt;)".</figcaption>
          </figure>
        </li>
        <li>
          <h3>Save integration</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">Settings → Integrations</div>
              </div>
              <img
                src="/images/coralogix/saved-configured.jpg"
                alt="Landfall's Integrations list showing the Coralogix tile with a green Configured status."
              />
            </div>
            <figcaption>Coralogix now shows Configured alongside your organization's other connectors.</figcaption>
          </figure>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>Double check the region domain matches exactly what you log into Coralogix with; a mismatched region is the most common cause.</li>
          <li>Confirm the key is enabled and hasn't been rotated or deleted since you copied it.</li>
          <li>The key needs the <span className="mono">Actions</span> role preset (or equivalent read access); a Send Your Data-only key will be rejected.</li>
        </ul>
      </div>

      <div className="callout warn">
        <span className="callout-label">Integration connects, but the agent can't find any logs?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            The connection test above only checks <span className="mono">Actions</span>. It doesn't
            exercise a log query. If the key is missing <span className="mono">DataQuerying</span>,
            Coralogix rejects every query with a permissions error even though the integration shows
            <strong> Configured</strong>.
          </li>
          <li>
            Edit the key in Coralogix (Settings → API Keys) and add the{' '}
            <span className="mono">DataQuerying</span> role preset. No need to create a new key or
            reconnect in Landfall, the existing key value keeps working.
          </li>
        </ul>
      </div>

      <h2 id="trigger">3. Coralogix as a trigger</h2>
      <p className="lead">
        A Coralogix outbound webhook posts to Landfall's ingest endpoint, authenticated by a
        per-organization bearer token. The token is what selects your organization, so the URL
        carries no organization name and cannot be used to guess one.
      </p>
      <ol className="steps">
        <li>
          <h3>Mint a trigger ingest token in Landfall</h3>
          <p>
            An owner or admin issues it from your organization's settings. The raw value is shown{' '}
            <strong>once</strong>: re-issuing replaces the old one immediately, which is also how
            you revoke it. This is the same token type Datadog and CloudWatch use; you do not need
            a separate one per platform.
          </p>
        </li>
        <li>
          <h3>Coralogix → Integrations → Outbound Webhooks → Generic Webhook</h3>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>Name</th>
                  <td className="mono">landfall</td>
                </tr>
                <tr>
                  <th>URL</th>
                  <td className="mono">https://api.landfalls.ai/triggers</td>
                </tr>
                <tr>
                  <th>Method</th>
                  <td className="mono">POST</td>
                </tr>
                <tr>
                  <th>Headers</th>
                  <td className="mono">
                    {'{ "Authorization": "Bearer <your ingest token>", "Content-Type": "application/json" }'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>Paste this into the webhook body, then attach the webhook to the alerts you want to open incidents:</p>
          <pre className="mono">{`{
  "alertName": "$ALERT_NAME",
  "severity": "$EVENT_SEVERITY",
  "applicationName": "$APPLICATION_NAME",
  "subsystemName": "$SUBSYSTEM_NAME",
  "query": "$QUERY_TEXT"
}`}</pre>
          <div className="callout tip">
            <span className="callout-label">Metric alerts</span>
            <p style={{ margin: 0 }}>
              <span className="mono">$QUERY_TEXT</span> is empty for some metric alerts. Add{' '}
              <span className="mono">"metricName": "$METRIC_KEY"</span> to the body. Landfall falls
              back to it when there is no query, and it also feeds severity heuristics.
            </p>
          </div>
        </li>
      </ol>

      <h3 id="mapping">What Coralogix's fields become</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Template field</th>
              <th>Becomes</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">alertName</td>
              <td>The incident title. Defaults to "Coralogix alert" if absent.</td>
            </tr>
            <tr>
              <td className="mono">severity</td>
              <td>
                <span className="mono">Critical</span> maps to sev1,{' '}
                <span className="mono">Error</span> to sev2, everything else (
                <span className="mono">Warning</span>, <span className="mono">Info</span>) to sev3.
                Case doesn't matter.
              </td>
            </tr>
            <tr>
              <td className="mono">applicationName</td>
              <td>The service the incident is about.</td>
            </tr>
            <tr>
              <td className="mono">subsystemName</td>
              <td>
                Carried as context; used as the service if{' '}
                <span className="mono">applicationName</span> is empty.
              </td>
            </tr>
            <tr>
              <td className="mono">query</td>
              <td>The signal, shown in the incident's summary line.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Recognition needs at least one of <span className="mono">alertName</span>,{' '}
        <span className="mono">applicationName</span>, or{' '}
        <span className="mono">subsystemName</span> to be present and non-empty. A body carrying
        only generic fields like <span className="mono">severity</span> or{' '}
        <span className="mono">query</span> is deliberately <em>not</em> accepted as Coralogix:
        those names are too common to prove where the alert came from, and guessing would mean
        filing someone else's payload as a Coralogix incident.
      </p>

      <div className="callout warn">
        <span className="callout-label">Seeing "denied" lines in the agent's activity?</span>
        <p style={{ margin: 0 }}>
          That is the two halves being out of step: the trigger is connected but the source is
          not. The agent receives a Coralogix-shaped alert, tries to query the Coralogix resource
          it names, and is refused because your organization has no Coralogix connection saved.
          Finish section 1 above and the same incident becomes investigable.
        </p>
      </div>

      <h2>Reference</h2>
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
              <td>A Coralogix API key, sent as <span className="mono">Authorization: Bearer</span></td>
            </tr>
            <tr>
              <td>Required role presets</td>
              <td><span className="mono">Actions</span> (connection check) + <span className="mono">DataQuerying</span> (log queries)</td>
            </tr>
            <tr>
              <td>Region domain</td>
              <td className="mono">coralogix.com · eu2.coralogix.com · coralogix.us · cx498.coralogix.com · coralogix.in · coralogixsg.com · ap3.coralogix.com</td>
            </tr>
            <tr>
              <td>Trigger endpoint</td>
              <td className="mono">POST https://api.landfalls.ai/triggers</td>
            </tr>
            <tr>
              <td>Trigger auth</td>
              <td>
                <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>, the same
                endpoint and token type Datadog and CloudWatch alarms also use
              </td>
            </tr>
            <tr>
              <td>Each trigger delivery</td>
              <td>Opens one new incident: no dedup, no auto-close on recovery</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
