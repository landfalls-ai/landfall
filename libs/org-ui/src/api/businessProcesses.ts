// Business processes (specs/20261017-business-process-impact) — the catalog of what the organization
// does, linked to the technical elements each process relies on. Members read, administrators write.
// The routes exist only while BUSINESS_IMPACT_ENABLED is on, so `listBusinessProcesses` answers `null`
// when they are absent and the page hides the whole surface.
import { fetchJson, fetchResponse, fetchVoid, orgPath } from '@landfall/warroom-ui';

export type BusinessProcessConfidence = 'established' | 'unconfirmed';

export interface BusinessProcessProfileView {
  owner: string | null;
  criticalityTier: number | null;
  rtoMinutes: number | null;
  workaround: string | null;
  affectedWho: string | null;
}

export interface BusinessProcessLinkView {
  id: string;
  toElementId: string;
  toTitle: string;
  confidence: BusinessProcessConfidence;
}

export interface BusinessProcessView {
  id: string;
  title: string;
  summary: string;
  confidence: BusinessProcessConfidence;
  profile: BusinessProcessProfileView;
  links: BusinessProcessLinkView[];
  /** specs/20261017-business-impact-v2 slice 2: the SLOs that measure this process. Absent from older servers. */
  slos?: BusinessProcessSloView[];
  /** slice 4: what would make this process less useful in an incident. Absent from older servers. */
  findings?: CatalogFinding[];
  /** slice 6: channels that get an automatic update when this process is confirmed affected or works again. */
  subscriptions?: string[];
}

export type CatalogFinding = 'no-links' | 'no-owner' | 'no-recovery-target' | 'unconfirmed-links' | 'tier-target-mismatch';

export interface BusinessProcessSloView {
  sloId: string;
  name: string;
  /** An authoritative binding's fast burn can establish the process as affected; otherwise it is a working theory. */
  authoritative: boolean;
}

export interface BusinessProcessInput {
  title: string;
  summary?: string;
  profile?: Partial<BusinessProcessProfileView>;
}

export interface QuestionnaireAnswer {
  question: string;
  lines: string[];
}

const base = (slug: string): string => `${orgPath(slug)}/architecture-map`;

export async function listBusinessProcesses(slug: string): Promise<BusinessProcessView[] | null> {
  const res = await fetchResponse(`${base(slug)}/processes`);
  if (res.status === 404) return null; // feature off
  if (!res.ok) throw new Error(`business processes unavailable (${res.status})`);
  return (await res.json()) as BusinessProcessView[];
}

export function createBusinessProcess(slug: string, input: BusinessProcessInput): Promise<BusinessProcessView> {
  return fetchJson<BusinessProcessView>(`${base(slug)}/processes`, { method: 'POST', body: input });
}

export function updateBusinessProcess(slug: string, processId: string, input: Partial<BusinessProcessInput>): Promise<BusinessProcessView> {
  return fetchJson<BusinessProcessView>(`${base(slug)}/processes/${encodeURIComponent(processId)}`, { method: 'PATCH', body: input });
}

export function confirmBusinessProcess(slug: string, processId: string): Promise<BusinessProcessView> {
  return fetchJson<BusinessProcessView>(`${base(slug)}/processes/${encodeURIComponent(processId)}/confirm`, { method: 'POST' });
}

export function createProcessLink(slug: string, processId: string, dependsOnElementId: string): Promise<{ id: string }> {
  return fetchJson<{ id: string }>(`${base(slug)}/process-links`, { method: 'POST', body: { processId, dependsOnElementId } });
}

export async function confirmProcessLink(slug: string, linkId: string): Promise<void> {
  await fetchVoid(`${base(slug)}/process-links/${encodeURIComponent(linkId)}/confirm`, { method: 'POST' });
}

