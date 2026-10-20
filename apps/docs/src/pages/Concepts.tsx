import React from 'react';
import { OnThisPage } from '../components/OnThisPage';

/**
 * How a war room works: the concepts page.
 *
 * One page that names the parts of a war room in the words the rest of the
 * docs use: the timeline, who is in the room, the admission gate, suggest
 * only, the four tabs, who it is for, and a short glossary. Every claim here
 * is limited to what ships today.
 */
export function ConceptsDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Get started</div>
        <h1>How a war room works</h1>
        <p className="lead">
          An alert fires and the incident scatters: a Slack channel, a Teams thread, a Zoom bridge, a
          dozen DMs, and a private session in every responder&apos;s favorite harness (the coding
          agent you already use). A Landfall war room is the one record those channels feed. It does
          not stand in for them. Approved updates go out to Slack and Teams. No Slack message enters
          the room today, and there is no Zoom or Meet integration.
        </p>
        <p>
          New here? Start with the <a href="/getting-started">quickstart</a>. This page explains
          what you are looking at once the room is open.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · War room · Canvas</div>
            </div>
            <img
              src="/images/widgets/menu.png"
              alt="The Acme 42 war room on its Canvas tab: the incident header with the name Acme 42, the title CloudFront 5xx spike on checkout, SEV2 and Triggered, the elapsed time, Resolve and Start investigation, the Canvas, Context, Postmortem and Comms tabs, the Incident window control, and three widgets, one with its menu open."
              loading="lazy"
            />
          </div>
          <figcaption>
            The Acme 42 war room in the Acme sample organization. Across the top are the
            incident&apos;s name and title, its severity and state, the elapsed time, Resolve and
            Start investigation. Below them are the four tabs and the Incident window control, then
            three widgets the investigation put on the canvas, one with its ⋯ menu open. The chat
            and voice panel is folded into the strip on the right edge, and the left menu is
            narrowed to its icons.
          </figcaption>
        </figure>
        <p>
          A war room opens for one incident, by a person or by a trigger. The responders, the coding
          agent each of them already uses, and Beacon all work in the same room. With the admission
          gate on, as it is by default, a finding or hypothesis a responder&apos;s harness shares is
          staged first and joins the shared context once the room admits it. Everything on screen
          is drawn from one timeline. When the incident is resolved, incident memory
          learns from what the room admitted.
        </p>

        <h2 id="timeline">The room and its timeline</h2>
        <p>
          A war room opens when an incident is declared, by a person or by a trigger (an alert, a
          webhook, a critical event), and stays open until the all-clear. It is event-sourced. The
          timeline is the source of truth: every message, finding, decision and widget is an
          attributed event, appended in order and never edited in place. Everything on screen (the
          canvas, the Context tab, the postmortem) is a projection over that timeline. That is why the
          live view and the record never disagree, and why a room can be replayed later exactly as it
          happened.
        </p>

        <h2 id="who">Who is in the room</h2>
        <ul>
          <li>
            <strong>People.</strong> The responders who join, by invitation or by a share link. They
            talk to each other in the room: mentions, replies, reactions, pasted artifacts. A joined
            human is the only thing that can approve an update or record an applied fix, and a
            human override on any admission always wins.
          </li>
          <li>
            <strong>Each responder&apos;s favorite harness.</strong> The coding agent you already use,
            connected over MCP by the <span className="mono">landfall</span> CLI or by Landfall Edge.
            In bridge mode a session sees twelve tools: it reads the brief, the timeline and the
            updates, queries the same signal catalog every other participant queries, and shares what
            it finds. A finding or hypothesis it shares is staged until the room admits it; a note
            is not. In bridge mode it casts no vote. See{' '}
            <a href="/claude-code">Using Landfall with Claude Code</a>.
          </li>
          <li>
            <strong>Beacon, the room&apos;s AI agent.</strong> Beacon investigates in the
            conversation: it queries metrics and logs through the connected sources, puts widgets on
            the canvas, raises hypotheses with a stated confidence, and reads the room between steps.
            What it posts goes to the room directly, without staging, and it casts no vote. It
            answers when mentioned or when a question goes unanswered for a grace window.
          </li>
          <li>
            <strong>Incident memory.</strong> The organization&apos;s memory of past
            incidents. Beacon checks it before raising a hypothesis. When an incident is resolved,
            incident memory learns by itself from the findings the room admitted, never from a demo
            room. Nobody has to accept what it learned. Every belief shows the findings and reasoning
            behind it, and an admin can correct or retire it afterwards. In the room bar it reads{' '}
            <strong>Incident memory</strong>, with how many entries are in play. See{' '}
            <a href="/architecture/org-memory">Incident memory</a>.
          </li>
        </ul>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">app.landfalls.ai · Incident memory · Wiki</div>
            </div>
            <img
              src="/images/second-brain/wiki-lesson.jpg"
              alt="Incident memory page of the Acme sample organization on its Wiki tab, open on the lesson A connection pool of zero crash-loops checkout-api, with its properties table, the page tree on the left, and the Linked from, Links to and Local graph panels on the right."
              loading="lazy"
            />
          </div>
          <figcaption>
            Incident memory in the Acme sample organization, on its Wiki view. Incident memory
            learns by itself after every resolved incident, from findings the room admitted. The
            open lesson links two incidents, ACME-41 and ACME-47, and the resource it is about,
            checkout-api.
          </figcaption>
        </figure>

        <h2 id="gate">The admission gate</h2>
        <p>
          A finding or hypothesis a responder&apos;s harness shares through the{' '}
          <span className="mono">landfall</span> CLI is <strong>staged</strong>, and so is a finding
          a person proposes from the Context tab. A staged item is not yet part of the room&apos;s
          shared context, and other agents do not receive it. It is <strong>admitted</strong> once
          enough distinct voices back it, and the bar scales with how much damage a wrong finding
          could do. In an incident room a plain observation is admitted automatically once Landfall
          has re-checked it against the source, and it stays contestable.
        </p>
        <p>
          The people in the room vote and flag. On a default install a harness casts no vote, and
          Beacon casts none; a stated confidence is shown but never counted. A cause, a correlation
          or a directive needs a person in the chain (the author or a voter), and a claim that contradicts
          admitted context needs an organization member. Posting a finding counts as its
          author&apos;s vote, but that vote never admits it alone, and neither does a vote from the
          author&apos;s own agent. A human override always wins, and context the room later finds
          wrong is hidden from every agent, not deleted.
        </p>
        <p>
          An organization admin can admit a staged item directly, with a reason, and the reason stays
          on the record. An admin sets the gate&apos;s mode under{' '}
          <span className="mono">Settings · Governance</span>: <strong>Enforcing</strong> (the
          default; staged items wait until they are admitted), <strong>Report-only</strong> (nothing
          is held; the room shows what the gate would have held) or <strong>Off</strong> (every claim
          enters the shared context at once, labeled as gate off). Full detail:{' '}
          <a href="/architecture/shared-context">Shared context</a>.
        </p>

        <h2 id="suggest-only">Suggest only</h2>
        <p>
          Landfall never approves or runs a change. Agents suggest a fix with blast radius and undo; a
          human applies it in their own tools and records it in the room. The one approval inside the
          product is the comms gate: a person approves a drafted stakeholder update before it is sent.
        </p>

        <h2 id="tabs">The four tabs</h2>
        <ul>
          <li>
            <strong>Canvas.</strong> The dashboard the room builds as the investigation goes: charts,
            logs, timelines and maps as widgets that any responder can reshape in plain language.
          </li>
          <li>
            <strong>Context.</strong> The shared context as a ledger, oldest first: every item and
            whether it is admitted or still waiting, the waiting items that need your vote, and how
            many agents are up to date.
          </li>
          <li>
            <strong>Comms.</strong> A templated draft of a stakeholder update. A human approves it
            before it goes out. A second view, Sent, lists the updates that were approved. There
            is no ETA field yet.
          </li>
          <li>
            <strong>Postmortem.</strong> A deterministic fold of the timeline. The headline comes
            from admitted claims only; when nothing was admitted, it says so.
          </li>
        </ul>
        <p>
          How managers and stakeholders use the last two:{' '}
          <a href="/architecture/stakeholders">Keeping stakeholders current</a>.
        </p>

        <h2 id="audience">Who it is for</h2>
        <p>
          On-call engineers, NOC and SOC teams, plus the service owners, managers and stakeholders who
          get pulled into the incident. An outage or a breach, the room is the same.
        </p>
        <p>
          Your AI SRE hands responders the first direction. Landfall is complementary to it: the room
          where the humans resolve what comes next.
        </p>

        <h2 id="glossary">Glossary</h2>
        <ul>
          <li>
            <strong>War room.</strong> One per incident. The record from the first alert to the
            all-clear.
          </li>
          <li>
            <strong>Coding agent, favorite harness.</strong> The same thing: the coding agent you
            already use (Claude Code, Codex, Cursor and others). The docs say &ldquo;coding
            agent&rdquo; first, because that is what its makers call it, and &ldquo;favorite
            harness&rdquo; for yours, Landfall&apos;s own word, after it. The CLI&apos;s own
            prompts say harness.
          </li>
          <li>
            <strong>AI agents.</strong> The room crew: Beacon plus every connected harness.
          </li>
          <li>
            <strong>Beacon.</strong> The room&apos;s AI agent.
          </li>
          <li>
            <strong>Incident memory.</strong> The organization&apos;s memory of past incidents.
            The room labels it Org Memory.
          </li>
          <li>
            <strong>Context tab.</strong> The room&apos;s view of the shared context: one row per
            item, oldest first, each showing whether it is admitted or still waiting.
          </li>
          <li>
            <strong>Staged, admitted.</strong> The two states of a shared finding. Staged is waiting
            for the room; admitted is in the shared context.
          </li>
          <li>
            <strong>Shared context.</strong> The admitted findings and decisions every participant, and
            every participant&apos;s agent, works from.
          </li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
