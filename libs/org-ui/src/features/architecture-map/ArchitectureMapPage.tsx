// ArchitectureMapPage — specs/20260825-architecture-map (epic #2027), T039/
// T040/T048. The reachability gap the epic was left open for: before this,
// an org admin had no way to upload an architecture document except a direct
// API call, and no member had any way to see, correct, or resolve a conflict
// in what the investigation already draws on (`OrgMemoryReadService`'s
// architecture merge, shipped in #2201).
//
// Layout mirrors GrandboPage.tsx (the closest existing precedent: a
// member-read/admin-write knowledge surface with inline correction) crossed
// with ApiKeys.tsx's create-then-list shape for the upload flow. Two
// in-page sections — Map (elements/relationships/conflicts) and Sources
// (the ingestion report) — a plain `useState` tab, not a URL param: this
// page is itself already one dashboard tab (`?tab=architecture`), and
// neither section needs to be independently linkable.
import React, { useMemo, useState } from 'react';
import { Badge, Button, SectionLabel, type Tone } from '@landfall/warroom-ui';
import { ApiErrorNotice, SkeletonLines } from '../org/apiErrors';
import { useArchitectureMap, useArchitectureSources } from './useArchitectureMap';
import { UploadArchitectureDocModal } from './UploadArchitectureDocModal';
import { BusinessProcessesSection } from './BusinessProcessesSection';
import { useBusinessProcesses } from './useBusinessProcesses';
import {
  architectureAgeDays,
  downloadArchitectureSource,
  getArchitectureSource,
  type ArchitectureConflictView,
  type ArchitectureElementType,
  type ArchitectureElementView,
  type ArchitectureExternalKind,
  type ArchitectureRelationshipView,
  type ArchitectureSourceStatus,
  type ArchitectureSourceView,
} from '../../api';
import './architecture-map.css';

/** US5 (FR-019/FR-020): a document's own age is the highest-value staleness
 * signal, and the spec deliberately sets no hard cutoff ("a year" is
 * illustrative, spec.md User Story 5). 180 days is this page's own choice of
 * where "worth flagging" starts — half a year with nothing re-attesting the
 * content is old enough that a responder should know before treating it as
 * current. */
const STALE_AFTER_DAYS = 180;

function ageDaysOf(row: { lastObservedAt: string }): number {
  return architectureAgeDays(row.lastObservedAt);
}

function StalenessBadge({ ageDays }: { ageDays: number }): React.ReactElement {
  const stale = ageDays >= STALE_AFTER_DAYS;
  return (
    <Badge small tone={stale ? 'warning' : 'neutral'} title={stale ? 'Nothing has re-observed this in a while — treat it as a hint, not a current fact.' : undefined}>
      {ageDays === 0 ? 'observed today' : `observed ${ageDays}d ago`}
    </Badge>
  );
}

export function confidenceTone(confidence: string): Tone {
  return confidence === 'established' ? 'success' : 'neutral';
}

const ELEMENT_TYPE_LABEL: Record<ArchitectureElementType, string> = {
  service: 'Service',
  component: 'Component',
  data_store: 'Data store',
  external_dependency: 'External dependency',
};

const SOURCE_STATUS_TONE: Record<ArchitectureSourceStatus, Tone> = {
  pending: 'neutral',
  processing: 'accent',
  processed: 'success',
  processed_empty: 'warning',
  duplicate: 'neutral',
  failed: 'danger',
};

function sourceTitle(source: ArchitectureSourceView): string {
  if (source.origin === 'derived') return source.redactedSummary ?? 'connected integration';
  return source.filename ?? 'untitled document';
}

/** Every element/relationship carries `sourceIds` — this page resolves them
 * to a short, human title once per render rather than round-tripping per
 * row (the sources list is already loaded for the Sources section). */
