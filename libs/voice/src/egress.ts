// egress.ts — the recording-egress port (2026-09-19, specs/20260919-voice-
// passive-presence): mixes every participant's published microphone into
// one file, server-side. Same shape as media.ts's MediaServerAdapter port —
// a real adapter (LiveKit's, in core-api) is a human-gated follow-up chosen
// by config, never by a credential's presence, and a null/simulated adapter
// is always available so the recording ledger works with no real SFU
// (SC-011: only the real adapter may import a real provider SDK).
export interface EgressStartResult {
  egressId: string;
}

export interface EgressStopResult {
  /** Whether LiveKit finished muxing and uploading the file before the
   * caller's wait budget ran out. */
  complete: boolean;
  fileSizeBytes: number;
}

/** The recording-egress port. `issueToken`-style: implementations orchestrate
 * a real SFU's recording job, never touch bytes themselves — LiveKit uploads
 * straight to the object store; nothing here proxies audio. */
export interface EgressAdapter {
  readonly id: string;
  readonly simulated: boolean;
  /** Starts mixing every published microphone in `room` into one file at
   * `outputKey` in the platform's object store. `null` means no recording
   * capability right now (not configured, or the start call failed) — the
   * caller's ledger row still exists, just with no audio, exactly like a
   * browser with no microphone under the old per-browser capture path. */
  startRoomRecording(room: string, outputKey: string): Promise<EgressStartResult | null>;
  /** Stops the job and waits (briefly) for the finished file. `null` means
   * there was nothing to stop (simulated) or the stop call itself failed. */
  stopRoomRecording(egressId: string): Promise<EgressStopResult | null>;
}

/** The adapter used when no real SFU is configured — never mixes anything.
 * A recording ledger row still exists (feature 051's original guarantee);
 * it just never gets audio, the same outcome as an Egress start failure. */
export class NullEgressAdapter implements EgressAdapter {
  readonly id = 'none';
  readonly simulated = true;
  async startRoomRecording(): Promise<EgressStartResult | null> {
    return null;
  }
  async stopRoomRecording(): Promise<EgressStopResult | null> {
    return null;
  }
}
