import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

/**
 * Keeping stakeholders current: the Comms, Status and Postmortem tabs and the
 * manager connector, described as they ship today. The "not here yet" list at
 * the end is deliberate: a manager reading this page should know what to
 * expect before opening the room.
 */
export function StakeholdersDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>Keeping stakeholders current</h1>
        <p className="lead">
          Managers and stakeholders read status from the room, or ask for it from their own
          assistant, instead of interrupting an investigator. Three tabs on every incident and one
          connector carry that load: <strong>Comms</strong> drafts the update a human approves,{' '}
          <strong>Status</strong> shows where the incident stands, <strong>Postmortem</strong>{' '}
          writes the record, and the manager connector answers questions from Claude or ChatGPT.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Incident timeline</div>
              <div className="fn">every event, attributed</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Comms</div>
              <div className="fn">a person approves, sent at most once</div>
            </div>
            <div className="flow-node">
              <div className="fl">Status</div>
              <div className="fn">where it stands now</div>
            </div>
            <div className="flow-node">
              <div className="fl">Postmortem</div>
              <div className="fn">root cause from admitted findings only</div>
            </div>
            <div className="flow-node">
              <div className="fl">Manager connector</div>
              <div className="fn">read-only questions</div>
            </div>
          </div>
          <figcaption>
            One timeline, four readers. None of them asks an investigator for anything.
          </figcaption>
        </figure>
        <p>
          All four read the same incident timeline, so they agree with the room and with each
          other. Comms turns it into an update, Status into a page to read before asking anyone,
          Postmortem into the record, and the manager connector into answers in an assistant. Only
          a person can approve an update, and every draft, approval and send is itself an event on
          that timeline. The rest of the room is described in{' '}
          <a href="/concepts">How a war room works</a>.
        </p>

        <h2 id="comms">The Comms tab</h2>
        <p>
          A structured template drafts the update from the incident state: its title, its severity
          when one is set, its status in the words a status page uses (investigating, identified,
          monitoring, resolved), the findings the room has admitted, and when the next update is
          due. It quotes a finding only when the room treats it as established, the same rule an
          agent&apos;s brief uses. When the organization&apos;s{' '}
          <a href="/architecture/shared-context#gate">admission gate</a> is off or in shadow mode,
          nothing has been checked by anyone other than its author, so the draft quotes no finding
          and no finding moves its status to identified. The person approving it can write the
          cause in themselves.
        </p>
        <p>
          A human reads it, edits it if they want, and approves it. Nothing goes out without that
          approval, the approval covers exactly the text that was approved, and an approved update
          is sent at most once. Every draft, approval and send is an event on the timeline,
          attributed to the person who approved it.
        </p>
        <p>
          Today the draft targets one channel. Real egress is off per organization by default, so
          an approved update is recorded in the room and not delivered, and the Comms tab says so
          under its <strong>Approve and send</strong> button before anyone presses it. The tab
          names the channel only when the provider that channel belongs to is connected for your
          organization: with only Teams connected, a <code>#channel</code> still reads as not
          delivered, because it is a Slack channel.
        </p>
        <p>
          Real egress has no screen yet. An organization admin turns it on through the API, with{' '}
          <span className="mono">PUT /o/&lt;your-org&gt;/oncall/egress</span> and the body{' '}
          <span className="mono">{'{"enabled": true}'}</span>; a{' '}
          <span className="mono">GET</span> on the same address reads the current setting. The
          change is written to the organization&apos;s audit trail. Only then should anyone expect
          a real post in Slack or Teams. Those are outbound channels only: no Slack message enters
          the room.
        </p>

        <h2 id="status">The Status tab</h2>
        <p>
          Status is the page to read before asking anyone anything. It shows the severity, the
          incident&apos;s status, how long it has been open (its duration once it is over), the
          number of updates sent and the number of findings, the on-call responders with whether
          each has joined the room, a feed of findings and hypotheses from every participant, and
          the updates that were sent. There is no ETA field yet.
        </p>

        <h2 id="postmortem">The Postmortem tab</h2>
        <p>
          The postmortem is a deterministic fold of the timeline. No model writes it. The root
          cause comes from admitted findings only: a hypothesis headlines as the root cause when
          the claim that proposed it was admitted to the shared context and not later removed.
          When nothing was admitted, the record says that no root cause was established, and the
          leading hypothesis is labelled unsupported. See{' '}
          <a href="/architecture/shared-context">Shared context</a>.
        </p>
        <p>
          Below the headline: the participants, the decisions the room took, the remediation
          ledger (what was suggested, and what a human applied outside Landfall and recorded), and
          the artifacts shared in the room. <strong>Save</strong> keeps a snapshot of the record.{' '}
          <strong>Export</strong> writes it to a file and shares that file into the room as an
          artifact, so it travels with the incident.
        </p>

        <h2 id="manager-connector">The manager connector</h2>
        <p>
          Point Claude or ChatGPT at your organization and ask in plain language: what is burning
          now, what happened last month, have we seen this before, what is waiting on a decision.
          The connector is read-only and scoped to the organization. A member signs in with the
          organization&apos;s usual method, and a departed member loses access at once. It has one
          optional write: an acknowledgement that leadership has seen an incident, which changes no
          incident state. Setup:{' '}
          <a href="/integrations/manager-connector">The manager connector</a>.
        </p>

        <h2 id="where-you-see-it">Where you see it</h2>
        <p>
          Comms, Status and Postmortem are tabs in every incident, beside Canvas and Context. The
          manager connector answers inside Claude or ChatGPT once it is added there.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Incident Acme 42 · Canvas</div>
            </div>
            <img
              src="/images/widgets/info-panel.png"
              alt="An incident in the sample organization Acme, Acme 42, open on its Canvas tab. Under the incident header is the tab strip Canvas, Context, Postmortem, Comms and Status. The canvas holds a 5xx rate chart, a Worst edges by 5xx table and an Investigation status card, with a widget Info panel open on the right."
              loading="lazy"
            />
          </div>
          <figcaption>
            The tab strip under the incident header: Canvas, Context, Postmortem, Comms and Status.
            This capture is open on Canvas. Its left menu still shows Grandbo, the earlier name of
            the Company second brain.
          </figcaption>
        </figure>

        <h2 id="agents">What an agent sees</h2>
        <p>
          The Comms draft and the postmortem headline take admitted findings only, the same rule
          an agent&apos;s brief follows, so an update or a postmortem never states as established
          a finding the room&apos;s agents were told is not. An agent has no tool that approves an
          update, and a send whose approval did not come from a person is refused with
          &ldquo;only a person can approve it&rdquo;.
        </p>

        <h2 id="why">Why it is built this way</h2>
        <p>
          A manager asking an investigator for an update costs the investigation its attention at
          the worst moment. Reading the same timeline the room writes gives the manager an answer
          without that cost, and folding it without a model means the record says only what
          happened. The one approval in the product sits on what leaves it: a person reads every
          update before it reaches anyone outside the room.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <ul>
          <li>A shareable read-only status link for people outside the organization.</li>
          <li>
            A next-update time and an ETA on the Status tab. The update template says the next
            update comes when we know more; the person approving it can change that line.
          </li>
          <li>
            Stakeholder notes drafted by a model. Today the draft is a template filled from the
            incident state.
          </li>
          <li>A screen for turning real egress on or off. Today it is the API call above.</li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
