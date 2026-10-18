// specs/20260825-architecture-map (epic #2027, constitution Integration DoD item 1). Setup guide
// for the manual half of the Architecture Map: uploading your own docs and diagrams, viewing
// what was extracted, and correcting it. The automatic half (a map derived from a connected AWS
// account and GitHub installation, with no uploaded document) has its own page,
// /architecture/auto-mapping, and this page links to it rather than re-describing it.
//
// 2026-10-06 (docs structure pass): Integration page template, feature variant. The only
// picture that exists is the upload dialog; the map view and correction steps stay text until
// a capture with a synthetic document exists.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function ArchitectureMapDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Architecture</div>
        <h1>Architecture map</h1>
        <p className="lead">
          Upload the diagrams and docs your organization already has, such as a topology diagram,
          a README or an infrastructure doc, and Landfall reads them into a structured map every
          investigation starts with.
        </p>
        <ul>
          <li>
            <strong>As a source</strong>: Beacon reads the map's services, dependencies and
            external systems while it works an incident. It takes no credential: an admin uploads
            the documents.
          </li>
          <li>
            <strong>As a trigger</strong>: not applicable. A document is not a live signal.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node accent">
            <div className="fl">Document</div>
            <div className="fn">uploaded by an admin</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Redact</div>
            <div className="fn">secrets removed first</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Extract</div>
            <div className="fn">services, dependencies, external systems</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Map</div>
            <div className="fn">correctable by an admin</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Investigation</div>
            <div className="fn">Beacon starts from it</div>
          </div>
        </div>

        <div className="callout tip">
          <span className="callout-label">The automatic counterpart</span>
          An organization that has also connected AWS and GitHub gets a second, independent source
          of map content with no upload at all. See{' '}
          <a href="/architecture/auto-mapping">Automatic architecture mapping</a> for what it reads
          and how the two sources combine (a human correction always outranks both).
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An organization admin, to upload a document, correct an entry or resolve a conflict.</li>
          <li>A document under 5 MiB: text, Markdown, PDF, or an image of a diagram.</li>
        </ul>

        <h2 id="upload">1. Upload a document</h2>
        <ol className="steps">
          <li>
            <h3>Architecture → Sources → Upload document</h3>
            <p>
              In the left menu, open <strong>Architecture</strong>, then the{' '}
              <strong>Sources</strong> tab, and click <strong>Upload document</strong>. Pick a
              file and choose the domain it describes: <span className="mono">Infrastructure</span>{' '}
              (the default), <span className="mono">Code</span> or{' '}
              <span className="mono">Security</span>. Then click <strong>Upload</strong>.
            </p>
            <p>
              If this document replaces one on file, say so explicitly in{' '}
              <strong>Replaces an earlier document (optional)</strong>. Landfall never guesses a
              "newer version" from a filename or timestamp. Content the new revision drops is
              treated as removed.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">app.landfalls.ai · Architecture · Add · Upload document</div>
                </div>
                <img
                  src="/images/architecture-map/upload-dialog.jpg"
                  alt="The Upload an architecture document dialog with no file chosen yet: a note that the document is redacted for secrets before anything is stored, a Document file picker, a Domain select set to Infrastructure, and Cancel and Upload buttons."
                  loading="lazy"
                />
              </div>
              <figcaption>
                The upload dialog before a file is chosen, so <strong>Upload</strong> is still
                greyed out. The <strong>Replaces an earlier document (optional)</strong> picker
                appears only once your organization has an earlier upload on file.
              </figcaption>
            </figure>
          </li>
          <li>
            <h3>Redact, extract, land in the map</h3>
            <p>
              A background worker redacts the text, reads it for services, dependencies and
              external systems, and applies the result to the map: it creates a new entry, revises
              an existing one, or raises a conflict if a person corrected it before. The Sources
              list shows each document's status (<span className="mono">processed</span>,{' '}
              <span className="mono">processed empty</span>, <span className="mono">duplicate</span>{' '}
              or <span className="mono">failed</span>) and how many secrets were redacted from it.
              Click a document to see its redacted text.
            </p>
          </li>
          <li>
            <h3>A byte-identical re-upload is a no-op</h3>
            <p>
              Uploading the exact same file twice is reported as a duplicate and not processed
              again, since there is nothing new to extract.
            </p>
          </li>
        </ol>

        <h2 id="reading-the-map">2. Read the map</h2>
        <p>
          Every member, not only admins, can open <strong>Architecture → Map</strong>. It lists
          open conflicts first, then every element and every relationship. An element row shows
          its type, and a relationship row reads <em>A depends on B</em>. Every row shows a
          confidence of <span className="mono">established</span> or{' '}
          <span className="mono">unconfirmed</span>, the documents it came from (or "added by
          hand"), and when it was last observed. A row nothing has re-observed in 180 days or more
          gets a warning badge, so a responder can tell a year-old diagram from something
          re-verified last week.
        </p>

        <h2 id="correcting">3. Correct the map</h2>
        <p>
          An admin can edit an element's title, summary and confidence (and, for an external
          dependency, whether it is managed or SaaS), add an element or a relationship by hand with
          no source document, or delete one. A corrected row carries a{' '}
          <span className="mono">corrected</span> badge.
        </p>
        <p>
          A correction is never silently overwritten by a later document. Once a person has
          touched an entry, a contradicting re-extraction is raised as a conflict instead. You
          resolve it with <strong>Keep existing</strong> or <strong>Accept incoming</strong>, and
          the previous content stays on the record either way.
        </p>

        <h2 id="business-processes">Business processes</h2>
        <p>
          When your deployment has business impact switched on, the Architecture page gains a{' '}
          <strong>Business</strong> tab. It holds what your organization does, such as Checkout or
          Payroll run, and the systems each one relies on. During an incident the room and the
          manager brief then name the business areas that depend on whatever the incident touches,
          so someone who cannot read a technical finding can still see what is at stake.
        </p>
        <ol>
          <li>
            <strong>Build the list.</strong> An admin can add a process by hand, answer three short
            questions (one process per line), or upload a business document on the Sources tab and
            choose the <strong>Business</strong> domain. A process the document names is read in
            only if the document actually contains its name, and a dependency is linked only to a
            system already on the map.
          </li>
          <li>
            <strong>Link each process to the systems it relies on.</strong> Pick them from the
            list on the process. A process with no links never appears in an incident.
          </li>
          <li>
            <strong>Confirm what was guessed.</strong> Anything that came from a short question or
            an incident is marked <em>inferred (working theory)</em> until an admin confirms it.
          </li>
        </ol>
        <div className="callout">
          <span className="callout-label">How it is labelled</span>
          <ul style={{ margin: 0 }}>
            <li>
              <strong>Affected</strong>: a member of the room reported that this process is
              failing. The report records who said so, and its author can withdraw it.
            </li>
            <li>
              <strong>At risk (working theory)</strong>: the process depends on a system the
              incident touches, and nothing says it is failing yet. It is always shown as a theory.
            </li>
            <li>
              Only an <em>Affected</em> process whose record and links are all confirmed is named in
              the paragraph a manager forwards. Everything else stays inside the room.
            </li>
          </ul>
        </div>
        <h3 id="business-impact-levels">How bad, and for how long</h3>
        <p>
          When you report a process, choose how badly it is affected: <strong>Degraded</strong>,{' '}
          <strong>Partial outage</strong> or <strong>Full outage</strong>. If several people report
          the same process, the room shows the worst level anyone reported. When it works again,
          press <strong>Working again</strong>. Use <strong>Withdraw my report</strong> only when
          the report was a mistake, because withdrawing erases the report, while Working again
          keeps a record that the process was hurt.
        </p>
        <p>
          If the harm began before you reported it, use <strong>It started earlier</strong> to say
          when (5 minutes up to 2 hours ago). The room moves the start, and with it the recovery
          target, back to that time. A start in the future, or more than a day before the incident
          was opened, is refused. The incident's alert counts too: when the alert names a system on
          the map, the processes that depend on it appear as at risk even before anything is on the
          canvas.
        </p>
        <p>
          The room times each reported process from the first report. If the process has a
          recovery target, it also shows when that target falls, for example{' '}
          <em>since 10:02 UTC, recovery target 10:32 UTC</em>, and says so plainly once the target
          has passed. The impact ends when everyone who reported the process says it works again.
          The manager brief shows the same start and target as clock times, and once the impact has
          ended it says whether the target was met. A process that works again is listed in the
          forwarded paragraph as working again, not as affected.
        </p>

        <h3 id="business-impact-slos">Measuring a process with an SLO</h3>
        <p>
          On the Business tab, an admin can say which of your SLOs measures a process, under{' '}
          <strong>Measured by SLO</strong>. When that SLO starts burning its error budget fast
          during an incident (14.4 times the allowed rate over the last hour, or 6 times over the
          last six hours), the incident's room records it once and shows the process as affected,
          citing the SLO. The burn is written into the incident's timeline at that moment, so the
          brief never depends on a reading that has since changed.
        </p>
        <p>
          A new link is a <em>working theory</em>: the process shows as affected, but it is not
          named in the forwarded paragraph. Choose <strong>Mark authoritative</strong> only when the
          SLO really measures that process. Then a fast burn counts as confirmed evidence, the same
          as a member's report.
        </p>

        <h3 id="business-impact-after">After the incident</h3>
        <p>
          If a process is hurt but the room did not list it, choose it under{' '}
          <strong>Something else affected?</strong> and report it. It is marked as not linked to
          anything the incident touched, which is how Landfall learns the map is missing a
          dependency.
        </p>
        <p>
          The post-incident record has a <strong>Business impact</strong> section. It shows each
          affected process, how bad it got at worst, how long it lasted and whether it recovered
          within its target. It also lists what was at risk but never reported hurt, and what was
          hurt without a link. On the Business tab, each process then says how its predictions held
          up over the last closed incidents. A process that was often at risk but never hurt is
          suggested for review, and one hurt without a link is suggested for linking. Nothing is
          changed for you.
        </p>

        <h3 id="business-status">Right now, and keeping the list useful</h3>
        <p>
          The top of the Business tab, under <strong>Right now</strong>, lists every process that
          an open incident shows as affected or at risk. The worst ones come first, each with links
          to its rooms. Admins also see which processes need attention before they can be relied on
          in an incident: no link to any system, no owner, no recovery target, links not yet
          confirmed, or a recovery target longer than the tier usually allows (tier 1 up to 8
          hours, tier 2 up to 72 hours, tier 3 up to two weeks, tier 4 up to a month).
        </p>

        <h3 id="business-impact-updates">Keeping people informed automatically</h3>
        <p>
          On the Business tab, an admin can name channels that should hear about a process, under{' '}
          <strong>Send updates</strong>: a chat channel such as <span className="mono">#exec-updates</span>,
          or an email address. When the process is confirmed affected, changes level, or works
          again, Landfall sends one short update to each of them, with no one having to approve it:
          how bad, since when, the recovery target, the owner and a link to the room. Each change is
          sent once. Only confirmed facts are sent. A process that is only at risk, or a report not
          yet confirmed, sends nothing.
        </p>
        <p>
          Updates go through the same delivery rules as the rest of the incident's messages. In a
          practice room, or when your organization has not switched on real delivery, they are only
          recorded in the room. A paging or ticket channel cannot be subscribed, because those always
          need a person to approve each message.
        </p>

        <h2 id="result">What it looks like</h2>
        <p>
          When Beacon looks up a mapped service in the organization's memory, each architecture
          entry it gets back names the document it came from and its age in days, so its answer in
          the room can say where a dependency comes from and how old that is. When a run is scoped
          to one mapped component, Beacon is also told what that component depends on.
        </p>

        <h2 id="what-beacon-sees">What Beacon can read</h2>
        <p>
          Architecture content reaches Beacon, the room's AI agent, through the same{' '}
          <span className="mono">query_org_memory</span> tool it uses for the organization's
          memory. There is no separate architecture tool, and with nothing uploaded the tool works
          as before. Each entry carries its source document and age, so the agent never presents
          year-old architecture as a current fact. The map is not a signal source and adds nothing
          to <span className="mono">get_signal_catalog</span>; see{' '}
          <a href="/architecture/integrations">Integrations architecture</a> for how the signal
          sources work.
        </p>

        <h2 id="trigger">Opening incidents from the architecture map</h2>
        <p>
          Not applicable: an uploaded document is a point-in-time reference, not a live signal, so
          there is no alert or event to open an incident from.{' '}
          <a href="/integrations/vendor-status-watch">Vendor Status Watch</a> is built on top of
          this map and can open incidents; see{' '}
          <a href="/triggering/vendor-status-watch">its triggering page</a>.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Upload refused?</span>
          <ul style={{ margin: 0 }}>
            <li>The file is larger than 5 MiB. Split it, or upload the part that describes the system.</li>
            <li>
              The type is not on the accepted list in Reference (for example HTML or CSV). Save it
              as text, Markdown or PDF.
            </li>
            <li>The file is empty.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Uploaded, but nothing shows on the map?</span>
          <ul style={{ margin: 0 }}>
            <li>
              Open the Sources tab. A status of <span className="mono">Nothing found</span> means
              nothing could be extracted; click the document to read what Landfall kept.
            </li>
            <li>
              <span className="mono">Failed</span> shows the reason when you click the document.
            </li>
            <li>
              <span className="mono">duplicate</span> means the same file is already on record.
            </li>
          </ul>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Where</td>
                <td>Architecture in the left menu, with the Graph, List and Sources views (and Business, where it is on)</td>
              </tr>
              <tr>
                <td>Accepted types</td>
                <td>
                  <span className="mono">text/plain</span>, <span className="mono">text/markdown</span>,{' '}
                  <span className="mono">application/pdf</span>, <span className="mono">image/png</span>,{' '}
                  <span className="mono">image/jpeg</span>, <span className="mono">image/gif</span>,{' '}
                  <span className="mono">image/webp</span>
                </td>
              </tr>
              <tr>
                <td>Size limit</td>
                <td>5 MiB</td>
              </tr>
              <tr>
                <td>Domains</td>
                <td>Infrastructure, Code, Security</td>
              </tr>
              <tr>
                <td>Who can upload or correct</td>
                <td>Organization admins and owners</td>
              </tr>
              <tr>
                <td>Who can view the map</td>
                <td>Any organization member</td>
              </tr>
              <tr>
                <td>Secrets</td>
                <td>
                  Every document is scanned for credentials, tokens and connection strings before
                  its text is kept. Members and Beacon only ever see the redacted text
                </td>
              </tr>
              <tr>
                <td>Original document</td>
                <td>
                  Kept for audit. Organization admins and owners only can download it with{' '}
                  <strong>Download original</strong>; everyone else sees the redacted text
                </td>
              </tr>
              <tr>
                <td>Remove a document</td>
                <td>Sources, then Delete on the document's row (admins)</td>
              </tr>
              <tr>
                <td>Staleness</td>
                <td>A row not re-observed for 180 days or more is flagged</td>
              </tr>
              <tr>
                <td>Agent access</td>
                <td>
                  Through <span className="mono">query_org_memory</span>; read-only
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
