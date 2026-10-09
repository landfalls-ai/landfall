# Real voice adapters

**Status**: implemented and deployed 2026-09-14 (PRs #2236, #2237, #2239), the last open item of the
2026-09-13 multi-investigator evaluation ("Three Investigators, One Room"). Closes what feature 020
(`specs/020-voice-collaboration`) deferred as "a human-gated follow-up": the media transport and the
speech engine behind the ports it defined. Feature 048's streaming port and feature 051's audio
chunk store are used as they are; nothing durable is added (no migration, no new event type).
Production wiring (PR #2239) is live on `dev`; STT is deliberately still the mock engine there
(operator directive: the conversation itself matters, not transcription derivatives).

## What was true before

The voice room had every part except the audio. Joining minted a simulated token, recording was
consent-gated and appended real timeline events, a transcript stream produced partials and finals,
audio chunks could be stored and swept, and agents heard the words. But no browser captured a
microphone, no audio crossed between browsers, and the only speech engine consumed text. Two
structural tests pinned that state (`streaming-mock-only.spec.ts`, `recording-guardrails.spec.ts`)
so the autopilot would never wire a real credential.

## Decisions

1. **Media transport: LiveKit, self-hosted, adopted not built.** Feature 020 named it as the
   candidate; it is the OSS WebRTC SFU with a maintained JS client and server SDK. core-api signs
   a room token (`LiveKitMediaServerAdapter`, `apps/core-api/src/voice/livekit-media.adapter.ts`)
   scoped to one war room, audio publish and subscribe only, no data channel. The browser connects
   to the SFU directly (`libs/warroom-ui/src/warroom/voice/mediaRoom.ts`); core-api never touches a
   media packet. Identity is the human actor id, so the SFU's own active-speaker list drives the
   roster highlight without name matching.
2. **Live captions: the browser is the streaming engine.** The Web Speech API produces exactly
   what feature 048's stream endpoints consume: interim results that revise an utterance, then one
   final. `browserSpeech.ts` streams them to `voice/stream/*` under the speaker's name. No server
   engine, no credential, and the room sees a partial the moment someone talks. Where the API is
   missing (Firefox), the stored recording is transcribed afterwards.
3. **Batch engine: one adapter for OpenAI and every local Whisper server.** They speak the same
   API (`POST /v1/audio/transcriptions`, multipart, `verbose_json`), so
   `OpenAiCompatibleSttAdapter` covers a laptop running speaches/faster-whisper-server/LocalAI with
   no key and a paid provider with one. Deliberately no vendor SDK: a multipart POST over the
   platform fetch. A new port, `AudioSttAdapter` (`libs/voice/src/stt.ts`), takes audio bytes; the
   text-utterance ports and their mocks are unchanged.
4. **Chosen by config, never by a credential's presence.** `VOICE_MEDIA_PROVIDER` and
   `VOICE_STT_PROVIDER` default to `simulated` and `mock`. Tests, CI and the autopilot keep the
   stand-ins. The credential enters the voice path in exactly one place,
   `AppConfigService.voiceProviders`; no adapter reads the environment.
5. **Audio capture rides feature 051's store.** While recording, a MediaRecorder over the published
   microphone (or a directly requested one on the simulated path) uploads 5 s chunks to the
   existing `recordings/:id/audio` route. `POST voice/recordings/:id/transcribe` joins the chunks
   and runs the configured engine; segments land with `mode: 'batch'` and the recording id as
   provenance. This is a member's explicit request, never a side effect of capture.
6. **Joining never waits on audio.** The token makes the viewer a member of the voice room; the
   SFU connection proceeds in the background with a 20 s timeout and reports through
   `mediaConnected`. A slow or failing media path leaves the person in the room with a message.

## Guardrails reconciled

- `recording-guardrails.spec.ts`: the media SDK may be imported in the one adapter file and
  nowhere else; audio reaches the `AudioSttAdapter` port through `transcribeRecording` only, never
  an agent path; no `process.env` read anywhere in the voice path (still true).
- `streaming-mock-only.spec.ts`: unchanged and still green. The only streaming adapter constructed
  server-side is the mock; the browser is the real streaming engine.

## Verified

- Unit: `livekit-media.adapter.spec.ts` (claims of the signed token), `openai-compatible-stt.adapter.spec.ts`
  (multipart request, `verbose_json` mapping, no key means no header, engine errors surface),
  `browserSpeech.test.ts` (revisions, finals, restart on silence). `libs/voice` 67, warroom-ui 452, core-api voice specs.
- Live, local: `docker compose up livekit` + `ghcr.io/speaches-ai/speaches` with `Systran/faster-whisper-tiny`.
  `POST voice/token` returns a signed LiveKit JWT and `ws://localhost:7880`; `GET voice/capabilities`
  reports `livekit` and `openai-compatible`. A synthesized 16 kHz clip uploaded as one chunk and
  transcribed through the engine produced two `voice.segment` rows in 0.8 s ("The cache hit Russia
  collapsed right after the deploy", the tiny model's honest mishearing of "ratio"), ordered into
  the voice summary and the postmortem section.
- Live, browser: in Playwright Firefox with a fake microphone, a member joins, records with
  consent, the browser uploads three 5 s webm chunks (about 200 KB) to the recording store, and
  "Transcribe recording" sends them through the engine (zero words: the fake stream is silence).
  On the SFU, both browsers' tokens are accepted, the room is created and each participant is
  marked active on the signal connection.
- **Verified end to end, 2026-09-14, after the operator allowed `livekit-server` through the macOS
  firewall:** the operator's real Chrome (alice) and a Firefox with a microphone (bob) both reached
  "Audio is live through the livekit room"; Chrome played bob's remote audio track (`readyState 4`,
  not paused); the roster line read "2 people" with both initials; and the SFU's speaker detection
  lit "collab-alice · speaking" from room noise on the Chrome microphone. The paragraph below
  records the diagnosis before that exception, kept because it is the first thing a
  stealth-firewalled Mac hits. That same session also found people in the voice room without a
  joined agent were invisible on the roster line (the edge roster only lists agents) — fixed same
  day, follow-up PR #2237: the media room reports its participants, the roster counts and shows
  them, and rings whichever the SFU hears speaking.
- **Before the exception, not provable on this machine: the media hop itself.** Every ICE candidate pair the server
  logged shows its checks sent and nothing received. The macOS application firewall is on with
  stealth mode, which drops unsolicited UDP to unsigned local processes (LiveKit and the test
  browsers); only loopback is exempt, Chromium never gathers loopback candidates, and Playwright's
  Firefox failed to pair on it (one run out of several succeeded, so it is flaky, not a code path).
  Chromium's fake microphone also never resolves `getUserMedia` here (the OS microphone gate).
  The hop is standard LiveKit with no Landfall code in it; confirm it in a real Chrome on a machine
  whose firewall admits UDP 7882, or against a deployed server with a public address.
- **Production wiring, 2026-09-14 (PR #2239), against the live `dev` app instance
  (`i-082280f57dc7e0dfd`, `api-dev.landfalls.ai`):** self-hosted `livekit/livekit-server:v1.13.6`
  added to the AWS compose template (env vars only, no mounted config — the compose file is a
  byte-capped SSM parameter), two new security-group ingress rules (tcp/7881, udp/7882), and a
  Caddy `/rtc/*` route on the existing HTTPS site — no new DNS record, no new certificate. Applied
  via a `terraform plan -target=...` read in full before applying (an early draft also reworded the
  security group's `description`, an immutable field that would have forced a full replace
  cascading into four other security groups and the live instance's own attachment — caught there,
  reverted, replanned). Verified against the real deployment: every container back healthy within
  ~4 minutes of the redeploy (no wedge — the 2026-09-05 outage's swap fix held), `GET
.../voice/capabilities` on a real incident returned `{media: livekit, simulatedMedia: false}`,
  and `POST .../voice/token` returned a real signed LiveKit JWT for `wss://api-dev.landfalls.ai/rtc`.

## Not in this slice

- **STT in production.** `dev` still runs the mock engine on purpose (operator directive,
  2026-09-14: the conversation itself is what matters, not transcription derivatives). No
  Whisper/OpenAI wiring, no new container, no new credential — adding one is a separate,
  self-contained follow-up whenever it's wanted.
- Diarization of a shared recording: one track is one speaker (the browser that recorded it).
- Web Speech API in headless test browsers: not available anywhere headless; verify live captions
  in a real Chrome.
- A production TURN relay / larger UDP port range for scale beyond a handful of concurrent
  participants — the single muxed port verified here is the right default for this box's size, not
  a ceiling that was chosen deliberately for the long run.
