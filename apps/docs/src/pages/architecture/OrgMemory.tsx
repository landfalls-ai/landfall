import React from 'react';

export function OrgMemoryArchitectureDoc(): React.ReactElement {
  return (
    <div className="content-narrow">
      <div className="eyebrow">Architecture</div>
      <h1>Grandbo: memory architecture</h1>
      <p className="lead">
        <strong>Grandbo</strong> is Landfall's institutional memory: a per-organization lake of
        what's been learned across past incidents, extracted only from corroborated findings
        (never raw chatter), plus whatever an admin adds by hand. Beacon, the investigator agent,
        delegates to it before raising a hypothesis, the same way it delegates metric and log
        queries to a telemetry connector rather than reasoning about storage itself. This page
        describes that memory lake's shape and the hybrid retrieval mechanism behind how it
        decides what's relevant: lexical plus vector search, fused into one ranking.
      </p>

      <h2 id="overview">System overview</h2>
      <p>
        Two independent pipelines meet at the same store. Incidents write memory entries as they
        close, and investigations read them back by relevance. Neither pipeline talks to storage
        directly; both delegate through one repository, the only component that knows the store's
        actual schema.
      </p>
      <div className="flow">
        <div className="flow-node">
          <div className="fl">Write path</div>
          <div className="fn">Incident closes</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Extraction</div>
          <div className="fn">Corroborated findings only</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node accent">
          <div className="fl">Memory lake</div>
          <div className="fn">Entries + vectors</div>
        </div>
        <div className="flow-arrow">←</div>
        <div className="flow-node">
          <div className="fl">Read path</div>
          <div className="fn">Beacon's hypothesis step</div>
        </div>
      </div>

      <h2 id="delegation">Delegation: agent code never touches storage</h2>
      <p>
        Beacon's own instructions name one step: call <span className="mono">
          query_org_memory
        </span>{' '}
        with a topic before raising a hypothesis. Everything past that call is delegated through a
        chain of narrow, single-purpose seams. The agent has no schema knowledge, no SQL, and no
        awareness of which embedding provider is even in play:
      </p>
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
      <p>
        The read seam is deliberately singular: chat's "has this happened before?" lookup, the
        Edge Bridge, and Beacon's own tool call all delegate through the same one method rather
        than each growing its own query logic. A change to how relevance is computed changes once,
        for every caller, by construction.
      </p>
      <p>
        A vector search is only as good as the text it's given, so the delegation contract also
        constrains what the agent hands down: a real sentence describing what's actually been
        found so far, the suspected mechanism, the affected component, the symptom pattern, never
        the incident's own title or a bare slug. A two-or-three-word identifier carries far less
        embeddable signal than a genuine description, even before accounting for the fact that two
        incidents describing the same problem rarely share the same slug at all.
      </p>

      <h2 id="why-hybrid">Why hybrid: what pure keyword matching misses</h2>
      <p>
        Grandbo's original mechanism matched entries by tag overlap alone: tokenize the query
        topic, tokenize each entry's title and subject, count shared words. That works when two
        incidents already use the same vocabulary, but it structurally cannot relate two incidents
        that describe the same real problem in different words, because there is no shared token
        to overlap on in the first place. A query topic of{' '}
        <span className="mono">"checkout-api-slow-queries"</span> against an entry about database
        connection pool exhaustion produces zero matches on tags alone, even though the two are
        plausibly the same root cause: nothing in either string overlaps with the other.
      </p>
      <p>
        A pure keyword mechanism cannot close that gap by construction, no matter how the
        tokenizer is tuned. Grandbo closes it by adding a second, independent ranking signal
        (semantic similarity over an embedding of the same text) and combining it with the
        existing lexical ranking rather than replacing it. Exact-identifier matches (the case
        lexical search already handles well) keep working unchanged; genuinely related but
        differently-worded entries now also surface.
      </p>

      <h2 id="read-path">The read path: two rankings, fused</h2>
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
      <ul>
        <li>
          <strong>Lexical:</strong> the query topic is tokenized into tags and matched against
          each entry's own tag set (word overlap, exact-identifier-friendly), the mechanism
          Grandbo has always used. Ranked widest-first, kept to the top 25 candidates.
        </li>
        <li>
          <strong>Vector:</strong> the query topic is embedded, and compared against every active
          entry's own stored embedding by cosine distance (Postgres's <span className="mono">
            pgvector
          </span>{' '}
          extension). Only entries closer than a fixed distance cutoff are eligible; Grandbo never
          returns "the nearest entry regardless of how unrelated it is." Also kept to the top 25
          candidates.
        </li>
        <li>
          <strong>Fusion:</strong> the two ranked id lists are combined with{' '}
          <strong>Reciprocal Rank Fusion</strong> (k=60): each list contributes{' '}
          <span className="mono">1 / (60 + rank)</span> per entry it contains, summed across both
          lists, then sorted descending. An entry ranked highly on <em>either</em> signal, or both,
          rises to the top; an entry absent from a list simply contributes nothing from it. The
          fused, wide list is only sliced down to the caller's real result count after fusion, so a
          candidate that ranked outside the top 5 on one signal but highly on the other still gets
          a fair combined score instead of being discarded before it has a chance to combine.
        </li>
      </ul>

      <h2 id="write-path">The write path: what gets embedded, and when</h2>
      <p>
        Every place an entry's <span className="mono">title</span> and <span className="mono">
          summary
        </span>{' '}
        are written or revised (the automatic write-behind after an incident closes, an admin's
        manual entry, and a correction) embeds that text and stores the resulting vector on the
        entry, alongside the existing tag/lexical fields (never instead of them).
      </p>
      <p>
        Embedding is delegated <strong>after</strong> the entry's own write has already durably
        committed, as a separate, fire-and-forget step, never inside the same transaction. A slow
        embedding call must never risk losing the entry itself: an entry is real and citable the
        moment it's written, with or without a vector.
      </p>
      <div className="callout tip">
        <span className="callout-label">Degrade, never fail</span>
        If the embedding call fails or times out, whether on write or on read, the affected side
        simply falls back to the lexical signal alone rather than losing the entry or the query. A
        write leaves the entry's vector <span className="mono">NULL</span> (eligible for later
        backfill); a query returns lexical-only results. "Nothing relevant on record" stays
        reserved for a query that genuinely matches nothing on either signal.
      </div>

      <h2 id="models">The embedding layer: one interface, two providers</h2>
      <p>
        The repository delegates the actual embedding computation to an{' '}
        <span className="mono">EmbeddingProvider</span> interface rather than calling any one
        model directly. Which concrete provider answers is chosen once, by configuration, not by
        any caller:
      </p>
      <div className="flow">
        <div className="flow-node accent">
          <div className="fl">Interface</div>
          <div className="fn">EmbeddingProvider</div>
        </div>
        <div className="flow-arrow">→</div>
        <div className="flow-node">
          <div className="fl">Local dev</div>
          <div className="fn">Ollama · mxbai-embed-large</div>
        </div>
      </div>
      <div className="flow" style={{ marginTop: -8 }}>
        <div className="flow-node" style={{ visibility: 'hidden' }} aria-hidden="true">
          <div className="fl">spacer</div>
          <div className="fn">spacer</div>
        </div>
        <div className="flow-arrow" style={{ visibility: 'hidden' }} aria-hidden="true">
          →
        </div>
        <div className="flow-node">
          <div className="fl">Production</div>
          <div className="fn">AWS Bedrock · Titan Embed v2</div>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Environment</th>
              <th>Model</th>
              <th>Dimensions</th>
              <th>Call shape</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Local dev</td>
              <td className="mono">mxbai-embed-large</td>
              <td>1024</td>
              <td>
                Ollama's OpenAI-compatible <span className="mono">/embeddings</span> endpoint: the
                same locally-hosted model server Beacon's own chat model already runs against, no
                new infrastructure.
              </td>
            </tr>
            <tr>
              <td>Production (AWS)</td>
              <td className="mono">amazon.titan-embed-text-v2:0</td>
              <td>1024</td>
              <td>
                Amazon Bedrock's <span className="mono">InvokeModel</span>, reusing the same
                per-instance Bedrock credential path already used for the diagnosis model itself,
                so no new vendor.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Both models were chosen to produce the same 1024-dimensional vector deliberately. The
        stored column and the retrieval query are model-agnostic, but a dimension mismatch between
        what's written and what's queried would fail every comparison silently, in a way that's
        easy to miss in review and only shows up as "nothing ever matches" later.
      </p>

      <h2 id="data-model">The memory lake: data model and isolation</h2>
      <p>
        The vector lives on the existing entry, not a separate table: a{' '}
        <span className="mono">vector(1024)</span> column on{' '}
        <span className="mono">org_memory_entries</span>, using Postgres's{' '}
        <span className="mono">vector</span> extension (pgvector). No approximate-nearest-neighbor
        index is built for it: a plain sequential scan is fast enough at the actual scale Grandbo's
        memory lake operates at (a few thousand entries per organization, queried a handful of
        times per investigation), and adding index-maintenance complexity ahead of a real need
        would be exactly the kind of premature infrastructure this platform avoids building.
      </p>
      <p>
        <span className="mono">org_memory_entries</span> is itself a projection: an append-only{' '}
        <span className="mono">org_memory_events</span> log is the source of truth, and the entry
        row Grandbo actually queries is kept in sync inline, never mutated independently. Tenant
        isolation is enforced twice for every relevance query. It runs inside the same
        row-level-security-scoped transaction as every other tenant-scoped operation,{' '}
        <em>and</em> the query itself states an explicit <span className="mono">tenant_id</span>{' '}
        predicate directly; RLS is defense-in-depth here, never the sole isolation mechanism.
      </p>
      <p>
        This is Grandbo's own dedicated store, distinct from the platform's other
        context-sharing subsystem (the live, in-incident <span className="mono">ContextFrame</span>{' '}
        the war room itself runs on): a separate, event-sourced Postgres store built for a
        different shape of data, durable cross-incident memory, not a single incident's live
        state.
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
              <td>Sliced to caller's limit after fusion</td>
              <td>Neither signal alone has to be right</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
