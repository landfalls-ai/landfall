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
import { fetchArtifactBlob } from '../api/warroom';
import type { ArtifactVM } from './projectArtifacts';
import { humanArtifactSize } from './projectArtifacts';
import { fmtTime } from '../lib/format';
import { attributionLabel } from '../lib/attribution';
import { markdownToBlobUrl } from '../warroom/markdownToSafeHtml';
import { pickArtifactRenderMode } from './pickArtifactRenderMode';
import { CardActions } from '../warroom/CardActions';
import type { WidgetCardChrome } from './WidgetCard';

interface ArtifactCardProps {
  artifact: ArtifactVM;
  /** Feature 20260817-095429: sortable-wall chrome (handle, root attrs, grip). */
  chrome?: WidgetCardChrome;
}

export function ArtifactCard({ artifact, chrome }: ArtifactCardProps): React.ReactElement {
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

  // Feature 20260817-095429 (FR-001): the ONE attribution helper. An artifact
  // uploaded by a member's edge agent carries the MEMBER's name (that is who
  // owns the session) with the agent label, so it reads "jhonny · edge-agent"
  // like every other surface, not a bare "jhonny".
  const who = attributionLabel({
    displayName: artifact.displayName,
    edgeAgentLabel: artifact.edgeAgentLabel,
    kind: artifact.kind,
  });

  // The rendered content, reused verbatim by the Expand overlay: same blob URL,
  // same sandbox="" frame — no new trust boundary (research R9).
  const content = (): React.ReactNode => (
    <>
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
    </>
  );

  const { style: chromeStyle, className: chromeClass, ref: chromeRef, ...chromeData } = chrome?.card ?? {};

  return (
    <div
      className={`wg-card${chromeClass ? ` ${chromeClass}` : ''}`}
      // T040: the basis is a variable, so the wall's container queries can size the card.
      style={{ '--wg-flex': '1.5 1 340px', ...chromeStyle } as React.CSSProperties}
      data-artifact-id={artifact.artifactId}
      ref={chromeRef}
      {...chromeData}
    >
      <div className="wg-head">
        {chrome?.handle && (
          <button type="button" {...(chrome.handle as React.ButtonHTMLAttributes<HTMLButtonElement>)}>
            ⠿
          </button>
        )}
        <span className="wg-title">{artifact.filename}</span>
        <span className="wg-status wg-status--muted">{humanArtifactSize(artifact.size)}</span>
        <CardActions title={artifact.filename} expanded={blobUrl || text !== null ? content : undefined} openUrl={blobUrl} />
      </div>
      <div className="wg-body">{content()}</div>
      <div className="wg-provenance">
        ✦ shared by {who}{artifact.sharedAt ? ` · ${fmtTime(artifact.sharedAt)}` : ''}
      </div>
      {chrome?.grip}
    </div>
  );
}