export async function deleteProcessLink(slug: string, linkId: string): Promise<void> {
  await fetchVoid(`${base(slug)}/process-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });
}

export function importProcessQuestionnaire(slug: string, answers: QuestionnaireAnswer[]): Promise<{ created: string[]; skipped: string[] }> {
  return fetchJson<{ created: string[]; skipped: string[] }>(`${base(slug)}/process-questionnaire`, { method: 'POST', body: { answers } });
}

/** The questions the intake asks. Fixed, so what comes back is only what a person typed. */
export const PROCESS_QUESTIONS: ReadonlyArray<{ id: string; question: string; hint: string }> = [
  { id: 'customers', question: 'What do your customers do with your product?', hint: 'One per line, for example: Sign up, Pay, Track an order' },
  { id: 'daily', question: 'What must run every day or every week?', hint: 'For example: Payroll run, Nightly billing, Report delivery' },
  { id: 'staff', question: 'What do your staff depend on to do their work?', hint: 'For example: Support tickets, Order fulfilment, Refunds' },
];

/** specs/20261017-business-impact-v2 slice 2: bind a process to an SLO, or change whether the binding is authoritative. */
export async function bindProcessSlo(slug: string, processId: string, sloId: string, authoritative: boolean): Promise<void> {
  await fetchVoid(`${base(slug)}/processes/${encodeURIComponent(processId)}/slos/${encodeURIComponent(sloId)}`, { method: 'PUT', body: { authoritative } });
}

export async function unbindProcessSlo(slug: string, processId: string, sloId: string): Promise<void> {
  await fetchVoid(`${base(slug)}/processes/${encodeURIComponent(processId)}/slos/${encodeURIComponent(sloId)}`, { method: 'DELETE' });
}

/** specs/20261017-business-impact-v2 slice 3: how each process's predictions held up across recent closed incidents. */
export interface ProcessCalibrationView {
  processId: string;
  title: string;
  predictedNotHurt: number;
  hurtMapped: number;
  hurtUnmapped: number;
  review: 'soft-dependency' | 'missing-link' | null;
}

export interface CalibrationView {
  incidentsConsidered: number;
  processes: ProcessCalibrationView[];
}

export async function getProcessCalibration(slug: string): Promise<CalibrationView | null> {
  const res = await fetchResponse(`${base(slug)}/process-calibration`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`calibration unavailable (${res.status})`);
  return (await res.json()) as CalibrationView;
}

/** specs/20261017-business-impact-v2 slice 5: every process affected or at risk across the open incidents. */
export interface BusinessStatusEntryView {
  processId: string;
  title: string;
  tier: number | null;
  owner: string | null;
  state: 'affected' | 'at-risk';
  level: 'degraded' | 'partial' | 'full' | 'restored' | null;
  established: boolean;
  incidents: Array<{ incidentId: string; displayId: string; title: string | null; label: 'observed' | 'at-risk'; level: 'degraded' | 'partial' | 'full' | 'restored' | null }>;
}

export interface BusinessStatusView {
  openIncidents: number;
  processes: BusinessStatusEntryView[];
}

export async function getBusinessStatus(slug: string): Promise<BusinessStatusView | null> {
  const res = await fetchResponse(`${base(slug)}/business-status`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`business status unavailable (${res.status})`);
  return (await res.json()) as BusinessStatusView;
}

/** specs/20261017-business-impact-v2 slice 6: subscribe a channel to automatic updates for a process (administrators). */
export async function subscribeProcess(slug: string, processId: string, channel: string): Promise<{ added: boolean }> {
  return fetchJson<{ added: boolean }>(`${base(slug)}/processes/${encodeURIComponent(processId)}/subscriptions`, { method: 'POST', body: { channel } });
}

export async function unsubscribeProcess(slug: string, processId: string, channel: string): Promise<void> {
  await fetchVoid(`${base(slug)}/processes/${encodeURIComponent(processId)}/subscriptions/${encodeURIComponent(channel)}`, { method: 'DELETE' });
}
