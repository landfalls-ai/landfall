import React from 'react';

export function InvestigationContextArchitectureDoc(): React.ReactElement {
  return (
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

      <h2 id="kinds">Six kinds of context</h2>
      <p>
        A member attaches to the incident from a "+" control or the "@" picker in the composer.
        Six kinds of thing can be attached:
      </p>
      <ul>
        <li>
          <strong>Repository.</strong> A connected repository, for code lookups and citations.
        </li>
        <li>
          <strong>Architecture component.</strong> An element from the architecture map, for
          example a service or a queue.
        </li>
        <li>
          <strong>Telemetry source.</strong> A connected source, to narrow what the agent reads.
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

      <h2 id="attribution">One attributed event, the same scope everywhere</h2>
      <p>
        Attaching or removing any of the six is an incident event, attributed to the member who
        did it, the same way everything else on the timeline is. Attachments render as chips
        twice, in a strip at the top of the room and again, compactly, above the composer, so the
        current scope is never a click away.
      </p>
      <p>
        That same event is what every agent reads. A joined agent's brief, read through{' '}
        <code>get_brief</code>, carries the current attachments alongside the rest of the
        incident's context, so a person's coding agent, Beacon, and anyone who joins the room
        later all work from the identical scope, not three separate guesses at it.
      </p>

      <h2 id="component">What pinning a component changes</h2>
      <p>Pinning an architecture component is the highest-leverage attachment. It changes four things at once:</p>
      <ul>
        <li>
          It becomes an <strong>entity hint</strong>: the component's own title, read by Beacon as
          what this incident is about.
        </li>
        <li>
          Its <strong>dependencies</strong>, the other components it relies on, are listed in the
          opening prompt as data, so the investigation starts already aware of what could have
          caused a downstream failure.
        </li>
        <li>
          Code lookups use the component's <strong>confirmed repository mapping</strong>, so a code
          citation resolves to the right repository without Beacon guessing from the service name
          alone.
        </li>
        <li>
          The <strong>signal catalog</strong> handed to any agent working this incident, Beacon or a
          joined coding agent, narrows to the component's own telemetry.
        </li>
      </ul>
      <p>
        If the component is later deleted from the architecture map, its chip stays and is marked
        stale rather than disappearing silently; scoping falls back to the whole incident until
        someone removes it.
      </p>

      <h2 id="instructions">The organization instructions document</h2>
      <p>
        Under Settings → Investigation, an organization admin maintains an instructions document:
        standing guidance for how Beacon should investigate here, plus optional sections scoped to
        individual architecture components. Every edit is versioned, and every version is audited,
        so what Beacon was told to do is part of the record, not a value that silently drifted.
      </p>
      <p>
        The current version of the body is included in every agent's brief. A component's own
        section is included only when that component is pinned to the incident, so a section
        written for a payments service does not leak into an incident about an unrelated queue.
      </p>

      <h2 id="runbooks">Runbook and dashboard links from the alert</h2>
      <p>
        When the alert that opened the incident carries a runbook or dashboard link, Beacon reads
        it at the start of the investigation, before it runs a single query. The room shows a row
        naming what was read, or, honestly, that it could not be read. A finding that draws on the
        runbook's content cites it the same way it cites a query or a code reference, so a reader
        can tell what came from the runbook and what Beacon found on its own.
      </p>

      <h2 id="steering">Steering the investigation</h2>
      <p>
        Starting an investigation accepts an optional suspicion line, a short field on Start
        investigation asking "what do you suspect?". It is not required; an investigation starts
        the same way without one.
      </p>
      <p>
        Once a run is underway, a message that addresses Beacon with a focus, for example "@Beacon
        focus on the payments queue", is recorded as a steering event attributed to the person who
        sent it, and the run header shows "focused by &lt;person&gt; on &lt;focus&gt;" for the rest
        of the room to see. Steering is always a person's decision, recorded against their name,
        never an agent redirecting itself.
      </p>

      <h2 id="memory">The memory loop</h2>
      <p>
        Two things the room learns feed back into the organization's memory rather than staying
        local to one incident.
      </p>
      <p>
        On resolution, and whenever Beacon identifies something durable while investigating, the
        room shows a proposal card: a short statement, with Accept, Edit and Reject, and an
        optional expiry date. Accepting writes an organization-memory entry linked back to this
        incident; rejecting records that too. Beacon never writes memory on its own, only through
        an accepted proposal, and if two people accept the same proposal at once, only one entry
        is written.
      </p>
      <p>
        At the start of every investigation, up to three related past incidents are shown as a
        card, labeled plainly as something to test, not as an established match. Related and Not
        related controls record a person's judgment on each candidate, and that judgment feeds
        back into how future incidents get matched, so the room's own memory gets more accurate
        the more it is used.
      </p>
    </div>
  );
}
