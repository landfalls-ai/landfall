// useArchitectureMap — specs/20260825-architecture-map (epic #2027). Mirrors
// useGrandbo.ts's shape (React Query for the list(s), useMutation +
// invalidateQueries for every write) — the closest existing precedent for a
// member-read/admin-write knowledge surface with inline correction.
//
// Two hooks, one per read route this controller exposes
// (contracts/http-api.md): `useArchitectureMap` for the map itself
// (elements/relationships/conflicts) and `useArchitectureSources` for the
// upload/ingestion-report list — split because a source-list refresh (e.g.
// after an upload) has no reason to also refetch the map, and vice versa.
import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  correctArchitectureElement,
  correctArchitectureRelationship,
  createArchitectureElement,
  createArchitectureRelationship,
  deleteArchitectureSource,
  getArchitectureMap,
  getArchitecturePicture,
  listArchitectureSources,
  resolveArchitectureConflict,
  uploadArchitectureDoc,
  type ArchitectureConflictView,
  type ArchitectureElementType,
  type ArchitectureElementView,
  type ArchitectureExternalKind,
  type ArchitectureMapView,
  type ArchitecturePictureView,
  type ArchitectureRelationshipView,
  type ArchitectureSourceView,
  type UploadArchitectureDocInput,
} from '../../api';

/** What the Graph view and the Company second brain both draw. Same key as `grandbo/ArchitecturePicture`, so the cache is shared. */
export const architecturePictureKey = (slug: string): readonly unknown[] => ['architecture-picture', slug];

/** Anything that changes the map also changes the picture and what the side panel says about a resource. */
function invalidateDrawings(queryClient: ReturnType<typeof useQueryClient>, slug: string): void {
  void queryClient.invalidateQueries({ queryKey: architecturePictureKey(slug) });
  void queryClient.invalidateQueries({ queryKey: ['architecture-why', slug] });
}

export function useArchitecturePicture(slug: string): { picture: ArchitecturePictureView; isLoading: boolean; error: unknown } {
  const { data, isLoading, error } = useQuery({ queryKey: architecturePictureKey(slug), queryFn: () => getArchitecturePicture(slug) });
  const picture = useMemo(() => ({ nodes: data?.nodes ?? [], edges: data?.edges ?? [] }), [data]);
  return { picture, isLoading, error };
}

export function useArchitectureMap(slug: string): {
  map: ArchitectureMapView;
  isLoading: boolean;
  error: unknown;
  correctElement: (elementId: string, patch: Record<string, unknown>) => Promise<ArchitectureElementView>;
  correctRelationship: (relationshipId: string, patch: Record<string, unknown>) => Promise<ArchitectureRelationshipView>;
  createElement: (input: { elementType: ArchitectureElementType; elementKey: string; title: string; summary: string; externalKind?: ArchitectureExternalKind }) => Promise<ArchitectureElementView>;
  createRelationship: (input: { fromElementId: string; toElementId: string }) => Promise<ArchitectureRelationshipView>;
  resolveConflict: (conflictId: string, resolution: 'keep_existing' | 'accept_incoming') => Promise<void>;
  saving: boolean;
} {
  const queryClient = useQueryClient();
  const queryKey = ['architecture-map', slug];
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: () => getArchitectureMap(slug) });
  const mapView = useMemo<ArchitectureMapView>(() => ({ elements: data?.elements ?? [], relationships: data?.relationships ?? [], conflicts: data?.conflicts ?? [] }), [data]);
  const invalidate = (): Promise<void> => {
    invalidateDrawings(queryClient, slug);
    return queryClient.invalidateQueries({ queryKey });
  };

  const correctElementMutation = useMutation({
    mutationFn: ({ elementId, patch }: { elementId: string; patch: Record<string, unknown> }) => correctArchitectureElement(slug, elementId, patch),
    onSuccess: invalidate,
  });
  const correctRelationshipMutation = useMutation({
    mutationFn: ({ relationshipId, patch }: { relationshipId: string; patch: Record<string, unknown> }) => correctArchitectureRelationship(slug, relationshipId, patch),
    onSuccess: invalidate,
  });
  const createElementMutation = useMutation({
    mutationFn: (input: Parameters<typeof createArchitectureElement>[1]) => createArchitectureElement(slug, input),
    onSuccess: invalidate,
  });
  const createRelationshipMutation = useMutation({
    mutationFn: (input: Parameters<typeof createArchitectureRelationship>[1]) => createArchitectureRelationship(slug, input),
    onSuccess: invalidate,
  });
  const resolveConflictMutation = useMutation({
    mutationFn: ({ conflictId, resolution }: { conflictId: string; resolution: 'keep_existing' | 'accept_incoming' }) =>
      resolveArchitectureConflict(slug, conflictId, resolution),
    onSuccess: invalidate,
  });

  return {
    // A body without one of the lists (a stub, an older server) reads as an empty list, never a crash.
    map: mapView,
    isLoading,
    error,
    correctElement: (elementId, patch) => correctElementMutation.mutateAsync({ elementId, patch }),
    correctRelationship: (relationshipId, patch) => correctRelationshipMutation.mutateAsync({ relationshipId, patch }),
    createElement: (input) => createElementMutation.mutateAsync(input),
    createRelationship: (input) => createRelationshipMutation.mutateAsync(input),
    resolveConflict: (conflictId, resolution) => resolveConflictMutation.mutateAsync({ conflictId, resolution }),
    saving:
      correctElementMutation.isPending ||
      correctRelationshipMutation.isPending ||
      createElementMutation.isPending ||
      createRelationshipMutation.isPending ||
      resolveConflictMutation.isPending,
  };
}

export function useArchitectureSources(slug: string): {
  sources: ArchitectureSourceView[];
  isLoading: boolean;
  error: unknown;
  upload: (input: UploadArchitectureDocInput) => Promise<{ sourceId: string; status: string }>;
  uploading: boolean;
  remove: (sourceId: string) => Promise<void>;
  removing: boolean;
} {
  const queryClient = useQueryClient();
  const queryKey = ['architecture-sources', slug];
  const mapQueryKey = ['architecture-map', slug];
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listArchitectureSources(slug),
    // A `pending`/`processing` upload turns into `processed`/`failed` only
    // once the background worker picks it up — poll while anything is still
    // in flight so the ingestion report shows up without a manual refresh,
    // same reasoning as CoverageBanner's own sweep-status poll elsewhere in
    // this app. Stops polling once nothing is outstanding.
    refetchInterval: (query) => {
      const rows = query.state.data as ArchitectureSourceView[] | undefined;
      const inFlight = rows?.some((s) => s.status === 'pending' || s.status === 'processing') ?? false;
      return inFlight ? 4000 : false;
    },
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: mapQueryKey });
    invalidateDrawings(queryClient, slug);
  };

  const uploadMutation = useMutation({
    mutationFn: (input: UploadArchitectureDocInput) => uploadArchitectureDoc(slug, input),
    onSuccess: invalidate,
  });
  const removeMutation = useMutation({
    mutationFn: (sourceId: string) => deleteArchitectureSource(slug, sourceId),
    onSuccess: invalidate,
  });

  return {
    sources: data ?? [],
    isLoading,
    error,
    upload: (input) => uploadMutation.mutateAsync(input),
    uploading: uploadMutation.isPending,
    remove: (sourceId) => removeMutation.mutateAsync(sourceId),
    removing: removeMutation.isPending,
  };
}

export type { ArchitectureConflictView };
