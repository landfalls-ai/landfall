// The organization's instructions document (feature 20260921-101054, FR-025,
// research R9, `contracts/http.md`): the standing guidance every agent
// receives, with optional per-component sections keyed by architecture-map
// element id. Versioned append-only on the server; read is member-level,
// write and the versions list are admin-gated. Mirrors agentDefinition.ts's
// shape (the same `fetchJson`/`orgPath` client).
import { fetchJson, orgPath } from '@landfall/warroom-ui';

/** `body` ≤ 20 000 chars; each component section ≤ 4 000. */
export const INSTRUCTIONS_BODY_MAX = 20_000;
export const INSTRUCTIONS_SECTION_MAX = 4_000;

export interface InstructionsView {
  /** 0 when nothing has been saved yet. */
  version: number;
  body: string;
  /** `{ [elementId]: section text }`. */
  componentSections: Record<string, string>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface InstructionsInput {
  body: string;
  componentSections: Record<string, string>;
}

export interface InstructionVersion {
  version: number;
  actorId: string;
  createdAt: string;
  bodyLength: number;
}

function normalize(r: Partial<InstructionsView> | null | undefined): InstructionsView {
  const sections: Record<string, string> = {};
  const raw = r?.componentSections;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') sections[k] = v;
  }
  const out: InstructionsView = {
    version: typeof r?.version === 'number' && Number.isFinite(r.version) ? r.version : 0,
    body: typeof r?.body === 'string' ? r.body : '',
    componentSections: sections,
  };
  if (typeof r?.updatedAt === 'string' && r.updatedAt) out.updatedAt = r.updatedAt;
  if (typeof r?.updatedBy === 'string' && r.updatedBy) out.updatedBy = r.updatedBy;
  return out;
}

export async function getInstructions(slug: string): Promise<InstructionsView> {
  return normalize(await fetchJson<Partial<InstructionsView>>(`${orgPath(slug)}/instructions`));
}

export async function putInstructions(slug: string, input: InstructionsInput): Promise<InstructionsView> {
  return normalize(
    await fetchJson<Partial<InstructionsView>>(`${orgPath(slug)}/instructions`, {
      method: 'PUT',
      body: { body: input.body, componentSections: input.componentSections },
    }),
  );
}

export async function listInstructionVersions(slug: string): Promise<InstructionVersion[]> {
  const r = await fetchJson<unknown>(`${orgPath(slug)}/instructions/versions`);
  const rows = Array.isArray(r) ? r : (r as { versions?: unknown[] } | null)?.versions;
  return (Array.isArray(rows) ? rows : [])
    .filter((v): v is InstructionVersion => !!v && typeof v === 'object' && typeof (v as InstructionVersion).version === 'number')
    .map((v) => ({
      version: v.version,
      actorId: typeof v.actorId === 'string' ? v.actorId : '',
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
      bodyLength: typeof v.bodyLength === 'number' ? v.bodyLength : 0,
    }))
    .sort((a, b) => b.version - a.version);
}
