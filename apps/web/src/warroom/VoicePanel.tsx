// VoicePanel — war-room voice controls (feature 020d). Join the (simulated) voice
// room, consent-gate recording, and see the live transcript summary. Recording is
// explicit + visible (consent checkbox); the transcript is shown read-only. Real
// media/STT are wired via the 018 integrations wizard in production — in dev this
// drives the simulated media + mock STT endpoints.
import { useState } from 'react';
import { API_BASE, getAccessToken } from '../api';

interface Summary { segmentCount: number; totalTalkMs: number; languages: string[]; speakers: Array<{ speaker: string; utterances: number }>; digest: string[] }

export function VoicePanel({ slug, incident, onClose }: { slug: string; incident: string; onClose: () => void }): React.ReactElement {
  const [joined, setJoined] = useState(false);
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const token = getAccessToken();
  const auth = { authorization: `Bearer ${token ?? ''}`, 'content-type': 'application/json' };
  const base = `${API_BASE}/o/${slug}/incidents/${incident}/voice`;

  const join = async () => {
    const r = await fetch(`${base}/token`, { method: 'POST', headers: auth });
    if (r.ok) { const t = (await r.json()) as { simulated: boolean }; setJoined(true); setMsg(t.simulated ? 'Joined (simulated media room)' : 'Joined'); }
    else setMsg(`Join failed (HTTP ${r.status})`);
  };
  const startRec = async () => {
    const r = await fetch(`${base}/recording/start`, { method: 'POST', headers: auth, body: JSON.stringify({ consent }) });
    if (r.ok) { setRecording(true); setMsg('Recording started (consent recorded)'); }
    else setMsg('Recording needs explicit consent');
  };
  const stopRec = async () => {
    await fetch(`${base}/recording/stop`, { method: 'POST', headers: auth });
    setRecording(false); setMsg('Recording stopped');
  };
  const refresh = async () => {
    const r = await fetch(`${base}/summary`, { headers: { authorization: `Bearer ${token ?? ''}` } });
    if (r.ok) setSummary((await r.json()) as Summary);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.28)', display: 'grid', placeItems: 'center', zIndex: 50 }} onClick={onClose}>
      <div style={{ background: '#fff', borderRadius: 16, padding: 22, width: 'min(560px,92vw)', maxHeight: '84vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 800 }}>Voice room <span style={{ fontSize: 11, fontWeight: 600, color: '#6A6D82' }}>· Hebrew + English</span></div>
          <button onClick={onClose} style={{ marginLeft: 'auto', font: '600 13px sans-serif', background: 'transparent', border: 'none', color: '#6A6D82', cursor: 'pointer' }}>✕</button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {!joined && <button onClick={() => void join()} style={{ font: '600 13px sans-serif', color: '#fff', background: '#2D40CA', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>Join voice</button>}
          {joined && !recording && (
            <>
              <label style={{ fontSize: 12.5, color: '#505362', display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I consent to recording
              </label>
              <button onClick={() => void startRec()} style={{ font: '600 13px sans-serif', color: '#fff', background: consent ? '#DD0C00' : '#c98a86', border: 'none', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>● Start recording</button>
            </>
          )}
          {joined && recording && <button onClick={() => void stopRec()} style={{ font: '600 13px sans-serif', color: '#505362', background: 'transparent', border: '1px solid #D5D6DD', borderRadius: 999, padding: '7px 16px', cursor: 'pointer' }}>■ Stop recording</button>}
          {joined && <button onClick={() => void refresh()} style={{ font: '600 13px sans-serif', color: '#2D40CA', background: 'transparent', border: '1px solid rgba(45,64,202,.4)', borderRadius: 999, padding: '7px 14px', cursor: 'pointer' }}>Refresh transcript</button>}
        </div>
        {msg && <div style={{ fontSize: 12, color: '#6A6D82', marginTop: 8 }}>{msg}</div>}

        {summary && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.08em', color: '#6A6D82' }}>TRANSCRIPT <span style={{ fontWeight: 600 }}>· {summary.segmentCount} segments · {summary.languages.join('/')}</span></div>
            <div style={{ marginTop: 6, maxHeight: 260, overflowY: 'auto', background: '#F9FAFA', border: '1px solid rgba(0,0,0,.08)', borderRadius: 9, padding: '8px 10px' }}>
              {summary.digest.length ? summary.digest.map((d, i) => <div key={i} style={{ fontFamily: 'ui-monospace,monospace', fontSize: 11, padding: '2px 0', color: '#505362' }}>{d}</div>) : <span style={{ fontSize: 12, color: '#6A6D82' }}>No transcript yet.</span>}
            </div>
          </div>
        )}
        <div style={{ fontSize: 11, color: '#6A6D82', marginTop: 12 }}>Dev uses a simulated media room + mock transcription. Real voice/STT providers are configured (with consent) via Integrations. The transcript is folded into the postmortem draft.</div>
      </div>
    </div>
  );
}
