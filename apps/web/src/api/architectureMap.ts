// Architecture Map (specs/20260825-architecture-map, epic #2027) —
// contracts/http-api.md. Mirrors vendorStatus.ts's shape (the same
// "member reads, admin writes" split, the same `fetchJson`/`fetchVoid`
// client). `downloadArchitectureSource` mirrors `audit.ts`'s `exportAudit`
// for the one route in this controller that is admin-only for READING too
// (M4/S4/S10 — the raw original bytes, not the redacted map content).
import { fetchJson, fetchVoid, getAccessToken, orgPath } from './client';
import type { MemoryConfidence } from './org-memory';

export type ArchitectureElementType = 'service' | 'component' | 'data_store' | 'external_dependency';
export type ArchitectureExternalKind = 'managed' | 'saas';
export type ArchitectureRelationshipType = 'depends_on';
export type ArchitectureSourceOrigin = 'upload' | 'derived';
export type ArchitectureSourceStatus = 'pending' | 'processing' | 'processed' | 'processed_empty' | 'duplicate' | 'failed';
export type ArchitectureNodeStatus = 'active' | 'conflicted' | 'deleted';
export type ArchitectureConflictStatus = 'open' | 'resolved' | 'dismissed';
export type ArchitectureDomain = 'code' | 'infrastructure' | 'security';

export interface ArchitectureSourceView {
  id: string;
  tenantId: string;
  origin: ArchitectureSourceOrigin;
  domain: ArchitectureDomain;
  filename: string | null;
  contentType: string | null;
  objectKey: string | null;
  redactedText: string | null;
  redactedSummary: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  status: ArchitectureSourceStatus;
  failureReason: string | null;
  secretsRedactedCount: number;
  supersedesSourceId: string | null;
  connectionId: string | null;
  integrationId: string | null;
  uploadedByUserId: string | null;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchitectureElementView {
  id: string;
  tenantId: string;
  elementType: ArchitectureElementType;
  externalKind: ArchitectureExternalKind | null;
  elementKey: string;
  title: string;
  summary: string;
  confidence: MemoryConfidence;
  status: ArchitectureNodeStatus;
  revision: number;
  sourceIds: string[];
  lastObservedAt: string;
  humanCorrected: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchitectureRelationshipView {
  id: string;
  tenantId: string;
  fromElementId: string;
  toElementId: string;
  relationshipType: ArchitectureRelationshipType;
  relationshipKey: string;
  confidence: MemoryConfidence;
  status: ArchitectureNodeStatus;
  revision: number;
  sourceIds: string[];
  lastObservedAt: string;
  humanCorrected: boolean;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ArchitectureConflictView {
  id: string;
  tenantId: string;
  targetType: 'element' | 'relationship';
  targetId: string;
  existingSnapshot: Record<string, unknown>;
  incomingSnapshot: Record<string, unknown> | { absent: true };
  incomingSourceId: string;
  status: ArchitectureConflictStatus;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ArchitectureMapView {
  elements: ArchitectureElementView[];
  relationships: ArchitectureRelationshipView[];
  conflicts: ArchitectureConflictView[];
}

export interface UploadArchitectureDocInput {
  filename: string;
  contentType: string;
  dataBase64: string;
  domain: ArchitectureDomain;
  supersedesSourceId?: string | null;
}

/** research.md R2 / libs/architecture-map/src/policy.ts — kept in sync by
 * hand (there is no shared-types package that spans the web app and the
 * server-only `@landfall/architecture-map` lib); the server is still the
 * source of truth and re-checks every one of these. */
export const ARCHITECTURE_DOC_ACCEPT = '.txt,.md,.markdown,.pdf,.png,.jpg,.jpeg,.gif,.webp,text/plain,text/markdown,application/pdf,image/png,image/jpeg,image/gif,image/webp';
export const MAX_ARCHITECTURE_DOC_BYTES = 5 * 1024 * 1024;

export function architectureMapPath(slug: string): string {
  return `${orgPath(slug)}/architecture-map`;
}

export async function getArchitectureMap(slug: string): Promise<ArchitectureMapView> {
  return fetchJson<ArchitectureMapView>(architectureMapPath(slug));
}

export async function listArchitectureSources(slug: string): Promise<ArchitectureSourceView[]> {
  return fetchJson<ArchitectureSourceView[]>(`${architectureMapPath(slug)}/sources`);
}

export async function getArchitectureSource(slug: string, sourceId: string): Promise<ArchitectureSourceView> {
  return fetchJson<ArchitectureSourceView>(`${architectureMapPath(slug)}/sources/${encodeURIComponent(sourceId)}`);
}

export async function uploadArchitectureDoc(slug: string, input: UploadArchitectureDocInput): Promise<{ sourceId: string; status: string }> {
  return fetchJson(`${architectureMapPath(slug)}/sources`, { method: 'POST', body: input });
}

export async function deleteArchitectureSource(slug: string, sourceId: string): Promise<void> {
  await fetchVoid(`${architectureMapPath(slug)}/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
}

/** M4/S4/S10: admin-only, the raw original bytes — mirrors `exportAudit`'s own
 * manual-fetch-with-bearer-token shape (`fetchJson` assumes a JSON body; this
 * route streams a file with a `Content-Disposition` filename instead). */
export async function downloadArchitectureSource(slug: string, sourceId: string): Promise<{ blob: Blob; filename: string }> {
  const token = getAccessToken();
  const res = await fetch(`${architectureMapPath(slug)}/sources/${encodeURIComponent(sourceId)}/download`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  return { blob: await res.blob(), filename: match?.[1] ?? 'architecture-document' };
}

export async function correctArchitectureElement(slug: string, elementId: string, patch: Record<string, unknown>): Promise<ArchitectureElementView> {
  return fetchJson(`${architectureMapPath(slug)}/elements/${encodeURIComponent(elementId)}`, { method: 'PATCH', body: patch });
}

export async function correctArchitectureRelationship(slug: string, relationshipId: string, patch: Record<string, unknown>): Promise<ArchitectureRelationshipView> {
  return fetchJson(`${architectureMapPath(slug)}/relationships/${encodeURIComponent(relationshipId)}`, { method: 'PATCH', body: patch });
}

export async function createArchitectureElement(
  slug: string,
  input: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string; externalKind?: ArchitectureExternalKind },
): Promise<ArchitectureElementView> {
  return fetchJson(`${architectureMapPath(slug)}/elements`, { method: 'POST', body: input });
}

export async function createArchitectureRelationship(
  slug: string,
  input: { fromElementId: string; toElementId: string },
): Promise<ArchitectureRelationshipView> {
  return fetchJson(`${architectureMapPath(slug)}/relationships`, { method: 'POST', body: input });
}

export async function resolveArchitectureConflict(slug: string, conflictId: string, resolution: 'keep_existing' | 'accept_incoming'): Promise<void> {
  await fetchVoid(`${architectureMapPath(slug)}/conflicts/${encodeURIComponent(conflictId)}/resolve`, { method: 'POST', body: { resolution } });
}

/** relevance-adapter.ts's own `ageDaysSince` formula, reproduced here (the
 * server does not return `ageDays` on this read route — only the
 * `query_org_memory` tool's projection carries it, per FR-019/FR-020). Kept
 * byte-identical: floored whole days, never negative. */
export function architectureAgeDays(lastObservedAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(lastObservedAt).getTime()) / 86_400_000));
}
