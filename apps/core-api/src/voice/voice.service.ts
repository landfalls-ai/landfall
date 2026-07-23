// voice.service.ts — war-room voice orchestration (feature 020b). Issues (simulated)
// room tokens, runs the consent-gated recording lifecycle, ingests transcript
// segments as voice.* timeline events, and projects a voice summary. Appends go
// through IncidentsService (the one audited, event-sourced append path); the media
// server is the SIMULATED adapter only — no real SFU credentials are wired here.
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {
  buildVoiceSummary,
  checkRecordingConsent,
  MockSttAdapter,
  recordingProvenance,
  segmentPayload,
  SimulatedMediaServerAdapter,
  VOICE_EVENT_TYPES,
  type MediaServerAdapter,
  type SttAdapter,
  type SttUtterance,
  type VoiceSegment,
  type VoiceSummary,
} from '@landfall/voice';
import { IncidentsService } from '../incidents/incidents.service';

/** A transcript segment as accepted from a client/STT adapter over the wire. */
interface SegmentInput {
  speaker: string;
  startMs: number;
  endMs: number;
  text: string;
  lang: string;
  confidence?: number;
}

@Injectable()
export class VoiceService {
  // The ONLY media adapter wired: the simulation one (no real SFU credentials).
  private readonly media: MediaServerAdapter = new SimulatedMediaServerAdapter();
  // The ONLY STT adapter wired: the deterministic mock (no real STT service/creds).
  // A local-Whisper adapter or a provider (via the 018 wizard) implements the same
  // port as a human-gated follow-up.
  private readonly stt: SttAdapter = new MockSttAdapter();

  constructor(private readonly incidents: IncidentsService) {}

  /** Issue a (simulated) room-join token for the caller on this incident's voice room. */
  issueToken(slug: string, incidentId: string, identity: string) {
    return this.media.issueToken({ room: `${slug}:${incidentId}`, identity });
  }

  /** Start a recording — REJECTED without explicit consent — and emit voice.recording_started. */
  async startRecording(slug: string, incidentId: string, consent: unknown, actor: string) {
    const gate = checkRecordingConsent(consent);
    if (!gate.ok) throw new BadRequestException(gate.reason);
    const provenance = recordingProvenance(this.media, 'live');
    await this.append(slug, incidentId, VOICE_EVENT_TYPES.RECORDING_STARTED, { consent: true, startedBy: actor, provenance }, actor);
    return { recording: true, provenance };
  }

  /** Stop a recording and emit voice.recording_stopped. */
  async stopRecording(slug: string, incidentId: string, actor: string) {
    await this.append(slug, incidentId, VOICE_EVENT_TYPES.RECORDING_STOPPED, { stoppedBy: actor }, actor);
    return { recording: false };
  }

  /**
   * Ingest transcript segments as voice.segment timeline events. Segment timing
   * (startMs/endMs) is preserved in the payload; the row occurredAt is ingest time.
   * Transcript text is untrusted DATA — stored verbatim, never interpreted.
   */
  async ingestSegments(slug: string, incidentId: string, segments: SegmentInput[], engine: string, actor: string) {
    if (!Array.isArray(segments) || segments.length === 0) throw new BadRequestException('segments required');
    const provenance = { engine: engine || this.media.id, mode: 'batch' as const };
    let appended = 0;
    for (const s of segments) {
      const seg: VoiceSegment = { speaker: String(s.speaker ?? 'unknown'), startMs: Number(s.startMs ?? 0), endMs: Number(s.endMs ?? 0), text: String(s.text ?? ''), lang: String(s.lang ?? 'en'), confidence: s.confidence };
      await this.append(slug, incidentId, VOICE_EVENT_TYPES.SEGMENT, segmentPayload(seg, provenance), actor);
      appended += 1;
    }
    return { appended };
  }

  /**
   * Transcribe utterances via the STT adapter (mock in dev) → append the resulting
   * diarized segments as voice.segment events. This is the STT→timeline path; a real
   * adapter (local Whisper / a provider via 018) would replace the mock behind the port.
   */
  async transcribe(slug: string, incidentId: string, utterances: SttUtterance[], mode: 'live' | 'batch', actor: string) {
    if (!Array.isArray(utterances) || utterances.length === 0) throw new BadRequestException('utterances required');
    const transcript = this.stt.transcribe({ incidentId, mode, utterances });
    for (const seg of transcript.segments) {
      await this.append(slug, incidentId, VOICE_EVENT_TYPES.SEGMENT, segmentPayload(seg, transcript.provenance), actor);
    }
    return { engine: this.stt.id, appended: transcript.segments.length };
  }

  /** Read-only voice summary projected from this incident's voice.segment events. */
  async summary(slug: string, incidentId: string): Promise<VoiceSummary> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    const segments: VoiceSegment[] = tl
      .filter((e) => e.type === VOICE_EVENT_TYPES.SEGMENT)
      .map((e) => {
        const p = (e.payload ?? {}) as Record<string, unknown>;
        return { speaker: String(p.speaker ?? 'unknown'), startMs: Number(p.startMs ?? 0), endMs: Number(p.endMs ?? 0), text: String(p.text ?? ''), lang: String(p.lang ?? 'en') };
      });
    return buildVoiceSummary({ incidentId, segments, provenance: { engine: this.media.id, mode: 'batch' } });
  }

  /** Append a timeline event, resolving expectedSeq with a small retry on concurrent writers. */
  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append voice event after retries');
  }
}
