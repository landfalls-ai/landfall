// ArtifactViewer — opens a shared artifact SAFELY (feature 025, US2). HTML/SVG
// active content renders in a LOCKED-DOWN sandboxed iframe (sandbox="" — no
// allow-scripts, no allow-same-origin, no allow-forms, no allow-popups), so an
// uploaded document renders inertly: no script executes with the app session,
// no data/session exfiltration, no escape of the container. Images/PDF render
// inline; text/csv/markdown/json render as ESCAPED text (never
// dangerouslySetInnerHTML); anything else is offered for download.
//
// The bytes come from the core-api safe-fetch endpoint, which ALSO serves a
// deny-all CSP + `nosniff` + `Content-Disposition` (the primary, server-side
// defense). Because that endpoint is bearer-authenticated (no cookie), the web
// fetches it WITH the auth header and views the resulting Blob behind the same
// locked-down sandbox — an inert, opaque-origin render either way.
import React from 'react';
import { Modal } from '../../ds';
import { fetchArtifactBlob } from '../../api';
import type { ArtifactVM } from '../../widgets';
import { participantName } from '../../lib/format';

interface ArtifactViewerProps {
  artifact: ArtifactVM;
  onClose: () => void;
}

export function ArtifactViewer({ artifact, onClose }: ArtifactViewerProps): React.ReactElement {
  const [blobUrl, setBlobUrl] = React.useState<string | null>(null);
  const [text, setText] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let revoked = false;
    let url: string | null = null;
    setBlobUrl(null);
    setText(null);
    setError(null);
    fetchArtifactBlob(artifact.openUrl)
      .then(async (blob) => {
        if (revoked) return;
        if (artifact.safeRenderMode === 'text') {
          // Read + render as escaped text — never as markup.
          setText(await blob.text());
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
  }, [artifact.openUrl, artifact.safeRenderMode]);

  const who = `${participantName({ displayName: artifact.displayName })}${
    artifact.kind === 'guest' ? ' (guest)' : artifact.kind === 'agent' ? ' (agent)' : ''
  }`;

  return (
    <Modal onClose={onClose} title={artifact.filename}>
      <div className="wr-artifact-viewer">
        <div className="wr-artifact-viewer-meta">
          <span className="wr-artifact-avatar" aria-hidden>{artifact.initials}</span>
          <span>Shared by {who}</span>
          <span className="wr-artifact-type">· {artifact.contentType}</span>
        </div>

        {error && <div className="wg-empty">Could not open this artifact: {error}</div>}
        {!error && !blobUrl && text === null && <div className="wg-empty">Loading…</div>}

        {/* Active content (HTML/SVG): a maximally-restricted sandboxed iframe. */}
        {artifact.safeRenderMode === 'sandboxed-iframe' && blobUrl && (
          <iframe
            title={artifact.filename}
            src={blobUrl}
            sandbox=""
            referrerPolicy="no-referrer"
            className="wr-artifact-frame"
          />
        )}

        {/* Images render inline; PDF via <object> (both from the inert Blob). */}
        {artifact.safeRenderMode === 'inline' && blobUrl && (
          artifact.contentType === 'application/pdf' ? (
            <object data={blobUrl} type="application/pdf" className="wr-artifact-frame">
              <a href={blobUrl} download={artifact.filename}>Download {artifact.filename}</a>
            </object>
          ) : (
            <img src={blobUrl} alt={artifact.filename} className="wr-artifact-image" />
          )
        )}

        {/* Text/CSV/Markdown/JSON: escaped text only (React escapes by default). */}
        {artifact.safeRenderMode === 'text' && text !== null && (
          <pre className="wr-artifact-text">{text}</pre>
        )}

        {/* Anything else: a download link (Content-Disposition: attachment). */}
        {artifact.safeRenderMode === 'download' && blobUrl && (
          <a className="wr-artifact-download" href={blobUrl} download={artifact.filename}>
            Download {artifact.filename}
          </a>
        )}
      </div>
    </Modal>
  );
}
