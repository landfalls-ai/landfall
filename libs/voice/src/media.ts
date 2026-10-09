// media.ts — the media-server port + a SIMULATED adapter + the recording consent
// guard (feature 020b). Landfall issues room tokens and orchestrates recording; it
// does NOT hand-roll media. A real adapter (e.g. LiveKit) is a human-gated follow-up
// that needs SFU credentials via the feature-018 wizard. The ONLY adapter wired in
// dev/tests is the simulation one — it mints a clearly-fake, non-cryptographic token
// and never touches a real SFU, so the autopilot wires no real media credentials.
import type { VoiceProvenance } from './types';

/** A room-join token handed to a client to connect to the media server. */
export interface VoiceRoomToken {
  room: string;
  identity: string;
  token: string;
  /** SFU websocket URL the client connects to (a placeholder in simulation). */
  url: string;
  /** ISO expiry of the token. */
  expiresAt: string;
  /** True when produced by the simulation adapter (never a real SFU credential). */
  simulated: boolean;
}

export interface IssueTokenOptions {
  room: string;
  identity: string;
  /** Token lifetime in ms (default 1h). */
  ttlMs?: number;
  /** Injected clock for deterministic tests. */
  nowMs?: number;
}

/** The media-server port. verify()-style: implementations orchestrate, never embed media.
 * `issueToken` may be asynchronous: a real SFU's token is a signed JWT and the
 * signing libraries are async (2026-09-14, the LiveKit adapter in core-api). */
export interface MediaServerAdapter {
  readonly id: string;
  readonly simulated: boolean;
  issueToken(opts: IssueTokenOptions): VoiceRoomToken | Promise<VoiceRoomToken>;
}

/**
 * The ONLY adapter registered in dev/tests. Produces a deterministic, obviously-fake
 * token (base64 of the claims) — NOT a real SFU credential. A production LiveKit/etc.
 * adapter implementing this same port is a documented, human-gated follow-up.
 */
export class SimulatedMediaServerAdapter implements MediaServerAdapter {
  readonly id = 'simulated';
  readonly simulated = true;

  issueToken(opts: IssueTokenOptions): VoiceRoomToken {
    const now = opts.nowMs ?? Date.now();
    const ttl = opts.ttlMs ?? 60 * 60 * 1000;
    const expiresAt = new Date(now + ttl).toISOString();
    const claims = {
      room: opts.room,
      identity: opts.identity,
      exp: Math.floor((now + ttl) / 1000),
      sim: true,
    };
    const token = `sim.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
    return {
      room: opts.room,
      identity: opts.identity,
      token,
      url: 'wss://simulated.local/rtc',
      expiresAt,
      simulated: true,
    };
  }
}

/**
 * ACCEPTED DEVIATION from constitution Principle II (2026-09-19, operator directive,
 * `specs/20260919-voice-passive-presence/`): recording used to be REJECTED without an
 * explicit, affirmative `consent === true` from the caller (the `checkRecordingConsent`
 * gate this comment replaces). Voice is now primarily a human-to-human channel — joining
 * never blocks on a dialog — and background audio capture for later, post-investigation
 * STT starts automatically once two or more people are in the room, with no per-call
 * human consent step. See the constitution's Platform Constraints section for the
 * recorded deviation.
 */

/** Provenance for a simulated/live recording session (engine label is the adapter id). */
export function recordingProvenance(
  adapter: MediaServerAdapter,
  mode: 'live' | 'batch',
  recordingKey?: string,
): VoiceProvenance {
  return { engine: adapter.id, mode, ...(recordingKey ? { recordingKey } : {}) };
}
