import React from 'react';

export function DatadogDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · Telemetry</div>
      <h1>Connecting Datadog to Landfall</h1>
      <p className="lead">
        Landfall reads your telemetry out of Datadog while its investigation agent works an
        incident: metric timeseries and log searches, nothing else. Two keys and your site, pasted
        into one panel. How your logs and metrics reach Datadog in the first place is between you
        and Datadog, though if the answer is "CloudWatch", there's a section on that below.
      </p>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Datadog</div>
          <div className="fn">API key + app key</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">Settings → Integrations</div>
        </div>
      </div>

      <h2>What you'll need</h2>
      <ul>
        <li>
          A Datadog account, and to know which <strong>site</strong> it lives on. Your site is
          fixed when the account is created and cannot be changed afterwards; it's shown in
          Datadog's own URL bar and under Organization Settings.
        </li>
        <li>Enough access in Datadog to create an API key and an application key.</li>
        <li>An admin on your Landfall organization, to save the connection.</li>
      </ul>

      <div className="callout warn">
        <span className="callout-label">Two different kinds of key</span>
        <p style={{ margin: 0 }}>
          Datadog has both, they look similar, and they are not interchangeable. An{' '}
          <strong>API key</strong> identifies your organization. An{' '}
          <strong>application key</strong> identifies a user and is what authorizes actual{' '}
          <em>reads</em>. Landfall needs both: the API key alone passes the connection test and
          then every metric and log query fails.
        </p>
      </div>

      <h2>1. Create the two keys in Datadog</h2>
      <ol className="steps">
        <li>
          <h3>Organization Settings → API Keys</h3>
          <p>
            Click <span className="mono">New Key</span> and name it something you'll recognize
            later, e.g. <span className="mono">landfall-integration</span>. Copy the value.
          </p>
        </li>
        <li>
          <h3>Organization Settings → Application Keys</h3>
          <p>
            Create one here too and copy its value. Application keys belong to the user who
            creates them, so if that account is later deactivated, this key stops working and
            Landfall's connection goes unhealthy. For anything long-lived, create it under a
            service account rather than a person.
          </p>
        </li>
      </ol>

      <h2>2. Add them to Landfall</h2>
      <p className="lead">
        Open <span className="mono">Settings → Integrations → Datadog</span> for your
        organization and fill in the fields, then <strong>Test connection</strong> and{' '}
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
                Sent as <span className="mono">DD-APPLICATION-KEY</span>. Optional to save, but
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
                Leave blank. It exists only to point a test environment at a Datadog-compatible
                endpoint.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="callout warn">
        <span className="callout-label">Test connection failed?</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            Check the site first: a key from a <span className="mono">.eu</span> account validated
            against <span className="mono">datadoghq.com</span> is rejected as invalid, which
            reads like a bad key but isn't. This is the most common cause.
          </li>
          <li>Confirm the key hasn't been revoked or rotated since you copied it.</li>
          <li>
            Make sure you pasted the API key, not the application key, into the API key field.
          </li>
        </ul>
      </div>

      <div className="callout warn">
        <span className="callout-label">Connected, but the agent finds no metrics or logs?</span>
        <p style={{ margin: 0 }}>
          The connection test only validates the API key; it doesn't run a query. If the
          application key is missing or belongs to a deactivated user, Datadog rejects every read
          while the integration still shows <strong>Configured</strong>. Add or replace the
          application key in the same panel — the API key keeps working and nothing else needs
          reconnecting.
        </p>
      </div>

      <h2>Sending your AWS CloudWatch logs to Datadog</h2>
      <p className="lead">
        Optional, and entirely on your side of the line: if your logs currently live only in
        CloudWatch, Datadog's own Forwarder Lambda is the supported way to get them across.
        Landfall doesn't need this — it can read CloudWatch directly through the{' '}
        <a href="/integrations/aws">AWS integration</a> — but if you'd rather your team query
        everything in one place, this is the path.
      </p>
      <ol className="steps">
        <li>
          <h3>Deploy the Datadog Forwarder</h3>
          <p>
            In Datadog, go to <span className="mono">Integrations → Amazon Web Services</span> and
            follow the CloudFormation, Terraform, or manual path. It installs one Lambda in your
            account, which reads your Datadog API key at runtime.
          </p>
        </li>
        <li>
          <h3>Subscribe your log groups to it</h3>
          <p>
            Each CloudWatch log group you want in Datadog needs a subscription filter pointing at
            the Forwarder, plus permission for CloudWatch Logs to invoke it. Both are required —
            the filter alone silently delivers nothing.
          </p>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Two things worth knowing before you turn this on</span>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>
            <strong>It bills twice.</strong> Logs stay in CloudWatch at their existing retention{' '}
            <em>and</em> are ingested and indexed by Datadog. Subscribing a chatty log group is
            the usual way a Datadog bill surprises somebody.
          </li>
          <li>
            <strong>Subscribe deliberately, not by wildcard.</strong> List the log groups you
            actually want. Anything with attacker-influenced volume — a public, unauthenticated
            endpoint's access log, for instance — is best left out, since its cost isn't yours to
            control.
          </li>
        </ul>
      </div>

      <h2>What Landfall does with the connection</h2>
      <ul>
        <li>
          <strong>Reads only.</strong> The integration can query metric timeseries and search
          logs. There is no code path through which Landfall writes to, mutes, or deletes anything
          in Datadog.
        </li>
        <li>
          <strong>Per organization.</strong> Your keys belong to your Landfall organization alone
          and are resolved per request; they are never shared with another organization or used as
          a platform-wide credential.
        </li>
        <li>
          <strong>Revocable from your side.</strong> Deleting either key in Datadog immediately
          ends Landfall's access, with no coordination needed.
        </li>
      </ul>

      <p className="lead">
        Want Datadog <em>monitors</em> to open a Landfall incident when they fire? That's a
        separate, one-off webhook: see{' '}
        <a href="/integrations/alert-webhooks">Datadog &amp; Coralogix alerts</a>.
      </p>
    </div>
  );
}
