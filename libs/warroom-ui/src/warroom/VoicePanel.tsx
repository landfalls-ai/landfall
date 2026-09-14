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
import React from 'react';
import { Button, Modal, SectionLabel, Well } from '../ds';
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
          <Button variant="primary" onClick={() => void voice.join()}>
            Retry joining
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
        Everyone in the incident is in the voice room. Dev uses a simulated media room + mock
        transcription; real voice/STT providers are configured (with consent) via Integrations. The
        transcript is folded into the postmortem draft.
      </div>
    </Modal>
  );
}
