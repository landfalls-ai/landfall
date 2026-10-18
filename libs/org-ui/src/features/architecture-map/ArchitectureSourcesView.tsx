// ArchitectureSourcesView: the Sources view of the one Architecture page
// (specs/20261018-ui-overhaul, T075, FR-029). The documents and connected
// integrations the map was read from, as a `DataTable` (Name, Domain, Status,
// Uploaded). One primary action lives in the page toolbar ("Upload document"); a
// row's own actions are a Menu (Download original, Delete with a confirm step), and
// opening a row shows what was extracted or why reading failed.
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, DataTable, Drawer, EmptyState, Notice, type DataTableColumn, type MenuItemSpec, type Tone } from '@landfall/warroom-ui';
import { ApiErrorNotice, SkeletonLines, humanizeApiError } from '../org/apiErrors';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { exactTime, relativeTime } from '../shared/relativeTime';
import { ExactTimeSr } from '../shared/ExactTimeSr';
import { downloadArchitectureSource, getArchitectureSource, type ArchitectureDomain, type ArchitectureSourceStatus, type ArchitectureSourceView } from '../../api';

const SOURCE_STATUS_TONE: Record<ArchitectureSourceStatus, Tone> = {
  pending: 'neutral',
  processing: 'accent',
  processed: 'success',
  processed_empty: 'warning',
  duplicate: 'neutral',
  failed: 'danger',
};

const SOURCE_STATUS_LABEL: Record<ArchitectureSourceStatus, string> = {
  pending: 'Pending',
  processing: 'Processing',
  processed: 'Processed',
  processed_empty: 'Nothing found',
  duplicate: 'Duplicate',
  failed: 'Failed',
};

const DOMAIN_LABEL: Record<ArchitectureDomain, string> = {
  infrastructure: 'Infrastructure',
  code: 'Code',
  security: 'Security',
  business: 'Business',
};

export function sourceTitle(source: ArchitectureSourceView): string {
  if (source.origin === 'derived') return source.redactedSummary ?? 'connected integration';
  return source.filename ?? 'untitled document';
}

/** Every element and relationship carries `sourceIds`; this resolves them to a short, readable title. */
export function makeSourceTitleLookup(sources: readonly ArchitectureSourceView[]): (sourceIds: string[]) => string[] {
  const byId = new Map(sources.map((s) => [s.id, sourceTitle(s)]));
  return (sourceIds) => sourceIds.map((id) => byId.get(id) ?? 'A document since removed');
}

/** Who put it there and when: "Dana, 3 days ago", or "Connected integration, 2 hours ago". */
export function uploadedText(source: ArchitectureSourceView, now: Date = new Date()): string {
  const who = source.uploadedByName ? source.uploadedByName : 'Connected integration';
  const when = relativeTime(source.createdAt, now);
  return when ? `${who}, ${when}` : who;
}

