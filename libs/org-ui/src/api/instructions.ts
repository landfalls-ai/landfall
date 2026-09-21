// The organization's instructions document (feature 20260921-101054, FR-025,
// research R9, `contracts/http.md`): the standing guidance every agent
// receives, with optional per-component sections keyed by architecture-map
// element id. Versioned append-only on the server; read is member-level,
// write and the versions list are admin-gated. Mirrors agentDefinition.ts's
// shape (the same `fetchJson`/`orgPath` client).
//
// PR review finding (concurrent-edit data loss): the server now enforces
// optimistic concurrency on the write — `baseVersion` must match the
// document's current version, refused with a 409 otherwise. `putInstructions`
// requires it and reads the 409 body as data (the `marketplace.ts`
// `UninstallRefusedError` pattern), never as a generic "Request failed (409)"
// string — a caller shows the reader a clear, non-destructive message and a
// reload control; this module never auto-merges.
import { fetchJson, fetchResponse, orgPath } from '@landfall/warroom-ui';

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
  /** The saver's name when it resolves; `updatedBy` stays the actor id. */
  updatedByName?: string;
}

export interface InstructionsInput {
  body: string;
  componentSections: Record<string, string>;
  /** The version this draft was loaded from (`InstructionsView.version`), `0`
   * for "nothing saved yet". The server rejects a stale one with a 409
   * instead of silently overwriting a concurrent save (PR review finding). */
  baseVersion: number;
}

/**
 * The server's refusal to save a stale `baseVersion`: someone else saved a
 * newer version of the document first, and the write was refused before
 * anything was written. Carries the document as it currently stands so a
 * caller can show what changed, but this module never merges it in — the
 * caller decides, typically by reloading and asking the reader to reapply
 * their change.
 */
export class InstructionsConflictError extends Error {
  readonly reason = 'instructions_conflict' as const;
  constructor(readonly current: InstructionsView) {
    super('Someone else saved a newer version. Reload to see it, then reapply your change.');
    this.name = 'InstructionsConflictError';
  }
}

export function isInstructionsConflict(error: unknown): error is InstructionsConflictError {
  return error instanceof InstructionsConflictError;
}

export interface InstructionVersion {
  version: number;
  actorId: string;
  actorName?: string;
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
  if (typeof r?.updatedByName === 'string' && r.updatedByName) out.updatedByName = r.updatedByName;
  return out;
}

export async function getInstructions(slug: string): Promise<InstructionsView> {
  return normalize(await fetchJson<Partial<InstructionsView>>(`${orgPath(slug)}/instructions`));
}

/**
 * Same request shape as `fetchJson` (auth header, one silent session refresh
 * on a 401), but the 409 body is read as data rather than as an error
 * message: `{ error: 'instructions_conflict', message, current }` becomes an
 * `InstructionsConflictError`. Everything else falls through to the shared
 * behaviour (`marketplace.ts`'s `uninstallSource` pattern) so the two paths
 * never disagree about a 401.
 */
export async function putInstructions(slug: string, input: InstructionsInput): Promise<InstructionsView> {
  const url = `${orgPath(slug)}/instructions`;
  const body = { body: input.body, componentSections: input.componentSections, baseVersion: input.baseVersion };
  const res = await fetchResponse(url, { method: 'PUT', body });
  if (res.status === 409) {
    let current: Partial<InstructionsView> | undefined;
    try {
      const raw = (await res.json()) as { current?: Partial<InstructionsView> };
      current = raw.current;
    } catch {
      /* a bodiless 409 still means "stale" */
    }
    throw new InstructionsConflictError(normalize(current));
  }
  if (!res.ok) {
    // Delegate the message shape to the shared client by re-issuing through
    // it; cheaper than duplicating `parseError` here.
    return normalize(await fetchJson<Partial<InstructionsView>>(url, { method: 'PUT', body }));
  }
  return normalize((await res.json()) as Partial<InstructionsView>);
}

export async function listInstructionVersions(slug: string): Promise<InstructionVersion[]> {
  const r = await fetchJson<unknown>(`${orgPath(slug)}/instructions/versions`);
  const rows = Array.isArray(r) ? r : (r as { versions?: unknown[] } | null)?.versions;
  return (Array.isArray(rows) ? rows : [])
    .filter((v): v is InstructionVersion => !!v && typeof v === 'object' && typeof (v as InstructionVersion).version === 'number')
    .map((v) => ({
      version: v.version,
      actorId: typeof v.actorId === 'string' ? v.actorId : '',
      ...(typeof v.actorName === 'string' && v.actorName ? { actorName: v.actorName } : {}),
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
      bodyLength: typeof v.bodyLength === 'number' ? v.bodyLength : 0,
    }))
    .sort((a, b) => b.version - a.version);
}
