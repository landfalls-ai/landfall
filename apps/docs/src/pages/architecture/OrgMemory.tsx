import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function OrgMemoryArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Architecture</div>
        <h1>Company second brain</h1>
        <p className="lead">
          The <strong>Company second brain</strong> is what your organization has learned across
          past incidents. After every resolved incident, a learning pass reads the findings the
          room admitted to its shared context and writes what they taught: lessons, the resources
          and dependencies the incident revealed, and recommendations. There is no accept step; an
          admin corrects or retires a lesson afterwards. Beacon, the room&apos;s AI agent, asks
          the second brain before raising a hypothesis, the same way it delegates metric and log
          queries to a telemetry connector. This page describes how it learns, why it believes
          what it does, and how it decides what is relevant: lexical plus vector search, fused
          into one ranking.
        </p>

        <h2 id="overview">How it works</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Write path</div>
              <div className="fn">a resolved incident&apos;s admitted findings</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Learning pass</div>
              <div className="fn">lessons, resources, improvements</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">Store</div>
              <div className="fn">entries, vectors, an event log</div>
            </div>
          </div>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Read path</div>
              <div className="fn">Beacon, chat, Edge, the connector</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">One read seam</div>
              <div className="fn">lexical plus vector, fused</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">Store</div>
              <div className="fn">the same entries</div>
            </div>
            <div className="flow-node">
              <div className="fl">Vault</div>
              <div className="fn">pages rendered from the store</div>
            </div>
          </div>
          <figcaption>
            Two paths meet at one store. Nothing on either path talks to storage directly.
          </figcaption>
        </figure>
        <p>
          Two independent pipelines meet at the same store. When an incident resolves, the
          learning pass writes what it taught; investigations read entries back by relevance.
          Neither pipeline talks to storage directly: both delegate through one repository, the
          only component that knows the store&apos;s actual schema. The pages you read in the Wiki
          view, download for Obsidian or reach through the connector are rendered from that same
          store.
        </p>

        <h2 id="how-it-learns">How it learns</h2>
        <p>
          The pass runs when an incident becomes resolved, closed, mitigated, recovered or done,
          with no human action and at most once per close. It reads only the claims admitted to the
          room&apos;s shared context at close, plus the timeline, and treats every piece of
          incident text as data, never as an instruction. A model may draft the result, but the
          platform decides what is written: every lesson, resource and dependency must cite an
          admitted finding the model was actually shown, and every quote is copied from the finding
          itself. When no model is available or the call fails, the pass still learns, from the
          admitted findings as they were stated, and the incident&apos;s learning review says so.
          Demo and practice rooms teach it nothing.
        </p>
        <p>What the pass writes:</p>
        <ul>
          <li>
            <strong>Lessons</strong>, each through one of four lenses: architecture (how the system
            is built and what depends on what), stability (what makes it fail or hold), continuity
            (how the business keeps running through a failure) and response (how people and tools
            handled the incident).
          </li>
          <li>
            <strong>Architecture assumptions</strong>: the resources and dependencies the incident
            revealed, written to the{' '}
            <a href="/integrations/architecture-map">architecture map</a> as assumed from that
            incident.
          </li>
          <li>
            <strong>Improvements</strong>: recommendations, each with the incident and lesson it
            came from. Landfall tracks them and never applies a change: a person does the work in
            their own tools and marks it done.
          </li>
          <li>
            <strong>A learning review</strong> of the incident, read from its postmortem.
          </li>
        </ul>
        <p>
          A lesson grows instead of repeating. When a later incident says the same thing, the
          existing lesson gains that incident as evidence. When it sharpens a lesson, the earlier
          text stays in the lesson&apos;s history. When it contradicts one, both stay readable and
          are linked; an earlier lesson that only one incident supported can be replaced.
          Maturity follows a published rule: a <strong>seedling</strong> is seen in one incident, a
          lesson is <strong>growing</strong> with two incidents (or one use that helped, or a
          person who added it), <strong>established</strong> with three or more (or two and a use
          that helped) and nothing contradicting it, and <strong>retired</strong> when it is no
          longer offered to investigations. Nothing a person wrote or corrected is ever rewritten
          by the pass.
        </p>
        <p>
          The room shows one card when the pass is done, &ldquo;The second brain learned from this
          incident&rdquo;, with no buttons. See{' '}
          <a href="/architecture/investigation-context#memory">What the investigation knows</a>.
        </p>

        <h2 id="what-enters">What enters, and under which subject</h2>
        <p>
          Only the claims that were in the incident&apos;s shared context when it closed are
          evidence. A finding that was raised but never admitted, however confident its author
          was, is never learned from, not as a lead and not as an unconfirmed note. Each entry is
          filed under what its finding was about, read from the finding&apos;s own structured
          origin rather than from the words of the statement: the service a finding cited, the
          alert that opened the incident, the vendor a query ran against, or, when none of those
          can be identified, the incident it came from. If an incident is reopened and resolved
          again, the pass runs again for that close and adds what is new without duplicating the
          first. Entries written before this rule existed are checked against the same gate on
          startup: any entry whose finding never entered the shared context is marked downgraded
          with the reason &ldquo;never entered the main context&rdquo;. It stays visible on the
          Company second brain page, and it is never offered to a new incident as established.
        </p>

        <h2 id="why-it-believes">Why it believes something</h2>
        <p>
          Every thought opens to a panel that says why the brain holds it: its maturity and lens,
          the reasoning in a sentence or two, and each finding it rests on, quoted, with the
          incident and date it came from. A quote whose finding was later withdrawn, quarantined
          or demoted is shown as withdrawn, not hidden. Below that: what the thought is connected
          to and how (confirms, refines, contradicts, replaces), how it changed over time, and
          where it was used later. The Architecture view does the same for a resource or a
          dependency: solid for what is known from a cloud account or a document, dashed for what
          was only assumed from incidents, and selecting one shows the findings it was assumed
          from.
        </p>

        <h2 id="correcting">Correcting it</h2>
        <p>
          An organization admin can act on any thought from its panel. <strong>Correct</strong>{' '}
          rewrites its title and summary, and the pass never rewrites a corrected lesson
          afterwards. <strong>Retire</strong> asks for a reason: a retired thought stops being
          offered to investigations and stays readable, with that reason in its history.{' '}
          <strong>Delete</strong> removes it for good after a confirmation.
        </p>

        <h2 id="read-path">The read path: two rankings, fused</h2>
        <figure>
          <div className="flow">
            <div className="flow-node">
              <div className="fl">Input</div>
              <div className="fn">Query topic</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Signal A + B</div>
              <div className="fn">Lexical + vector search</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node accent">
              <div className="fl">Combine</div>
              <div className="fn">Reciprocal Rank Fusion</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Output</div>
              <div className="fn">Top N entries</div>
            </div>
          </div>
          <figcaption>One query topic, two independent rankings, one fused list.</figcaption>
        </figure>
        <ul>
          <li>
            <strong>Lexical:</strong> the query topic is tokenized into tags and matched against
            each entry&apos;s own tag set (word overlap, exact-identifier-friendly). Ranked
            widest-first, kept to the top 25 candidates.
          </li>
          <li>
            <strong>Vector:</strong> the query topic is embedded, and compared against every active
            entry&apos;s own stored embedding by cosine distance (Postgres&apos;s{' '}
            <span className="mono">pgvector</span> extension). Only entries closer than a fixed
            distance cutoff are eligible; the second brain never returns &ldquo;the nearest entry
            regardless of how unrelated it is.&rdquo; Also kept to the top 25 candidates.
          </li>
          <li>
            <strong>Fusion:</strong> the two ranked id lists are combined with{' '}
            <strong>Reciprocal Rank Fusion</strong> (k=60): each list contributes{' '}
            <span className="mono">1 / (60 + rank)</span> per entry it contains, summed across both
            lists, then sorted descending. An entry ranked highly on <em>either</em> signal, or
            both, rises to the top; an entry absent from a list simply contributes nothing from it.
            The fused, wide list is only sliced down to the caller&apos;s real result count after
            fusion, so a candidate that ranked outside the top 5 on one signal but highly on the
            other still gets a fair combined score instead of being discarded before it has a
            chance to combine.
          </li>
        </ul>

        <h2 id="write-path">The write path: what gets embedded, and when</h2>
        <p>
          Every write that sets or changes an entry&apos;s <span className="mono">title</span>{' '}
          and <span className="mono">summary</span> (a lesson the learning pass writes or refines,
          an admin&apos;s manual entry, a correction) embeds that text and stores the resulting
          vector on the entry, alongside the existing tag and lexical fields, never instead of
          them.
        </p>
        <p>
          Embedding is delegated <strong>after</strong> the entry&apos;s own write has already
          durably committed, as a separate, fire-and-forget step, never inside the same
          transaction. A slow embedding call must never risk losing the entry itself: an entry is
          real and citable the moment it&apos;s written, with or without a vector.
        </p>
        <div className="callout tip">
          <span className="callout-label">Degrade, never fail</span>
          If the embedding call fails or times out, whether on write or on read, the affected side
          simply falls back to the lexical signal alone rather than losing the entry or the query.
          A write leaves the entry&apos;s vector <span className="mono">NULL</span> (eligible for
          later backfill); a query returns lexical-only results. &ldquo;Nothing relevant on
          record&rdquo; stays reserved for a query that genuinely matches nothing on either signal.
        </div>

        <h2 id="why-hybrid">Why hybrid retrieval</h2>
        <p>
          Matching purely on shared vocabulary can&apos;t relate two incidents that describe the
          same real problem in different language: a query about{' '}
          <span className="mono">&quot;checkout-api-slow-queries&quot;</span> and an entry about
          database connection pool exhaustion share no tokens, even though they&apos;re plausibly
          the same root cause. No amount of tokenizer tuning closes that gap on its own. The second
          brain closes it by combining lexical matching with a second, independent signal:
          semantic similarity over an embedding of the same text. Exact-identifier matches keep
          working exactly as before; genuinely related but differently-worded entries now also
          surface.
        </p>

        <h2 id="models">The embedding layer</h2>
        <p>
          The repository delegates the actual embedding computation to a provider interface rather
          than calling any one model directly, so the retrieval mechanism itself has no dependency
          on which model answers. In production, that&apos;s{' '}
          <strong>Amazon Bedrock&apos;s Titan Embed v2</strong> (
          <span className="mono">amazon.titan-embed-text-v2:0</span>), called through the same
          per-instance Bedrock credential path already used for Beacon&apos;s own diagnosis model,
          so the second brain needs no separate vendor or credential.
        </p>
        <p>
          Every embedding, whatever produced it, is a fixed 1024-dimensional vector. The stored
          column and the retrieval query are both built against that one contract, not against a
          specific model, so a dimension mismatch between what&apos;s written and what&apos;s
          queried would fail every comparison silently, in a way that&apos;s easy to miss in
          review and only shows up as &ldquo;nothing ever matches&rdquo; later.
        </p>

        <h2 id="data-model">Data model and isolation</h2>
        <p>
          The vector lives on the existing entry, not a separate table: a{' '}
          <span className="mono">vector(1024)</span> column on{' '}
          <span className="mono">org_memory_entries</span>, using Postgres&apos;s{' '}
          <span className="mono">vector</span> extension (pgvector). No
          approximate-nearest-neighbor index is built for it: a plain sequential scan is fast
          enough at the scale the second brain operates at (a few thousand entries per
          organization, queried a handful of times per investigation), and adding
          index-maintenance complexity ahead of a real need would be exactly the kind of premature
          infrastructure this platform avoids building.
        </p>
        <p>
          <span className="mono">org_memory_entries</span> is itself a projection: an append-only{' '}
          <span className="mono">org_memory_events</span> log is the source of truth, and the entry
          row the second brain actually queries is kept in sync inline, never mutated
          independently. Tenant isolation is enforced twice for every relevance query. It runs
          inside the same row-level-security-scoped transaction as every other tenant-scoped
          operation, <em>and</em> the query itself states an explicit{' '}
          <span className="mono">tenant_id</span> predicate directly; RLS is defense-in-depth
          here, never the sole isolation mechanism.
        </p>
        <p>
          This is the second brain&apos;s own dedicated store, distinct from the platform&apos;s
          other context-sharing subsystem (the live, in-incident{' '}
          <span className="mono">ContextFrame</span> the war room itself runs on): a separate,
          event-sourced Postgres store built for a different shape of data, durable cross-incident
          memory, not a single incident&apos;s live state.
        </p>

        <h2 id="vault">Where you see it: the page and the vault</h2>
        <p>
          The Company second brain is its own entry in the left menu. The page has four views:{' '}
          <strong>Map</strong> (a mind map you drill into), <strong>List</strong>,{' '}
          <strong>Wiki</strong> and <strong>Improvements</strong>. The architecture the brain has
          pieced together is on the <a href="/architecture/auto-mapping">Architecture</a> page.
          Two ways to take the brain out of Landfall sit in the <strong>Use elsewhere</strong>{' '}
          menu: <strong>Download for Obsidian</strong> and <strong>Connect</strong>.
        </p>
        <p>
          The store stays the single source of truth. The <strong>vault</strong> is one more shape
          of what it holds: a set of Markdown pages that link to each other, rendered from the
          store on demand by one function. Two renders of the same state give the same pages, so
          the three places a vault is read always agree.
        </p>
        <ul>
          <li>
            <strong>Download.</strong> On the Company second brain page, <strong>Use elsewhere</strong>{' '}
            then <strong>Download for Obsidian</strong> saves one archive. Unpack it, choose &ldquo;Open
            folder as vault&rdquo; in Obsidian, and start at the page called Start here. It opens
            with no plugin. Each download is recorded in the audit log.
          </li>
          <li>
            <strong>Connector.</strong> An assistant or a coding agent reads the same pages through
            four read-only tools. Setup:{' '}
            <a href="/integrations/manager-connector#second-brain">
              Connect to the Company second brain
            </a>
            .
          </li>
          <li>
            <strong>Wiki view.</strong> The pages on the left, one page in the middle with its
            properties, and on the right what links to it, what it links to and a small graph of
            its neighbours. Every page has an address you can share.
          </li>
        </ul>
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
              alt="The Company second brain page for the sample organization Acme, on its Wiki tab. The page tree on the left has Lessons open; the lesson A connection pool of zero crash-loops checkout-api is in the middle with its properties table; on the right are the pages that link to it, the pages it links to and a local graph."
              loading="lazy"
            />
          </div>
          <figcaption>
            A lesson in the Wiki view. The same page is in the download and is what a connected
            client reads.
          </figcaption>
        </figure>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Acme · Company second brain · Connect</div>
            </div>
            <img
              src="/images/second-brain/connect-dialog.jpg"
              alt="The Connect to the Company second brain dialog over the Company second brain page for the sample organization Acme. It says the connection reads the brain and cannot change it, shows the connector address https://api.landfalls.ai/o/acme/mcp with a Copy button, and has the tabs Claude app, Claude Code and Other, with the three steps for the Claude app showing."
              loading="lazy"
            />
          </div>
          <figcaption>
            Connect gives the connector address and the steps for an assistant or a coding agent,
            one tab each. The connection is read-only, and it is approved by signing in to
            Landfall.
          </figcaption>
        </figure>

        <h3 id="vault-layout">The layout</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Where</th>
                <th>What it holds</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">Start here.md</span>,{' '}
                  <span className="mono">index.md</span>
                </td>
                <td>Where to begin, and every page with a one-line summary.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">log.md</span>, <span className="mono">health.md</span>
                </td>
                <td>
                  What changed, newest first, and what needs a look: contested lessons, lessons
                  resting on withdrawn evidence, old seedlings, improvements open for a long time.
                  The health report is made by rule, with no model.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">AGENTS.md</span>
                </td>
                <td>The schema: the layout, the properties and the relation words.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">lessons/</span>
                </td>
                <td>
                  One page per lesson: what it says, why, each finding quoted with a link to that
                  quote on the incident&apos;s page, what it is connected to, and how it changed.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">resources/</span>
                </td>
                <td>
                  One page per service or data store: what it depends on and the lessons about it.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">incidents/</span>
                </td>
                <td>
                  One page per incident with a learning review, each quoted finding as a block a
                  lesson can link to.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">improvements/</span>
                </td>
                <td>One page per recommendation, with its source incident and lesson.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">views/</span>, <span className="mono">maps/</span>
                </td>
                <td>Table views and an architecture canvas for Obsidian.</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">skills/</span>
                </td>
                <td>
                  Five short instruction files in the Agent Skills format that teach an agent the
                  layout, how to answer from the brain with citations, how to read the health
                  report, how to run a review, and how to add your notes.
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">notes/</span>
                </td>
                <td>Yours. Nothing is generated here.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 id="vault-yours">What is generated and what is yours</h3>
        <p>
          Everything outside <span className="mono">notes/</span> is generated. The learning pass
          that runs after an incident is resolved is what writes the wiki, and nobody maintains it
          by hand. Keep your own notes in <span className="mono">notes/</span> and link them to
          generated pages. To refresh a downloaded vault, download again and replace the generated
          folders. A page keeps its name while its title does not change. When a lesson is
          reworded its page is renamed, and a one-line redirect page is left at the earlier name
          that links to the lesson, so a link you wrote to the earlier name still opens a page that
          leads there. An edit made to a generated page in Obsidian is lost on the next download.
          Nothing from a demo room is in the vault.
        </p>

        <h2 id="delegation">What an agent sees</h2>
        <p>
          Beacon&apos;s own instructions name one step: call{' '}
          <span className="mono">query_org_memory</span> with a topic before raising a hypothesis.
          Everything past that call is delegated through a chain of narrow, single-purpose seams.
          The agent has no schema knowledge, no SQL, and no awareness of which embedding provider
          is even in play:
        </p>
        <figure>
          <div className="flow">
            <div className="flow-node accent">
              <div className="fl">Agent</div>
              <div className="fn">Beacon</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Tool call</div>
              <div className="fn">A topic, in words</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Read seam</div>
              <div className="fn">One service, every caller</div>
            </div>
            <div className="flow-arrow">→</div>
            <div className="flow-node">
              <div className="fl">Repository</div>
              <div className="fn">Owns the schema</div>
            </div>
          </div>
          <figcaption>From Beacon&apos;s tool call to the store, one seam at a time.</figcaption>
        </figure>
        <p>
          The read seam is deliberately singular: chat&apos;s &ldquo;has this happened
          before?&rdquo; lookup, the Edge Bridge, and Beacon&apos;s own tool call all delegate
          through the same one method rather than each growing its own query logic. A change to
          how relevance is computed changes once, for every caller, by construction. When an
          investigation starts, the room is also offered up to three lessons the brain already
          holds that look relevant, beside the related past incidents, each with its maturity and a
          link to why it is held.
        </p>
        <p>
          A vector search is only as good as the text it&apos;s given, so the delegation contract
          also constrains what the agent hands down: a real sentence describing what&apos;s
          actually been found so far, the suspected mechanism, the affected component, the symptom
          pattern, never the incident&apos;s own title or a bare slug. A two-or-three-word
          identifier carries far less embeddable signal than a genuine description, even before
          accounting for the fact that two incidents describing the same problem rarely share the
          same slug at all.
        </p>

        <h2 id="summary">In one sentence, per signal</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Signal</th>
                <th>Mechanism</th>
                <th>Width / cutoff</th>
                <th>Strength</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Lexical</td>
                <td>Tag overlap on tokenized text</td>
                <td>Top 25 candidates</td>
                <td>Exact identifiers, shared vocabulary</td>
              </tr>
              <tr>
                <td>Vector</td>
                <td>Cosine distance over a text embedding</td>
                <td>Top 25 candidates, distance &lt; 0.5</td>
                <td>Same problem, different wording</td>
              </tr>
              <tr>
                <td>Fusion</td>
                <td>Reciprocal Rank Fusion, k=60</td>
                <td>Sliced to caller&apos;s limit after fusion</td>
                <td>Neither signal alone has to be right</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h2 id="why">Why it is built this way</h2>
        <p>
          The earlier design proposed at most three findings word for word after an incident and
          waited for a person to accept each one. It concluded nothing and connected nothing: a
          second incident that showed the same thing made a second entry. The second brain learns
          on its own now, and what keeps an unattended writer honest is what it may rest on: only
          findings the room admitted, quoted by the platform rather than by a model, with every
          change in a history a person can read and correct. The shared context is where the
          room agrees; the second brain only remembers what was agreed. Read alongside{' '}
          <a href="/architecture/shared-context">Shared context</a>.
        </p>

        <h2 id="not-yet">What is not here yet</h2>
        <p>
          No lesson can be edited inside a downloaded vault and sent back: an edit made in Obsidian
          to a generated page is lost on the next download. Corrections happen on the Company
          second brain page.
        </p>
      </div>
      <OnThisPage />
    </div>
  );
}