function useSourceTitleLookup(sources: ArchitectureSourceView[]): (sourceIds: string[]) => string[] {
  const byId = useMemo(() => new Map(sources.map((s) => [s.id, sourceTitle(s)])), [sources]);
  return (sourceIds) => sourceIds.map((id) => byId.get(id) ?? 'a document since removed');
}

function ElementEditForm({
  element,
  onSave,
  onCancel,
  busy,
}: {
  element: ArchitectureElementView;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
  busy: boolean;
}): React.ReactElement {
  const [title, setTitle] = useState(element.title);
  const [summary, setSummary] = useState(element.summary);
  const [confidence, setConfidence] = useState(element.confidence);
  const [externalKind, setExternalKind] = useState<ArchitectureExternalKind | ''>(element.externalKind ?? '');

  return (
    <div className="am-row am-row--edit">
      <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="Title" />
      <textarea value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={2} placeholder="Summary" />
      <div className="am-row-fields">
        <label className="am-field">
          <span className="ds-label">Confidence</span>
          <select value={confidence} onChange={(e) => setConfidence(e.target.value as typeof confidence)} disabled={busy}>
            <option value="established">established</option>
            <option value="unconfirmed">unconfirmed</option>
          </select>
        </label>
        {element.elementType === 'external_dependency' && (
          <label className="am-field">
            <span className="ds-label">External kind</span>
            <select value={externalKind} onChange={(e) => setExternalKind(e.target.value as ArchitectureExternalKind | '')} disabled={busy}>
              <option value="">(unspecified)</option>
              <option value="managed">managed</option>
              <option value="saas">saas</option>
            </select>
          </label>
        )}
      </div>
      <div className="am-row-actions">
        <Button
          variant="primary"
          small
          disabled={busy || !title.trim()}
          onClick={() =>
            onSave({
              title: title.trim(),
              summary: summary.trim(),
              confidence,
              ...(element.elementType === 'external_dependency' ? { externalKind: externalKind || null } : {}),
            })
          }
        >
          Save
        </Button>
        <Button variant="ghost" small disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ElementRow({
  element,
  sourceTitles,
  isAdmin,
  onSave,
  onDelete,
  busy,
}: {
  element: ArchitectureElementView;
  sourceTitles: string[];
  isAdmin: boolean;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onDelete: () => Promise<void>;
  busy: boolean;
}): React.ReactElement {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  if (editing) {
    return (
      <ElementEditForm
        element={element}
        busy={busy}
        onCancel={() => setEditing(false)}
        onSave={async (patch) => {
          await onSave(patch);
          setEditing(false);
        }}
      />
    );
  }

  return (
    <div className="am-row" data-testid="architecture-element-row">
      <div className="am-row-main">
        <div className="am-row-title">
          <b>{element.title}</b>
          <Badge small>{ELEMENT_TYPE_LABEL[element.elementType]}</Badge>
          {element.externalKind && <Badge small>{element.externalKind}</Badge>}
        </div>
        <span className="ds-muted am-row-summary">{element.summary}</span>
      </div>
      <div className="am-row-badges">
        <Badge small tone={confidenceTone(element.confidence)}>
          {element.confidence}
        </Badge>
        <StalenessBadge ageDays={ageDaysOf(element)} />
        {element.humanCorrected && (
          <Badge small tone="accent" title="A human has corrected this entry; extraction will conflict rather than silently overwrite it">
            corrected
          </Badge>
        )}
      </div>
      <div className="am-row-sources ds-mono ds-muted" title={sourceTitles.join(', ')}>
        {sourceTitles.length === 0 ? 'added by hand' : `from: ${sourceTitles.join(', ')}`}
      </div>
      {isAdmin && (
        <div className="am-row-actions">
          <Button variant="ghost" small disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </Button>
          {confirmingDelete ? (
            <>
              <Button
                variant="danger"
                small
                disabled={busy}
                onClick={async () => {
                  await onDelete();
                  setConfirmingDelete(false);
                }}
              >
                Confirm delete
              </Button>
              <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(true)}>
              Delete
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function RelationshipRow({
  relationship,
  elementTitleById,
  sourceTitles,
  isAdmin,
  onDelete,
  busy,
}: {
  relationship: ArchitectureRelationshipView;
  elementTitleById: Map<string, string>;
  sourceTitles: string[];
  isAdmin: boolean;
  onDelete: () => Promise<void>;
  busy: boolean;
}): React.ReactElement {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const from = elementTitleById.get(relationship.fromElementId) ?? relationship.fromElementId;
  const to = elementTitleById.get(relationship.toElementId) ?? relationship.toElementId;
  return (
    <div className="am-row" data-testid="architecture-relationship-row">
      <div className="am-row-main">
        <span>
          <b>{from}</b> depends on <b>{to}</b>
        </span>
      </div>
      <div className="am-row-badges">
        <Badge small tone={confidenceTone(relationship.confidence)}>
          {relationship.confidence}
        </Badge>
        <StalenessBadge ageDays={ageDaysOf(relationship)} />
        {relationship.humanCorrected && (
          <Badge small tone="accent">
            corrected
          </Badge>
        )}
      </div>
      <div className="am-row-sources ds-mono ds-muted" title={sourceTitles.join(', ')}>
        {sourceTitles.length === 0 ? 'added by hand' : `from: ${sourceTitles.join(', ')}`}
      </div>
      {isAdmin &&
        (confirmingDelete ? (
          <div className="am-row-actions">
            <Button
              variant="danger"
              small
              disabled={busy}
              onClick={async () => {
                await onDelete();
                setConfirmingDelete(false);
              }}
            >
              Confirm delete
            </Button>
            <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <div className="am-row-actions">
            <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(true)}>
              Delete
            </Button>
          </div>
        ))}
    </div>
  );
}

function ConflictRow({
  conflict,
  elementTitleById,
  onResolve,
  busy,
}: {
  conflict: ArchitectureConflictView;
  elementTitleById: Map<string, string>;
  onResolve: (resolution: 'keep_existing' | 'accept_incoming') => Promise<void>;
  busy: boolean;
}): React.ReactElement {
  const label = elementTitleById.get(conflict.targetId) ?? conflict.targetId;
  const absent = 'absent' in conflict.incomingSnapshot && conflict.incomingSnapshot.absent === true;
  return (
    <div className="am-conflict">
      <div>
        <b>{label}</b>{' '}
        <span className="ds-muted">
          {absent
            ? '— a newer document no longer mentions this; keep it, or accept that it is gone'
            : `— a newer ${conflict.targetType} disagrees with what's on record`}
        </span>
      </div>
      <div className="am-row-actions">
        <Button variant="outline" small disabled={busy} onClick={() => onResolve('keep_existing')}>
          Keep existing
        </Button>
        <Button variant="primary" small disabled={busy} onClick={() => onResolve('accept_incoming')}>
          Accept incoming
        </Button>
      </div>
    </div>
  );
}

function AddElementForm({ onCreate, busy }: { onCreate: (input: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string }) => Promise<void>; busy: boolean }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [elementType, setElementType] = useState<ArchitectureElementType>('service');
  const [elementKey, setElementKey] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');

  if (!open) {
    return (
      <Button variant="outline" small onClick={() => setOpen(true)}>
        Add element
      </Button>
    );
  }

  return (
    <div className="am-row am-row--edit">
      <div className="am-row-fields">
        <label className="am-field">
          <span className="ds-label">Type</span>
          <select value={elementType} onChange={(e) => setElementType(e.target.value as ArchitectureElementType)} disabled={busy}>
            {Object.entries(ELEMENT_TYPE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="am-field">
          <span className="ds-label">Key</span>
          <input value={elementKey} onChange={(e) => setElementKey(e.target.value)} disabled={busy} placeholder="checkout-service" />
        </label>
      </div>
      <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} placeholder="Title" />
      <textarea value={summary} onChange={(e) => setSummary(e.target.value)} disabled={busy} rows={2} placeholder="Summary" />
      <div className="am-row-actions">
        <Button
          variant="primary"
          small
          disabled={busy || !elementKey.trim() || !title.trim()}
          onClick={async () => {
            await onCreate({ elementType, elementKey: elementKey.trim(), title: title.trim(), summary: summary.trim() });
            setElementKey('');
            setTitle('');
            setSummary('');
            setOpen(false);
          }}
        >
          Add
        </Button>
        <Button variant="ghost" small disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function AddRelationshipForm({
  elements,
  onCreate,
  busy,
}: {
  elements: ArchitectureElementView[];
  onCreate: (input: { fromElementId: string; toElementId: string }) => Promise<void>;
  busy: boolean;
}): React.ReactElement | null {
  const [open, setOpen] = useState(false);
  const [fromElementId, setFromElementId] = useState('');
  const [toElementId, setToElementId] = useState('');

  if (elements.length < 2) return null;

  if (!open) {
    return (
      <Button variant="outline" small onClick={() => setOpen(true)}>
        Add relationship
      </Button>
    );
  }

  return (
    <div className="am-row am-row--edit">
      <div className="am-row-fields">
        <label className="am-field">
          <span className="ds-label">Depends on</span>
          <select value={fromElementId} onChange={(e) => setFromElementId(e.target.value)} disabled={busy}>
            <option value="">(choose)</option>
            {elements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        <label className="am-field">
          <span className="ds-label">&nbsp;</span>
          <select value={toElementId} onChange={(e) => setToElementId(e.target.value)} disabled={busy}>
            <option value="">(choose)</option>
            {elements.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="am-row-actions">
        <Button
          variant="primary"
          small
          disabled={busy || !fromElementId || !toElementId || fromElementId === toElementId}
          onClick={async () => {
            await onCreate({ fromElementId, toElementId });
            setFromElementId('');
            setToElementId('');
            setOpen(false);
          }}
        >
          Add
        </Button>
        <Button variant="ghost" small disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function SourceRow({ slug, source, isAdmin, onDelete, busy }: { slug: string; source: ArchitectureSourceView; isAdmin: boolean; onDelete: () => Promise<void>; busy: boolean }): React.ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<{ redactedText: string | null; failureReason: string | null } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function toggleExpanded(): Promise<void> {
    const next = !expanded;
    setExpanded(next);
    if (next && !detail) {
      setLoadingDetail(true);
      try {
        const full = await getArchitectureSource(slug, source.id);
        setDetail({ redactedText: full.redactedText, failureReason: full.failureReason });
      } finally {
        setLoadingDetail(false);
      }
    }
  }

  async function download(): Promise<void> {
    setDownloading(true);
    setDownloadError(null);
    try {
      const { blob, filename } = await downloadArchitectureSource(slug, source.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <div className="am-row" data-testid="architecture-source-row">
        <button type="button" className="am-source-title" onClick={() => void toggleExpanded()} aria-expanded={expanded}>
          <b>{sourceTitle(source)}</b>
          <span className="ds-muted"> — {source.domain}</span>
        </button>
        <div className="am-row-badges">
          <Badge small tone={SOURCE_STATUS_TONE[source.status]}>
            {source.status.replace('_', ' ')}
          </Badge>
          {source.secretsRedactedCount > 0 && (
            <Badge small title="Secrets found in this document were redacted before anything was stored">
              {source.secretsRedactedCount} redacted
            </Badge>
          )}
          {source.supersedesSourceId && <Badge small>revision</Badge>}
        </div>
        <span className="ds-mono ds-muted">
          {source.uploadedByName ? `uploaded by ${source.uploadedByName}` : 'connected integration'} · {new Date(source.createdAt).toLocaleDateString()}
        </span>
        <div className="am-row-actions">
          {isAdmin && source.objectKey && (
            <Button variant="ghost" small disabled={downloading} onClick={() => void download()}>
              {downloading ? 'Downloading…' : 'Download original'}
            </Button>
          )}
          {isAdmin &&
            (confirmingDelete ? (
              <>
                <Button
                  variant="danger"
                  small
                  disabled={busy}
                  onClick={async () => {
                    await onDelete();
                    setConfirmingDelete(false);
                  }}
                >
                  Confirm delete
                </Button>
                <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button variant="ghost" small disabled={busy} onClick={() => setConfirmingDelete(true)}>
                Delete
              </Button>
            ))}
        </div>
      </div>
      {downloadError && <div className="ds-error">{downloadError}</div>}
      {expanded && (
        <div className="am-source-detail">
          {loadingDetail && <SkeletonLines count={2} />}
          {!loadingDetail && detail?.failureReason && <p className="ds-error">{detail.failureReason}</p>}
          {!loadingDetail && detail?.redactedText && <pre className="am-source-text">{detail.redactedText}</pre>}
          {!loadingDetail && !detail?.redactedText && !detail?.failureReason && (
            <p className="ds-muted">Nothing extracted from this document yet.</p>
          )}
        </div>
      )}
    </>
  );
}

function MapSection({ slug, isAdmin, sources }: { slug: string; isAdmin: boolean; sources: ArchitectureSourceView[] }): React.ReactElement {
  const { map, isLoading, error, correctElement, correctRelationship, createElement, createRelationship, resolveConflict, saving } = useArchitectureMap(slug);
  const resolveTitles = useSourceTitleLookup(sources);
  const elementTitleById = useMemo(() => new Map(map.elements.map((e) => [e.id, e.title])), [map.elements]);

  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load the architecture map." what="the architecture map" />;

  return (
    <div>
      {map.conflicts.length > 0 && (
        <section className="am-section">
          <SectionLabel className="ds-label--eyebrow">{map.conflicts.length} open conflict{map.conflicts.length === 1 ? '' : 's'}</SectionLabel>
          <div className="am-conflicts">
            {map.conflicts.map((c) => (
              <ConflictRow key={c.id} conflict={c} elementTitleById={elementTitleById} busy={saving} onResolve={(resolution) => resolveConflict(c.id, resolution).then(() => undefined)} />
            ))}
          </div>
        </section>
      )}

      <section className="am-section">
        <div className="am-section-head">
          <SectionLabel className="ds-label--eyebrow">Elements ({map.elements.length})</SectionLabel>
          {isAdmin && <AddElementForm busy={saving} onCreate={(input) => createElement(input).then(() => undefined)} />}
        </div>
        {map.elements.length === 0 && <p className="ds-muted">Nothing on the map yet — upload a document or add one by hand.</p>}
        <div className="am-rows">
          {map.elements.map((el) => (
            <ElementRow
              key={el.id}
              element={el}
              sourceTitles={resolveTitles(el.sourceIds)}
              isAdmin={isAdmin}
              busy={saving}
              onSave={(patch) => correctElement(el.id, patch).then(() => undefined)}
              onDelete={() => correctElement(el.id, { status: 'deleted' }).then(() => undefined)}
            />
          ))}
        </div>
      </section>

      <section className="am-section">
        <div className="am-section-head">
          <SectionLabel className="ds-label--eyebrow">Relationships ({map.relationships.length})</SectionLabel>
          {isAdmin && <AddRelationshipForm elements={map.elements} busy={saving} onCreate={(input) => createRelationship(input).then(() => undefined)} />}
        </div>
        {map.relationships.length === 0 && <p className="ds-muted">No dependencies recorded yet.</p>}
        <div className="am-rows">
          {map.relationships.map((rel) => (
            <RelationshipRow
              key={rel.id}
              relationship={rel}
              elementTitleById={elementTitleById}
              sourceTitles={resolveTitles(rel.sourceIds)}
              isAdmin={isAdmin}
              busy={saving}
              onDelete={() => correctRelationship(rel.id, { status: 'deleted' }).then(() => undefined)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function SourcesSection({ slug, isAdmin, businessEnabled }: { slug: string; isAdmin: boolean; businessEnabled: boolean }): React.ReactElement {
  const { sources, isLoading, error, remove, removing } = useArchitectureSources(slug);
  const [uploadOpen, setUploadOpen] = useState(false);

  return (
    <div>
      <div className="am-section-head">
        <SectionLabel className="ds-label--eyebrow">Sources ({sources.length})</SectionLabel>
        {isAdmin && (
          <Button variant="primary" small onClick={() => setUploadOpen(true)}>
            Upload document
          </Button>
        )}
      </div>
      {isLoading && <SkeletonLines count={3} />}
      {error ? <ApiErrorNotice error={error} fallback="Could not load architecture sources." what="architecture sources" /> : null}
      {!isLoading && !error && sources.length === 0 && (
        <p className="ds-muted">
          {isAdmin ? 'Nothing uploaded yet, so the map has no documents to cite.' : 'No architecture documents on record yet.'}
        </p>
      )}
      <div className="am-rows">
        {sources.map((s) => (
          <SourceRow key={s.id} slug={slug} source={s} isAdmin={isAdmin} busy={removing} onDelete={() => remove(s.id)} />
        ))}
      </div>
      {uploadOpen && <UploadArchitectureDocModal slug={slug} sources={sources} allowBusiness={businessEnabled} onClose={() => setUploadOpen(false)} />}
    </div>
  );
}

type Section = 'map' | 'sources' | 'business';

export function ArchitectureMapPage({ slug, isAdmin }: { slug: string; isAdmin: boolean }): React.ReactElement {
  const [section, setSection] = useState<Section>('map');
  // The sources list feeds the map section's "from: <document title>"
  // attribution, so it's fetched once here and threaded down rather than
  // each row hitting the API for a title it could look up locally.
  const { sources } = useArchitectureSources(slug);
  // specs/20261017-business-process-impact: the Business tab exists only while the feature is on (the
  // catalog route answers 404 when it is off), so an organization without it sees exactly the old page.
  const { processes } = useBusinessProcesses(slug);
  const businessEnabled = Array.isArray(processes);

  return (
    <div className="card" style={{ maxWidth: 'none' }}>
      <div className="ds-figurehead">
        <div className="ds-figurehead-text">
          <SectionLabel className="ds-label--eyebrow" style={{ display: 'block' }}>
            What the investigation already knows
          </SectionLabel>
          <h1 style={{ marginTop: 6 }}>Architecture map</h1>
          <p className="muted" style={{ marginBottom: 0 }}>
            Every service, dependency, and data store your organization has documented. It is extracted
            from uploaded diagrams and docs, correctable by hand, and fed straight into every
            investigation.
          </p>
        </div>
      </div>

      <nav className="od-tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={`od-tab${section === 'map' ? ' od-tab--active' : ''}`} onClick={() => setSection('map')}>
          Map
        </button>
        <button type="button" className={`od-tab${section === 'sources' ? ' od-tab--active' : ''}`} onClick={() => setSection('sources')}>
          Sources
        </button>
        {businessEnabled && (
          <button type="button" className={`od-tab${section === 'business' ? ' od-tab--active' : ''}`} onClick={() => setSection('business')}>
            Business
          </button>
        )}
      </nav>

      {section === 'map' && <MapSection slug={slug} isAdmin={isAdmin} sources={sources} />}
      {section === 'sources' && <SourcesSection slug={slug} isAdmin={isAdmin} businessEnabled={businessEnabled} />}
      {section === 'business' && businessEnabled && <BusinessProcessesSection slug={slug} isAdmin={isAdmin} />}
    </div>
  );
}
