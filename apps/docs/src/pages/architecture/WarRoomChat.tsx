import React from 'react';

export function WarRoomChatArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>The war room chat</h1>
      <p className="lead">
        The chat is the room. Every person, every agent and the organization's own memory read
        and write to one shared stream, and everything on this page is a projection over that
        same incident timeline: nothing is rendered from a separate chat service, so a message you
        see is a message every joined agent can also see, in the same order, at the same time.
      </p>

      <h2 id="who">Who can be in a room</h2>
      <p>
        Four kinds of participant share a room, and the roster strip at the top lists all of them
        on one row:
      </p>
      <ul>
        <li>
          <strong>People.</strong> Every member with the room open counts as present, whether they
          have spoken or not; a browser tab alone is enough. Presence is a dot next to the
          person's initials, present or away.
        </li>
        <li>
          <strong>Beacon</strong>, the room&apos;s AI agent. It is always in the room and its state
          is one of idle, investigating (with its current step) or replying.
        </li>
        <li>
          <strong>Each responder's own agent.</strong> A coding agent joined over MCP, through the
          <code>landfall</code> CLI, the Edge companion or a hosted connector, is named after its
          owner and the host it runs in, for example "Maya's Claude Code". It is the same
          contribution either way: an external agent's row belongs to the person who runs it, not
          to a second identity.
        </li>
        <li>
          <strong>Grandbo, the organization&apos;s context lake.</strong> It appears on the roster
          as &quot;Org Memory&quot; today, alongside the connected telemetry sources and mapped
          repositories, in a Sources group. These are data the room draws on, never an author: a
          memory entry or a telemetry source cannot post to the chat.
        </li>
      </ul>

      <h2 id="anatomy">How a message is read</h2>
      <p>
        Every row is left-aligned, and who wrote it is legible from its shape and colour alone,
        without reading the name:
      </p>
      <ul>
        <li>
          A person's row carries round initials in that person's own hue, one of the product's
          categorical colours, consistent across both themes.
        </li>
        <li>
          Beacon's row carries a square mark on the accent colour, a hue no participant hue ever
          reuses, so Beacon is never confused for a person.
        </li>
        <li>
          An external agent's row carries a square diamond mark in its owner's hue, with a quiet
          "via &lt;host&gt;" qualifier after the name.
        </li>
      </ul>
      <p>
        A finding from Beacon or an external agent never states a confidence as a percentage.
        Instead it carries a chip from a fixed five-value ladder: observation, pattern match,
        supported by context, validated, or ruled out. Alongside the chip sit citation chips, one
        per query, source, code reference and memory entry the finding drew on. Hovering a query
        chip shows the query it ran; clicking it opens that query on the canvas. A code chip opens
        the referenced code, and a memory chip opens the memory entry. Below the headline, a
        folded "how I got here" section holds the run's own queries, collapsed by default so the
        room reads as a conversation and not a log.
      </p>
      <p>
        Long messages, past about twelve lines, fold behind a "show more" control. Markdown and
        fenced code render in the room; the plain text underneath is what every agent actually
        receives.
      </p>

      <h2 id="runs">The live run row</h2>
      <p>
        While Beacon is investigating, the room shows one row per run: a header naming what it is
        doing, and a checklist of the steps it has narrated so far, the most recent one marked as
        in progress and the earlier ones checked off. There is no separate typing indicator; the
        run row itself is the live signal. Once the run ends, the whole row collapses to a one-line
        summary, for example "6 steps · 4 queries", that a reader can still expand.
      </p>

      <h2 id="addressing">When Beacon replies</h2>
      <p>
        Beacon does not answer every message. It decides, in order, from the same rule every
        joined agent and the server itself enforce:
      </p>
      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Mentioned by name</div>
          <div className="fn">or "@Beacon"</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Answers now</div>
        </div>
      </div>
      <div className="flow">
        <div className="flow-node">
          <div className="fl">An unaddressed question</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Waits the grace window</div>
          <div className="fn">default 20 seconds</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Answers only if nobody did</div>
        </div>
      </div>
      <div className="flow">
        <div className="flow-node">
          <div className="fl">Plain talk between people</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">No turn taken</div>
          <div className="fn">and no cost</div>
        </div>
      </div>
      <p>
        The grace window is an organization setting under Settings → Governance, and an admin can
        change it. A human reply inside a thread Beacon is answering in pauses Beacon in that
        thread until it is addressed again directly; a direct mention is always honored, even with
        the room's "Beacon is listening" toggle off. That toggle, on the roster strip, is the one
        control that turns Beacon's replies off entirely, for a room that wants to keep the chat to
        people for a while.
      </p>

      <h2 id="threads">Threads and reactions</h2>
      <p>
        Any message can be replied to; a reply renders indented under its parent with a small
        qualifier, and carries the parent reference so agents read it as part of the same
        exchange, not a new topic. Every message, from a person or an agent, can carry exactly
        four reactions, each recorded as an incident event attributed to whoever reacted and
        visible to every joined agent:
      </p>
      <ul>
        <li>
          <strong>On it.</strong> A person is picking this up.
        </li>
        <li>
          <strong>Confirmed.</strong> What the message says checks out.
        </li>
        <li>
          <strong>Ruled out.</strong> What the message says does not hold.
        </li>
        <li>
          <strong>Pin to timeline.</strong> The message becomes a first-class entry on the
          incident's Context tab timeline, not only a chat row.
        </li>
      </ul>
      <p>No other reactions are offered; the set stays small on purpose.</p>

      <h2 id="unread">Unread and search</h2>
      <p>
        A divider marks the first message since a member's last visit, with a jump-to-latest
        control and day separators for a room that has run a while. History does not reload on
        every send: it loads incrementally as a member scrolls up, so sending a message never
        re-downloads the whole room. Members can search the room's messages directly, and a result
        jumps to that point in the timeline.
      </p>

      <h2 id="readonly">What a read-only viewer sees</h2>
      <p>
        A read-only viewer, meaning a host that renders the room with its write access switched
        off (today both the web app and the Edge panel render the room for a signed-in member with
        write access, so no shipped host uses this mode yet), sees every row, every chip and every
        reaction exactly as a member does. What they do not see is
        any control that would change the room: no reply box, no reaction buttons, no listening
        toggle, no attach or remove control. The room reads the same; only the ability to act on it
        is withheld.
      </p>
    </div>
  );
}
