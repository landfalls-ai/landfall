import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function SentryTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · Sentry</div>
        <h1>Opening a war room from a Sentry alert</h1>
        <p className="lead">
          This page is about opening incidents automatically the moment a Sentry issue-alert
          fires. It is not about reading telemetry; if you want the investigation agent to query
          your Sentry issues/events once an incident already exists, see{' '}
          <a href="/integrations/sentry">Connecting Sentry</a> instead. The two are independent,
          and most teams eventually set up both.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Sentry</div>
            <div className="fn">issue-alert rule fires</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhook action</div>
            <div className="fn">Sentry's own JSON body</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          Sentry's own <strong>Internal Integration</strong> webhook action (or an alert rule's
          "Send a notification via an integration" webhook) posts a fixed body. Unlike Datadog
          and Coralogix, there is no template for you to write. Landfall recognizes the shape
          Sentry sends and maps it directly; you only need to point Sentry at the right URL with
          the right header.
        </p>
        <p>
          Sentry posts to the <strong>same endpoint</strong> every other automated source uses,{' '}
          <span className="mono">POST /triggers</span>, authenticated by the same per-tenant
          bearer ingest token as Datadog, Coralogix, and CloudWatch. Landfall works out which
          platform sent the alert from the <em>shape</em> of the body, not from a URL path or a
          header naming the provider, so there is one URL and one token for every source. See{' '}
          <a href="/integrations/datadog">Datadog</a> or <a href="/integrations/coralogix">Coralogix</a>{' '}
          for how the same endpoint handles those.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin seat on your Landfall organization, to mint the ingest token below.</li>
          <li>An Internal Integration in Sentry with a Webhook URL field, or an alert rule with a webhook action (<span className="mono">Sentry → Alerts → Rules</span>).</li>
          <li>At least one issue-alert rule already configured; this guide doesn't create one.</li>
        </ul>

        <h2 id="ingest-token">1. Mint a trigger ingest token</h2>
        <p>
          If you've already minted one for Datadog, Coralogix, or CloudWatch, reuse it: the same
          token works for every source on this endpoint. Otherwise, this doesn't have a
          settings-page UI yet, so it's two API calls, made once with your own Landfall account:
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org>/triggers/ingest-token \\
  -H "Authorization: Bearer $SESSION"`}
        </CodeBlock>

        <h2 id="sentry-webhook">2. Point Sentry at Landfall</h2>
        <p>
          In Sentry, open your Internal Integration (or create one, see{' '}
          <a href="/integrations/sentry">Connecting Sentry</a> for that same integration's read
          token, if you want both in one place) and set its Webhook URL:
        </p>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr>
                <th>Webhook URL</th>
                <td className="mono">{API_URL}/triggers</td>
              </tr>
              <tr>
                <th>Header</th>
                <td className="mono">Authorization: Bearer &lt;your ingest token&gt;</td>
              </tr>
              <tr>
                <th>Alert Rule Action</th>
                <td>"Send a notification via &lt;your internal integration&gt;" on the alert rule(s) you want to open a war room</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Sentry's own <span className="mono">Sentry-Hook-Signature</span> header (an HMAC-SHA256
          over the body) is documented but not verified by Landfall for this integration.
          Authentication here is entirely the bearer ingest token above, the same mechanism every
          shared-endpoint source uses. If you're curious why, see{' '}
          <a href="/architecture/integrations">Integrations Architecture</a>.
        </p>

        <h3 id="mapping">What Sentry's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Sentry field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">data.event.title / .message / .culprit</td>
                <td>The incident title, in that order of preference. Defaults to "Sentry issue" if none are present.</td>
              </tr>
              <tr>
                <td className="mono">data.event.level</td>
                <td>
                  Severity: <span className="mono">fatal</span> → sev1,{' '}
                  <span className="mono">error</span> → sev2, everything else (
                  <span className="mono">warning</span>, <span className="mono">info</span>,{' '}
                  <span className="mono">debug</span>) → sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">data.event.timestamp</td>
                <td>The incident's occurrence time, parsed from Sentry's epoch-seconds value.</td>
              </tr>
              <tr>
                <td className="mono">data.event.project</td>
                <td>
                  The affected service/entity, <strong>when Sentry's payload carries a project
                  slug</strong>. Sentry's current webhook shape sends this as a numeric project
                  id, not a slug; when only the numeric id is present, the incident still opens
                  correctly, just without a resolved service attached to it (no name is guessed).
                  If you need the service attached automatically, configure Sentry's older
                  per-project "WebHooks" plugin instead, which sends a guaranteed
                  <span className="mono"> project_slug</span> field.
                </td>
              </tr>
              <tr>
                <td className="mono">data.event.culprit</td>
                <td>Appended to the incident's summary line as context.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Landfall recognizes a body as Sentry's when it carries an{' '}
          <span className="mono">event_id</span> alongside an <span className="mono">issue_id</span>{' '}
          or <span className="mono">issue_url</span> (the shape above), or, for the legacy
          WebHooks plugin, a top-level <span className="mono">project_slug</span> alongside a
          nested event id. This check runs only after CloudWatch, Datadog, and Coralogix, so it
          can never change how those three are already recognized.
        </p>

        <h2 id="test-it">3. Test it</h2>
        <p>
          Sentry's Internal Integration settings have no built-in "send test payload" button for
          the webhook action, so the fastest check is posting a realistic body yourself. This is
          close to what a real issue-alert delivery looks like:
        </p>
        <CodeBlock title="Terminal · Worked example">
          {`curl -i -X POST ${API_URL}/triggers \\
  -H "Authorization: Bearer <your ingest token>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "action": "triggered",
    "actor": { "id": "sentry", "name": "Sentry", "type": "application" },
    "data": {
      "event": {
        "event_id": "e4874d664c3540c1a32eab185f12c5ab",
        "project": 1,
        "issue_id": "1117540176",
        "issue_url": "https://sentry.io/api/0/issues/1117540176/",
        "level": "error",
        "title": "ReferenceError: heck is not defined",
        "culprit": "?(<anonymous>)",
        "timestamp": 1566248777.677
      },
      "triggered_rule": "Very Important Alert!"
    },
    "installation": { "uuid": "a8e5d37a-696c-4c54-adb5-b3f28d64c7de" }
  }'`}
        </CodeBlock>
        <p>
          Opens an incident titled{' '}
          <span className="mono">ReferenceError: heck is not defined</span> at{' '}
          <span className="mono">sev2</span> (from <span className="mono">error</span>), with no
          service attached, since this fixture carries only a numeric project id.
        </p>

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
                <td>
                  The token is missing, malformed, or no longer current. Minting a new ingest
                  token invalidates the previous one; check the Internal Integration's Webhook
                  URL header has the latest.
                </td>
              </tr>
              <tr>
                <td className="mono">422</td>
                <td>
                  The body matched none of the four known shapes, and no incident was created.
                  Confirm the Alert Rule Action is actually "Send a notification via" your
                  Internal Integration, not a different notification type.
                </td>
              </tr>
              <tr>
                <td>An incident opens, but with no service attached</td>
                <td>
                  Expected when Sentry's payload carries only a numeric project id (the current
                  default shape). See the field-mapping table above. Not a bug to fix; a
                  provenance-only entity is opened rather than guessing a name.
                </td>
              </tr>
              <tr>
                <td>No <span className="mono">Sentry-Hook-Signature</span> header on the delivery</td>
                <td>
                  You're using the legacy per-project "WebHooks" plugin rather than an Internal
                  Integration; expected, and fine: Landfall doesn't verify that header either
                  way, and the legacy shape is recognized too (it's the one that reliably carries
                  a project slug).
                </td>
              </tr>
              <tr>
                <td>Two incidents for one issue</td>
                <td>
                  Every delivery opens its own incident: there is no dedup and no auto-close on
                  resolve, matching every other shared-endpoint source (Datadog/Coralogix/
                  CloudWatch). If your alert rule fires repeatedly for the same issue, narrow the
                  rule's trigger conditions in Sentry.
                </td>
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
                <th>Accepted shapes</th>
                <td>Datadog webhook, Coralogix alert, CloudWatch alarm, Sentry issue alert: one endpoint, one token</td>
              </tr>
              <tr>
                <th>Each delivery</th>
                <td>Opens one new incident: no dedup, no auto-close on resolve</td>
              </tr>
              <tr>
                <th>Rejected payloads</th>
                <td>422, no incident created; a missing or invalid token is a uniform 401</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
