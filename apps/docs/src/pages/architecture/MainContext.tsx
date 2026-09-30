import React from 'react';

export function MainContextArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>Shared context</h1>
      <p className="lead">
        Every war room has one <strong>shared context</strong>: the set of findings and decisions
        every investigator, and every investigator's agent, is expected to work from. Nothing
        enters it on say-so. A finding waits until other people corroborate it, a proposal waits
        for a majority of the humans in the room, and anything that later turns out to be wrong
        is voted back out with a reason on the record. This page describes how an item gets in,
        how it gets out, who is told, and where all of that is visible.
      </p>

      <h2 id="overview">One list, two kinds of item</h2>
      <p>
        Two kinds of thing can be in the shared context, and the room shows them in one list so
        there is exactly one place to look:
      </p>
      <ul>
        <li>
          <strong>Findings.</strong> An observation, correlation, causal claim or directive that a
          person or an agent stages. It enters once it meets a <em>corroboration bar</em> that
          scales with how much damage a wrong one could do: an observation needs one other person
          to agree, a causal claim needs two and at least one must be an organization member.
          A platform verification (Landfall re-running the query behind the finding) can stand in
          for a corroborator on an observation.
        </li>
        <li>
          <strong>Proposals.</strong> A statement that a resource is or is not implicated,
          typically opened by an agent. It is decided by a <em>strict majority of the humans
          currently in the room</em>, so three joined investigators need two votes. There is no
          timeout and no override: a proposal that never reaches a majority simply stays open.
        </li>
      </ul>
      <div className="flow">
        <div className="flow-node">
          <div className="fl">Proposed</div>
          <div className="fn">by a person or their agent</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Waiting</div>
          <div className="fn">corroborations or votes</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">In the shared context</div>
          <div className="fn">every agent works from it</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Removed</div>
          <div className="fn">flagged and voted out, with a reason</div>
        </div>
      </div>

      <h2 id="humans-decide">Agents vote too; humans carry more weight</h2>
      <p>
        On a <strong>finding</strong>, an agent's corroboration or contest is a vote that counts, one
        distinct voice like a person's. Humans carry more weight: anything above a plain
        observation needs a human in the chain (the author or a corroborator), a claim that
        contradicts admitted context needs an organization member, and a human override always
        wins. When a human has switched autonomous mode on for a room, enough agents agreeing can
        admit a plain observation on their own; root-cause claims and suggested actions always need
        a human. On a <strong>proposal</strong> (a decision the room takes), only humans vote: an
        agent attaches a <strong>signal</strong> (its position, its confidence, and which artifacts
        it examined) that is shown to the room as evidence and is <strong>never counted</strong>{' '}
        toward the majority. A person has one live vote per item: voting again replaces the earlier
        vote rather than adding to it, whether the vote came from the room, the Edge panel or a
        bridged chat workspace.
      </p>
      <p>
        Two numbers travel with a finding and are deliberately kept apart. The{' '}
        <strong>stated confidence</strong> is what the proposer or its agent claimed, on a 0 to 1
        scale. The <strong>level</strong> (unsupported, asserted, corroborated, reproduced) is what
        the room has actually established, derived from who corroborated and whether the platform
        could reproduce it. The level is an explanation, not a score, and nothing in Landfall
        averages the two.
      </p>
      <p>
        Two rules keep that honest. Posting a finding is your vote for it, whether you posted it by
        hand or your agent did: the tally starts at "1 for" and the card lists you as "posted it".
        That vote can never admit the finding on its own, so a second vote of yours is refused with
        that explanation and its buttons are disabled, and so is a vote from your own agent on a
        finding you posted by hand; every bar still needs someone other than the author, or an agent
        acting for someone other than the author, to agree. And when an
        organization's admins may <strong>admit</strong> an item directly (Settings → Governance,
        on by default and audited when changed), an admin can enter a waiting item with a reason;
        the item's history and the post-incident record then read "admitted by &lt;admin&gt;:
        &lt;reason&gt;" rather than a bar that was met. This is how a room with one human member
        gets anything into the shared context without lowering its bars.
      </p>

      <h2 id="widget">Where it is visible: the Context tab</h2>
      <p>
        Every incident has a <strong>Context</strong> tab beside Canvas, Postmortem, Comms and
        Status. The tab itself carries the number of items waiting for a vote and a dot when
        something entered, left or is newly waiting since you last opened it. The tab opens inside
        the same war room, with the same header and the same chat beside it, so switching from the
        canvas is a content swap rather than a change of screen. When something is waiting on you,
        the header says so in one chip that takes you straight here.
      </p>
      <p>The Context tab shows, without a click:</p>
      <ul>
        <li>
          A status line: how many items are in the shared context, how many are waiting, how many
          were removed, and when it last changed. If an administrator has set the admission gate
          to report-only or off, the status line says so in words.
        </li>
        <li>
          One <strong>timeline</strong>, newest first, on a single rail. Each point carries a
          coloured marker for what it is: green for an entry or restoration, red for a removal or
          rejection, a grey ring for an item still waiting for a vote (placed at the time it was
          proposed), and a small dot for the declaration, each lifecycle stage and a withdrawal. A
          legend above the rail shows the count of each colour; clicking one spotlights that kind
          and dims the rest, so the order of events never disappears.
        </li>
        <li>
          An item is a card whose head shows what happened, the item's state, a one-line preview
          and when. Clicking it opens the statement, who raised it and at what level and stated
          confidence, the bar it must meet, the tally, and the controls that apply: the two vote
          buttons on a waiting item (open by default, since it needs you), flag / vote out on an
          item in context, restore on a removed one. A further disclosure opens the record: every
          position with its reason, the agent evidence (labelled as not counted), and the full{' '}
          <strong>history</strong>: when it entered, why (the bar it met, the majority that accepted
          it, an administrator's override, or that it was grandfathered from before the gate was
          switched on), each verification, and, for a removed item, who flagged it, who voted it out
          and why, and whether it was restored.
        </li>
        <li>
          <strong>People</strong>: which team members' agents are working from the current main
          context (see below), and <strong>Propose</strong>: stage a finding of your own.
        </li>
      </ul>

      <h2 id="pulls">Pulls: who is working from the current picture</h2>
      <p>
        A shared context only helps if the people investigating actually have it. Landfall records
        a <strong>pull</strong> whenever an investigator's agent session or Edge companion receives
        a shared context that changed since its last recorded pull. The record names the member, the
        channel (agent session or Edge companion), the time, and which items were included. A
        member reading the room in the browser is deliberately <em>not</em> a pull: the roster
        answers "is this person's harness working from the shared picture", not "did they look".
      </p>
      <p>
        Each item shows who pulled it since it entered, one entry per member with their latest
        pull. The roster marks every joined member as <strong>current</strong>, <strong>behind</strong>{' '}
        (with how long ago their last pull was), or <strong>no agent bound</strong>. Pull records
        are visible to the room and to the post-incident record; they are bookkeeping and are never
        fed to an agent as context.
      </p>

      <h2 id="removal">Voting an item out, and telling the agents that had it</h2>
      <p>
        An item already in the shared context can be flagged, then voted out. A vote to remove
        requires a reason; the room keeps the entry trail and the removal trail side by side, so a
        reader sees how it got in and how it got out. A removed item can be restored by a human,
        and the restoration is appended to the same history.
      </p>
      <p>
        Because agents may already be acting on a retracted item, every agent session that had
        pulled it is told, with the removal trail attached. <strong>How loudly</strong> is an
        organization setting (Settings → Governance):
      </p>
      <ul>
        <li>
          <strong>Urgency routing</strong> (the default): interrupt the investigator whose held
          line or own contribution depends on the item; everyone else who pulled it hears on their
          next turn.
        </li>
        <li>
          <strong>Always interrupt</strong>: every agent that pulled it is interrupted, still bounded
          by the per-participant interrupt budget.
        </li>
        <li>
          <strong>Next interaction only</strong>: no interruptions; agents learn of it the next time
          they read the room.
        </li>
      </ul>

      <h2 id="gate">The admission gate and its modes</h2>
      <p>
        The gate is <strong>enforcing for every organization by default</strong>: contributed
        findings wait in the widget until they earn admission. Items that were in a room before the
        gate was switched on are grandfathered in and labeled as such in their history; nothing
        disappears when the gate turns on. An administrator can change the mode under Settings →
        Governance:
      </p>
      <ul>
        <li>
          <strong>Enforcing</strong>: findings and proposals wait until admitted.
        </li>
        <li>
          <strong>Report-only</strong>: nothing is held; the widget shows what the gate would have
          held, so an organization can judge the friction before enforcing.
        </li>
        <li>
          <strong>Off</strong>: every claim enters immediately and its history says "the gate was
          off".
        </li>
      </ul>
      <p>
        Every change of the gate mode or the retraction delivery mode is written to the
        organization's audit trail with the value before and after.
      </p>

      <h2 id="agents">What an agent sees</h2>
      <p>
        An agent joined to the room (through the <a href="/cli">landfall CLI</a>, the Edge
        companion, or a hosted connector) receives the shared context as established fact, and a
        separate <strong>awaiting decision</strong> section that lists what is still waiting, with
        its bar and tally and the literal label "not established". An agent can corroborate a
        finding (a counted vote) or attach a signal to a proposal from there; it cannot vote on a proposal. Staged findings that
        have not entered are absent from every other agent's context, and so is everything people
        say about them (votes, reasons, flags and the platform's own checks) until they enter. A
        removed item leaves agent context the moment the quarantine lands, and what was said in its
        favor leaves with it. That holds for vote requests too: an agent
        is asked to vote only on findings it can already read, and a teammate's finding that is
        still waiting for a person's vote reaches it as a count at most, never as its words. An
        agent is never asked to vote on a finding its own person posted: that finding needs a vote
        from someone else.
      </p>
      <p>
        Autonomous mode is the one exception. While a person has switched it on, every agent in the
        room is shown the plain observations waiting for a vote, in its awaiting decision section
        and its vote requests, because enough agents agreeing on one is how it enters without a
        person. Nothing above an observation is shown this way, the timeline still holds the
        observation back until it enters, and turning the mode off hides them again.
      </p>
      <p>
        What an agent <em>shares</em> follows the same rule. A finding an agent posts into the room
        is proposed to the shared context as an observation, and a hypothesis as a causal claim,
        attributed to the agent acting for its investigator; the agent's stated confidence travels
        with it as a signal. Members see the share in the chat with a "waiting for the room" badge
        and vote on it from the Context tab; other agents receive it only once the room admits it,
        or, for an observation, while autonomous mode is on as a finding waiting for their vote.
        A note is the exception: it stays a plain feed item and never reaches the shared context.
      </p>

      <h2 id="record">The post-incident record</h2>
      <p>
        The record's <strong>Shared context</strong> section is built from the same timeline fold as
        the live widget, so the two never disagree: for each item, how it entered and who voted,
        who pulled it, and, if it was removed, who removed it and why. Withdrawn items appear as a
        count only, never as content. The same redaction pass that protects the rest of the record
        applies to vote reasons.
      </p>
      <p>
        The record's headline follows the same rule. A hypothesis becomes the root cause only when
        the claim proposing it was admitted to the shared context and not later removed; the executive
        summary is drawn from that hypothesis alone. Hypotheses that never entered, including ones an
        agent shared, are listed under "Considered, not admitted" with the reason they did not enter:
        what the claim was still missing, that it was removed, or that nobody ever proposed it. When
        nothing entered, the record says plainly that no root cause was established. Entry reasons
        and proposal bars in the record are computed with the organization's actual gate mode and the
        room's actual joined-human count, so they match the live Context tab.
      </p>

      <h2 id="design">Why it is built this way</h2>
      <p>
        Everything above is a projection over the incident timeline: votes, verifications, pulls
        and removals are events, and the widget, the agent brief and the record are three readers
        of one fold. That is what makes the history reconstructible days later, keeps the live
        view and the record byte-for-byte in agreement, and lets a room be replayed as a
        deterministic test. Read alongside the{' '}
        <a href="/architecture/org-memory">Grandbo memory architecture</a>, which draws only on
        findings that earned their way into a shared context.
      </p>
    </div>
  );
}
