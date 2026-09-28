// specs/20260825-architecture-map (epic #2027, constitution Integration DoD item 1). Setup guide
// for the manual half of the Architecture Map: uploading your own docs/diagrams, viewing what was
// extracted, and correcting it. The automatic half (deriving a map from a connected AWS account +
// GitHub installation, with no uploaded document) is a separate mechanism with its own page —
// /architecture/auto-mapping — and this page cross-links to it rather than re-describing it.
//
// This closes a real dangling link: /integrations/vendor-status-watch.tsx already linked to
// "/integrations/architecture-map" (twice removed — see that file's own `href`) before this page
// existed.
//
// Screenshots pending a deployed walkthrough (T052 in specs/20260825-architecture-map/tasks.md) —
// `screenshot-pending` placeholders below, the same convention CortexXdr.tsx and the other
// screenshot-owing pages in this app use, never a fabricated image.
import React from 'react';
import { OnThisPage } from '../../components/OnThisPage';

export function ArchitectureMapDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Architecture</div>
        <h1>Architecture map</h1>
        <p className="lead">
          Upload the diagrams and docs your organization already has — a topology diagram, a
          README, an infra doc — and Landfall reads them into a structured map of services,
          dependencies, and external systems that every investigation starts with, not something a
          responder has to paste in mid-incident.
        </p>

        <div className="callout tip">
          <span className="callout-label">Secrets are redacted before anything is stored</span>
          Every document is scanned for credentials, tokens, and connection strings before its text
          is kept for matching or display. The redacted text is what regular members and Beacon,
          the room&apos;s AI agent, ever see; the original bytes are retained for an admin to download
          for audit purposes, never shown inline.
        </div>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>An organization admin, to upload a document, correct an entry, or resolve a conflict.</li>
          <li>A document — text, Markdown, PDF, or an image of a diagram — under 5 MiB.</li>
        </ul>

        <h2 id="upload">Uploading a document</h2>
        <ol className="steps">
          <li>
            <h3>Architecture (rail) → Sources → Upload document</h3>
            <p>
              Pick a file, choose which domain it describes (<span className="mono">code</span>,{' '}
              <span className="mono">infrastructure</span>, or <span className="mono">security</span>
              ), and upload. If this document replaces one already on file, name it explicitly as{' '}
              <em>replacing</em> that earlier document — Landfall never guesses "newer version" from
              a filename or a timestamp.
            </p>
            <figure>
              <div className="browser-frame">
                <div className="browser-chrome">
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="dot3" />
                  <div className="url">Architecture → Sources → Upload document</div>
                </div>
                <div className="screenshot-pending">
                  <span className="icon">🖼</span>
                  <span className="label">
                    The upload dialog: a file picker, a domain selector, and the optional "replaces
                    an earlier document" picker.
                  </span>
                </div>
              </div>
              <figcaption>The upload dialog with its file picker, the domain selector and the optional picker for the earlier document this one supersedes.</figcaption>
            </figure>
          </li>
          <li>
            <h3>Redact → extract → land in the map</h3>
            <p>
              A background worker redacts the text, reads it for services, dependencies, and
              external systems, and applies the result to the map — creating a new entry, revising
              one that already exists, or raising a conflict if a human previously corrected it. The
              Sources list reports what happened for each document: what was created or revised, or
              why nothing was (an empty document, or one nothing could be extracted from).
            </p>
          </li>
          <li>
            <h3>A byte-identical re-upload is a no-op</h3>
            <p>
              Uploading the exact same file twice is reported as a duplicate, not processed a second
              time — nothing to extract that Landfall doesn't already have.
            </p>
          </li>
        </ol>

        <h2 id="reading-the-map">Reading the map</h2>
        <p>
          Every member — not only admins — can open Architecture → Map to see every active element
          and dependency: its type, a <span className="mono">confidence</span> of{' '}
          <span className="mono">established</span> or <span className="mono">unconfirmed</span>,
          which document(s) attest to it, and how long ago it was last observed. Content nobody has
          re-confirmed in a while is flagged, so a responder can tell a year-old diagram from
          something re-verified last week rather than treating everything on the map as equally
          current.
        </p>
        <figure>
          <div className="browser-frame">
            <div className="browser-chrome">
              <div className="dot3" />
              <div className="dot3" />
              <div className="dot3" />
              <div className="url">Architecture → Map</div>
            </div>
            <div className="screenshot-pending">
              <span className="icon">🖼</span>
              <span className="label">
                The map view: elements with confidence and staleness badges, a dependency list, and
                an open conflict awaiting resolution.
              </span>
            </div>
          </div>
          <figcaption>The map view: elements with confidence and staleness badges, a dependency list and an open conflict waiting for resolution.</figcaption>
        </figure>

        <h2 id="correcting">Correcting the map</h2>
        <p>
          An admin can edit any element or relationship's title, summary, confidence, or type
          directly, add one by hand with no source document, or remove one entirely. A correction is
          never silently overwritten by a later document: once a human has touched an entry, a
          contradicting re-extraction is raised as a conflict instead — resolved by keeping what's
          on record or accepting the incoming change, your choice, with the previous content still
          on the record either way.
        </p>

        <h2 id="what-beacon-sees">What Beacon sees</h2>
        <p>
          Architecture content reaches Beacon, the room&apos;s AI agent, through the exact same{' '}
          <span className="mono">query_org_memory</span> tool it already uses for institutional
          memory — no separate architecture-specific tool, and connecting nothing here still leaves
          the tool working exactly as it did before. An investigation naming a mapped service
          surfaces its known dependencies unprompted, with the document it came from and how old
          that document is, so the agent never presents year-old architecture as a current fact.
        </p>

        <h2 id="triggering-heading">Opening an incident automatically</h2>
        <p>
          Not applicable here: an uploaded document is a point-in-time reference, not a live signal
          — there is no alert or event for this feature to open an incident from.{' '}
          <a href="/architecture/auto-mapping">Automatic architecture mapping</a> and{' '}
          <a href="/integrations/vendor-status-watch">Vendor Status Watch</a> are the two features
          built on top of this map that do have their own triggering behavior.
        </p>

        <h2 id="automatic-mapping">The automatic counterpart</h2>
        <p>
          This page covers uploading your own documents by hand. An organization that has also
          connected AWS and GitHub gets a second, independent source of map content with no upload
          at all — see <a href="/architecture/auto-mapping">Automatic architecture mapping</a> for
          what that reads and infers, and how the two sources combine (a human correction always
          outranks either one).
        </p>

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
                <td>Who can upload / correct</td>
                <td>Organization admin or owner</td>
              </tr>
              <tr>
                <td>Who can view the map</td>
                <td>Any organization member</td>
              </tr>
              <tr>
                <td>Who can download the original document</td>
                <td>Organization admin or owner only — the redacted text is what everyone else sees</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
