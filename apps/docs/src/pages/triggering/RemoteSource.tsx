// 20260906-204144-data-source-sdk (FR-014a, US4): how a developer-hosted remote source opens
// an incident. Its own page under Triggering integrations, per the one-page-per-integration
// directive; the shared mechanics live on the architecture page.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function RemoteSourceTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Remote source</div>
        <h1>Opening a war room from a remote source</h1>
        <p className="lead">
          This page is about opening incidents automatically from a service you host that speaks
          the Landfall Source Protocol. It is not about reading telemetry; if you want the
          investigator to query your service once an incident already exists, see{' '}
          <a href="/integrations/remote-source">Remote source</a> instead. The two are
          independent, and most teams eventually set up both.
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
          The protocol defines its own trigger payload. Your service posts it to the{' '}
          <strong>same endpoint</strong> every other automated source uses,{' '}
          <span className="mono">POST /triggers</span>, authenticated by the same per-organization
          bearer ingest token as Datadog, Coralogix, CloudWatch and Sentry. Landfall recognizes the
          body by its <span className="mono">landfallSource: "remote"</span> discriminator, checked
          last in the chain of known shapes so it can never change how the existing sources are
          recognized.
        </p>
        <p>
          What is different from those sources is attribution. The payload names the{' '}
          <em>connection</em> it comes from, so each remote connection has its own trigger
          identity: the incident is attributed to that connection, its severity is taken from the
          payload directly (never from another source's default), and the dedup key you supply
          gives it the same open / attach / record / ignore handling described on{' '}
          <a href="/architecture/integrations#open-attach-record">Integrations architecture</a>.
          The Alertmanager webhook format is not accepted as an alias; a remote source speaks its
          own payload.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            A remote source connection that is configured and currently connected, per{' '}
            <a href="/integrations/remote-source">Remote source</a>. A payload naming a connection
            the organization does not have, has uninstalled, or whose last health check failed is
            rejected.
          </li>
          <li>An admin seat on your Landfall organization, to mint the ingest token below.</li>
          <li>The connection id. It is <span className="mono">default</span> for the first connection of a source, and shown on the connection's card for any other.</li>
        </ul>

        <h2 id="ingest-token">1. Mint a trigger ingest token</h2>
        <p>
          If you've already minted one for another source on this endpoint, reuse it: the same
          token works for every source. Otherwise it is two API calls, made once with your own
          Landfall account:
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>

        <h2 id="payload">2. Post the source trigger payload</h2>
        <p>
          From your service, when a condition worth a war room fires, post this body. Only{' '}
          <span className="mono">landfallSource</span>, <span className="mono">connectionId</span>,{' '}
          <span className="mono">title</span> and <span className="mono">severity</span> are
          required:
        </p>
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
          Opens an incident titled <span className="mono">checkout p99 &gt; 2s</span> at{' '}
          <span className="mono">sev2</span>, attributed to the remote connection{' '}
          <span className="mono">acme-metrics</span>, with <span className="mono">checkout</span>{' '}
          as the affected service.
        </p>

        <h3 id="fields">Payload fields</h3>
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
                <td>One of <span className="mono">sev1</span>, <span className="mono">sev2</span>, <span className="mono">sev3</span>, <span className="mono">sev4</span>; required and used verbatim. No mapping, no default borrowed from another source.</td>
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
                <td><span className="mono">"trigger"</span> (default) or <span className="mono">"recovery"</span>; see below.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="dedup-and-recovery">Dedup and recovery</h3>
        <p>
          The <span className="mono">dedupKey</span> is the alert's identity. Landfall decides one
          alert at a time against the rooms that are still open: a first trigger opens a room, a
          repeat trigger with the same key attaches to it as a repeat, and a body with{' '}
          <span className="mono">kind: "recovery"</span> and the same key is recorded on the open
          room as a fact. The room stays open: a service saying its alert stopped is not the same
          as the incident being over, and resolving is a person's decision. A recovery for an alert
          with no open room is accepted and does nothing. Once a person resolves the room, the next
          trigger with the same key is a new situation and opens a new room.
        </p>

        <h2 id="attribution">Attribution to the connection</h2>
        <p>
          Before an incident is opened, Landfall looks up the named connection in your
          organization: it must exist, be installed in the{' '}
          <a href="/architecture/data-sources#marketplace">marketplace</a> for this organization,
          and have passed its last health check. When it does, the incident's provenance badge
          names the remote connection, its severity basis records{' '}
          <span className="mono">remote connection=&lt;id&gt; severity=&lt;sev&gt;</span>, and the
          investigation that starts already has that connection in its signal catalog. A payload is
          never attributed to a different source by fallback.
        </p>

        <h2 id="refusals">When a payload is refused</h2>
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
                <td className="mono">422</td>
                <td>
                  Either the body matched none of the known shapes (check{' '}
                  <span className="mono">landfallSource</span> is exactly <span className="mono">"remote"</span>{' '}
                  and the four required fields are present), or the named connection does not
                  exist in this organization, is uninstalled, or is not currently connected. No
                  incident is created; the rejection is recorded in the audit trail with its
                  reason.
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
                <th>Mint a token</th>
                <td className="mono">POST {API_URL}/o/&lt;your-org&gt;/triggers/ingest-token</td>
              </tr>
              <tr>
                <th>Recognized by</th>
                <td><span className="mono">landfallSource: "remote"</span>, checked after every other shape on this endpoint</td>
              </tr>
              <tr>
                <th>Incident provenance</th>
                <td className="mono">remote:&lt;connectionId&gt;</td>
              </tr>
              <tr>
                <th>Dedup</th>
                <td>By <span className="mono">dedupKey</span> (or a content-derived key): open, attach, record recovery, ignore</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created, audited with the reason; a missing or invalid token is a uniform 401</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
