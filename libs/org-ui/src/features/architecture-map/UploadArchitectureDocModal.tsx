// UploadArchitectureDocModal — specs/20260825-architecture-map (epic #2027),
// T040. specs/20261018-ui-overhaul (T075): the accepted formats are an InfoTip on
// the Document field, "redacted for secrets before anything is stored" stays
// visible, and the warning about replacing an earlier document is a Notice. The upload half of the epic's reachability gap: hits the
// already-shipped `POST /o/:slug/architecture-map/sources` (contracts/
// http-api.md), including the `supersedesSourceId` picker (M9) for "this
// replaces an earlier document" revisions.
//
// Mirrors ApiKeys.tsx's create-form-in-a-modal shape. The base64 conversion
// has no existing precedent in this app (nothing else uploads a raw file
// this way) — `FileReader.readAsDataURL` is used rather than a manual
// `btoa(String.fromCharCode(...))` walk, which risks a call-stack overflow
// on a file anywhere near the 5 MiB server-side cap.
import React, { useState } from 'react';
import { Button, Field, InfoTip, Modal, Notice } from '@landfall/warroom-ui';
import { humanizeApiError } from '../org/apiErrors';
import { useArchitectureSources } from './useArchitectureMap';
import { ARCHITECTURE_DOC_ACCEPT, MAX_ARCHITECTURE_DOC_BYTES, type ArchitectureDomain, type ArchitectureSourceView } from '../../api';

const DOMAIN_OPTIONS: Array<{ value: ArchitectureDomain; label: string }> = [
  { value: 'infrastructure', label: 'Infrastructure' },
  { value: 'code', label: 'Code' },
  { value: 'security', label: 'Security' },
];

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('could not read the file'));
    reader.onload = () => {
      const result = reader.result as string;
      // `data:<mime>;base64,<data>` — only the part after the comma is the
      // base64 payload the server's `dataBase64` field expects.
      const comma = result.indexOf(',');
      resolve(comma === -1 ? result : result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function UploadArchitectureDocModal({
  slug,
  sources,
  allowBusiness = false,
  onClose,
}: {
  slug: string;
  /** specs/20261017-business-process-impact: offer the Business domain (a document about what the
   * organization does, read into business processes). Off, the dialog is exactly as it was. */
  allowBusiness?: boolean;
  /** Only an `origin: 'upload'` source can be named as `supersedesSourceId`
   * (`architecture-map.service.ts`'s own check) — a connected integration's
   * `derived` source is filtered out of the picker below. */
  sources: ArchitectureSourceView[];
  onClose: () => void;
}): React.ReactElement {
  const { upload, uploading } = useArchitectureSources(slug);
  const [file, setFile] = useState<File | null>(null);
  const [domain, setDomain] = useState<ArchitectureDomain>('infrastructure');
  const [supersedesSourceId, setSupersedesSourceId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ status: string } | null>(null);

  const supersedeCandidates = sources.filter((s) => s.origin === 'upload' && s.status !== 'duplicate');

  async function submit(): Promise<void> {
    if (!file) return;
    setError(null);
    if (file.size > MAX_ARCHITECTURE_DOC_BYTES) {
      setError(`"${file.name}" is larger than the ${(MAX_ARCHITECTURE_DOC_BYTES / (1024 * 1024)).toFixed(0)} MiB limit.`);
      return;
    }
    try {
      const dataBase64 = await readFileAsBase64(file);
      const result = await upload({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        dataBase64,
        domain,
        supersedesSourceId: supersedesSourceId || null,
      });
      setDone(result);
    } catch (e) {
      setError(humanizeApiError(e, 'Upload failed.'));
    }
  }

  if (done) {
    return (
      <Modal title="Document received" onClose={onClose} width={440}>
        <p>
          {done.status === 'duplicate'
            ? 'This is identical to a document already on file, so there is nothing new to extract.'
            : "Redacting and reading it now. It'll show up in Sources with what was extracted, usually within a minute."}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Upload an architecture document" onClose={onClose} width={480}>
      <Notice tone="info">The document is redacted for secrets before anything is stored.</Notice>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
        {/* The tip sits after the control, not beside the label: a dialog focuses its first control, and a tip
            that is first opens itself. */}
        <Field label="Document" htmlFor="am-upload-file">
          <div className="am-file">
            <input id="am-upload-file" type="file" accept={ARCHITECTURE_DOC_ACCEPT} disabled={uploading} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <InfoTip label="Accepted documents">Text, Markdown, PDF or image.</InfoTip>
          </div>
        </Field>

        <Field label="Domain">
          <select value={domain} onChange={(e) => setDomain(e.target.value as ArchitectureDomain)} disabled={uploading}>
            {[...DOMAIN_OPTIONS, ...(allowBusiness ? [{ value: 'business' as const, label: 'Business (processes)' }] : [])].map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>

        {supersedeCandidates.length > 0 && (
          <>
            <Field label="Replaces an earlier document (optional)">
              <select value={supersedesSourceId} onChange={(e) => setSupersedesSourceId(e.target.value)} disabled={uploading}>
                <option value="">None, this is a new document</option>
                {supersedeCandidates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.filename ?? s.id}
                  </option>
                ))}
              </select>
            </Field>
            <Notice tone="warning">Pick one only for a revision of that exact document. What the new one drops is treated as removed.</Notice>
          </>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <Button variant="ghost" disabled={uploading} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!file} busy={uploading} onClick={() => void submit()}>
          {uploading ? 'Uploading…' : 'Upload'}
        </Button>
      </div>
    </Modal>
  );
}