async function saveDownload(slug: string, sourceId: string): Promise<void> {
  const { blob, filename } = await downloadArchitectureSource(slug, sourceId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** What was extracted from one document, or why reading it failed. */
function SourceDetail({ slug, source }: { slug: string; source: ArchitectureSourceView }): React.ReactElement {
  const { data, isLoading, error } = useQuery({ queryKey: ['architecture-source', slug, source.id], queryFn: () => getArchitectureSource(slug, source.id) });
  return (
    <div className="am-source" data-testid="architecture-source-detail">
      <div className="am-panel-facts">
        <Badge small tone={SOURCE_STATUS_TONE[source.status]}>
          {SOURCE_STATUS_LABEL[source.status]}
        </Badge>
        <span className="am-fact">{DOMAIN_LABEL[source.domain]}</span>
        {source.supersedesSourceId && <span className="am-fact">Revision of an earlier document</span>}
        <time className="am-fact am-fact--quiet" dateTime={source.createdAt} title={exactTime(source.createdAt)}>
          {uploadedText(source)}
          <ExactTimeSr iso={source.createdAt} />
        </time>
      </div>
      {source.secretsRedactedCount > 0 && (
        <Notice tone="info">
          {source.secretsRedactedCount} {source.secretsRedactedCount === 1 ? 'secret was' : 'secrets were'} redacted before anything was stored.
        </Notice>
      )}
      {isLoading && <SkeletonLines count={2} />}
      {error ? <ApiErrorNotice error={error} fallback="Could not load this document." what="this document" /> : null}
      {data?.failureReason && <Notice tone="danger">{data.failureReason}</Notice>}
      {data?.redactedText && <pre className="am-source-text">{data.redactedText}</pre>}
      {data && !data.redactedText && !data.failureReason && <p className="am-panel-summary">Nothing extracted from this document yet.</p>}
    </div>
  );
}

/** The question asked before a document is removed from a row's menu. A failure stays in the dialog. */
export function DeleteSourceDialog({
  source,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  source: ArchitectureSourceView;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}): React.ReactElement {
  return (
    <ConfirmDialog
      title="Delete this document?"
      message={`${sourceTitle(source)} will be removed. What the map learned only from it goes with it.`}
      confirmLabel="Delete document"
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

export interface ArchitectureSourcesViewProps {
  slug: string;
  isAdmin: boolean;
  sources: readonly ArchitectureSourceView[];
  isLoading: boolean;
  error: unknown;
  removing: boolean;
  onRemove: (sourceId: string) => Promise<void>;
  onUpload: () => void;
}

export function ArchitectureSourcesView({ slug, isAdmin, sources, isLoading, error, removing, onRemove, onUpload }: ArchitectureSourcesViewProps): React.ReactElement {
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ArchitectureSourceView | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const open = sources.find((s) => s.id === openId) ?? null;

  const columns: DataTableColumn<ArchitectureSourceView>[] = [
    { id: 'name', header: 'Name', cell: (s) => sourceTitle(s) },
    { id: 'domain', header: 'Domain', priority: 2, cell: (s) => DOMAIN_LABEL[s.domain] },
    {
      id: 'status',
      header: 'Status',
      cell: (s) => (
        <Badge small tone={SOURCE_STATUS_TONE[s.status]}>
          {SOURCE_STATUS_LABEL[s.status]}
        </Badge>
      ),
    },
    {
      id: 'uploaded',
      header: 'Uploaded',
      priority: 3,
      cell: (s) => (
        <time dateTime={s.createdAt} title={exactTime(s.createdAt)}>
          {uploadedText(s)}
          <ExactTimeSr iso={s.createdAt} />
        </time>
      ),
    },
  ];

  const rowActions = isAdmin
    ? (s: ArchitectureSourceView): MenuItemSpec[] => [
        ...(s.objectKey
          ? [
              {
                id: 'download',
                label: 'Download original',
                onSelect: () => {
                  setDownloadError(null);
                  saveDownload(slug, s.id).catch((e: unknown) => setDownloadError(e instanceof Error ? e.message : 'Download failed'));
                },
              },
            ]
          : []),
        { id: 'delete', label: 'Delete', onSelect: () => setDeleting(s), separatorBefore: Boolean(s.objectKey) },
      ]
    : undefined;

  if (isLoading) return <SkeletonLines count={3} />;
  if (error) return <ApiErrorNotice error={error} fallback="Could not load architecture sources." what="architecture sources" />;

  return (
    <div className="am-sources" data-testid="architecture-sources">
      {downloadError && <Notice tone="danger">{downloadError}</Notice>}
      <DataTable
        label="Architecture documents"
        columns={columns}
        rows={sources}
        rowKey={(s) => s.id}
        onRowClick={(s) => setOpenId(s.id)}
        rowActions={rowActions}
        empty={
          <EmptyState
            title="No documents yet."
            hint={isAdmin ? 'Upload a diagram, a README or an infra doc to fill the map.' : 'Documents an administrator uploads appear here.'}
            action={
              isAdmin ? (
                <Button variant="primary" small onClick={onUpload}>
                  Upload document
                </Button>
              ) : undefined
            }
          />
        }
      />
      <Drawer open={open !== null} onOpenChange={(next) => !next && setOpenId(null)} title={open ? sourceTitle(open) : 'Document'} size="md">
        {open && <SourceDetail slug={slug} source={open} />}
      </Drawer>
      {deleting && (
        <DeleteSourceDialog
          source={deleting}
          busy={removing}
          error={deleteError}
          onCancel={() => {
            setDeleting(null);
            setDeleteError(null);
          }}
          onConfirm={async () => {
            setDeleteError(null);
            try {
              await onRemove(deleting.id);
              setDeleting(null);
            } catch (e) {
              setDeleteError(humanizeApiError(e, 'Could not delete this document.'));
            }
          }}
        />
      )}
    </div>
  );
}
