// ArtifactCard — feature 115 (US1). A shared artifact rendered INLINE in the
// widget wall, using the exact same visual idiom `WidgetCard` already
// establishes (`wg-card`/`wg-head`/`wg-title`/`wg-body`/`wg-provenance`) —
// not a separate component family, not a popup. Replaces the old
// click-to-open-a-modal row that lived in `ArtifactList`.
//
// Per-format rendering (research.md R2/R3):
//   - `sandboxed-iframe` (HTML/SVG) — the existing locked-down `sandbox=""`
//     iframe, unchanged.
//   - `markdown` — Markdown converted to an HTML string (`markdownToSafeHtml`)
//     and rendered through that SAME sandboxed iframe — Markdown inherits the
//     already-audited HTML-rendering proof rather than a new trust boundary.
//     The decision to treat an artifact as Markdown reads `contentType`
//     directly (not solely the stored `safeRenderMode`), so a HISTORICAL
//     artifact minted before this feature (stamped `safeRenderMode: 'text'`
//     on its immutable event) still renders correctly.
//   - `inline` (image/PDF) — unchanged from `ArtifactViewer`'s own rendering.
//   - `text` (plain/CSV/JSON) — unchanged: escaped `<pre>`, never markup.
//   - `download` — unchanged: a plain download link.
import React from 'react';
import { fetchArtifactBlob } from '../api';
import type { ArtifactVM } from './projectArtifacts';
import { humanArtifactSize } from './projectArtifacts';
import { fmtTime, participantName } from '../lib/format';
import { markdownToBlobUrl } from '../features/warroom/markdownToSafeHtml';
import { pickArtifactRenderMode } from './pickArtifactRenderMode';

interface ArtifactCardProps {
  artifact: ArtifactVM;
}

export function ArtifactCard({ artifact }: ArtifactCardProps): React.ReactElement {
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [text, setText] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const mode = pickArtifactRenderMode(artifact.contentType, artifact.safeRenderMode);

  React.useEffect(() => {
    let revoked = false;
    let url: string | null = null;
    setBlobUrl(null);
    setText(null);
    setError(null);
    fetchArtifactBlob(artifact.openUrl)
      .then(async (blob) => {
        if (revoked) return;
        if (mode === 'text') {
          setText(await blob.text());
          return;
        }
        if (mode === 'markdown') {
          const source = await blob.text();
          if (revoked) return;
          url = markdownToBlobUrl(source);
          setBlobUrl(url);
          return;
        }
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      })
      .catch((e) => !revoked && setError(e instanceof Error ? e.message : 'Failed to load artifact'));
    return () => {
      revoked = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [artifact.openUrl, mode]);

  const who = `${participantName({ displayName: artifact.displayName })}${
    artifact.kind === 'guest' ? ' (guest)' : artifact.kind === 'agent' ? ' (agent)' : ''
  }`;

  return (
    <div className="wg-card" style={{ flex: '1.5 1 340px' }} data-artifact-id={artifact.artifactId}>
      <div className="wg-head">
        <span className="wg-title">{artifact.filename}</span>
        <span className="wg-status wg-status--muted">{humanArtifactSize(artifact.size)}</span>
      </div>
      <div className="wg-body">
        {error && <div className="wg-failed">⚠ Could not open this artifact: {error}</div>}
        {!error && blobUrl === null && text === null && <div className="wg-empty">Loading…</div>}

        {/* Active content (HTML/SVG) and Markdown-rendered-as-HTML both share
            the SAME maximally-restricted sandboxed iframe. */}
        {(mode === 'sandboxed-iframe' || mode === 'markdown') && blobUrl && (
          <iframe
            title={artifact.filename}
            src={blobUrl}
            sandbox=""
            referrerPolicy="no-referrer"
            className="wr-artifact-frame"
          />
        )}

        {mode === 'inline' && blobUrl && (
          artifact.contentType === 'application/pdf' ? (
            <object data={blobUrl} type="application/pdf" className="wr-artifact-frame">
              <a href={blobUrl} download={artifact.filename}>Download {artifact.filename}</a>
            </object>
          ) : (
            <img src={blobUrl} alt={artifact.filename} className="wr-artifact-image" />
          )
        )}

        {mode === 'text' && text !== null && <pre className="wr-artifact-text">{text}</pre>}

        {mode === 'download' && blobUrl && (
          <a className="wr-artifact-download" href={blobUrl} download={artifact.filename}>
            Download {artifact.filename}
          </a>
        )}
      </div>
      <div className="wg-provenance">
        ✦ shared by {who}{artifact.sharedAt ? ` · ${fmtTime(artifact.sharedAt)}` : ''}
      </div>
    </div>
  );
}
