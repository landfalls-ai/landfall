// 20260906-204144-data-source-sdk (FR-014a, US4): how a developer-hosted remote source opens
// an incident. Its own page under Triggering integrations, per the one-page-per-integration
// directive; the shared mechanics live on the architecture page. Behaviour is core-api's
// triggers/providers/remote.provider.ts and TriggersService.assertRemoteConnection.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function RemoteSourceTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Remote source</div>
        <h1>Opening a war room from a remote source alert</h1>
        <p className="lead">
          A service you host that speaks the Landfall Source Protocol can open a war room by posting the
          protocol's trigger payload to Landfall. It is not about reading telemetry; see{' '}
          <a href="/integrations/remote-source">Connecting a remote source</a>. The two are independent.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Your service</div>
            <div className="fn">detects a condition</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">POST /triggers</div>
            <div className="fn">the source trigger payload</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Your service posts the payload to the <strong>same endpoint</strong> every other automated
          source uses, <span className="mono">POST /triggers</span>, authenticated by the same
          per-organization bearer ingest token as Datadog, Coralogix, CloudWatch and Sentry. Landfall
          recognizes the body by its <span className="mono">landfallSource: "remote"</span> discriminator,
          checked last in the chain of known shapes so it can never change how the other sources are
          recognized. The Alertmanager webhook format is not accepted as an alias.
        </p>
        <p>
          The payload names the <em>connection</em> it comes from. Before an incident is opened, Landfall
          looks the connection up in your organization: it must exist, be installed in the{' '}
          <a href="/architecture/data-sources#marketplace">marketplace</a>, and have passed its last health
          check. The incident is then attributed to that connection, and the investigation that starts
          already has the connection in its signal catalog. A payload is never attributed to a different
          source by fallback. The attach identity is the connection plus your{' '}
          <span className="mono">dedupKey</span>.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A remote source connection that is configured and currently connected, per{' '}
            <a href="/integrations/remote-source">Connecting a remote source</a>. A payload naming a
            connection the organization does not have, has uninstalled, or whose last health check failed
            is rejected.
          </li>
          <li>
            The connection id. A connection saved from the Integrations panel has the id{' '}
            <span className="mono">default</span>; one added through the API has the id you gave it, or one
            made from its label.
          </li>
          <li>An admin on your Landfall organization, to mint the ingest token below.</li>
        </ul>

        <h2 id="ingest-token">1. Mint the trigger ingest token</h2>
        <p>
          If you have already minted one for another source on this endpoint, reuse it: the same token
          works for every source. Otherwise it is two API calls, made once with your own Landfall account.
          The token is shown once. Landfall keeps only its hash, and minting a new one replaces the old
          one at once.
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>
        <p>
          The answer is <span className="mono">{'{"token":"<redacted>"}'}</span>, with your token in place of{' '}
          <span className="mono">&lt;redacted&gt;</span>. A personal API key for this organization, from{' '}
          <a href="/administration#api-keys">Your settings → API keys</a>, can stand in for{' '}
          <span className="mono">$SESSION</span>. Each issue is recorded in the audit log as{' '}
          <span className="mono">trigger.ingest_token.issued</span>.
        </p>

        <h2 id="payload">2. Point your service at Landfall</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Setting</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>URL</td>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <td>Headers</td>
                <td>
                  <span className="mono">Authorization: Bearer &lt;your ingest token&gt;</span> and{' '}
                  <span className="mono">Content-Type: application/json</span>
                </td>
              </tr>
              <tr>
                <td>When</td>
                <td>When a condition worth a war room starts (<span className="mono">kind: "trigger"</span>) and when it stops (<span className="mono">kind: "recovery"</span>)</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Only <span className="mono">landfallSource</span>, <span className="mono">connectionId</span>,{' '}
          <span className="mono">title</span> and <span className="mono">severity</span> are required. A full
          body looks like this:
        </p>
        <CodeBlock title="Payload">
          {`{
  "landfallSource": "remote",
  "connectionId": "acme-metrics",
  "title": "checkout p99 > 2s",
  "severity": "sev2",
  "occurredAt": "2026-09-06T18:00:00Z",
  "entityHints": ["service:checkout"],
  "dedupKey": "checkout-p99-2026-09-06",
  "summary": "p99 latency on /checkout has been above 2s for 5 minutes",
  "url": "https://alerts.example.internal/checkout-p99",
  "kind": "trigger",
  "links": [
    { "label": "Error patterns, last hour", "url": "https://observability.example.internal/views/v_42" },
    { "label": "Checkout runbook", "url": "https://wiki.example.internal/runbooks/checkout", "kind": "runbook" }
  ]
}`}
        </CodeBlock>

        <h3 id="mapping">What your service's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Meaning</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">landfallSource</td>
                <td>Always <span className="mono">"remote"</span>. This is how Landfall recognizes the shape; required.</td>
              </tr>
              <tr>
                <td className="mono">connectionId</td>
                <td>The remote source connection this alert belongs to; required. Becomes the incident's provenance (<span className="mono">remote:&lt;connectionId&gt;</span>).</td>
              </tr>
              <tr>
                <td className="mono">title</td>
                <td>The incident title; required.</td>
              </tr>
              <tr>
                <td className="mono">severity</td>
                <td>One of <span className="mono">sev1</span>, <span className="mono">sev2</span>, <span className="mono">sev3</span>, <span className="mono">sev4</span>; required and used verbatim as the room's proposed severity. No mapping, and no default borrowed from another source.</td>
              </tr>
              <tr>
                <td className="mono">occurredAt</td>
                <td>RFC 3339 timestamp of the condition; defaults to receipt time.</td>
              </tr>
              <tr>
                <td className="mono">entityHints</td>
                <td>Strings such as <span className="mono">service:checkout</span> or <span className="mono">host:web-3</span>, used to attach the affected entity. Optional.</td>
              </tr>
              <tr>
                <td className="mono">dedupKey</td>
                <td>Your own stable identifier for this alert. With it, a repeat notification attaches to the open room instead of opening a second one; without it, Landfall derives a key from the body's content.</td>
              </tr>
              <tr>
                <td className="mono">summary</td>
                <td>Appended to the incident's summary line as context. Optional.</td>
              </tr>
              <tr>
                <td className="mono">url</td>
                <td>A link back to the alert in your own system, kept on the incident's external reference. Optional.</td>
              </tr>
              <tr>
                <td className="mono">kind</td>
                <td><span className="mono">"trigger"</span> (default) or <span className="mono">"recovery"</span>; see <a href="#repeats">Repeats and recovery</a>.</td>
              </tr>
              <tr>
                <td className="mono">links</td>
                <td>
                  Up to 10 <span className="mono">{'{ label, url, kind? }'}</span> links shown on the room's timeline with the
                  alert that opened it, each opening in a new tab: a view of the evidence in your own product, a dashboard, a
                  runbook. <span className="mono">kind</span> is <span className="mono">runbook</span>,{' '}
                  <span className="mono">dashboard</span>, <span className="mono">alert</span> or{' '}
                  <span className="mono">link</span> (the default); a <span className="mono">runbook</span> is read when the
                  investigation starts. Only http(s) URLs are kept. Optional.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>Post the body above with your ingest token:</p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "landfallSource": "remote",
    "connectionId": "acme-metrics",
    "title": "checkout p99 > 2s",
    "severity": "sev2",
    "occurredAt": "2026-09-06T18:00:00Z",
    "entityHints": ["service:checkout"],
    "dedupKey": "checkout-p99-2026-09-06",
    "summary": "p99 latency on /checkout has been above 2s for 5 minutes",
    "url": "https://alerts.example.internal/checkout-p99",
    "kind": "trigger"
  }'`}
        </CodeBlock>
        <p>
          The answer is a 201 whose <span className="mono">outcome</span> is{' '}
          <span className="mono">opened</span>. Landfall opens an incident titled{' '}
          <span className="mono">checkout p99 &gt; 2s</span>, attributed to the remote connection{' '}
          <span className="mono">acme-metrics</span>, with <span className="mono">checkout</span> as the
          affected service. In the Incidents list its source badge reads <span className="mono">remote</span>.
          In the room, the severity chip proposes SEV2, and its hover reads{' '}
          <span className="mono">Proposed SEV2 by an alert from a connected data source (remote connection=acme-metrics severity=sev2). Nobody has set a severity yet.</span>{' '}
          Post the same body again and the answer is a 200 whose outcome is{' '}
          <span className="mono">attached</span>, with no second room.
        </p>

        <h2 id="repeats">Repeats and recovery</h2>
        <p>
          The connection and the <span className="mono">dedupKey</span> are the alert's identity. Landfall
          decides one alert at a time against the rooms that are still open. A first trigger opens a room.
          A repeat trigger with the same key attaches to it as a repeat; the same body sent twice attaches
          without adding a repeat. A body with <span className="mono">kind: "recovery"</span> and the same
          key is recorded on the open room, and the outcome is <span className="mono">recorded</span>. The
          room stays open: Landfall never resolves it, because a service saying its alert stopped is not
          the same as the incident being over. A recovery for an alert with no open room is{' '}
          <span className="mono">ignored</span>. Once a person resolves the room, the next trigger with the
          same key opens a new room. The full model is on{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>.
        </p>

        <h2 id="link-a-view">Link a view to an open room</h2>
        <p>
          A view of the evidence that exists only after the room opened (a search your service ran for it, a trace
          it found) can be linked to the room later. Post an <span className="mono">external.view.linked</span> event
          with an <a href="/administration#api-keys">API key</a>; the room shows it as a line that opens the view in
          a new tab. Landfall never embeds the page. <span className="mono">url</span> must be http(s),{' '}
          <span className="mono">label</span> is up to 120 characters, and <span className="mono">source</span>{' '}
          (where the view lives) is optional. <span className="mono">expectedSeq</span> is the room's next sequence
          number (the last event's <span className="mono">seq</span> plus one, from{' '}
          <span className="mono">GET …/events?limit=1</span>); a 409 means someone wrote first, so read it again and
          retry. Agents in the room see the label and the URL in their catch-up.
        </p>
        <CodeBlock title="Terminal">
          {`curl -X POST "$LANDFALL_API/o/$ORG/incidents/$INCIDENT_ID/events" \\
  -H "Authorization: Bearer lf_key_…" -H 'Content-Type: application/json' \\
  -d '{"type":"external.view.linked","expectedSeq":'"$NEXT_SEQ"',
       "payload":{"label":"Error patterns, last hour","url":"https://observability.example.internal/views/v_42","source":"Observability"}}'`}
        </CodeBlock>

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
                <td className="mono">401</td>
                <td>The ingest token is missing, malformed, or no longer current. Minting a new token invalidates the previous one. The refusal is uniform: it does not say which.</td>
              </tr>
              <tr>
                <td className="mono">422 Invalid remote source trigger</td>
                <td>The body has the discriminator but breaks the contract, for example a severity outside <span className="mono">sev1</span> to <span className="mono">sev4</span> or a malformed timestamp. The message names the field.</td>
              </tr>
              <tr>
                <td className="mono">422 Remote source trigger refused</td>
                <td>The named connection does not exist in this organization, is uninstalled, or is not currently connected. No incident is created; the rejection is recorded in the audit trail with its reason.</td>
              </tr>
              <tr>
                <td className="mono">422 Unrecognized trigger payload</td>
                <td>The body matched none of the known shapes. Check that <span className="mono">landfallSource</span> is exactly <span className="mono">"remote"</span> and that <span className="mono">connectionId</span> and <span className="mono">title</span> are present.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">200</span> with <span className="mono">"outcome": "suppressed"</span>
                </td>
                <td>
                  An active maintenance window matched the alert, so no room opened. See{' '}
                  <a href="/administration#maintenance-windows">Maintenance windows</a>.
                </td>
              </tr>
              <tr>
                <td>Two incidents for one alert</td>
                <td>Your service sent two different <span className="mono">dedupKey</span> values, or none (a derived key changes with the body). Send a stable key per alert.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Endpoint</th>
                <td className="mono">POST {API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Auth</th>
                <td>
                  <span className="mono">Authorization: Bearer &lt;ingest token&gt;</span>{' '}
                  identifies the organization directly; there is no org path parameter
                </td>
              </tr>
              <tr>
                <th>Issue or rotate</th>
                <td><span className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</span>, admin only. Shown once; a new token replaces the old one</td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td><span className="mono">landfallSource: "remote"</span> with a <span className="mono">connectionId</span> and a <span className="mono">title</span>, checked after every other shape on this endpoint</td>
              </tr>
              <tr>
                <th>Attach identity</th>
                <td><span className="mono">remote:&lt;connectionId&gt;</span> plus <span className="mono">dedupKey</span>, or a key derived from the body's content</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>Opens a room (201), attaches to the open one, records a recovery, is ignored, or is suppressed by a maintenance window (200); the answer's <span className="mono">outcome</span> says which</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created, audited with the reason; a missing or invalid token is a uniform 401</td>
              </tr>
              <tr>
                <th>Incident badge</th>
                <td className="mono">remote</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          How every trigger source fits together is on{' '}
          <a href="/architecture/integrations">Integrations architecture</a>.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
