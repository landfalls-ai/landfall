import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function WarRoomChatArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>The war room chat</h1>
        <p className="lead">
          The chat is the room. Every person, every agent and the organization&apos;s own memory
          read and write to one shared stream, and everything on this page is a projection over
          that same incident timeline: nothing is rendered from a separate chat service, so a
          message you see is a message every joined agent can also see, in the same order, at the
          same time.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">People</div>
              <div className="fn">in the browser or the Edge app</div>
            </div>
            <div className="flow-node">
              <div className="fl">Beacon</div>
              <div className="fn">the room&apos;s AI agent</div>
            </div>
            <div className="flow-node">
              <div className="fl">Responders&apos; agents</div>
              <div className="fn">joined over MCP</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">Incident timeline</div>
              <div className="fn">one ordered stream of events</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Every reader</div>
              <div className="fn">the room and every joined agent</div>
            </div>
          </div>
          <figcaption>
            Messages, replies and reactions are timeline events. The room renders them; agents read
            the same events.
          </figcaption>
        </figure>
        <p>
          Each row in the chat is one event on the incident timeline, attributed to whoever wrote
          it. The room draws it with a shape that says who wrote it, and agents read the same event
          as text. Beacon decides whether to take a turn from one rule, described under{' '}
          <a href="#addressing">When Beacon replies</a>.
        </p>

        <h2 id="who">Who can be in a room</h2>
        <p>
          Four kinds of participant share a room. The room bar at the top of the chat holds them on
          one row: stacked avatars for people and their agents (a popover lists everyone), one chip
          for Beacon with its state, and a scope chip whose popover lists what is attached and the
          sources the room draws on.
        </p>
        <ul>
          <li>
            <strong>People.</strong> Every member with the room open counts as present, whether
            they have spoken or not; a browser tab alone is enough. Presence is a dot next to the
            person&apos;s initials, present or away.
          </li>
          <li>
            <strong>Beacon</strong>, the room&apos;s AI agent. It is always in the room and its
            state is one of idle, investigating (with its current step) or replying.
          </li>
          <li>
            <strong>Each responder&apos;s own agent.</strong> A coding agent joined over MCP,
            through the <code>landfall</code> CLI, the Edge companion or a hosted connector, is
            named after its owner and the host it runs in, for example &ldquo;Maya&apos;s Claude
            Code&rdquo;. It is the same contribution either way: an external agent&apos;s row
            belongs to the person who runs it, not to a second identity.
          </li>
          <li>
            <strong>The Company second brain.</strong> The scope chip&apos;s sources list labels it
            Org Memory today, with how many memories are in play, alongside the connected
            integrations and mapped repositories. These are data the room draws on, never an
            author: a memory entry or a telemetry source cannot post to the chat.
          </li>
        </ul>

        <h2 id="anatomy">How a message is read</h2>
        <p>
          Every row is left-aligned, and who wrote it is legible from its shape and colour alone,
          without reading the name:
        </p>
        <ul>
          <li>
            A person&apos;s row carries round initials in that person&apos;s own hue, one of the
            product&apos;s categorical colours, consistent across both themes.
          </li>
          <li>
            Beacon&apos;s row carries a square mark on the accent colour, a hue no participant hue
            ever reuses, so Beacon is never confused for a person.
          </li>
          <li>
            An external agent&apos;s row carries a square diamond mark in its owner&apos;s hue,
            with a quiet &ldquo;via &lt;host&gt;&rdquo; qualifier after the name.
          </li>
        </ul>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">War room · chat</div>
            </div>
            <img
              src="/images/mysql/room-card.png"
              alt="Part of a war room chat. A line records that local-harness declared the incident checkout 500s: Unknown column in orders, SEV2, at 10:53 PM. Below it are two rows from local-harness, each with round LH initials, the name and the time: MySQL orders prod is part of this investigation, and Cluster orbstack is part of this investigation, each with a Remove from investigation button."
              loading="lazy"
            />
          </div>
          <figcaption>
            Two rows from one person. local-harness is the member account Landfall&apos;s local
            test harness signs in as, so its rows carry round initials in its own hue.
          </figcaption>
        </figure>
        <p>
          A finding from Beacon or an external agent never states a confidence as a percentage.
          Instead it carries a chip from a fixed five-value ladder: observation, pattern match,
          supported by context, validated, or ruled out. Alongside the chip sit citation chips,
          one per query, source, code reference and memory entry the finding drew on. Hovering a
          query chip shows the query it ran; clicking it opens that query on the canvas. A code
          chip opens the referenced code, and a memory chip opens the memory entry. Below the
          headline, a folded &ldquo;how I got here&rdquo; section holds the run&apos;s own
          queries, collapsed by default so the room reads as a conversation and not a log.
        </p>
        <p>
          Long messages, past about twelve lines, fold behind a &ldquo;show more&rdquo; control.
          Markdown and fenced code render in the room; the plain text underneath is what every
          agent actually receives.
        </p>

        <h2 id="runs">The live run row</h2>
        <p>
          While Beacon is investigating, the room shows one row per run: a header naming what it is
          doing, and a checklist of the steps it has narrated so far, the most recent one marked as
          in progress and the earlier ones checked off. There is no separate typing indicator; the
          run row itself is the live signal. Once the run ends, the whole row collapses to a
          one-line summary, for example &ldquo;6 steps · 4 queries&rdquo;, that a reader can still
          expand.
        </p>

        <h2 id="addressing">When Beacon replies</h2>
        <p>
          Beacon does not answer every message. It decides from the same rule every joined agent
          and the server itself enforce:
        </p>
        <figure>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Mentioned by name</div>
              <div className="fn">or @Beacon</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Answers now</div>
              <div className="fn">even with listening off</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">A question nobody addressed</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Waits the grace window</div>
              <div className="fn">20 seconds by default</div>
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
          <div className="flow">
            <div className="flow-node">
              <div className="fl">A person replies in a thread Beacon is answering</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Beacon pauses in that thread</div>
              <div className="fn">until it is addressed again</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Beacon is listening: off</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Only a direct mention gets a reply</div>
            </div>
          </div>
          <figcaption>
            Each row is one case. A direct mention always wins; everything else waits for people
            first.
          </figcaption>
        </figure>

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
            incident&apos;s Context tab timeline, not only a chat row.
          </li>
        </ul>
        <p>No other reactions are offered; the set stays small on purpose.</p>

        <h2 id="unread">Unread and search</h2>
        <p>
          A divider marks the first message since a member&apos;s last visit, with a
          jump-to-latest control and day separators for a room that has run a while. History does
          not reload on every send: it loads incrementally as a member scrolls up, so sending a
          message never re-downloads the whole room. Members can search the room&apos;s messages
          from the search control in the room bar, and a result jumps to that point in the
          timeline.
        </p>

        <h2 id="settings">Settings</h2>
        <ul>
          <li>
            <strong>The grace window.</strong> Settings → Governance,{' '}
            <strong>Reply to unanswered questions after</strong>, in whole seconds from 0 to 600.
            Left empty, the organization uses the default of 20 seconds. Only an admin can change
            it.
          </li>
          <li>
            <strong>Beacon is listening.</strong> A toggle in the Beacon chip&apos;s popover on the
            room bar, per room. Turning it off stops every reply except to a direct mention, for a
            room that wants to keep the chat to people for a while. Changing it is a person&apos;s
            act, recorded on the timeline.
          </li>
        </ul>

        <h2 id="agents">What an agent sees</h2>
        <p>
          A joined agent reads the same events the room renders: a message as its plain text, a
          reply with the reference to its parent, and a reaction with who made it. A finding or
          hypothesis another responder&apos;s harness shared reaches other agents only once the room
          admits it to the shared context; see{' '}
          <a href="/architecture/shared-context#agents">Shared context</a>.
        </p>

        <h2 id="why">Why it is built this way</h2>
        <p>
          A war room fails when people and agents work from different pictures. Keeping the chat on
          the incident timeline means there is one ordered record, so an agent that joins late
          reads the same conversation a person scrolls back through, and the postmortem folds the
          same events. Beacon waits for people before it answers an unaddressed question, so the
          room stays a conversation between responders with an assistant in it.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <p>
          <strong>A read-only viewer.</strong> A host can render the room with its write access
          switched off. Such a viewer would see every row, every chip and every reaction exactly as
          a member does, and none of the controls that change the room: no reply box, no reaction
          buttons, no listening toggle, no attach or remove control. No shipped host uses this mode
          yet: the web app and the Edge panel both render the room for a signed-in member with
          write access.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
