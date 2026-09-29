import React from 'react';

/**
 * How a war room works: the concepts page.
 *
 * One page that names the parts of a war room in the words the rest of the
 * docs use: the timeline, who is in the room, the admission gate, suggest
 * only, the five tabs, who it is for, and a short glossary. Every claim here
 * is limited to what ships today.
 */
export function ConceptsDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Concepts</div>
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
          it finds. A finding it shares is staged, like any other. See{' '}
          <a href="/claude-code">Using Landfall with Claude Code</a>.
        </li>
        <li>
          <strong>Beacon, the room&apos;s AI agent.</strong> Beacon investigates in the
          conversation: it queries metrics and logs through the connected sources, puts widgets on
          the canvas, raises hypotheses with a stated confidence, and reads the room between steps.
          It answers when mentioned or when a question goes unanswered for a grace window.
        </li>
        <li>
          <strong>Grandbo, the context lake.</strong> The organization&apos;s memory of past
          incidents. Beacon consults it before raising a hypothesis. After an incident, new memory
          is proposed and written only once a human accepts it. See{' '}
          <a href="/architecture/org-memory">Grandbo: memory architecture</a>.
        </li>
      </ul>

      <h2 id="gate">The admission gate</h2>
      <p>
        A finding a person or an agent shares is <strong>staged</strong>. It is not yet part of the
        room&apos;s shared context, and other agents do not receive it. It is{' '}
        <strong>admitted</strong> once enough distinct voices corroborate it, and the bar scales
        with how much damage a wrong finding could do. Agents vote too: an agent&apos;s
        corroboration or contest counts as one voice, like a person&apos;s, and its stated
        confidence is shown but never counted. Humans carry more weight. Anything above a plain
        observation needs a human in the chain (the author or a corroborator), a claim that
        contradicts admitted context needs an organization member, your own agreement on your own
        claim counts for nothing (and neither does your agent&apos;s), and a human override always
        wins. When a human has switched
        autonomous mode on for a room, enough agents agreeing can admit a plain observation on
        their own; root-cause claims and suggested actions always need a human.
      </p>
      <p>
        An organization admin can admit a staged item directly, with a reason, and the reason stays
        on the record. The gate has three modes: <strong>on</strong> (staged items wait until
        admitted), <strong>shadow</strong> (nothing is held; the room shows what would have been
        held) and <strong>off</strong>. It is on by default. Full detail:{' '}
        <a href="/architecture/shared-context">Shared context</a>.
      </p>

      <h2 id="suggest-only">Suggest only</h2>
      <p>
        Landfall never approves or runs a change. Agents suggest a fix with blast radius and undo; a
        human applies it in their own tools and records it in the room. The one approval inside the
        product is the comms gate: a person approves a drafted stakeholder update before it is sent.
      </p>

      <h2 id="tabs">The five tabs</h2>
      <ul>
        <li>
          <strong>Canvas.</strong> The dashboard the room builds as the investigation goes: charts,
          logs, timelines and maps as widgets that any responder can reshape in plain language.
        </li>
        <li>
          <strong>Context.</strong> The shared context: what has been admitted, what is staged, and
          whose harness is working from the current picture.
        </li>
        <li>
          <strong>Comms.</strong> A templated draft of a stakeholder update. A human approves it
          before it goes out.
        </li>
        <li>
          <strong>Status.</strong> Severity, status, how long the room has been open, update and
          finding counts, and who on call has joined. There is no ETA field yet.
        </li>
        <li>
          <strong>Postmortem.</strong> A deterministic fold of the timeline. The headline comes
          from admitted claims only; when nothing was admitted, it says so.
        </li>
      </ul>
      <p>
        How managers and stakeholders use the last three:{' '}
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
          <strong>Favorite harness, coding agent.</strong> The same thing. Your favorite harness is
          the coding agent you already use (Claude Code, Codex, Cursor and others). The docs say
          &ldquo;coding agent&rdquo; for the software and &ldquo;favorite harness&rdquo; for yours.
        </li>
        <li>
          <strong>AI agents.</strong> The room crew: Beacon plus every connected harness.
        </li>
        <li>
          <strong>Beacon.</strong> The room&apos;s AI agent.
        </li>
        <li>
          <strong>Grandbo, Org Memory, the context lake.</strong> One thing under three names.
          Grandbo is its name, <strong>Org Memory</strong> is its label on the room&apos;s roster,
          and &ldquo;the context lake&rdquo; is what it is: the organization&apos;s memory of past
          incidents.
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
  );
}
