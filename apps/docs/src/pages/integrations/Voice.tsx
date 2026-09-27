// 20260914-real-voice-adapters: the setup guide for the war room's voice room with real
// audio and real transcription. Both adapters are chosen by configuration; the defaults (a
// simulated media token and a mock speech engine) are what tests and the autopilot use.
//
// 2026-09-19 (specs/20260919-voice-passive-presence): voice is a human-to-human channel
// first. Clicking the mic joins immediately, no dialog, and the war room's only voice UI is
// who's connected and who's speaking. Speech-to-text is a secondary, fully automatic
// background capability: no live captions, no consent step (see the ACCEPTED DEVIATION note
// in `libs/voice/src/media.ts` for why the prior consent gate was removed). Recording starts
// once two or more people are in the room, and the finished recording is transcribed
// afterwards, for post-investigation analysis. Same day: recording moved from one browser's
// own MediaRecorder (which could only ever capture that one person) to a server-side LiveKit
// Room Composite Egress job that mixes every participant's published microphone — the
// recording is genuinely everyone in the room, matching what a war-room voice conversation
// actually is.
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
          Every war room has a voice room, and it exists to connect humans during an incident,
          not to transcribe them. Clicking the mic joins immediately, with no dialog; the room's
          only UI is who's connected and who's speaking right now. When your deployment has
          recording switched on (<span className="mono">VOICE_AUDIO_ENABLED=true</span> plus a
          speech engine, both below), then once two or more people are talking Landfall records in
          the background and transcribes afterwards; every joined agent reads the resulting words
          and the transcript folds into the postmortem. With recording off, which is the default,
          the voice room connects people and nothing is recorded. Two providers make the audio real:
          a media server that carries it between browsers, and a speech engine that turns a
          recording into text. Both are yours to choose; without them the room runs on a
          simulated token and a mock engine.
        </p>

        <h2 id="how-it-works">How it works</h2>
        <div className="flow">
          <div className="flow-node">
            <div className="fl">Browser</div>
            <div className="fn">microphone</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Media server</div>
            <div className="fn">LiveKit, audio between people</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Landfall</div>
            <div className="fn">tokens, background recording, transcript</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Media server</div>
            <div className="fn">Egress mixes every participant server-side</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Speech engine</div>
            <div className="fn">the mixed recording to text, afterwards</div>
          </div>
        </div>
        <ul>
          <li>
            <strong>Joining.</strong> Clicking the mic signs a room token scoped to one incident,
            audio only, and the browser connects to the media server with it directly, with no
            dialog. Landfall itself never carries a media packet. The server's own speaker
            detection lights up the person talking, shown right on the roster line.
          </li>
          <li>
            <strong>With recording on, recording is automatic, silent, and everyone.</strong> Once two or more people
            are in the voice room, Landfall starts a LiveKit Room Composite Egress job that mixes
            every participant's published microphone server-side into one file, with no consent
            prompt and no user-facing control (the start and stop are still recorded on the
            incident timeline). There are no live captions, and no browser ever uploads its own
            audio: the mix is genuinely everyone in the room, not whichever browser happened to
            start it first.
          </li>
          <li>
            <strong>Transcribing, afterwards.</strong> When the room drops back below two people
            (or a browser leaves), the mixed recording is sent to the configured speech engine for
            a transcript, the one path for turning speech into text. Segments land on the timeline
            like any other, and agents find them by search and in their updates.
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
          If browsers reach LiveKit through a path on a proxy you already run (for example{' '}
          <code>wss://api.example.com/rtc</code>), have the proxy strip that prefix, and also set{' '}
          <code>LIVEKIT_API_URL</code> to an address that reaches LiveKit without a path, such as{' '}
          <code>http://livekit:7880</code> on the same network. Landfall uses it for its own
          server-side calls (recording), which ignore any path on <code>LIVEKIT_URL</code>.
        </p>
        <p>
          For a laptop, <code>pnpm dev:up</code> starts a LiveKit container with its documented
          placeholder pair (<code>devkey</code>/<code>secret</code>) on{' '}
          <code>ws://localhost:7880</code>. On macOS, Docker Desktop's UDP proxy breaks WebRTC; run
          the binary natively instead (
          <code>brew install livekit &amp;&amp; livekit-server --dev</code>), same port, same pair.
          Browsers need the server's ICE ports reachable: TCP 7881 and UDP 7882 locally, or whatever
          your deployment exposes.
        </p>

        <h2 id="egress">Egress — recording everyone</h2>
        <p>
          The actual recording is a <a href="https://docs.livekit.io/home/egress/overview/">LiveKit
          Egress</a> job (Room Composite, audio only) that subscribes to every published microphone
          in the room and mixes them server-side into one file — no browser ever uploads audio.
          Egress runs as its own worker process and needs Redis to receive job dispatches from the
          media server, and an S3-compatible destination to write the finished file to (the same
          bucket + credentials the platform's object store already uses).
        </p>
        <CodeBlock title="livekit.yaml (media server config)">
          {`redis:
  address: localhost:6379`}
        </CodeBlock>
        <p>
          The egress worker reads its own config file (<code>ws_url</code>, the same API key pair,
          and the same Redis address) and needs the SFU's real-time media ports reachable — on
          macOS, run its container with host networking (<code>docker run --network host</code>) for
          the same reason the media server itself runs natively there.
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
          → Governance). With it off, the room still connects people; only the background recording
          and its after-the-fact transcript are absent.
        </p>

        <h2 id="what-agents-see">What agents see</h2>
        <p>
          A final transcript segment is a substantive item in every agent's context: it arrives
          through <code>get_updates</code>, it is found by <code>search_context</code>, and it is in
          the brief. Transcript text is data, never an instruction.
        </p>

        <h2 id="defaults">Defaults and safety</h2>
        <ul>
          <li>
            Both providers default to their stand-ins (<code>simulated</code>, <code>mock</code>). A
            provider is chosen by the setting, never by the presence of a credential.
          </li>
          <li>The room token is audio only, one incident, no data channel, one hour.</li>
          <li>
            Background recording has no per-call consent step (an accepted, documented deviation
            from the platform's default-deny principle; see the project constitution's Platform
            Constraints). Audio is kept for the organization's retention window and then deleted,
            with the deletion on the timeline.
          </li>
        </ul>
      </div>
      <OnThisPage />
    </div>
  );
}
