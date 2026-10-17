// profile.ts — validate and sanitize a business process profile before it is
// stored (specs/20261017-business-process-impact, data-model.md; FR-003, FR-016).
//
// Pure. The redactor is INJECTED so this library stays free of
// `@landfall/edge-redaction`: the service passes the same redactor the document
// ingest uses, so a secret typed into a "workaround" field is treated exactly
// like one found in an uploaded document.
import type { ProcessProfile } from './types';

export const PROFILE_TEXT_MAX = 1000;
const TEXT_FIELDS = ['owner', 'workaround', 'affectedWho'] as const;

export type ProfileResult = { ok: true; profile: ProcessProfile } | { ok: false; reason: string };

export const EMPTY_PROFILE: ProcessProfile = { owner: null, criticalityTier: null, rtoMinutes: null, workaround: null, affectedWho: null };

function text(raw: unknown, field: string, redact: (s: string) => string): { value: string | null } | { error: string } {
  if (raw === undefined || raw === null) return { value: null };
  if (typeof raw !== 'string') return { error: `${field} must be text` };
  const trimmed = raw.trim();
  if (trimmed === '') return { value: null };
  if (trimmed.length > PROFILE_TEXT_MAX) return { error: `${field} is longer than ${PROFILE_TEXT_MAX} characters` };
  return { value: redact(trimmed) };
}

/**
 * `raw` is a partial profile; any field left out is cleared. (A caller that
 * wants to keep a field sends it again: the full profile is the unit that is
 * recorded in the event log.)
 */
export function normalizeProcessProfile(raw: unknown, redact: (s: string) => string): ProfileResult {
  if (raw === undefined || raw === null) return { ok: true, profile: { ...EMPTY_PROFILE } };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'profile must be an object' };
  const o = raw as Record<string, unknown>;

  const out: ProcessProfile = { ...EMPTY_PROFILE };
  for (const f of TEXT_FIELDS) {
    const r = text(o[f], f, redact);
    if ('error' in r) return { ok: false, reason: r.error };
    out[f] = r.value;
  }

  const tier = o.criticalityTier;
  if (tier !== undefined && tier !== null) {
    if (typeof tier !== 'number' || !Number.isInteger(tier) || tier < 1 || tier > 4) return { ok: false, reason: 'criticalityTier must be a whole number from 1 to 4' };
    out.criticalityTier = tier;
  }
  const rto = o.rtoMinutes;
  if (rto !== undefined && rto !== null) {
    if (typeof rto !== 'number' || !Number.isInteger(rto) || rto <= 0) return { ok: false, reason: 'rtoMinutes must be a positive whole number' };
    out.rtoMinutes = rto;
  }
  return { ok: true, profile: out };
}
