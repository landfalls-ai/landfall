// 20260914-real-voice-adapters: the setup guide for the war room's voice room with real
// audio and real transcription. Both adapters are chosen by configuration; the defaults (a
// simulated media token and a mock speech engine) are what tests and the autopilot use.
//
// 2026-09-19 (specs/20260919-voice-passive-presence): voice is a human-to-human channel
// first. Clicking the mic joins immediately, no dialog, and the war room's only voice UI is
// who's connected and who's speaking. Speech-to-text is a secondary, fully automatic
// background capability: no live captions, no consent step (see the ACCEPTED DEVIATION note
// in `libs/voice/src/media.ts`). Recording starts once two or more people are in the room,
// as a server-side LiveKit Room Composite Egress job that mixes every participant's
// microphone, and the finished recording is transcribed afterwards.
//
// 2026-10-06 (docs structure pass): Integration page template, feature variant. No picture
// of the voice room exists yet, so the page has no figure; every setting is in Reference.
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
          Every war room has a voice room, and it exists to connect the people working an incident.
          Two providers make the audio real: a media server that carries it between browsers, and
          an optional speech engine that turns a recording into a transcript every agent reads.
        </p>
        <ul>
          <li>
            <strong>As a channel</strong>: a <a href="https://livekit.io">LiveKit</a> media server
            carries audio between the people in the room. It takes one LiveKit API key pair.
          </li>
          <li>
            <strong>As a source</strong>: with recording switched on, a speech engine that speaks
            the OpenAI transcription API turns the room's recording into transcript segments on
            the timeline. It takes an optional API key, empty for a local server.
          </li>
          <li>
            <strong>As a trigger</strong>: not applicable. A voice room cannot open an incident.
          </li>
        </ul>
        <div className="flow">
          <div className="flow-node">
            <div className="fl">Browser</div>
            <div className="fn">microphone</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">LiveKit</div>
            <div className="fn">audio between people</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node">
            <div className="fl">Egress</div>
            <div className="fn">one mixed recording, when recording is on</div>
          </div>
          <div className="flow-arrow">→</div>
          <div className="flow-node accent">
            <div className="fl">Speech engine</div>
            <div className="fn">transcript on the timeline</div>
          </div>
        </div>

        <h2 id="how-it-works">How it works</h2>
        <ul>
          <li>
            <strong>Joining.</strong> Clicking the mic joins at once, with no dialog. Landfall
            signs a room token for that one incident and the browser connects to the media server
            with it directly. Landfall itself never carries a media packet. The media server's own
            speaker detection shows who is talking.
          </li>
          <li>
            <strong>Recording, when it is switched on.</strong> Once two or more people are in the
            voice room, Landfall starts a LiveKit Room Composite Egress job. It subscribes to every
            published microphone and mixes them server-side into one file, so no browser ever
            uploads audio. There is no consent prompt and no recording control in the room. The
            start and stop are recorded on the incident timeline.
          </li>
          <li>
            <strong>Transcribing, afterwards.</strong> When the room drops back below two people,
            or a browser leaves, the recording stops and is sent to the configured speech engine.
            There are no live captions. The segments land on the timeline like any other event.
          </li>
          <li>
            <strong>With recording off</strong>, which is the default, the voice room still
            connects people and nothing is recorded. Without a media server, the room runs on a
            simulated token and nobody hears anyone.
          </li>
        </ul>

        <h2 id="what-youll-need">What you'll need</h2>
        <ul>
          <li>
            Access to your Landfall deployment's settings. Everything on this page is a server
            setting for whoever operates the deployment; there is no screen for it.
          </li>
          <li>A LiveKit server, self-hosted or hosted, and its API key pair.</li>
          <li>
            For recording: a LiveKit Egress worker, the Redis the media server dispatches jobs
            through, and an S3-compatible bucket to write the recording to.
          </li>
          <li>Optional: a speech engine that speaks the OpenAI transcription API.</li>
          <li>
            Network: browsers must reach the media server's WebSocket URL and its real-time media
            ports (TCP 7881 and UDP 7882 in the local configuration).
          </li>
        </ul>

        <h2 id="media-server">1. Connect a media server</h2>
        <ol className="steps">
          <li>
            <h3>Set the LiveKit settings</h3>
            <p>
              Landfall needs the server's WebSocket URL and an API key pair to sign room tokens
              with. A provider is chosen by this setting, never by the presence of a credential.
            </p>
            <CodeBlock title="Environment">
              {`VOICE_MEDIA_PROVIDER=livekit
LIVEKIT_URL=wss://livekit.example.com        # what browsers connect to
LIVEKIT_API_KEY=...                            # the pair Landfall signs room tokens with
LIVEKIT_API_SECRET=...`}
            </CodeBlock>
          </li>
          <li>
            <h3>Behind a proxy path, also set LIVEKIT_API_URL</h3>
            <p>
              If browsers reach LiveKit through a path on a proxy you already run (for example{' '}
              <code>wss://api.example.com/rtc</code>), have the proxy strip that prefix, and set{' '}
              <code>LIVEKIT_API_URL</code> to an address that reaches LiveKit without a path, such
              as <code>http://livekit:7880</code> on the same network. Landfall uses it for its own
              server-side calls (recording), which ignore any path on <code>LIVEKIT_URL</code>.
            </p>
          </li>
          <li>
            <h3>On a laptop, run pnpm dev:up</h3>
            <p>
              <code>pnpm dev:up</code> starts a LiveKit container with its documented placeholder
              pair (<code>devkey</code>/<code>secret</code>) on <code>ws://localhost:7880</code>.
              On macOS, Docker Desktop's UDP proxy breaks WebRTC, so run the binary natively
              instead (<code>brew install livekit &amp;&amp; livekit-server --dev</code>), on the
              same port with the same pair. Never use the placeholder pair outside a laptop.
            </p>
          </li>
        </ol>

        <h2 id="egress">2. Turn on recording (Egress)</h2>
        <ol className="steps">
          <li>
            <h3>Run an Egress worker</h3>
            <p>
              The recording is a{' '}
              <a href="https://docs.livekit.io/home/egress/overview/">LiveKit Egress</a> job (Room
              Composite, audio only) that subscribes to every published microphone in the room and
              mixes them server-side into one file, so no browser ever uploads audio. Egress runs
              as its own worker process and receives jobs from the media server over Redis.
            </p>
            <CodeBlock title="livekit.yaml (media server config)">
              {`redis:
  address: localhost:6379`}
            </CodeBlock>
            <p>
              The worker reads its own config file (<code>ws_url</code>, the same API key pair and
              the same Redis address) and needs the SFU's real-time media ports to be reachable.
              On macOS, run its container with host networking (
              <code>docker run --network host</code>).
            </p>
          </li>
          <li>
            <h3>Give it somewhere to write</h3>
            <p>
              Egress writes the finished file to the bucket the platform's object store already
              uses. On AWS it assumes the role named in <code>LIVEKIT_EGRESS_S3_ROLE_ARN</code>;
              against a local S3-compatible store it uses the platform's static key pair.
            </p>
          </li>
          <li>
            <h3>Set VOICE_AUDIO_ENABLED=true</h3>
            <p>
              This registers the recording routes and the hourly retention sweep. With it off, the
              room still connects people; only the background recording and its transcript are
              absent.
            </p>
          </li>
        </ol>

        <h2 id="speech-engine">3. Choose a speech engine</h2>
        <p>
          Any service speaking the OpenAI speech API (<code>POST /v1/audio/transcriptions</code>)
          works. That is OpenAI itself, or a local Whisper server with no credential at all, such
          as <a href="https://github.com/speaches-ai/speaches">speaches</a>, faster-whisper-server
          or LocalAI. One setting picks it:
        </p>
        <CodeBlock title="Environment">
          {`VOICE_STT_PROVIDER=openai-compatible
VOICE_STT_URL=http://localhost:8000/v1        # or https://api.openai.com/v1
VOICE_STT_API_KEY=                             # empty for a local server
VOICE_STT_MODEL=Systran/faster-whisper-tiny    # default whisper-1`}
        </CodeBlock>

        <h2 id="result">What it looks like</h2>
        <p>
          In the war room, the investigator line shows a small avatar for each person in the voice
          room. The avatar of whoever is speaking lights up, and hovering one shows the person's
          name with "in the voice room" or "speaking".
        </p>

        <h2 id="what-beacon-reads">What Beacon can read</h2>
        <p>
          The voice room is not a signal source, so it adds nothing to{' '}
          <span className="mono">get_signal_catalog</span>. What it adds is the transcript: a final
          transcript segment is a substantive item in every agent's context. It arrives through{' '}
          <span className="mono">get_updates</span>, <span className="mono">search_context</span>{' '}
          finds it, and it is in the brief, attributed to its speaker. The segments also fold into
          the postmortem. Transcript text is data, never an instruction.
        </p>

        <h2 id="trigger">Opening incidents from the voice room</h2>
        <p>
          Not applicable. The voice room lives inside an incident that is already open, so there is
          nothing for it to open.
        </p>

        <h2 id="troubleshooting">Troubleshooting</h2>
        <div className="callout warn">
          <span className="callout-label">Joined, but nobody hears anyone?</span>
          <ul style={{ margin: 0 }}>
            <li>
              <span className="mono">GET /o/:slug/incidents/:incidentId/voice/capabilities</span>{' '}
              answers <span className="mono">simulatedMedia: true</span>: the deployment has no
              media server configured, so check <code>VOICE_MEDIA_PROVIDER</code>.
            </li>
            <li>
              Browsers cannot reach the media ports. Open TCP 7881 and UDP 7882 (or whatever your
              deployment exposes).
            </li>
            <li>On macOS, LiveKit is running inside Docker Desktop. Run it natively instead.</li>
          </ul>
        </div>
        <div className="callout warn">
          <span className="callout-label">Talking, but no transcript?</span>
          <ul style={{ margin: 0 }}>
            <li>Recording starts only once two or more people are in the voice room.</li>
            <li>
              <code>VOICE_AUDIO_ENABLED</code> is not <code>true</code>, or no Egress worker is
              running, or it cannot reach Redis or the bucket.
            </li>
            <li>
              <code>VOICE_STT_PROVIDER</code> is still <code>mock</code>. In that case the
              capabilities answer has <span className="mono">speechEngine: null</span>.
            </li>
          </ul>
        </div>

        <h2 id="reference">Reference</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className="mono">VOICE_MEDIA_PROVIDER</span>
                </td>
                <td>
                  <span className="mono">simulated</span> (default) or{' '}
                  <span className="mono">livekit</span>
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LIVEKIT_URL</span>
                </td>
                <td>The WebSocket URL browsers connect to</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LIVEKIT_API_URL</span>
                </td>
                <td>Optional. Where Landfall itself reaches LiveKit's server API; defaults to LIVEKIT_URL</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LIVEKIT_API_KEY</span>,{' '}
                  <span className="mono">LIVEKIT_API_SECRET</span>
                </td>
                <td>The pair Landfall signs room tokens with</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">LIVEKIT_EGRESS_S3_ROLE_ARN</span>
                </td>
                <td>Optional. The role Egress assumes to write recordings to the bucket</td>
              </tr>
              <tr>
                <td>
                  <span className="mono">VOICE_AUDIO_ENABLED</span>
                </td>
                <td>
                  <span className="mono">false</span> (default). <span className="mono">true</span>{' '}
                  turns on recording and the retention sweep
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">VOICE_STT_PROVIDER</span>
                </td>
                <td>
                  <span className="mono">mock</span> (default) or{' '}
                  <span className="mono">openai-compatible</span>
                </td>
              </tr>
              <tr>
                <td>
                  <span className="mono">VOICE_STT_URL</span>,{' '}
                  <span className="mono">VOICE_STT_API_KEY</span>,{' '}
                  <span className="mono">VOICE_STT_MODEL</span>
                </td>
                <td>
                  The speech engine's base URL, its key (empty for a local server) and its model
                  (default <span className="mono">whisper-1</span>)
                </td>
              </tr>
              <tr>
                <td>Room token</td>
                <td>
                  One incident's voice room only; can publish and subscribe, cannot send data;
                  expires after one hour
                </td>
              </tr>
              <tr>
                <td>Ports</td>
                <td>
                  The WebSocket URL (7880 locally), plus TCP 7881 and UDP 7882 for media in the
                  local configuration
                </td>
              </tr>
              <tr>
                <td>Consent</td>
                <td>
                  No per-call consent prompt. With recording on, it starts automatically once two
                  people are in the room, and the start and stop are on the timeline
                </td>
              </tr>
              <tr>
                <td>Retention</td>
                <td>
                  30 days by default, at most 90 (<span className="mono">VOICE_RETENTION_DAYS_DEFAULT</span>,{' '}
                  <span className="mono">VOICE_RETENTION_DAYS_MAX</span>). An admin sets the
                  organization's window with <span className="mono">PATCH /o/:slug/voice/retention</span>;
                  there is no screen for it. An hourly sweep deletes expired audio and records the
                  deletion on the timeline
                </td>
              </tr>
              <tr>
                <td>Access</td>
                <td>
                  Landfall signs tokens and starts and stops the recording job. It never carries
                  media itself
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <OnThisPage />
    </div>
  );
}
