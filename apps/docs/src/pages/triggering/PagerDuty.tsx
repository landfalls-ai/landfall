import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function PagerDutyTriggeringDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Triggering integrations · PagerDuty</div>
        <h1>Opening a war room from a PagerDuty incident</h1>
        <p className="lead">
          When a PagerDuty incident triggers, a Webhooks v3 subscription posts it to Landfall,
          which opens a war room or attaches to the one that PagerDuty incident already opened.
          This page is not about reading who is on call; see{' '}
          <a href="/integrations/pagerduty">Connecting PagerDuty</a>. The two are set up
          separately and share one PagerDuty connection in Landfall, which holds both the REST API
          token and the signing secret.
        </p>

        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">PagerDuty</div>
            <div className="fn">incident.triggered</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Webhooks v3</div>
            <div className="fn">signed with your secret</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">opens or attaches an incident</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <p>
          PagerDuty posts to <span className="mono">{API_URL}/triggers/pagerduty/&lt;your-org-slug&gt;</span>.
          It cannot send a bearer token, so authentication is a signature: PagerDuty signs each
          delivery's body with the subscription's signing secret and sends it in{' '}
          <span className="mono">X-PagerDuty-Signature</span>. Landfall checks it against every
          signing secret saved on your organization's PagerDuty connections. Until one is saved,
          every delivery is refused, so saving the secret is what turns the endpoint on.
        </p>
        <p>
          The slug in the URL is not a credential. It selects which organization's secrets the
          signature is checked against. An unknown slug and a valid slug with a bad signature get
          the identical refusal, so the endpoint cannot be used to discover which organizations
          exist. Landfall recognizes the body as a PagerDuty v3 envelope, acts on three event types
          and attaches every follow-up by the PagerDuty incident id.
        </p>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An admin on your Landfall organization.</li>
          <li>
            The PagerDuty connection in Landfall, or its REST API token: the form needs the token to
            save the secret. See <a href="/integrations/pagerduty">Connecting PagerDuty</a>.
          </li>
          <li>A PagerDuty account that can create webhook subscriptions.</li>
          <li>
            Your Landfall organization's slug. It is the <span className="mono">slug=</span> value
            in your Landfall address, for example <span className="mono">slug=acme</span>.
          </li>
        </ul>

        <h2 id="subscription">1. Create the webhook subscription</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Generic Webhooks (v3) → New Webhook</h3>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">yourcompany.pagerduty.com · Integrations · Your Webhooks</div>
                </div>
                <img
                  src="/images/pagerduty/webhooks-empty.jpg"
                  alt="PagerDuty's Your Webhooks page, Subscriptions tab, reading No webhook subscriptions to show, with New Webhook and Webhook Guide buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                Your Webhooks with no subscriptions yet. Click <strong>New Webhook</strong>. The
                account avatar is blurred.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Fill in the subscription</h3>
            <div className="table-wrap">
              <table>
                <tbody>
                  <tr>
                    <th>Webhook URL</th>
                    <td className="mono">{API_URL}/triggers/pagerduty/&lt;your-org-slug&gt;</td>
                  </tr>
                  <tr>
                    <th>Scope type</th>
                    <td>
                      <strong>Account</strong> for every service, or <strong>Service</strong> to
                      limit it to one.
                    </td>
                  </tr>
                  <tr>
                    <th>Event subscription</th>
                    <td className="mono">
                      incident.triggered · incident.escalated · incident.resolved
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              Deselect everything else. Landfall acts on those three and answers{' '}
              <span className="mono">200</span> to the rest, so other events only add delivery
              volume.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">yourcompany.pagerduty.com · Your Webhooks · New Webhook</div>
                </div>
                <img
                  src="/images/pagerduty/new-webhook-form.jpg"
                  alt="PagerDuty's New Webhook form with the Webhook URL starting https://api.landfalls.ai/triggers/pagerdu and the rest of it blurred, Scope Type Account, a description, OAuth Client None, and the top of the Event Subscription list with incident.acknowledged and three incident.action_invocation events unticked."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The New Webhook form with the Landfall URL, Account scope and a description. The end
                of the URL, which holds the organization slug, is blurred. The event list continues
                below this crop, where you tick the three events above.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save, then copy the signing secret</h3>
            <p>
              When you save, PagerDuty shows the subscription's signing secret once. Copy it for
              the next step. Secrets are issued per subscription; recreating the webhook issues a
              new one.
            </p>
          </li>
        </ol>

        <h2 id="signing-secret">2. Paste the signing secret into Landfall</h2>
        <ol className="steps">
          <li>
            <h3>Integrations → Paging &amp; on-call → PagerDuty</h3>
            <p>
              Open <strong>Integrations</strong> in the left menu and pick the PagerDuty tile.
              Paste the secret into <strong>Webhook v3 signing secret</strong>. The form also needs
              the REST API token, and each save replaces every field, so enter the token, the
              secret and any escalation fields you use together.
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
                  alt="Landfall's PagerDuty panel, Not connected, with the REST API token and Webhook v3 signing secret shown as dots, PABC123 in Default escalation policy IDs, the other fields empty, and the Test connection and Save integration buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The PagerDuty panel before saving, with the REST API token and the Webhook v3
                signing secret filled in. The secrets in this picture are masked.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Save integration</h3>
            <p>
              The tile reads <strong>Configured</strong>, and deliveries signed with that secret
              are accepted from then on.
            </p>
          </li>
        </ol>

        <h3 id="events">What each event does</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>PagerDuty event</th>
                <th>In Landfall</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">incident.triggered</td>
                <td>
                  Opens a war room. If that PagerDuty incident already opened one, returns that
                  room and opens no second one.
                </td>
              </tr>
              <tr>
                <td className="mono">incident.escalated</td>
                <td>
                  Appends <span className="mono">pagerduty.escalated</span> to the linked room's
                  timeline.
                </td>
              </tr>
              <tr>
                <td className="mono">incident.resolved</td>
                <td>
                  Appends <span className="mono">pagerduty.resolved</span>. It does{' '}
                  <strong>not</strong> close the war room.
                </td>
              </tr>
              <tr>
                <td>Any other event type</td>
                <td>
                  Answered <span className="mono">200</span> and ignored.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="mapping">What PagerDuty's fields become</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>PagerDuty field</th>
                <th>Becomes</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="mono">data.title</td>
                <td>
                  The incident title. Without one, <span className="mono">PagerDuty incident
                  &lt;id&gt;</span>.
                </td>
              </tr>
              <tr>
                <td className="mono">data.priority.summary</td>
                <td>
                  Severity: <span className="mono">P1</span> → sev1,{' '}
                  <span className="mono">P2</span> → sev2, <span className="mono">P3</span> → sev3,{' '}
                  <span className="mono">P4</span> and <span className="mono">P5</span> → sev4.
                </td>
              </tr>
              <tr>
                <td className="mono">data.urgency</td>
                <td>
                  Severity when there is no priority: <span className="mono">high</span> → sev2,{' '}
                  <span className="mono">low</span> → sev4. With neither, sev3.
                </td>
              </tr>
              <tr>
                <td className="mono">data.service.summary</td>
                <td>
                  The affected service, or <span className="mono">data.service.id</span> when the
                  summary is missing.
                </td>
              </tr>
              <tr>
                <td className="mono">data.escalation_policy.summary</td>
                <td>Added to the incident's summary line.</td>
              </tr>
              <tr>
                <td className="mono">data.links</td>
                <td>
                  A link whose text mentions "runbook" becomes a runbook Beacon reads when its run
                  starts; any other link shows in the room header. Only http and https links, up
                  to 10.
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="test-it">3. Test it</h2>
        <p>
          In PagerDuty, click <strong>New Incident</strong> and raise one on a service the
          subscription covers. A Landfall war room opens within seconds, titled with the PagerDuty
          incident's title, and it appears in your Incidents list with a{' '}
          <strong>PagerDuty</strong> source badge.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">yourcompany.pagerduty.com · Incidents · Create New Incident</div>
            </div>
            <img
              src="/images/pagerduty/create-incident.jpg"
              alt="PagerDuty's Create New Incident form with a test title about checkout latency breaching an SLO, Incident Type Base Incident, Impacted Service Default Service, a description saying it was raised to validate the Landfall webhook subscription, Urgency not chosen, Priority None and Assignee Default."
              loading="lazy"
            />
          </div>
          <figcaption>
            A test incident raised on the Default Service. Its title becomes the Landfall incident's
            title. The account avatar is blurred.
          </figcaption>
        </figure>

        <h2 id="repeats">Repeats and recovery</h2>
        <ul>
          <li>
            <strong>Attach identity</strong>: the PagerDuty incident id. Another{' '}
            <span className="mono">incident.triggered</span> for the same PagerDuty incident
            returns the room it already opened and appends nothing.
          </li>
          <li>
            <strong>Retries</strong>: PagerDuty retries a failed delivery with the same event id.
            Landfall recognizes a repeated event id for 24 hours and records it once.
          </li>
          <li>
            <strong>Escalation</strong>: recorded on the room as{' '}
            <span className="mono">pagerduty.escalated</span>. An escalation or resolution for a
            PagerDuty incident that never opened a room (for example one that started before the
            subscription existed) opens nothing and is recorded in the audit log.
          </li>
          <li>
            <strong>Maintenance windows</strong>: a delivery that matches an active maintenance
            window opens no room.
          </li>
          <li>
            <strong>Recovery</strong>: <span className="mono">incident.resolved</span> is recorded
            as <span className="mono">pagerduty.resolved</span> and the room stays open.
          </li>
        </ul>
        <div className="callout warn">
          <span className="callout-label">Resolving in PagerDuty does not resolve in Landfall</span>
          <p style={{ margin: 0 }}>
            Landfall records PagerDuty's resolution on the timeline as a fact and leaves the room
            open. A person closes it, after the investigation and postmortem are done. If closing
            the page also closed the room, the record would end when the alarm stopped.
          </p>
        </div>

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
                <td>
                  PagerDuty shows deliveries failing with <span className="mono">401</span>
                </td>
                <td>
                  No signing secret is saved, the saved one does not match this subscription's, or
                  the slug in the URL is wrong. All three get the same answer on purpose.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">401</span> right after you saved the PagerDuty panel again
                </td>
                <td>
                  Save replaces every field. If the signing secret was left empty, it was removed.
                  Paste it again and save.
                </td>
              </tr>
              <tr>
                <td className="mono">400</td>
                <td>The body was not a PagerDuty Webhooks v3 envelope.</td>
              </tr>
              <tr>
                <td className="mono">429</td>
                <td>More than 120 deliveries a minute came from one address.</td>
              </tr>
              <tr>
                <td>PagerDuty disabled the subscription</td>
                <td>
                  PagerDuty retries failed deliveries with backoff and disables a subscription that
                  keeps failing. Fix the cause above, then turn the subscription back on in
                  PagerDuty.
                </td>
              </tr>
              <tr>
                <td>An escalation never shows on the room</td>
                <td>
                  That PagerDuty incident did not open the room, so there is nothing to attach to.
                  Check the audit log for <span className="mono">pagerduty.event.ignored</span>.
                </td>
              </tr>
            </tbody>
          </table>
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
                <td>Endpoint</td>
                <td className="mono">POST {API_URL}/triggers/pagerduty/&lt;your-org-slug&gt;</td>
              </tr>
              <tr>
                <td>Auth</td>
                <td>
                  HMAC-SHA256 of the raw body with the subscription's signing secret, in{' '}
                  <span className="mono">X-PagerDuty-Signature</span> as{' '}
                  <span className="mono">v1=&lt;hex&gt;</span>. Checked against every secret saved on
                  the organization's PagerDuty connections.
                </td>
              </tr>
              <tr>
                <td>Issue or rotate</td>
                <td>
                  PagerDuty issues the secret when you create the subscription. After you rotate it
                  in PagerDuty, paste the new value into Landfall; PagerDuty signs with both secrets
                  during a rotation, so deliveries keep verifying while you switch.
                </td>
              </tr>
              <tr>
                <td>Recognized by</td>
                <td>
                  A v3 envelope: <span className="mono">event.id</span>,{' '}
                  <span className="mono">event.event_type</span> and{' '}
                  <span className="mono">event.data.id</span>.
                </td>
              </tr>
              <tr>
                <td>Attach identity</td>
                <td>
                  The PagerDuty incident id (<span className="mono">event.data.id</span>). Repeats of
                  one delivery are recognized by <span className="mono">event.id</span> for 24
                  hours.
                </td>
              </tr>
              <tr>
                <td>Each delivery</td>
                <td>
                  <span className="mono">201</span> when a room opens;{' '}
                  <span className="mono">200</span> for an attach, a follow-up, a repeat or an
                  ignored event.
                </td>
              </tr>
              <tr>
                <td>Rejected payloads</td>
                <td>
                  <span className="mono">401</span>, identical for a missing or wrong signature, an
                  unknown slug or no saved secret; <span className="mono">400</span> for a body that
                  is not a v3 envelope; a body over 512 KB is refused;{' '}
                  <span className="mono">429</span> above 120 a minute from one address.
                </td>
              </tr>
              <tr>
                <td>Incident badge</td>
                <td>PagerDuty</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          See <a href="/architecture/integrations">Integrations architecture</a> for how every
          trigger source shares one pipeline.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
