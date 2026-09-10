import React from 'react';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function DatadogDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting Datadog to Landfall</h1>
      <p className="lead">
        Datadog plugs into Landfall in two independent directions, and you can do either one
        first:
      </p>
      <ul>
        <li>
          <strong>As a source</strong>: Beacon, Landfall's diagnosis agent, queries your Datadog metrics and
          logs while it works an incident. Two keys and your site.
        </li>
        <li>
          <strong>As a trigger</strong>: a Datadog monitor opens a Landfall incident the moment
          it alerts. One webhook.
        </li>
      </ul>
      <p>
        They are worth doing together. A monitor that opens an incident but no source connection
        gives the agent an alert it cannot investigate; a source connection with no trigger means
        somebody still has to notice the alert and open the room by hand.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Datadog</div>
          <div className="fn">monitor alerts</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">incident opens</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Datadog</div>
          <div className="fn">agent queries back</div>
        </div>
      </div>

      <h2 id="what-youll-need">What you'll need</h2>
      <ul>
        <li>
          Your Datadog <strong>site</strong>. It is fixed when the account is created and cannot
          be changed afterwards; it is shown in Datadog's URL bar and under Organization
          Settings.
        </li>
        <li>Enough access in Datadog to create keys, and to add a webhook and a monitor.</li>
        <li>An admin on your Landfall organization.</li>
      </ul>

      {/* ---------------------------------------------------------------- */}
      <h2 id="source">1. Datadog as a source</h2>
      <p className="lead">
        Landfall only ever <em>reads</em> from Datadog: metric timeseries and log searches, while
        an incident is being investigated. There is no code path through which it writes to,
        mutes, or deletes anything in your Datadog account.
      </p>

      <div className="callout warn">
        <span className="callout-label">Two different kinds of key, and you need both</span>
        <p style={{ margin: 0 }}>
          Datadog has an <strong>API key</strong> (identifies your organization) and an{' '}
          <strong>application key</strong> (identifies a user, and is what actually authorizes
          reads). They look similar and are not interchangeable. The API key alone passes
          Landfall's connection test and then every metric and log query fails: the integration
          shows <strong>Configured</strong> while the agent gets nothing back.
        </p>
      </div>

      <ol className="steps">
        <li>
          <h3>Organization Settings → API Keys</h3>
          <p>
            Click <span className="mono">New Key</span> and name it something you'll recognise
            later, e.g. <span className="mono">landfall</span>. Copy the value: the list only
            ever shows the last four characters again.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">app.datadoghq.com/organization-settings/api-keys</div>
              </div>
              <img
                src="/images/datadog/api-keys.jpg"
                alt="Datadog's API Keys page listing existing keys with their key id, masked value, creation date and last-used time."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Organization Settings → Application Keys</h3>
          <p>
            Create one here too and copy its value. Application keys belong to the user who
            created them, so if that account is deactivated the key stops working and Landfall's
            connection goes unhealthy. For anything long-lived, create it under a service account
            rather than a person.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">app.datadoghq.com/organization-settings/application-keys</div>
              </div>
              <img
                src="/images/datadog/application-keys.jpg"
                alt="Datadog's Application Keys page. Each key lists its name, key id, masked value and owning user; the owner is what makes a personal key fragile."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Paste both into Landfall</h3>
          <p>
            Open <span className="mono">Settings → Integrations → Datadog</span> for your
            organization, fill in the fields below, then <strong>Test connection</strong> and{' '}
            <strong>Save</strong>. A successful test reads "Datadog API key valid
            (&lt;your-site&gt;)".
          </p>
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
                    Sent as <span className="mono">DD-API-KEY</span>. Required.
                  </td>
                </tr>
                <tr>
                  <td>Application key</td>
                  <td>
                    Sent as <span className="mono">DD-APPLICATION-KEY</span>. Optional to save,
                    required for the agent to read anything.
                  </td>
                </tr>
                <tr>
                  <td>Site</td>
                  <td className="mono">
                    datadoghq.com · datadoghq.eu · us3.datadoghq.com · us5.datadoghq.com ·
                    ap1.datadoghq.com · ddog-gov.com
                  </td>
                </tr>
                <tr>
                  <td>API base override</td>
                  <td>
                    Leave blank. It exists only to point a test environment at a
                    Datadog-compatible endpoint.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            Check the site first. A key from a <span className="mono">.eu</span> account validated
            against <span className="mono">datadoghq.com</span> is rejected as invalid, which
            reads like a bad key but isn't. This is the most common cause.
          </li>
          <li>Confirm the key hasn't been revoked or rotated since you copied it.</li>
          <li>Make sure the API key went in the API key field, not the application key field.</li>
        </ul>
      </div>

      {/* ---------------------------------------------------------------- */}
      <h2 id="trigger">2. Datadog as a trigger</h2>
      <p className="lead">
        A Datadog webhook posts to Landfall's ingest endpoint, authenticated by a per-organization
        bearer token. The token is what selects your organization, so the URL carries no
        organization name and cannot be used to guess one.
      </p>

      <ol className="steps">
        <li>
          <h3>Mint a trigger ingest token in Landfall</h3>
          <p>
            An owner or admin issues it from your organization's settings. The raw value is shown{' '}
            <strong>once</strong>: re-issuing replaces the old one immediately, which is also how
            you revoke it.
          </p>
        </li>
        <li>
          <h3>Datadog → Integrations → Webhooks → New</h3>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>Name</th>
                  <td className="mono">landfall</td>
                </tr>
                <tr>
                  <th>URL</th>
                  <td className="mono">{API_URL}/triggers</td>
                </tr>
                <tr>
                  <th>Custom headers</th>
                  <td className="mono">
                    {'{ "Authorization": "Bearer <your ingest token>", "Content-Type": "application/json" }'}
                  </td>
                </tr>
                <tr>
                  <th>Encode as form</th>
                  <td>Leave unchecked: Landfall expects a JSON body</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>Paste this into the Payload field:</p>
          <pre className="mono">{`{
  "title": "$ALERT_TITLE",
  "alert_type": "$ALERT_TYPE",
  "alert_transition": "$ALERT_TRANSITION",
  "alert_id": "$ALERT_ID",
  "event_id": "$ID",
  "priority": "$ALERT_PRIORITY",
  "body": "$EVENT_MSG",
  "tags": ["service:$TAGS[service]", "env:$TAGS[env]"],
  "link": "$LINK"
}`}</pre>
          <div className="callout">
            <span className="callout-label">One room per alert, not per notification</span>
            <p style={{ margin: 0 }}>
              <span className="mono">alert_id</span> tells Landfall <em>which</em> alert a
              notification is about, so a monitor that re-notifies while it stays in alert lands
              in the room it already opened instead of opening another.{' '}
              <span className="mono">alert_transition</span> tells it <em>what happened</em>:
              a <span className="mono">Recovered</span> notification is recorded on the open room
              (the room stays open until a person resolves it) and never opens an incident.{' '}
              <span className="mono">event_id</span> lets a redelivered notification be recognised
              and not recorded twice. A webhook configured before these three fields existed still
              works: Landfall then identifies the alert by its title and tags for as long as the
              room is open, and reads <span className="mono">alert_type: success</span> as the
              recovery.
            </p>
          </div>
          <div className="callout warn">
            <span className="callout-label">Why the tags line looks like that</span>
            <p style={{ margin: 0 }}>
              The obvious version, <span className="mono">"tags": "$TAGS"</span>, does not work,
              and it fails <em>quietly</em>. Datadog renders <span className="mono">$TAGS</span>{' '}
              as a <strong>comma-separated string</strong>, not a JSON array, and Landfall only
              reads <span className="mono">tags</span> when it is genuinely an array. Your
              incident still opens, with no service attached to it. The per-key form{' '}
              <span className="mono">$TAGS[service]</span> pulls one tag's value; wrapping it in a
              literal array gives Landfall the shape it reads. A monitor with no{' '}
              <span className="mono">service</span> tag renders empty and is skipped, which is
              harmless.
            </p>
          </div>
        </li>
        <li>
          <h3>Point a monitor at it</h3>
          <p>
            Add <span className="mono">@webhook-landfall</span> to the monitor's notification
            message. Everything else is an ordinary monitor. When it alerts, Datadog records the
            delivery under <strong>Notifications</strong>, which is the first place to look if no
            incident appears. Repeats and the recovery land on the room the first alert opened;
            once a person has resolved that room, the next alert opens a new one.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">app.datadoghq.com/monitors/…</div>
              </div>
              <img
                src="/images/datadog/monitor-alerting.jpg"
                alt="A Datadog log monitor in the ALERT state. The right-hand panel shows Status: Alert and 'Notifications: 1 sent to 1 recipient(s)', and the message template below ends with @webhook-landfall."
              />
            </div>
            <figcaption>
              "1 sent to 1 recipient(s)" is the webhook firing. If that says 0, the monitor never
              reached Landfall and the problem is in Datadog, not here.
            </figcaption>
          </figure>
        </li>
      </ol>

      <h3 id="mapping">What Datadog's fields become</h3>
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
              <td className="mono">title</td>
              <td>The incident title. Defaults to "Datadog alert" if absent.</td>
            </tr>
            <tr>
              <td className="mono">priority</td>
              <td>
                Severity, and it wins over <span className="mono">alert_type</span>:{' '}
                <span className="mono">P1</span>→sev1, <span className="mono">P2</span>→sev2,{' '}
                <span className="mono">P3</span>→sev3, <span className="mono">P4</span>/
                <span className="mono">P5</span>→sev4.
              </td>
            </tr>
            <tr>
              <td className="mono">alert_type</td>
              <td>
                Severity when no priority is set: <span className="mono">error</span> → sev2,{' '}
                <span className="mono">warning</span> → sev3.
              </td>
            </tr>
            <tr>
              <td className="mono">body</td>
              <td>The summary on the incident's first timeline event.</td>
            </tr>
            <tr>
              <td className="mono">tags</td>
              <td>
                Entity context. A <span className="mono">service:&lt;name&gt;</span> entry
                resolves the incident to that service.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Landfall recognises a body as Datadog's when it carries an{' '}
        <span className="mono">alert_type</span> string or a <span className="mono">tags</span>{' '}
        array, so keep at least <span className="mono">alert_type</span> even if you drop
        everything else.
      </p>

      {/* ---------------------------------------------------------------- */}
      <h2 id="result">What it looks like when both are connected</h2>
      <p className="lead">
        The monitor alerts, the incident opens on its own, and Beacon starts
        working: querying back into the same telemetry the alert came from.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">app.landfalls.ai · war room</div>
          </div>
          <img
            src="/images/datadog/landfall-warroom.jpg"
            alt="A Landfall war room opened by a Datadog monitor. The canvas shows an investigation-status widget and a two-track remediation widget; the right-hand feed shows the agent querying telemetry live."
          />
        </div>
        <figcaption>
          An incident opened by the Datadog webhook, with the agent already investigating.
        </figcaption>
      </figure>

      <div className="callout warn">
        <span className="callout-label">Seeing "denied" lines in the agent's activity?</span>
        <p style={{ margin: 0 }}>
          That is the two halves being out of step: the trigger is connected but the source is
          not. The agent receives a Datadog-shaped alert, tries to query the Datadog resource it
          names, and is refused because your organization has no Datadog connection saved. Finish
          section 1 and the same incident becomes investigable.
        </p>
      </div>

      <h2 id="security">What Landfall does with the connection</h2>
      <ul>
        <li>
          <strong>Reads only.</strong> Metric timeseries and log searches. Nothing in Landfall
          writes to, mutes, or deletes anything in Datadog.
        </li>
        <li>
          <strong>Per organization.</strong> Your keys belong to your Landfall organization alone;
          never shared, never a platform-wide credential. A resolved credential is cached briefly
          in-process (up to 60 seconds) purely to avoid re-reading the secret store on every
          request — removing or rotating the connection clears that cache immediately (spec 091),
          it is not left to expire.
        </li>
        <li>
          <strong>Revocable from your side.</strong> Delete either key in Datadog, or remove the
          connection in Landfall, and the very next use refuses — not up to a minute later.
        </li>
      </ul>
    </div>
  );
}
