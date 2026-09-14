// VoicePanel — war-room voice controls (feature 020d). See the live transcript,
// consent-gate a recording, leave. Recording is explicit + visible; the
// transcript is read-only.
//
// #1050: `voice` is a prop, not a hook called in here — the controller lives in
// WarRoomPage (mounted for the incident's whole lifetime), so closing this
// modal is JUST a visibility toggle.
//
// 2026-09-13 (operator directive): joining is automatic on entering the
// incident (useVoice autoJoin), so this panel no longer asks anyone to join.
// It opens straight onto the transcript; the only button that changes any
// server state is the consent-gated recording. A failed auto-join shows the
// reason and one retry.
//
// 2026-09-14 (real voice): with a real SFU the panel says so, offers a mute,
// and — where this browser has no speech engine of its own — a button that
// has the server's engine transcribe the last recording.
import React from 'react';
import { Button, Modal, SectionLabel, Well } from '../ds';
import type { VoiceController } from './hooks/useVoice';

interface VoicePanelProps {
  voice: VoiceController;
  onClose: () => void;
}

function mediaLine(voice: VoiceController): string {
  if (!voice.joined) return 'Not in the voice room.';
  if (voice.mediaConnected)
    return `Audio is live through the ${voice.capabilities?.media ?? 'media'} room${voice.micMuted ? ' · microphone muted' : ''}.`;
  if (voice.capabilities && !voice.capabilities.simulatedMedia)
    return 'In the room, audio not connected.';
  return 'In the voice room (simulated media room: no audio is carried).';
}

export function VoicePanel({ voice, onClose }: VoicePanelProps): React.ReactElement {
  const canTranscribe =
    Boolean(voice.capabilities?.speechEngine) && Boolean(voice.lastRecordingId) && !voice.recording;
  return (
    <Modal
      onClose={onClose}
      title={
        <>
          Voice room{' '}
          <span className="ds-muted" style={{ fontSize: 11, fontWeight: 600 }}>
            · Hebrew + English
          </span>
        </>
      }
    >
      <div
        className="ds-muted"
        style={{ fontSize: 12, marginTop: 6 }}
        data-testid="voice-media-line"
      >
        {mediaLine(voice)}
      </div>
      <div
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}
      >
        {!voice.joined && (
          <Button variant="primary" onClick={() => void voice.join()}>
            Retry joining
          </Button>
        )}
        {voice.mediaConnected && (
          <Button
            variant="outline"
            onClick={() => void voice.toggleMic()}
            aria-pressed={voice.micMuted}
          >
            {voice.micMuted ? '🔇 Unmute' : '🎙 Mute'}
          </Button>
        )}
        {voice.joined && !voice.recording && (
          <>
            <label
              style={{
                fontSize: 12.5,
                color: 'var(--t2)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <input
                type="checkbox"
                checked={voice.consent}
                onChange={(e) => voice.setConsent(e.target.checked)}
              />
              I consent to recording
            </label>
            <Button
              variant="danger"
              disabled={!voice.consent}
              onClick={() => void voice.startRec()}
            >
              ● Start recording
            </Button>
          </>
        )}
        {voice.joined && voice.recording && (
          <Button variant="outline" onClick={() => void voice.stopRec()}>
            ■ Stop recording
          </Button>
        )}
        {canTranscribe && (
          <Button variant="outline" onClick={() => void voice.transcribeLast()}>
            Transcribe recording ({voice.capabilities?.speechEngine})
          </Button>
        )}
        {voice.joined && (
          <Button variant="outline" onClick={() => void voice.refresh()}>
            Refresh transcript
          </Button>
        )}
        {voice.joined && (
          <Button
            variant="outline"
            onClick={() => {
              void voice.leave().then(() => onClose());
            }}
          >
            Leave voice room
          </Button>
        )}
      </div>
      {voice.message && (
        <div className="ds-muted" style={{ fontSize: 12, marginTop: 8 }}>
          {voice.message}
        </div>
      )}

      {voice.joined && voice.partial && (
        <div style={{ marginTop: 14 }}>
          <SectionLabel>Live · {voice.partial.speaker}</SectionLabel>
          <Well className="wr-voice-transcript wr-voice-transcript--live">
            <div className="wr-voice-line wr-voice-line--live">
              <span className="wr-live-dot" aria-hidden="true" /> {voice.partial.text}
            </div>
          </Well>
        </div>
      )}

      {voice.summary && (
        <div style={{ marginTop: 14 }}>
          <SectionLabel>
            Transcript · {voice.summary.segmentCount} segments · {voice.summary.languages.join('/')}
          </SectionLabel>
          <Well className="wr-voice-transcript">
            {voice.summary.digest.length ? (
              voice.summary.digest.map((d, i) => (
                <div key={i} className="wr-voice-line">
                  {d}
                </div>
              ))
            ) : (
              <span className="ds-muted" style={{ fontSize: 12 }}>
                No transcript yet.
              </span>
            )}
          </Well>
        </div>
      )}
      <div className="ds-muted" style={{ fontSize: 11, marginTop: 12 }}>
        Everyone in the incident is in the voice room. Recording needs consent. While recording,{' '}
        {voice.browserSpeech
          ? 'this browser captions what you say live'
          : 'this browser cannot caption live; the recording can be transcribed afterwards'}
        {voice.capabilities?.speechEngine
          ? ` and the ${voice.capabilities.speechEngine} engine can transcribe stored audio`
          : ''}
        . The transcript is folded into the postmortem draft.
      </div>
    </Modal>
  );
}
