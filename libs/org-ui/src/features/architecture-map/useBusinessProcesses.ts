// useBusinessProcesses — the business-process catalog (specs/20261017-business-process-impact).
// Same shape as useArchitectureMap: React Query for the read, useMutation + invalidate for every write.
// `processes` is `null` when the feature is off (the routes are not registered), which is how the page
// knows to hide the whole surface.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  subscribeProcess,
  unsubscribeProcess,
  bindProcessSlo,
  unbindProcessSlo,
  confirmBusinessProcess,
  confirmProcessLink,
  createBusinessProcess,
  createProcessLink,
  deleteProcessLink,
  importProcessQuestionnaire,
  listBusinessProcesses,
  updateBusinessProcess,
  type BusinessProcessInput,
  type BusinessProcessView,
  type QuestionnaireAnswer,
} from '../../api';

export interface UseBusinessProcesses {
  processes: BusinessProcessView[] | null | undefined;
  isLoading: boolean;
  error: unknown;
  saving: boolean;
  create: (input: BusinessProcessInput) => Promise<unknown>;
  update: (processId: string, input: Partial<BusinessProcessInput>) => Promise<unknown>;
  confirm: (processId: string) => Promise<unknown>;
  link: (processId: string, elementId: string) => Promise<unknown>;
  confirmLink: (linkId: string) => Promise<unknown>;
  unlink: (linkId: string) => Promise<unknown>;
  importAnswers: (answers: QuestionnaireAnswer[]) => Promise<{ created: string[]; skipped: string[] }>;
  bindSlo: (processId: string, sloId: string, authoritative: boolean) => Promise<unknown>;
  unbindSlo: (processId: string, sloId: string) => Promise<unknown>;
  subscribe: (processId: string, channel: string) => Promise<unknown>;
  unsubscribe: (processId: string, channel: string) => Promise<unknown>;
}

export function useBusinessProcesses(slug: string): UseBusinessProcesses {
  const qc = useQueryClient();
  const queryKey = ['business-processes', slug];
  const { data, isLoading, error } = useQuery({ queryKey, queryFn: () => listBusinessProcesses(slug), retry: 1 });
  const invalidate = (): Promise<void> => qc.invalidateQueries({ queryKey });

  const createM = useMutation({ mutationFn: (i: BusinessProcessInput) => createBusinessProcess(slug, i), onSuccess: invalidate });
  const updateM = useMutation({ mutationFn: (v: { id: string; input: Partial<BusinessProcessInput> }) => updateBusinessProcess(slug, v.id, v.input), onSuccess: invalidate });
  const confirmM = useMutation({ mutationFn: (id: string) => confirmBusinessProcess(slug, id), onSuccess: invalidate });
  const linkM = useMutation({ mutationFn: (v: { processId: string; elementId: string }) => createProcessLink(slug, v.processId, v.elementId), onSuccess: invalidate });
  const confirmLinkM = useMutation({ mutationFn: (id: string) => confirmProcessLink(slug, id), onSuccess: invalidate });
  const unlinkM = useMutation({ mutationFn: (id: string) => deleteProcessLink(slug, id), onSuccess: invalidate });
  const importM = useMutation({ mutationFn: (a: QuestionnaireAnswer[]) => importProcessQuestionnaire(slug, a), onSuccess: invalidate });
  const bindM = useMutation({ mutationFn: (v: { processId: string; sloId: string; authoritative: boolean }) => bindProcessSlo(slug, v.processId, v.sloId, v.authoritative), onSuccess: invalidate });
  const subM = useMutation({ mutationFn: (v: { processId: string; channel: string }) => subscribeProcess(slug, v.processId, v.channel), onSuccess: invalidate });
  const unsubM = useMutation({ mutationFn: (v: { processId: string; channel: string }) => unsubscribeProcess(slug, v.processId, v.channel), onSuccess: invalidate });
  const unbindM = useMutation({ mutationFn: (v: { processId: string; sloId: string }) => unbindProcessSlo(slug, v.processId, v.sloId), onSuccess: invalidate });

  return {
    processes: data,
    isLoading,
    error,
    saving: [createM, updateM, confirmM, linkM, confirmLinkM, unlinkM, importM, bindM, unbindM, subM, unsubM].some((m) => m.isPending),
    create: (input) => createM.mutateAsync(input),
    update: (id, input) => updateM.mutateAsync({ id, input }),
    confirm: (id) => confirmM.mutateAsync(id),
    link: (processId, elementId) => linkM.mutateAsync({ processId, elementId }),
    confirmLink: (id) => confirmLinkM.mutateAsync(id),
    unlink: (id) => unlinkM.mutateAsync(id),
    importAnswers: (answers) => importM.mutateAsync(answers),
    bindSlo: (processId, sloId, authoritative) => bindM.mutateAsync({ processId, sloId, authoritative }),
    unbindSlo: (processId, sloId) => unbindM.mutateAsync({ processId, sloId }),
    subscribe: (processId, channel) => subM.mutateAsync({ processId, channel }),
    unsubscribe: (processId, channel) => unsubM.mutateAsync({ processId, channel }),
  };
}
