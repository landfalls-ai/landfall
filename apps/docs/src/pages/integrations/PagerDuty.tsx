import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function PagerDutyDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Paging &amp; on-call</div>
        <h1>Connecting PagerDuty to Landfall</h1>
        <p className="lead">
          PagerDuty tells Landfall who is on call, so the war room knows who to involve. Each
          direction below is set up on its own:
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: Landfall reads who is on call and, once you name an
            escalation policy, who is next and when the shift changes. Takes a read-only REST API
            token.
          </li>
          <li>
            <strong>As a trigger</strong>: a PagerDuty incident opens a Landfall war room. Takes a
            Webhooks v3 subscription and its signing secret; see{' '}
            <a href="/triggering/pagerduty">Opening a war room from a PagerDuty incident</a>.
          </li>
          <li>
            <strong>Writes (optional)</strong>: acknowledge or resolve from the room, each approved
            by a person. Reuses the REST API token, which then needs Read &amp; Write access.
          </li>
        </ul>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">PagerDuty</div>
            <div className="fn">REST API token</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">Integrations · Paging &amp; on-call</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">War room</div>
            <div className="fn">On-call card</div>
          </div>
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>A PagerDuty account that can create API keys.</li>
          <li>An admin on your Landfall organization.</li>
          <li>
            Nothing to open on your network: Landfall calls{' '}
            <span className="mono">api.pagerduty.com</span> from its own servers.
          </li>
        </ul>

        <h2 id="oncall">1. Create a read-only API key in PagerDuty</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → API Access Keys</h3>
            <p>
              Open PagerDuty's <strong>Integrations</strong> menu. API Access Keys is in the{' '}
              <strong>Developer Tools</strong> column.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">yourcompany.pagerduty.com · Incidents</div>
                </div>
                <img
                  src="/images/pagerduty/integrations-menu.jpg"
                  alt="PagerDuty's Incidents on All Teams page with the Integrations menu open, showing Extensions, Service Integrations and Workflow Integrations, and a Developer Tools column with App Registration, API Access Keys, API Documentation and Generic Webhooks (v3)."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Integrations menu in PagerDuty. You need <strong>API Access Keys</strong> here;{' '}
                <strong>Generic Webhooks (v3)</strong> is for the trigger. The account avatar is
                blurred.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Create New API Key → Read-only API Key</h3>
            <p>
              Name it something you will recognize, for example{' '}
              <span className="mono">landfall-oncall-read</span>, and tick{' '}
              <strong>Read-only API Key</strong>. Landfall only reads with this key unless you turn
              on writes in section 3.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">yourcompany.pagerduty.com · API Access Keys</div>
                </div>
                <img
                  src="/images/pagerduty/create-api-key-readonly.jpg"
                  alt="PagerDuty's Create API Key dialog over the empty API Access Keys page, with the description landfall-oncall-read, the Read-only API Key checkbox, and Close and Create Key buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The Create API Key dialog with the description{' '}
                <span className="mono">landfall-oncall-read</span> and the Read-only API Key
                checkbox. No key exists yet at this point. The account avatar is blurred.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Create Key, then copy the key</h3>
            <p>
              PagerDuty shows the value once. If you lose it, delete the key and create another.
            </p>
          </li>
        </ol>

        <h2 id="connect">2. Add it to Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Paging &amp; on-call → PagerDuty</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu and pick the PagerDuty tile under
              Paging &amp; on-call. Paste the key into <strong>REST API token</strong>. You can
              leave <strong>Write-back requester email</strong> empty; the address writes use is
              set in section 3.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Integrations · PagerDuty</div>
                </div>
                <img
                  src="/images/pagerduty/connect-panel.jpg"
                  alt="Landfall's PagerDuty panel, Not configured, with the REST API token and Webhook v3 signing secret masked, PABC123 in Default escalation policy IDs, the other fields empty, the scope chips paging and oncall-read, and Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The PagerDuty panel before saving, with both secret fields filled and PABC123 as
                the default escalation policy. The Webhook v3 signing secret is for the trigger and
                can stay empty if you only want on-call. The secrets in this picture are masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Optional: Default escalation policy IDs</h3>
            <p>
              The war room's On-call card shows who is on call now, who is next, and a heads-up
              before a shift changes mid-incident. It needs to know which escalation policy to read,
              because Landfall cannot work that out from the incident. Paste one or more policy IDs,
              separated by commas. A policy's ID is in its PagerDuty URL:{' '}
              <span className="mono">app.pagerduty.com/escalation_policies/&lt;id&gt;</span>. Leave
              it empty and the room shows no On-call card.
            </p>
          </li>
          <li>
            <h3 id="category-routing">Optional: Category-specific escalation policies</h3>
            <p>
              If your incidents are classified (<span className="mono">security</span>,{' '}
              <span className="mono">infra</span> or <span className="mono">app</span>), you can
              send one category's escalation to a different escalation policy than the default
              above. For example, a security-classified incident can go to the security team's own
              on-call chain once its first page goes unanswered. Enter it as category=policyId pairs
              separated by commas, for example{' '}
              <span className="mono">security=PABC123,infra=PXYZ789</span>. Save checks each
              policy ID against PagerDuty and refuses one PagerDuty does not find.
            </p>
            <p>
              A category with no entry here keeps using the default escalation policy above. That
              includes every incident at an organization that never sets this field. It only
              affects escalation levels reached after the incident's <em>first</em> page goes
              unanswered; the roster Landfall pages when an incident opens does not change with
              category. A person has to confirm the category before it routes (an unreviewed
              auto-suggested classification does not). Confirming or changing it mid-incident takes
              effect at the next unanswered escalation.
            </p>
          </li>
          <li>
            <h3>Test connection</h3>
            <p>
              Landfall calls PagerDuty's <span className="mono">GET /abilities</span> with the
              token. A working token shows <strong>✓ connected</strong> and the line{' '}
              <span className="mono">connected to PagerDuty</span>.
            </p>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              Save stores the token in Landfall's secret store and the tile reads{' '}
              <strong>Configured</strong>. Save does not check the token itself, so test first.
              Each save replaces every field on the connection, so fill in every field you use each
              time, including the signing secret if you set up the trigger.
            </p>
          </li>
        </ol>

        <div className="callout warn">
          <span className="callout-label">Test connection failed?</span>
          <ul style={{ margin: 0 }}>
            <li>
              <span className="mono">PagerDuty HTTP &lt;status&gt;</span>: PagerDuty refused the
              token. Check you copied the whole key and that it still exists under API Access Keys.
            </li>
            <li>
              <span className="mono">apiToken required</span>: the REST API token field was empty.
            </li>
            <li>Any other line is the network error Landfall saw reaching PagerDuty.</li>
          </ul>
        </div>

        <h2 id="enabling-writes">3. Optional: acknowledge or resolve from the room</h2>
        <p>
          By default this connection is read-only: on-call reads, schedules and inbound trigger
          ingestion. An admin can let a room member acknowledge or resolve the linked PagerDuty
          incident without leaving Landfall. The Integrations page has no switch for this yet, so
          an admin turns it on with one API call:
        </p>
        <CodeBlock title="Terminal">
          {`SESSION=$(curl -s -X POST ${API_URL}/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"email":"<you>","password":"<your password>","orgSlug":"<your-org-slug>"}' \\
  | jq -r .accessToken)

curl -X POST ${API_URL}/o/<your-org-slug>/integrations/pagerduty/write-enable \\
  -H "Authorization: Bearer $SESSION" \\
  -H "Content-Type: application/json" \\
  -d '{"enabled": true, "writeAsEmail": "oncall@example.com"}'`}
        </CodeBlock>
        <ol>
          <li>
            <span className="mono">writeAsEmail</span> is the PagerDuty account Landfall writes as,
            sent as the requester on every write. This must be a real user in your PagerDuty
            account. Landfall resolves it to a user id at this step and refuses to enable writes if
            there is no match.
          </li>
          <li>
            You do not re-enter a credential. The REST API token above is reused, and it must have{' '}
            <strong>Read &amp; Write</strong> access for a write to succeed. Landfall does not
            check the token's scope up front; if it is read-only, the first write fails and is
            recorded as failed.
          </li>
          <li>
            Writes need exactly one PagerDuty connection on the organization. To turn them off,
            send the same call with <span className="mono">{'{"enabled": false}'}</span>.
          </li>
        </ol>
        <div className="callout">
          <span className="callout-label">Every write is a person's decision, in the room</span>
          <p style={{ margin: 0 }}>
            Turning this on automates nothing. In a room a PagerDuty incident opened, a responder
            clicks <strong>Acknowledge in PagerDuty</strong> or <strong>Resolve in PagerDuty</strong>.
            Landfall drafts the write, and a person approves and sends it from the incident's Comms
            tab before it reaches PagerDuty, the same draft, approve and send gate every outbound
            message goes through. Landfall also drafts a note for the PagerDuty incident linking
            back to the room, and drafts no more once one has been sent. It recognizes its own
            writes on PagerDuty's webhook so nothing loops back as a duplicate. Creating a new
            PagerDuty incident from the room is not offered.
          </p>
        </div>

        <h2 id="result">What it looks like</h2>
        <p>
          With a default escalation policy set, the war room shows an <strong>On-call</strong>{' '}
          card with who is on call <em>now</em> and who is <em>next</em>. When a shift changes
          within the next 30 minutes, the card adds a line such as <span className="mono">&lt;outgoing&gt; hands off to &lt;incoming&gt; in
          12 min</span>. With writes on, a room a PagerDuty incident opened also shows the
          Acknowledge and Resolve buttons.
        </p>
        <div className="callout warn">
          <span className="callout-label">Reading on-call is not paging anyone</span>
          <p style={{ margin: 0 }}>
            The token lets Landfall find the current roster and <em>draft</em> a page. Real
            outbound paging is off by default and records what it would have sent. An admin turns
            it on per organization with{' '}
            <span className="mono">PUT /o/&lt;your-org-slug&gt;/oncall/egress</span> and the body{' '}
            <span className="mono">{'{"enabled": true}'}</span>; there is no screen for it yet. It
            takes effect only while a chat integration (Slack, Microsoft Teams, Telegram or Buzz)
            is connected. A page goes to the responder's Slack handle. When Slack cannot reach them
            (no Slack workspace is connected, or they are not in it) but a known email address is on
            file, from PagerDuty or the fallback-responder list, Landfall pages them by real email
            instead. So turning real paging on also turns on paging email; there is no separate
            opt-in. Each page is drafted and needs a person's approval, and later escalation levels
            send under a standing approval a person gave.
          </p>
        </div>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          Nothing through the signal catalog. PagerDuty has no operations in{' '}
          <span className="mono">get_signal_catalog</span> or{' '}
          <span className="mono">query_signals</span>, so Beacon and every joined agent cannot query
          it. The on-call roster reaches people through the room's On-call card and the manager
          brief (see <a href="/integrations/manager-connector">Manager connector</a>). The
          Agent-readable column in{' '}
          <a href="/architecture/integrations">Integrations architecture</a> lists the sources
          agents can query.
        </p>

        <h2 id="trigger">Opening incidents from PagerDuty</h2>
        <p>
          A PagerDuty Webhooks v3 subscription opens a Landfall war room when a PagerDuty incident
          triggers, and records its escalations and resolution on that room. Its signing secret is
          saved on this same PagerDuty connection. Setup:{' '}
          <a href="/triggering/pagerduty">Opening a war room from a PagerDuty incident</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Connected, but the room shows no On-call card?</span>
          <p style={{ margin: 0 }}>
            The card needs Default escalation policy IDs, and PagerDuty must return someone on
            call or next for that policy. Check the policy ID and that the policy has someone on
            call. When PagerDuty returns nobody, the card does not appear.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">Connected, but Beacon finds nothing?</span>
          <p style={{ margin: 0 }}>
            Expected. PagerDuty is not in the signal catalog, so Beacon has nothing to query there.
          </p>
        </div>
        <div className="callout warn">
          <span className="callout-label">Writes on, but no Acknowledge button?</span>
          <p style={{ margin: 0 }}>
            The buttons appear only in a room a PagerDuty incident opened through the trigger, and
            only while writes are on.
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
                <td>REST API token</td>
                <td>Required. A PagerDuty API key, read-only unless you enable writes.</td>
              </tr>
              <tr>
                <td>Webhook v3 signing secret</td>
                <td>
                  Optional. The secret PagerDuty shows when you create the webhook subscription;
                  used only by the trigger.
                </td>
              </tr>
              <tr>
                <td>Default escalation policy IDs (comma-separated)</td>
                <td>Optional. The policies the On-call card and the manager brief read.</td>
              </tr>
              <tr>
                <td>Category-specific escalation policies</td>
                <td>Optional. category=policyId pairs, checked against PagerDuty on save.</td>
              </tr>
              <tr>
                <td>Write-back requester email</td>
                <td>
                  Optional, and not read by writes. Writes use the address given to the
                  write-enable call in section 3, sent as the requester on every acknowledge,
                  resolve or note.
                </td>
              </tr>
              <tr>
                <td>Scopes</td>
                <td className="mono">paging · oncall-read</td>
              </tr>
              <tr>
                <td>Read operations</td>
                <td className="mono">
                  GET /abilities (Test connection) · GET /oncalls · GET /schedules/&#123;id&#125; ·
                  GET /escalation_policies/&#123;id&#125; · GET /users (only when enabling writes)
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Reads by default, writes only after an admin enables them:{' '}
                  <span className="mono">PUT /incidents/&#123;id&#125;</span> (acknowledge or
                  resolve) and <span className="mono">POST /incidents/&#123;id&#125;/notes</span>,
                  each after a person approves it.
                </td>
              </tr>
              <tr>
                <td>Where the secrets are stored</td>
                <td>
                  Landfall's secret store (AWS Secrets Manager on the hosted service), per
                  organization. Secret values are never displayed back.
                </td>
              </tr>
              <tr>
                <td>Revoke</td>
                <td>
                  Delete the API key under API Access Keys in PagerDuty, and the webhook
                  subscription if you set up the trigger. To remove the connection
                  from Landfall, an admin calls{' '}
                  <span className="mono">
                    DELETE /o/&lt;your-org-slug&gt;/integrations/pagerduty/connections/default
                  </span>
                  ; there is no button for it yet.
                </td>
              </tr>
              <tr>
                <td>Trigger endpoint</td>
                <td className="mono">{API_URL}/triggers/pagerduty/&lt;your-org-slug&gt;</td>
              </tr>
              <tr>
                <td>Events handled</td>
                <td className="mono">incident.triggered · incident.escalated · incident.resolved</td>
              </tr>
              <tr>
                <td>Real paging</td>
                <td>
                  Off by default.{' '}
                  <span className="mono">PUT /o/&lt;your-org-slug&gt;/oncall/egress</span>, admin
                  only, no screen yet. Needs a connected chat integration to take effect.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          integration shares this connector shape.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
