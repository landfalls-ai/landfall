import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function InvestigationContextArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>What the investigation knows</h1>
        <p className="lead">
          An incident starts with whatever the triggering alert carried and whatever Beacon can
          infer. Everything past that, what repository this is about, which component, which
          telemetry source, which time window, which past incident it resembles, is something a
          person tells the room, on purpose, and every agent that joins afterward sees the same
          answer.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">The alert</div>
              <div className="fn">what opened the incident</div>
            </div>
            <div className="flow-node">
              <div className="fl">Attachments</div>
              <div className="fn">six kinds, each attributed</div>
            </div>
            <div className="flow-node">
              <div className="fl">Instructions</div>
              <div className="fn">the organization&apos;s document</div>
            </div>
            <div className="flow-node">
              <div className="fl">Steering</div>
              <div className="fn">a person&apos;s focus for Beacon</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">One brief</div>
              <div className="fn">read through get_brief</div>
            </div>
          </div>
          <figcaption>
            What feeds an investigation. Every input is an event on the incident timeline, and
            every agent reads the result in the same brief. Related past incidents are offered to
            people in the chat, outside the brief.
          </figcaption>
        </figure>
        <p>
          The alert that opened the incident is the starting point. People add to it: they attach
          what the incident is about, an admin keeps the organization&apos;s standing instructions,
          and a member can steer Beacon toward a suspect. Each of these is recorded against the
          person who did it. Beacon and every joined agent then work from the same brief, so a
          late joiner starts from the scope the room already settled.
        </p>

        <h2 id="kinds">Six kinds of context</h2>
        <p>
          A member attaches to the incident from the &ldquo;+&rdquo; control or the
          &ldquo;@&rdquo; picker in the composer. Six kinds of thing can be attached:
        </p>
        <ul>
          <li>
            <strong>Repository.</strong> A connected repository, for code lookups and citations.
          </li>
          <li>
            <strong>Component.</strong> An element from the architecture map, for example a
            service or a queue.
          </li>
          <li>
            <strong>Source.</strong> A connected telemetry source, to narrow what the agent reads.
          </li>
          <li>
            <strong>Time window.</strong> A since/until bound; attaching a new one implicitly
            detaches the previous, since only one is active at a time.
          </li>
          <li>
            <strong>Artifact.</strong> A file already shared into the incident.
          </li>
          <li>
            <strong>Past incident.</strong> A prior incident this one resembles.
          </li>
        </ul>
        <p>
          Attaching or removing any of the six is an incident event, attributed to the member who
          did it, the same way everything else on the timeline is. Attachments render as chips
          above the composer, and the scope chip in the room bar counts them (or names the pinned
          component) and lists them, so the current scope is never more than a click away.
        </p>

        <h2 id="component">What pinning a component changes</h2>
        <p>
          Pinning an architecture component is the highest-leverage attachment. It changes four
          things at once:
        </p>
        <ul>
          <li>
            It becomes an <strong>entity hint</strong>: the component&apos;s own title, read by
            Beacon as what this incident is about.
          </li>
          <li>
            Its <strong>dependencies</strong>, the other components it relies on, are listed in
            the opening prompt as data, so the investigation starts already aware of what could
            have caused a downstream failure.
          </li>
          <li>
            Code lookups use the component&apos;s <strong>confirmed repository mapping</strong>,
            so a code citation resolves to the right repository without Beacon guessing from the
            service name alone.
          </li>
          <li>
            The <strong>signal catalog</strong> handed to any agent working this incident, Beacon
            or a joined coding agent, narrows to the component&apos;s own telemetry.
          </li>
        </ul>
        <p>
          If the component is later deleted from the architecture map, its chip stays and is
          marked stale rather than disappearing silently; scoping falls back to the whole incident
          until someone removes it.
        </p>

        <h2 id="instructions">The organization instructions document</h2>
        <p>
          Under Settings → Investigation, an organization admin maintains an instructions
          document: standing guidance for how Beacon should investigate here, plus optional
          sections scoped to individual architecture components. Every edit is versioned, and
          every version is audited, so what Beacon was told to do is part of the record, not a
          value that silently drifted.
        </p>
        <p>
          The current version of the body is included in every agent&apos;s brief. A
          component&apos;s own section is included only when that component is pinned to the
          incident, so a section written for a payments service does not leak into an incident
          about an unrelated queue.
        </p>

        <h2 id="runbooks">Runbook and dashboard links from the alert</h2>
        <p>
          When the alert that opened the incident carries a runbook or dashboard link, Beacon
          reads it at the start of the investigation, before it runs a single query. The room
          shows a row naming what was read, or, honestly, that it could not be read. A finding
          that draws on the runbook&apos;s content cites it the same way it cites a query or a code
          reference, so a reader can tell what came from the runbook and what Beacon found on its
          own.
        </p>

        <h2 id="steering">Steering the investigation</h2>
        <p>
          Starting an investigation accepts an optional suspicion line, a short field on Start
          investigation asking &ldquo;what do you suspect?&rdquo;. It is not required; an
          investigation starts the same way without one.
        </p>
        <p>
          Once a run is underway, a message that addresses Beacon with a focus, for example
          &ldquo;@Beacon focus on the payments queue&rdquo;, is recorded as a steering event
          attributed to the person who sent it, and the run header shows &ldquo;focused by
          &lt;person&gt; on &lt;focus&gt;&rdquo; for the rest of the room to see. Steering is
          always a person&apos;s decision, recorded against their name, never an agent redirecting
          itself.
        </p>

        <h2 id="memory">The memory loop</h2>
        <p>
          Two things connect an incident to the{' '}
          <a href="/architecture/org-memory">Company second brain</a>: what it learns when the
          incident ends, and what it offers when an investigation starts.
        </p>
        <p>
          When the incident is resolved, a learning pass reads the findings the room admitted to
          its shared context and writes what they taught into the second brain, with no accept
          step. The room then shows one card, &ldquo;The second brain learned from this
          incident&rdquo;. It lists each lesson with what happened to it (new, corroborated,
          refined, contested or superseded), counts the architecture assumptions and the
          improvements, and links to the second brain and to this incident&apos;s learning review
          on its postmortem. The card has no buttons: an admin corrects or retires a lesson
          afterwards, on the second brain&apos;s own page. When nothing new came out of the
          incident, the card says so. Proposal cards from rooms resolved before the second brain
          learned on its own stay in those rooms, read-only.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Acme · Company second brain · Wiki</div>
            </div>
            <img
              src="/images/second-brain/wiki-lesson.jpg"
              alt="The Company second brain page for the sample organization Acme, on its Wiki tab. The lesson A connection pool of zero crash-loops checkout-api is open in the middle with its properties: type lesson, lens stability, maturity established, incident count 3, and the incidents ACME-41 and ACME-47. On the left is the page tree with Lessons open; on the right are the pages it is linked from, the pages it links to and a local graph."
              loading="lazy"
            />
          </div>
          <figcaption>
            A lesson the learning pass wrote, read in the second brain&apos;s Wiki view. Its
            properties name the incidents it rests on.
          </figcaption>
        </figure>
        <p>
          At the start of every investigation, up to three related past incidents are shown as a
          card, labeled plainly as something to test, not as an established match. The same card
          can list up to three lessons the second brain already holds that look relevant, each
          with how far the brain trusts it and a link to why it is held. Related and Not related
          controls record a person&apos;s judgment on each candidate incident, and that judgment
          feeds back into how future incidents get matched, so the room&apos;s own memory gets more
          accurate the more it is used.
        </p>

        <h2 id="where-you-see-it">Where you see it</h2>
        <ul>
          <li>The composer&apos;s &ldquo;+&rdquo; control and the chips above it: attachments.</li>
          <li>The scope chip in the room bar: everything attached, and the sources in play.</li>
          <li>Settings → Investigation: the instructions document and its versions.</li>
          <li>
            The run header and Start investigation: steering. The learned card and the related
            incidents card arrive in the chat.
          </li>
        </ul>

        <h2 id="attribution">What an agent sees</h2>
        <p>
          A joined agent&apos;s brief, read through <code>get_brief</code>, carries the current
          attachments, the instructions body (and a component&apos;s section when that component
          is pinned) and the current focus alongside the rest of the incident&apos;s context. A
          person&apos;s coding agent, Beacon, and anyone who joins the room later all work from the
          identical scope, not three separate guesses at it.
        </p>
        <p>
          An agent reads this scope but cannot set it. Attaching and detaching, steering and the
          Beacon is listening toggle are events only a person can append, so the room&apos;s scope
          stays the people&apos;s call.
        </p>

        <h2 id="why">Why it is built this way</h2>
        <p>
          A model guessing which repository or service an incident is about guesses differently
          for every agent in the room. Making the scope something a person states, once, as an
          attributed event, gives every agent the same answer and puts a name against it. Learning
          only from admitted findings keeps the second brain to what the room actually agreed on.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <p>
          An agent cannot propose an attachment for a person to accept. Today scope is set only by
          the people in the room.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
