import React from 'react';

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'https://api.landfalls.ai';

export function PagerDutyDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Integrations · On-call</div>
      <h1>Connecting PagerDuty to Landfall</h1>
      <p className="lead">
        PagerDuty connects in two independent directions, and each is useful on its own:
      </p>
      <ul>
        <li>
          <strong>On-call</strong>: Landfall reads who is on shift right now, so the war room
          knows who to involve. One read-only API token.
        </li>
        <li>
          <strong>Trigger</strong>: a PagerDuty incident opens a Landfall war room the moment it
          fires. One webhook subscription.
        </li>
      </ul>

      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">PagerDuty</div>
          <div className="fn">incident triggers</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Landfall</div>
          <div className="fn">war room opens</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">PagerDuty</div>
          <div className="fn">who is on call?</div>
        </div>
      </div>

      <h2 id="what-youll-need">What you'll need</h2>
      <ul>
        <li>A PagerDuty account with permission to create API keys and webhook subscriptions.</li>
        <li>Your Landfall organization's slug: it appears in your Landfall URL, e.g. <span className="mono">/o/acme/…</span>.</li>
        <li>An admin on your Landfall organization.</li>
      </ul>
      <p>
        Both live under PagerDuty's <span className="mono">Integrations</span> menu, in the{' '}
        <strong>Developer Tools</strong> column.
      </p>
      <figure>
        <div className="browser-frame">
          <div className="browser-chrome">
            <div className="dot3" />
            <div className="dot3" />
            <div className="dot3" />
            <div className="url">yourcompany.pagerduty.com</div>
          </div>
          <img
            src="/images/pagerduty/integrations-menu.jpg"
            alt="PagerDuty's Integrations menu open, showing a Developer Tools column containing App Registration, API Access Keys, API Documentation and Generic Webhooks (v3)."
          />
        </div>
        <figcaption>
          You need two entries here: <strong>API Access Keys</strong> for the on-call half, and{' '}
          <strong>Generic Webhooks (v3)</strong> for the trigger half.
        </figcaption>
      </figure>

      {/* ---------------------------------------------------------------- */}
      <h2 id="oncall">1. On-call: who is on shift</h2>
      <p className="lead">
        Landfall calls exactly one PagerDuty endpoint for this: <span className="mono">GET /oncalls</span>.
        It never creates, modifies, or resolves anything in PagerDuty. Give it a token scoped to
        match.
      </p>

      <ol className="steps">
        <li>
          <h3>Integrations → API Access Keys → Create New API Key</h3>
          <p>
            Name it something you'll recognise later, e.g.{' '}
            <span className="mono">landfall-oncall-read</span>, and{' '}
            <strong>tick "Read-only API Key"</strong>. Landfall only reads, so a read/write key
            grants more than it will ever use.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourcompany.pagerduty.com/api_keys</div>
              </div>
              <img
                src="/images/pagerduty/create-api-key-readonly.jpg"
                alt="PagerDuty's Create API Key dialog with a description entered and the Read-only API Key checkbox ticked."
              />
            </div>
            <figcaption>Read-only is the correct choice here, not a precaution.</figcaption>
          </figure>
        </li>
        <li>
          <h3>Copy the key: it is shown once</h3>
          <p>
            PagerDuty displays the value a single time. If you lose it, delete the key and create
            another; there is no way to reveal it again.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourcompany.pagerduty.com/api_keys</div>
              </div>
              <img
                src="/images/pagerduty/api-keys-list.jpg"
                alt="PagerDuty's API Access Keys list, showing each key's id, masked value, description, API version and access level."
              />
            </div>
          </figure>
        </li>
        <li>
          <h3>Paste it into Landfall</h3>
          <p>
            <span className="mono">Settings → Integrations → PagerDuty</span>, into{' '}
            <strong>REST API token</strong>. Save, and Landfall verifies it against PagerDuty's{' '}
            <span className="mono">/abilities</span> endpoint before storing anything: a token
            that cannot authenticate is refused rather than saved.
          </p>
        </li>
        <li>
          <h3>Optional: set a default escalation policy for schedule &amp; handoff context</h3>
          <p>
            Landfall's war room can show <strong>who is on call now, who is next, and a
            heads-up before a shift changes mid-incident</strong>, but only once it knows
            which escalation policy to read (the platform has no automatic way to map an
            incident to a PagerDuty service). In the same{' '}
            <span className="mono">Settings → Integrations → PagerDuty</span> form, paste one or
            more escalation policy ids into <strong>Default escalation policy IDs</strong>{' '}
            (comma-separated for more than one). You'll find a policy's id in its own PagerDuty
            URL: <span className="mono">app.pagerduty.com/escalation_policies/&lt;id&gt;</span>.
            Leaving this unset simply means the on-call/handoff section of the room stays absent,
            the same as before this setting existed.
          </p>
        </li>
        <li>
          <h3 id="category-routing">Optional: route a classified incident to a different escalation policy</h3>
          <p>
            If your incidents get classified (<span className="mono">security</span>,{' '}
            <span className="mono">infra</span>, <span className="mono">app</span>, or a category
            your organization has added), you can send one category's escalation to a{' '}
            <strong>different</strong> PagerDuty escalation policy than the default above — for
            example, routing a security-classified incident to the security team's own on-call
            chain once its first page has gone unanswered. In the same{' '}
            <span className="mono">Settings → Integrations → PagerDuty</span> form, add entries to{' '}
            <strong>Category-specific escalation policies</strong> as{' '}
            <span className="mono">category=policyId</span> pairs, comma-separated for more than
            one — e.g. <span className="mono">security=PABC123,billing=PXYZ789</span>. Landfall
            checks every id you enter against PagerDuty before saving; one that doesn't resolve to
            a real, currently-accessible policy is rejected rather than stored silently.
          </p>
          <p>
            A category with no entry here — including every incident at an organization that never
            sets this field at all — keeps using the default escalation policy above, unchanged.
            This only affects escalation levels reached after the incident's <em>first</em> page
            has already gone unanswered; the on-call roster Landfall pages when an incident first
            opens is not affected by category. The category has to be confirmed by a human (an
            unreviewed, auto-suggested-only classification does not route) before it is used —
            confirming or changing it mid-incident takes effect on the very next unanswered
            escalation, without needing to wait for the incident to reopen.
          </p>
        </li>
      </ol>

      <div className="callout warn">
        <span className="callout-label">Reading on-call is not paging anyone</span>
        <p style={{ margin: 0 }}>
          Connecting the token lets Landfall <em>resolve</em> the current roster and{' '}
          <em>draft</em> a page. It does not send anything. Real outbound paging is off by
          default: the shipped adapter is a dry run that records what it would have sent, and
          turning it on is a separate, admin-only, per-organization decision (<strong>On-call →
          Real egress</strong>). Every page is also approval-gated: an agent drafts, a human
          approves, and only then does it send.
        </p>
      </div>

      <div className="callout">
        <span className="callout-label">How a page is actually delivered</span>
        <p style={{ margin: 0 }}>
          {/* Epic #197, notification channel breadth (2026-09-11) — FR-011/SC-006: this doc gains
              two statements the feature's senior design review specifically required: that a
              Slack-unreachable responder with a known email is now paged by real email instead of
              being left unreachable, and the blast-radius consequence of that for a tenant that
              already has real egress on. */}
          A page is delivered by Slack when the responder has a resolved Slack handle. When they
          don't — no Slack workspace connected for this organization at all, or this particular
          responder isn't in it — but a known email address is on file (from PagerDuty, or from
          the organization's own fallback-responder list), Landfall pages them by{' '}
          <strong>real email</strong> instead, through the platform's own outbound mail transport.
          A responder with neither is never silently skipped: the page is still recorded, with an
          honest "no reachable channel" outcome. This has one consequence worth knowing before you
          turn real egress on: because email needs no separate connection or credential, enabling
          real egress for your organization <strong>also enables real outbound paging email</strong>{' '}
          to any responder with a known address — there is no separate opt-in for email beyond the
          one Real egress switch you already control.
        </p>
      </div>

      {/* ---------------------------------------------------------------- */}
      <h2 id="trigger">2. Trigger: PagerDuty opens a war room</h2>
      <p className="lead">
        A PagerDuty <strong>webhook v3 subscription</strong> posts to Landfall, and every delivery
        is verified against a signing secret PagerDuty issues when you create the subscription.
      </p>

      <ol className="steps">
        <li>
          <h3>Integrations → Generic Webhooks (v3) → New Webhook</h3>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourcompany.pagerduty.com/integrations/webhooks</div>
              </div>
              <img
                src="/images/pagerduty/webhooks-empty.jpg"
                alt="PagerDuty's Your Webhooks page with no subscriptions yet and a New Webhook button."
              />
            </div>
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
            Deselect everything else. Landfall understands exactly those three and answers{' '}
            <span className="mono">200</span> to the rest, so subscribing to all of them costs you
            delivery volume and buys nothing.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourcompany.pagerduty.com/integrations/webhooks/add</div>
              </div>
              <img
                src="/images/pagerduty/new-webhook-form.jpg"
                alt="PagerDuty's New Webhook form with the Landfall trigger URL, Account scope type and a description filled in."
              />
            </div>
          </figure>
          <div className="callout warn">
            <span className="callout-label">The slug in the URL is not a credential</span>
            <p style={{ margin: 0 }}>
              It selects which organization's signing secret the delivery is checked against, and
              nothing more. An unknown slug and a valid slug with a bad signature return the{' '}
              <em>identical</em> refusal, so the endpoint cannot be used to discover which
              organizations exist.
            </p>
          </div>
        </li>
        <li>
          <h3>Copy the signing secret: also shown once</h3>
          <p>
            On save, PagerDuty shows a signing secret. Paste it into{' '}
            <span className="mono">Settings → Integrations → PagerDuty → Webhook v3 signing
            secret</span> in Landfall.
          </p>
          <p>
            Until that secret is stored, every delivery for your organization is refused. That is
            deliberate: it is what turns the endpoint on, so there is no separate switch that
            could be on while the secret is missing.
          </p>
        </li>
        <li>
          <h3>Test it with a real incident</h3>
          <p>
            In PagerDuty, <span className="mono">New Incident</span> against any service the
            subscription covers. A Landfall war room should open within seconds.
          </p>
          <figure>
            <div className="browser-frame">
              <div className="browser-chrome">
                <div className="dot3" />
                <div className="dot3" />
                <div className="dot3" />
                <div className="url">yourcompany.pagerduty.com/incidents/create</div>
              </div>
              <img
                src="/images/pagerduty/create-incident.jpg"
                alt="PagerDuty's Create New Incident form with a title, impacted service and description filled in."
              />
            </div>
          </figure>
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
                Opens a war room, or, if that PagerDuty incident already has one, attaches to it
                rather than opening a second.
              </td>
            </tr>
            <tr>
              <td className="mono">incident.escalated</td>
              <td>
                Appends <span className="mono">pagerduty.escalated</span> to the existing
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
          </tbody>
        </table>
      </div>

      <div className="callout warn">
        <span className="callout-label">Resolving in PagerDuty does not resolve in Landfall</span>
        <p style={{ margin: 0 }}>
          PagerDuty resolving its own incident is a fact about PagerDuty, not a decision about
          yours. Landfall records it on the timeline and leaves the room open; a human still
          closes it, after the investigation and postmortem are actually done. If closing the page
          also closed the room, the record would end at the moment the alarm stopped rather than
          the moment you understood it.
        </p>
      </div>

      <h2 id="enabling-writes">3. Enabling writes: acknowledge/resolve from the room</h2>
      <p>
        By default this connection is <strong>read-only</strong> — on-call reads, schedules, and
        inbound trigger ingestion, exactly as above. An org admin can separately opt in to letting
        a room member acknowledge or resolve the linked PagerDuty incident without leaving Landfall,
        under Integrations → PagerDuty → <strong>Enable PagerDuty writes</strong>.
      </p>
      <ol>
        <li>Enter the PagerDuty account email Landfall should write as (sent as the requester on
          every write). This must be a real user in your PagerDuty account — Landfall resolves it
          to a PagerDuty user id at this step and refuses to enable if no match is found.</li>
        <li>Turn the toggle on. No credential re-entry is required — the same REST API token
          already configured above is reused; it must have <strong>Read &amp; Write</strong>{' '}
          access for a write to actually succeed (Landfall does not re-validate this token's scope
          up front — the first write attempt fails closed with an actionable reconnect message if
          the token is read-only).</li>
      </ol>
      <div className="callout">
        <span className="callout-label">Every write is a human decision, in the room</span>
        <p style={{ margin: 0 }}>
          Turning this on does not automate anything. A responder clicks &ldquo;Acknowledge in
          PagerDuty&rdquo; (or &ldquo;Resolve&rdquo;), Landfall drafts the write, and a human
          approves and sends it from the Comms panel before it reaches PagerDuty — the identical
          draft → approve → send gate every other outbound message already goes through. Landfall
          also posts one note linking back to the room, once per linked incident, and recognizes
          its own writes on PagerDuty's webhook so nothing loops back as a duplicate. Creating a
          brand-new PagerDuty incident from the room is not offered yet.
        </p>
      </div>

      <h2 id="troubleshooting">Troubleshooting</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Symptom</th>
              <th>Cause</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>No war room appears</td>
              <td>
                Check the subscription is <strong>active</strong> and that the signing secret is
                saved in Landfall. PagerDuty retries failures with backoff and eventually disables
                a subscription that keeps failing.
              </td>
            </tr>
            <tr>
              <td>Deliveries refused</td>
              <td>
                The secret in Landfall doesn't match the subscription's. Secrets are issued per
                subscription; recreating the webhook issues a new one.
              </td>
            </tr>
            <tr>
              <td>Wrong organization</td>
              <td>The slug in the webhook URL doesn't match your Landfall organization.</td>
            </tr>
            <tr>
              <td>On-call shows nobody</td>
              <td>
                Landfall reports an empty roster honestly rather than inventing a responder. Check
                the escalation policy actually has someone on call right now.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2 id="security">What Landfall does with the connection</h2>
      <ul>
        <li>
          <strong>Reads only.</strong> The on-call token is used for{' '}
          <span className="mono">GET /oncalls</span>. Nothing in Landfall writes to PagerDuty.
        </li>
        <li>
          <strong>Every delivery is verified.</strong> Inbound webhooks are checked against the
          signing secret before anything is created, and an unverified delivery is refused
          identically to an unknown one.
        </li>
        <li>
          <strong>Per organization.</strong> Both credentials belong to your Landfall organization
          alone and are resolved per request.
        </li>
        <li>
          <strong>Revocable from your side.</strong> Delete the API key or the webhook
          subscription in PagerDuty and access ends immediately.
        </li>
      </ul>
    </div>
  );
}
