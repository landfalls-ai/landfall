// VoicePanel — war-room voice controls (feature 020d). Join the (simulated)
// voice room, consent-gate recording, and see the live transcript summary.
// Recording is explicit + visible; the transcript is read-only.
//
// #1050: `voice` is now a prop, not a hook called in here — this component
// used to own `useVoice()` itself, so closing the dialog (the × button,
// Escape, backdrop) unmounted it and silently discarded ALL join/recording
// state with no leave of any kind. The controller now lives in WarRoomPage
// (mounted for the incident's whole lifetime), so closing this modal is
// JUST a visibility toggle — "still in the voice room" survives it, and the
// only way to actually stop being in it is the explicit Leave button below.
import React from 'react';
import { Button, Modal, SectionLabel, Well } from '../../ds';
import type { VoiceController } from './hooks/useVoice';

interface VoicePanelProps {
  voice: VoiceController;
  onClose: () => void;
}

export function VoicePanel({ voice, onClose }: VoicePanelProps): React.ReactElement {
  return (
    <Modal
      onClose={onClose}
      title={
        <>
          Voice room <span className="ds-muted" style={{ fontSize: 11, fontWeight: 600 }}>· Hebrew + English</span>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
        {!voice.joined && (
          <Button
            variant="primary"
            onClick={() => {
              void voice.join().then((joined) => {
                // #1050: close automatically on a successful join — the
                // thing this dialog exists to do is now done. A failed join
                // leaves it open with the error message below, so the
                // person can see what happened and retry.
                if (joined) onClose();
              });
            }}
          >
            Join voice
          </Button>
        )}
        {voice.joined && !voice.recording && (
          <>
            <label style={{ fontSize: 12.5, color: 'var(--t2)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={voice.consent}
                onChange={(e) => voice.setConsent(e.target.checked)}
              />
              I consent to recording
            </label>
            <Button variant="danger" disabled={!voice.consent} onClick={() => void voice.startRec()}>
              ● Start recording
            </Button>
          </>
        )}
        {voice.joined && voice.recording && (
          <Button variant="outline" onClick={() => void voice.stopRec()}>
            ■ Stop recording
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
        Dev uses a simulated media room + mock transcription. Real voice/STT providers are
        configured (with consent) via Integrations. The transcript is folded into the postmortem
        draft.
      </div>
    </Modal>
  );
}
