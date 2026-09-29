import React from 'react';

/**
 * Keeping stakeholders current: the Comms, Status and Postmortem tabs and the
 * manager connector, described as they ship today. The "not here yet" list at
 * the end is deliberate: a manager reading this page should know what to
 * expect before opening the room.
 */
export function StakeholdersDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>Keeping stakeholders current</h1>
      <p className="lead">
        Managers and stakeholders read status from the room, or ask for it from their own
        assistant, instead of interrupting an investigator. Three tabs on every incident and one
        connector carry that load: <strong>Comms</strong> drafts the update a human approves,{' '}
        <strong>Status</strong> shows where the incident stands, <strong>Postmortem</strong> writes
        the record, and the manager connector answers questions from Claude or ChatGPT.
      </p>
      <p>
        The rest of the room is described in <a href="/concepts">How a war room works</a>.
      </p>

      <h2 id="comms">The Comms tab</h2>
      <p>
        A structured template drafts the update from the incident state: its title, its severity
        when one is set, its status in the words a status page uses (investigating, identified,
        monitoring, resolved), the findings the room has admitted, and when the next update is due.
        It quotes a finding only when the room treats it as established, the same rule an
        agent&apos;s brief uses. When the organization&apos;s{' '}
        <a href="/architecture/shared-context#gate">admission gate</a> is off or in shadow mode,
        nothing has been checked by anyone other than its author, so the draft quotes no finding
        and no finding moves its status to identified. The person approving it can write the cause
        in themselves.
      </p>
      <p>
        A human reads it, edits it if they want, and approves it. Nothing goes out without that
        approval, the approval covers exactly the text that was approved, and an approved update is
        sent at most once. Every draft, approval and send is an event on the timeline, attributed
        to the person who approved it.
      </p>
      <p>
        Today the draft targets one channel. Real egress is off per organization by default, so an
        approved update is recorded in the room and not delivered, and the Comms tab says so under
        its <strong>Approve and send</strong> button before anyone presses it. The tab names the
        channel only when the provider that channel belongs to is connected for your organization:
        with only Teams connected, a <code>#channel</code> still reads as not delivered, because it
        is a Slack channel. An admin enables real egress under <strong>On-call</strong> (audited)
        before anyone should expect a real post in Slack or Teams. Those are outbound channels
        only: no Slack message enters the room.
      </p>

      <h2 id="status">The Status tab</h2>
      <p>
        Status is the page to read before asking anyone anything. It shows the severity, the
        incident&apos;s status, how long it has been open (its duration once it is over), the
        number of updates sent and the number of findings, the on-call responders with whether each
        has joined the room, a feed of findings and hypotheses from every participant, and the
        updates that were sent. There is no ETA field yet.
      </p>

      <h2 id="postmortem">The Postmortem tab</h2>
      <p>
        The postmortem is a deterministic fold of the timeline. No model writes it. The root cause
        comes from admitted findings only: a hypothesis headlines as the root cause when the claim
        that proposed it was admitted to the shared context and not later removed. When nothing was
        admitted, the record says that no root cause was established, and the leading hypothesis
        is labelled unsupported. See <a href="/architecture/shared-context">Shared context</a>.
      </p>
      <p>
        Below the headline: the participants, the decisions the room took, the remediation ledger
        (what was suggested, and what a human applied outside Landfall and recorded), and the
        artifacts shared in the room. <strong>Save</strong> keeps a snapshot of the record.{' '}
        <strong>Export</strong> writes it to a file and shares that file into the room as an
        artifact, so it travels with the incident.
      </p>

      <h2 id="manager-connector">The manager connector</h2>
      <p>
        Point Claude or ChatGPT at your organization and ask in plain language: what is burning
        now, what happened last month, have we seen this before, what is waiting on a decision. The
        connector is read-only and scoped to the organization. A member signs in with the
        organization&apos;s usual method, and a departed member loses access at once. It has one
        optional write: an acknowledgement that leadership has seen an incident, which changes no
        incident state. Setup: <a href="/integrations/manager-connector">The manager connector</a>.
      </p>

      <h2 id="not-yet">What is not here yet</h2>
      <ul>
        <li>A shareable read-only status link for people outside the organization.</li>
        <li>
          A next-update time and an ETA on the Status tab. The update template says the next update
          comes when we know more; the person approving it can change that line.
        </li>
        <li>
          Stakeholder notes drafted by a model. Today the draft is a template filled from the
          incident state.
        </li>
      </ul>
    </div>
  );
}
