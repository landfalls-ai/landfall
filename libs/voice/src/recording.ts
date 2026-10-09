// recording.ts — the pure audio-recording model (feature 051): the deny-by-
// default audio allow-list, the chunk policy gate, the object-key layout, and
// the retention arithmetic. Total, I/O-free, clock-injected — the same shape
// as stream.ts (048) and media.ts (020b). Nothing here touches the object
// store, Prisma, a clock, or `process.env`; orchestration lives in
// apps/core-api/src/voice/.

/** Deny-by-default audio content-type allow-list → object-key extension. */
export const AUDIO_CONTENT_TYPES: Readonly<Record<string, string>> = {
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/wav': '.wav',
};

/** Normalize a content type: lowercase, drop any `; codecs=…` parameter. */
function normalizeAudioContentType(raw: unknown): string {
  return String(raw ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * Validated audio content type → extension (leading dot). Returns `null` for
 * anything off the allow-list — deliberately NO `.bin` fallback (unlike
 * `libs/artifacts`' `extForContentType`): here an unknown type is a refusal,
 * never a stored file.
 */
export function extForAudioType(ct: unknown): string | null {
  return AUDIO_CONTENT_TYPES[normalizeAudioContentType(ct)] ?? null;
}

/** Why an audio chunk was rejected (FR-007/FR-008) — maps to an HTTP status in the controller. */
export type AudioPolicyRejectCode =
  | 'empty'
  | 'chunk_too_large'
  | 'recording_too_large'
  | 'unsupported_type'
  | 'type_mismatch';

export type AudioPolicyResult =
  | { ok: true }
  | { ok: false; code: AudioPolicyRejectCode; reason: string };

/** The byte caps a chunk is checked against. */
export interface AudioChunkCaps {
  maxChunkBytes: number;
  maxRecordingBytes: number;
  /** The recording's total bytes BEFORE this chunk (advisory, ledger-sourced). */
  currentTotalBytes: number;
}

/**
 * The single pure gate for one uploaded audio chunk (data-model §6). Mirrors
 * `checkUploadPolicy`'s `{ ok } | { ok: false, code, reason }` result shape so
 * the controller's status mapping is familiar. Total — no throw path.
 *
 * `existingContentType` is the type fixed by this recording's first chunk (or
 * `null`/`undefined` before any chunk has landed); a later chunk declaring a
 * different type is refused (`type_mismatch`) rather than silently accepted,
 * because a mixed-codec recording is unplayable.
 *
 * This is a best-effort, non-atomic pre-check: the authoritative cap
 * enforcement is the atomic `UPDATE … WHERE total_bytes + $n <= $cap` the
 * service issues afterward (research §6), which is immune to a concurrent-
 * upload race this function cannot see.
 */
export function checkAudioChunkPolicy(
  input: { contentType: unknown; size: number; existingContentType?: string | null },
  caps: AudioChunkCaps,
): AudioPolicyResult {
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, code: 'empty', reason: 'chunk is empty (zero bytes)' };
  }

  const contentType = normalizeAudioContentType(input.contentType);
  if (!(contentType in AUDIO_CONTENT_TYPES)) {
    return {
      ok: false,
      code: 'unsupported_type',
      reason: `content type "${contentType || '(missing)'}" is not an allowed audio type`,
    };
  }
  if (input.existingContentType && input.existingContentType !== contentType) {
    return {
      ok: false,
      code: 'type_mismatch',
      reason: `recording was started with "${input.existingContentType}"`,
    };
  }

  const chunkCap = Number.isFinite(caps.maxChunkBytes) && caps.maxChunkBytes > 0 ? caps.maxChunkBytes : Infinity;
  if (size > chunkCap) {
    const mib = (chunkCap / (1024 * 1024)).toFixed(0);
    return { ok: false, code: 'chunk_too_large', reason: `chunk exceeds ${mib} MiB per-chunk limit` };
  }

  const recordingCap = Number.isFinite(caps.maxRecordingBytes) && caps.maxRecordingBytes > 0 ? caps.maxRecordingBytes : Infinity;
  const currentTotal = Number.isFinite(caps.currentTotalBytes) && caps.currentTotalBytes > 0 ? caps.currentTotalBytes : 0;
  if (currentTotal + size > recordingCap) {
    const mib = (recordingCap / (1024 * 1024)).toFixed(0);
    return { ok: false, code: 'recording_too_large', reason: `recording would exceed ${mib} MiB total limit` };
  }

  return { ok: true };
}

/**
 * The object-store key for one audio chunk (data-model §4):
 *   `tenants/{tenantId}/incidents/{incidentId}/recordings/{recordingId}/{seq}{ext}`
 * Derived ENTIRELY from server-side values (FR-009) — no client-supplied
 * string may be a parameter. Every path component passes through the same
 * `[^A-Za-z0-9_-] → _` sanitizer `libs/artifacts/src/storage-key.ts` applies,
 * so a crafted value cannot smuggle `..`. `seq` is zero-padded to 6 digits so
 * lexicographic order equals numeric order.
 */
export function recordingObjectKey(
  tenantId: string,
  incidentId: string,
  recordingId: string,
  seq: number,
  ext: string,
): string {
  const safe = (s: string) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  const dot = ext.startsWith('.') ? ext : `.${ext}`;
  const paddedSeq = String(Math.max(0, Math.trunc(seq))).padStart(6, '0');
  return `tenants/${safe(tenantId)}/incidents/${safe(incidentId)}/recordings/${safe(recordingId)}/${paddedSeq}${dot}`;
}

/**
 * The object-store key for an Egress-produced recording (2026-09-19, specs/
 * 20260919-voice-passive-presence) — one mixed file for the whole recording,
 * unlike `recordingObjectKey`'s per-chunk keys. Same sanitization, same
 * tenant/incident-prefixed shape, so both live under the one existing bucket
 * with no new isolation boundary to reason about.
 */
export function recordingOutputKey(tenantId: string, incidentId: string, recordingId: string, ext: string): string {
  const safe = (s: string) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
  const dot = ext.startsWith('.') ? ext : `.${ext}`;
  return `tenants/${safe(tenantId)}/incidents/${safe(incidentId)}/recordings/${safe(recordingId)}/mixdown${dot}`;
}

/** Platform-wide retention defaults/ceiling (data-model §6). */
export const RETENTION_DEFAULTS: { defaultDays: number; maxDays: number; minDays: number } = {
  defaultDays: 30,
  maxDays: 90,
  minDays: 1,
};

/** The platform's retention limits (mirrors RETENTION_DEFAULTS' shape; config-sourced at the call site). */
export interface RetentionLimits {
  minDays: number;
  maxDays: number;
  defaultDays: number;
}

/**
 * The effective retention window for a new recording (FR-022). `orgSetting`
 * NULL/undefined ⇒ the platform default; the result is ALWAYS clamped to
 * `[minDays, maxDays]` — total, and cannot return an out-of-range or absent
 * value (SC-008: no input produces an unbounded or never-expiring recording).
 */
export function effectiveRetentionDays(orgSetting: number | null | undefined, limits: RetentionLimits): number {
  const raw = orgSetting == null || !Number.isFinite(orgSetting) ? limits.defaultDays : orgSetting;
  return Math.min(limits.maxDays, Math.max(limits.minDays, Math.trunc(raw)));
}

/** Start-anchored expiry (research §7): a war-room recording is bounded by a call, so start vs stop is immaterial. */
export function computeExpiresAt(startedAtIso: string, days: number): string {
  const startMs = Date.parse(startedAtIso);
  return new Date(startMs + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * The FR-024 monotone rule as a pure function: an effective expiry only ever
 * moves EARLIER, never later. Returns the earlier of the two timestamps.
 */
export function descendOnly(currentIso: string, candidateIso: string): string {
  return Date.parse(candidateIso) < Date.parse(currentIso) ? candidateIso : currentIso;
}

/** Whether `expiresAtIso` has passed as of `nowIso` — used by the read path to refuse playback independently of the sweep. */
export function isExpired(expiresAtIso: string, nowIso: string): boolean {
  return Date.parse(expiresAtIso) <= Date.parse(nowIso);
}
