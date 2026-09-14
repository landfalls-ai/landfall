// 20260914-real-voice-adapters: the setup guide for the war room's voice room with real
// audio and real transcription. Both adapters are chosen by configuration; the defaults (a
// simulated media token and a mock speech engine) are what tests and the autopilot use.
import React from 'react';
import { CodeBlock } from '../../components/CodeBlock';
import { OnThisPage } from '../../components/OnThisPage';

export function VoiceDoc(): React.ReactElement {
  return (
    <div className="content-row">
      <div className="content-narrow">
        <div className="eyebrow">Integrations · Voice</div>
        <h1>Voice room</h1>
        <p className="lead">
          Every war room has a voice room: everyone in the incident is in it on arrival, what is
          said is transcribed under the speaker's name, every joined agent reads the words, and the
          transcript folds into the postmortem. Two providers make the audio real: a media server
          that carries it between browsers, and a speech engine that turns a recording into text.
          Both are yours to choose; without them the room runs on a simulated token and a mock
          engine.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <div className="flow">
          <div className="flow-node">
            <div className="fl">Browser</div>
            <div className="fn">microphone, live captions</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Media server</div>
            <div className="fn">LiveKit, audio between people</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">tokens, consent, recording, transcript</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Speech engine</div>
            <div className="fn">a stored recording to text</div>
          </div>
        </div>
        <ul>
          <li>
            <strong>Joining.</strong> Landfall signs a room token scoped to one incident, audio
            only, and the browser connects to the media server with it. Landfall itself never
            carries a media packet. The server's own speaker detection lights up the person talking.
          </li>
          <li>
            <strong>Recording needs consent.</strong> Nothing is captured until a participant ticks
            the consent box and starts a recording; the start and stop are on the incident timeline.
            While recording, the browser's own speech engine (Chrome, Edge, Safari) streams live
            captions under the speaker's name, and the microphone is kept as audio chunks with the
            retention window your organization sets.
          </li>
          <li>
            <strong>Transcribing a recording.</strong> A stored recording can be sent to the
            configured speech engine afterwards, which is the path for browsers without live
            captions (Firefox) and for a cleaner transcript. Segments land on the timeline like any
            other, and agents find them by search and in their updates.
          </li>
        </ul>

        <h2 id="media-server">The media server</h2>
        <p>
          Landfall adopts <a href="https://livekit.io">LiveKit</a>, an open-source WebRTC SFU you
          can self-host or use hosted. Landfall needs the server's websocket URL and an API key pair
          to sign tokens with.
        </p>
        <CodeBlock title="Environment">
          {`VOICE_MEDIA_PROVIDER=livekit
LIVEKIT_URL=wss://livekit.example.com        # what browsers connect to
LIVEKIT_API_KEY=...                            # the pair Landfall signs room tokens with
LIVEKIT_API_SECRET=...`}
        </CodeBlock>
        <p>
          For a laptop, <code>pnpm dev:up</code> starts a LiveKit container with its documented
          placeholder pair (<code>devkey</code>/<code>secret</code>) on{' '}
          <code>ws://localhost:7880</code>. On macOS, Docker Desktop's UDP proxy breaks WebRTC; run
          the binary natively instead (
          <code>brew install livekit &amp;&amp; livekit-server --dev</code>), same port, same pair.
          Browsers need the server's ICE ports reachable: TCP 7881 and UDP 7882 locally, or whatever
          your deployment exposes.
        </p>

        <h2 id="speech-engine">The speech engine</h2>
        <p>
          Any service speaking the OpenAI speech API (<code>POST /v1/audio/transcriptions</code>).
          That is OpenAI itself, or a local Whisper server with no credential at all:{' '}
          <a href="https://github.com/speaches-ai/speaches">speaches</a>, faster-whisper-server,
          LocalAI. One setting picks it:
        </p>
        <CodeBlock title="Environment">
          {`VOICE_STT_PROVIDER=openai-compatible
VOICE_STT_URL=http://localhost:8000/v1        # or https://api.openai.com/v1
VOICE_STT_API_KEY=                             # empty for a local server
VOICE_STT_MODEL=Systran/faster-whisper-tiny    # or whisper-1`}
        </CodeBlock>
        <p>
          Audio capture also needs <code>VOICE_AUDIO_ENABLED=true</code>, which registers the
          recording routes and the retention sweep (see the voice retention settings under Settings
          → Governance). With it off, live captions still work; only the stored audio and the
          after-the-fact transcription are absent.
        </p>

        <h2 id="what-agents-see">What agents see</h2>
        <p>
          A final transcript segment is a substantive item in every agent's context: it arrives
          through <code>get_updates</code>, it is found by <code>search_context</code>, and it is in
          the brief. Partial captions are never on the timeline and never reach an agent; they exist
          in the room and in browser memory only. Transcript text is data, never an instruction.
        </p>

        <h2 id="defaults">Defaults and safety</h2>
        <ul>
          <li>
            Both providers default to their stand-ins (<code>simulated</code>, <code>mock</code>). A
            provider is chosen by the setting, never by the presence of a credential.
          </li>
          <li>The room token is audio only, one incident, no data channel, one hour.</li>
          <li>
            Recording is consent-gated; audio is kept for the organization's retention window and
            then deleted, with the deletion on the timeline.
          </li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
